/**
 * Session lifecycle (create / start / pause / resume / end), the action-resolution turn
 * manager, and crash recovery. Everything is persisted as it happens, so play can always
 * pick up where it left off.
 */
import { and, desc, eq, inArray } from "drizzle-orm";
import { CampaignSettings, emptyLiveState, type LiveState } from "@dm/shared";
import { getDb, schema } from "../db/client.js";
import { env } from "../env.js";
import { providerForCampaign } from "../ai/registry.js";
import { conflict, newId, notFound } from "../lib/util.js";
import { getHub, loadParty, runGmTurn, sessionMutex, currentCombatPc, upcomingMonsterNames } from "../gm/engine.js";
import { directorPass, updateStorySummary, writeRecap } from "../gm/memory.js";
import { refreshStoryFiles } from "../gm/storyFile.js";
import { getDrafts } from "./drafts.js";
import { appendLog, getCampaign, getSession, lastEndedSession, liveState, openSessionFor, saveLive, type SessionRow } from "./repo.js";
import { latestSnapshot, restoreSnapshot } from "./snapshots.js";

/** Save a log entry and push it to everyone in the session right away. */
async function logLive(entry: Parameters<typeof appendLog>[0]) {
  const saved = await appendLog(entry);
  getHub().emit(entry.sessionId, "log", saved);
  return saved;
}

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------

export async function createSession(campaignId: string): Promise<SessionRow> {
  const existing = await openSessionFor(campaignId);
  if (existing) throw conflict(`Session ${existing.number} is still open (${existing.status}). Resume or end it first.`);
  const db = getDb();
  const [last] = await db.select().from(schema.sessions).where(eq(schema.sessions.campaignId, campaignId)).orderBy(desc(schema.sessions.number)).limit(1);
  const live = emptyLiveState();
  if (last) {
    // Carry the world forward: same place, same scene.
    const prev = liveState(last);
    live.scene = prev.scene;
    live.summarizedThroughSeq = 0;
  }
  const row = {
    id: newId("x_"),
    campaignId,
    number: (last?.number ?? 0) + 1,
    status: "lobby" as const,
    live,
    drafts: {},
    recap: "",
    sessionMd: "",
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  await db.insert(schema.sessions).values(row);
  return (await getSession(row.id))!;
}

/** Lock each party character to this session. Characters live elsewhere are left out. */
async function lockCharacters(session: SessionRow): Promise<string[]> {
  const db = getDb();
  const party = await loadParty(session.campaignId);
  const skipped: string[] = [];
  for (const c of party.characters) {
    const [row] = await db.select({ locked: schema.characters.lockedSessionId }).from(schema.characters).where(eq(schema.characters.id, c.id)).limit(1);
    if (row?.locked && row.locked !== session.id) {
      const other = await getSession(row.locked);
      if (other && (other.status === "live" || other.status === "lobby")) {
        skipped.push(c.name);
        continue;
      }
    }
    await db.update(schema.characters).set({ lockedSessionId: session.id }).where(eq(schema.characters.id, c.id));
  }
  return skipped;
}

async function unlockCharacters(sessionId: string) {
  await getDb().update(schema.characters).set({ lockedSessionId: null }).where(eq(schema.characters.lockedSessionId, sessionId));
}

async function setStatus(sessionId: string, status: SessionRow["status"], extra: Partial<typeof schema.sessions.$inferInsert> = {}) {
  await getDb().update(schema.sessions).set({ status, updatedAt: Date.now(), ...extra }).where(eq(schema.sessions.id, sessionId));
}

/** Start a lobby session, or resume a paused one. Kicks off the opening scene or a recap. */
export async function startOrResume(sessionId: string): Promise<{ skipped: string[] }> {
  const session = await getSession(sessionId);
  if (!session) throw notFound("Session not found.");
  if (session.status === "ended") throw conflict("This session has ended. Start a new one.");
  if (session.status === "live") return { skipped: [] };
  const skipped = await lockCharacters(session);
  const resuming = session.status === "paused";
  await setStatus(sessionId, "live", resuming ? {} : { startedAt: Date.now() });
  const live = liveState(session);
  live.gmStatus = "idle";
  live.gmError = null;
  live.lastActivityAt = Date.now();
  await saveLive(sessionId, live);
  await logLive({ sessionId, kind: "system", text: resuming ? "The session resumes." : `Session ${session.number} begins.`, turn: live.turn });
  if (skipped.length)
    await logLive({ sessionId, kind: "system", text: `${skipped.join(", ")} ${skipped.length > 1 ? "are" : "is"} playing in another live session and will sit this one out.`, turn: live.turn });
  getHub().broadcast(sessionId);

  const prior = await lastEndedSession(session.campaignId);
  const firstEver = !prior && live.turn === 0;
  void runGmTurn(sessionId, firstEver ? { type: "opening" } : { type: "resume" });
  return { skipped };
}

/** Pause: finish (or roll back) any GM turn in progress, then release characters. */
export async function pauseSession(sessionId: string, reason = "The session is paused."): Promise<void> {
  await sessionMutex.run(sessionId, async () => {
    const session = await getSession(sessionId);
    if (!session || session.status !== "live") return;
    await setStatus(sessionId, "paused");
    const live = liveState(session);
    live.gmStatus = "idle";
    await saveLive(sessionId, live);
    await unlockCharacters(sessionId);
    await logLive({ sessionId, kind: "system", text: reason, turn: live.turn });
    const campaign = await getCampaign(session.campaignId);
    if (campaign) await refreshStoryFiles(campaign, await getSession(sessionId));
  });
  clearWindow(sessionId);
  getHub().broadcast(sessionId);
}

/** End: write the recap, update Story So Far, run the director pass, release characters. */
export async function endSession(sessionId: string): Promise<void> {
  await sessionMutex.run(sessionId, async () => {
    const session = await getSession(sessionId);
    if (!session || session.status === "ended") return;
    const campaign = await getCampaign(session.campaignId);
    if (!campaign) return;
    const settings = CampaignSettings.parse(campaign.settings);
    const live = liveState(session);
    live.gmStatus = "thinking";
    await saveLive(sessionId, live);
    getHub().broadcast(sessionId);
    if (live.combat.active) {
      live.combat = { active: false, round: 0, turnIndex: 0, order: [], monsters: [] };
      await logLive({ sessionId, kind: "system", text: "The fight is left unresolved as the session ends.", turn: live.turn });
    }
    let recap = "";
    try {
      const provider = await providerForCampaign(settings, campaign.hostId);
      recap = await writeRecap(provider, session, campaign.name);
      live.summarizedThroughSeq = await updateStorySummary(provider, campaign, session, live.summarizedThroughSeq);
      // The director pass can take a while; it doesn't block ending.
      void directorPass(provider, (await getCampaign(campaign.id))!, recap).catch((e) => console.warn("Director pass failed:", (e as Error).message));
    } catch (e) {
      recap = recap || `(The recap couldn't be written: ${(e as Error).message})`;
    }
    live.gmStatus = "idle";
    live.pendingRoll = null;
    await saveLive(sessionId, live);
    await logLive({ sessionId, kind: "recap", text: recap, turn: live.turn });
    await setStatus(sessionId, "ended", { recap, endedAt: Date.now() });
    await unlockCharacters(sessionId);
    await refreshStoryFiles((await getCampaign(campaign.id))!, await getSession(sessionId));
  });
  clearWindow(sessionId);
  getHub().broadcast(sessionId);
}

/** Host undo: rewind the most recent GM turn. */
export async function undoLastTurn(sessionId: string): Promise<boolean> {
  return sessionMutex.run(sessionId, async () => {
    const snap = await latestSnapshot(sessionId);
    if (!snap) return false;
    const live = await restoreSnapshot(snap.id, { restoreDrafts: true });
    live.gmStatus = "idle";
    live.gmError = null;
    live.pendingRoll = null;
    live.flaggedTurn = null;
    await saveLive(sessionId, live);
    const toSeq = (snap.data as { logSeq?: number }).logSeq ?? 0;
    getHub().emit(sessionId, "log:rewind", { toSeq });
    const note = await appendLog({ sessionId, kind: "system", text: "↩︎ The host rewound the last GM turn.", turn: live.turn });
    getHub().emit(sessionId, "log", note);
    const session = await getSession(sessionId);
    const campaign = session && (await getCampaign(session.campaignId));
    if (campaign && session) await refreshStoryFiles(campaign, session);
    getHub().broadcast(sessionId);
    return true;
  });
}

// ---------------------------------------------------------------------------
// Turn manager: decides when the GM resolves players' actions
// ---------------------------------------------------------------------------

const windows = new Map<string, NodeJS.Timeout>();

function clearWindow(sessionId: string) {
  const t = windows.get(sessionId);
  if (t) clearTimeout(t);
  windows.delete(sessionId);
}

/**
 * Called whenever a draft changes, a player joins/leaves, or the host forces resolution.
 *  - Combat: resolve as soon as the current character's action is ready.
 *  - Exploration: resolve when every connected player is ready, or when the action
 *    window expires after the first player is ready, or when forced.
 */
export async function maybeResolve(sessionId: string, force = false): Promise<void> {
  const session = await getSession(sessionId);
  if (!session || session.status !== "live") return;
  const live: LiveState = liveState(session);
  if (live.gmStatus !== "idle" && live.gmStatus !== "error") return;
  const drafts = await getDrafts(sessionId);
  const party = await loadParty(session.campaignId);
  const nameOf = (id: string) => party.characters.find((c) => c.id === id)?.name ?? "Someone";

  if (live.combat.active) {
    const pcId = currentCombatPc(live);
    if (!pcId) {
      const names = upcomingMonsterNames(live);
      if (names.length && (force || live.gmStatus === "idle")) void runGmTurn(sessionId, { type: "combat_monster", monsterNames: names });
      return;
    }
    const d = drafts[pcId];
    if (d && d.text.trim() && (d.ready || force)) {
      clearWindow(sessionId);
      void runGmTurn(sessionId, { type: "combat_pc", characterName: nameOf(pcId), playerName: party.playerNames.get(pcId) ?? "", text: d.text.trim() });
    }
    return;
  }

  const ready = Object.values(drafts).filter((d) => d.ready && d.text.trim() && party.characters.some((c) => c.id === d.characterId));
  const connected = getHub().connectedUserIds(sessionId);
  const activeChars = party.characters.filter((c) => connected.has(party.owners.get(c.id) ?? ""));
  const allReady = activeChars.length > 0 && activeChars.every((c) => drafts[c.id]?.ready && drafts[c.id]?.text.trim());
  const toResolve = force ? Object.values(drafts).filter((d) => d.text.trim() && party.characters.some((c) => c.id === d.characterId)) : ready;

  if (toResolve.length && (force || allReady)) {
    clearWindow(sessionId);
    void runGmTurn(sessionId, {
      type: "actions",
      actions: toResolve.map((d) => ({ characterName: nameOf(d.characterId), playerName: party.playerNames.get(d.characterId) ?? "", text: d.text.trim() })),
    });
    return;
  }
  if (ready.length && !windows.has(sessionId)) {
    const deadline = Date.now() + env.actionWindowMs;
    getHub().emit(sessionId, "window", { deadline });
    windows.set(
      sessionId,
      setTimeout(() => {
        windows.delete(sessionId);
        void maybeResolve(sessionId, true).catch((e) => console.error(e));
      }, env.actionWindowMs),
    );
  }
}

// ---------------------------------------------------------------------------
// Auto-pause & recovery
// ---------------------------------------------------------------------------

const emptyTimers = new Map<string, NodeJS.Timeout>();

export function onPresenceChange(sessionId: string, connectedCount: number) {
  const existing = emptyTimers.get(sessionId);
  if (connectedCount > 0) {
    if (existing) clearTimeout(existing);
    emptyTimers.delete(sessionId);
    return;
  }
  if (existing) return;
  emptyTimers.set(
    sessionId,
    setTimeout(() => {
      emptyTimers.delete(sessionId);
      void pauseSession(sessionId, "Everyone left, so the session was paused automatically. Resume any time.").catch((e) => console.error(e));
    }, env.autoPauseMs),
  );
}

/**
 * On startup: any session that was live when the server stopped is paused, and a GM turn
 * that was mid-flight is rolled back to its snapshot (players keep their actions).
 */
export async function recoverSessions(): Promise<number> {
  const db = getDb();
  const live = await db.select().from(schema.sessions).where(inArray(schema.sessions.status, ["live"]));
  for (const s of live) {
    const state = liveState(s);
    if (state.gmStatus !== "idle") {
      const snap = await latestSnapshot(s.id);
      if (snap && snap.turn === state.turn) await restoreSnapshot(snap.id, { restoreDrafts: true });
    }
    const fresh = liveState((await getSession(s.id))!);
    fresh.gmStatus = "idle";
    fresh.pendingRoll = null;
    fresh.gmError = null;
    await saveLive(s.id, fresh);
    await setStatus(s.id, "paused");
    await unlockCharacters(s.id);
    await appendLog({ sessionId: s.id, kind: "system", text: "The server restarted. The session was paused safely; resume to continue.", turn: fresh.turn });
  }
  // Lobby sessions keep waiting; clear stale locks from paused/ended sessions.
  const stale = await db.select({ id: schema.sessions.id }).from(schema.sessions).where(inArray(schema.sessions.status, ["paused", "ended"]));
  for (const s of stale) await unlockCharacters(s.id);
  return live.length;
}

export async function sessionsForCampaign(campaignId: string) {
  return getDb()
    .select({
      id: schema.sessions.id,
      number: schema.sessions.number,
      status: schema.sessions.status,
      recap: schema.sessions.recap,
      startedAt: schema.sessions.startedAt,
      endedAt: schema.sessions.endedAt,
      updatedAt: schema.sessions.updatedAt,
    })
    .from(schema.sessions)
    .where(and(eq(schema.sessions.campaignId, campaignId)))
    .orderBy(desc(schema.sessions.number));
}
