/**
 * The GM engine: runs one GM turn at a time per session.
 *
 *   snapshot → build context (STORY.md + session log + state) → AI tool loop
 *   → verify narration against canon (revise once if needed) → save → re-render story files
 *
 * Any failure rolls the whole turn back to the snapshot, so a half-finished AI turn is
 * never left in the saved state.
 */
import { CampaignSettings, GM_TOOL_NAMES, GM_TOOLS, toolJsonSchema, type Character, type LiveState, type PendingRoll } from "@dm/shared";
import { providerForCampaign } from "../ai/registry.js";
import { ProviderError, type ToolSpec } from "../ai/provider.js";
import { env } from "../env.js";
import { KeyedMutex } from "../lib/util.js";
import {
  activeMembers,
  appendLog,
  campaignBible,
  getCampaign,
  getCharacters,
  getSession,
  liveState,
  saveLive,
  sessionLog,
} from "../game/repo.js";
import { clearDrafts, unreadyDrafts } from "../game/drafts.js";
import { restoreSnapshot, takeSnapshot } from "../game/snapshots.js";
import { listLedger } from "./ledger.js";
import { updateStorySummary } from "./memory.js";
import { buildSystemPrompt, buildUserPrompt, partyToolSheet, renderTranscript, type TurnTrigger } from "./prompts.js";
import { refreshStoryFiles } from "./storyFile.js";
import { executeTool, type TurnContext } from "./tools.js";
import { aiReview, deterministicChecks } from "./verifier.js";

// ---------------------------------------------------------------------------
// Hub: implemented by the realtime layer
// ---------------------------------------------------------------------------

export interface Hub {
  broadcast(sessionId: string): void;
  emit(sessionId: string, event: string, payload: unknown): void;
  awaitRoll(sessionId: string, pending: PendingRoll): Promise<void>;
  connectedUserIds(sessionId: string): Set<string>;
}

let hub: Hub = {
  broadcast: () => {},
  emit: () => {},
  awaitRoll: async () => {},
  connectedUserIds: () => new Set(),
};
export function setHub(h: Hub) {
  hub = h;
}
export function getHub(): Hub {
  return hub;
}

export const sessionMutex = new KeyedMutex();

const TOOL_SPECS: ToolSpec[] = GM_TOOL_NAMES.map((name) => ({ name, description: GM_TOOLS[name].description, schema: toolJsonSchema(name) }));
/** Tools allowed when revising a narration that failed verification. */
const REVISION_TOOLS = new Set(["create_npc", "create_location", "record_fact", "update_npc", "read_story"]);
const SUMMARY_EVERY_TURNS = 4;

export interface SessionParty {
  characters: Character[];
  owners: Map<string, string>;
  playerNames: Map<string, string>;
}

export async function loadParty(campaignId: string): Promise<SessionParty> {
  const members = (await activeMembers(campaignId)).filter((m) => m.status === "active" && m.characterId);
  const characters = await getCharacters(members.map((m) => m.characterId!));
  const owners = new Map<string, string>();
  const playerNames = new Map<string, string>();
  for (const m of members) {
    owners.set(m.characterId!, m.userId);
    playerNames.set(m.characterId!, m.displayName);
  }
  return { characters, owners, playerNames };
}

/** Queue a GM turn for this session. */
export function runGmTurn(sessionId: string, trigger: TurnTrigger): Promise<void> {
  return sessionMutex.run(sessionId, () =>
    gmTurn(sessionId, trigger).catch((e) => {
      console.error("GM turn crashed before it could start:", e);
    }),
  );
}

async function gmTurn(sessionId: string, trigger: TurnTrigger): Promise<void> {
  const session = await getSession(sessionId);
  if (!session || session.status !== "live") return;
  const campaign = await getCampaign(session.campaignId);
  if (!campaign) return;
  const settings = CampaignSettings.parse(campaign.settings);
  const bible = campaignBible(campaign);
  const party = await loadParty(campaign.id);
  const live: LiveState = liveState(session);
  const turn = live.turn + 1;

  // Undo point (includes the players' drafts, so a rollback gives them their actions back).
  const snapshotId = await takeSnapshot(sessionId, turn, live, party.characters, campaign);

  live.turn = turn;
  live.gmStatus = "thinking";
  live.gmError = null;
  live.flaggedTurn = null;

  // Log the declared actions. Their drafts are cleared only once the turn succeeds.
  const submitted: string[] = [];
  if (trigger.type === "actions" || trigger.type === "combat_pc") {
    const acts = trigger.type === "actions" ? trigger.actions : [{ characterName: trigger.characterName, playerName: trigger.playerName, text: trigger.text }];
    for (const a of acts) {
      const c = party.characters.find((x) => x.name === a.characterName);
      const entry = await appendLog({ sessionId, kind: "action", text: a.text, turn, authorId: c ? party.owners.get(c.id) : null, authorName: a.characterName, characterId: c?.id ?? null });
      hub.emit(sessionId, "log", entry);
      if (c) submitted.push(c.id);
    }
  }
  await saveLive(sessionId, live);
  hub.broadcast(sessionId);

  const ctx: TurnContext = {
    campaign,
    settings,
    session,
    live,
    party: new Map(party.characters.map((c) => [c.id, c])),
    owners: party.owners,
    turn,
    rolls: 0,
    changes: [],
    registered: [],
    hooks: {
      log: async (kind, text, extra) => {
        const entry = await appendLog({ sessionId, kind, text, turn, characterId: extra?.characterId ?? null, data: extra?.data ?? null });
        hub.emit(sessionId, "log", entry);
      },
      broadcast: () => hub.broadcast(sessionId),
      awaitRoll: async (pending) => {
        live.pendingRoll = { ...pending, expiresAt: Date.now() + env.rollTimeoutMs };
        live.gmStatus = "waiting_roll";
        await saveLive(sessionId, live);
        hub.broadcast(sessionId);
        try {
          await hub.awaitRoll(sessionId, live.pendingRoll);
        } finally {
          live.pendingRoll = null;
          live.gmStatus = "thinking";
          await saveLive(sessionId, live);
          hub.broadcast(sessionId);
        }
      },
    },
  };

  try {
    const provider = await providerForCampaign(settings, campaign.hostId);
    const files = await refreshStoryFiles(campaign, { ...session, live });
    const recent = await sessionLog(sessionId, { limit: 40 });
    const system = buildSystemPrompt(campaign.name, settings, bible);
    const user = buildUserPrompt({
      story: files.story,
      sessionTail: tail(files.sessionMd ?? "", 60),
      transcript: renderTranscript(recent),
      partySheet: partyToolSheet(party.characters, settings, campaign.id, party.playerNames),
      live,
      trigger,
      sessionNumber: session.number,
    });

    hub.emit(sessionId, "gm:draft", { turn, reset: true });
    const result = await provider.runTurn({
      system,
      user,
      tools: TOOL_SPECS,
      executeTool: (name, input) => executeTool(ctx, name, input),
      onText: (delta) => hub.emit(sessionId, "gm:delta", { turn, delta }),
      maxSteps: 20,
    });
    let narration = result.text.trim();

    // ---- Verify against the canon ------------------------------------------------
    if (settings.verifier !== "off") {
      const ledger = await listLedger(campaign.id);
      const verifyInput = () => ({
        narration,
        party: [...ctx.party.values()],
        ledger,
        bible,
        live,
        rolls: ctx.rolls,
        registered: ctx.registered,
        actionTurn: trigger.type === "actions" || trigger.type === "combat_pc",
      });
      let issues = deterministicChecks(verifyInput());
      if (!issues.length && settings.verifier === "full") {
        const fresh = await refreshStoryFiles(campaign, { ...session, live });
        issues = await aiReview(provider, narration, fresh.story, ctx.changes.join("\n"));
      }
      if (issues.length) {
        live.gmStatus = "verifying";
        await saveLive(sessionId, live);
        hub.broadcast(sessionId);
        hub.emit(sessionId, "gm:draft", { turn, reset: true, revising: true });
        const revised = await provider.runTurn({
          system,
          user: `${user}\n\n# Your draft narration\n${narration}\n\n# Problems found by the continuity check\n${issues.map((i) => `- ${i}`).join("\n")}\n\nFix these. You may ONLY call create_npc, create_location, update_npc, record_fact or read_story (all other effects of this turn have already been applied). Then write the complete corrected narration.`,
          tools: TOOL_SPECS.filter((t) => REVISION_TOOLS.has(t.name)),
          executeTool: (name, input) => executeTool(ctx, name, input, REVISION_TOOLS),
          onText: (delta) => hub.emit(sessionId, "gm:delta", { turn, delta }),
          maxSteps: 8,
        });
        if (revised.text.trim()) narration = revised.text.trim();
        const ledger2 = await listLedger(campaign.id);
        const remaining = deterministicChecks({ ...verifyInput(), ledger: ledger2 });
        if (remaining.length) live.flaggedTurn = { turn, issues: remaining };
      }
    }

    if (narration) {
      const entry = await appendLog({ sessionId, kind: "narration", text: narration, turn, authorName: "GM" });
      hub.emit(sessionId, "log", entry);
    }
    hub.emit(sessionId, "gm:draft", { turn, done: true });

    // ---- Combat bookkeeping ------------------------------------------------------
    if (live.combat.active) {
      const living = live.combat.monsters.filter((m) => !m.defeated);
      if (living.length === 0) {
        const r = await executeTool(ctx, "end_combat", { outcome: "victory", summary: "All foes are defeated." });
        if (r.isError) live.combat.active = false;
      } else if (trigger.type === "combat_pc" || trigger.type === "combat_monster") {
        advanceCombatTurn(live, ctx.party, trigger.type === "combat_monster" ? trigger.monsterNames.length : 1);
      }
    }

    live.gmStatus = "idle";
    live.pendingRoll = null;
    live.lastActivityAt = Date.now();
    await saveLive(sessionId, live);
    await clearDrafts(sessionId, submitted);

    // ---- Memory: fold play into Story So Far every few turns -----------------------
    if (turn % SUMMARY_EVERY_TURNS === 0) {
      try {
        live.summarizedThroughSeq = await updateStorySummary(provider, campaign, session, live.summarizedThroughSeq);
        await saveLive(sessionId, live);
      } catch {
        /* summaries are best-effort; retried next time */
      }
    }
    await refreshStoryFiles(campaign, { ...session, live });
    hub.broadcast(sessionId);
  } catch (err) {
    // Roll back everything this turn did, and give the players their actions back.
    const restored = await restoreSnapshot(snapshotId);
    restored.gmStatus = "error";
    restored.gmError = err instanceof ProviderError ? err.message : `The GM hit an error: ${(err as Error).message}`;
    restored.pendingRoll = null;
    await saveLive(sessionId, restored);
    await unreadyDrafts(sessionId, submitted);
    hub.emit(sessionId, "gm:draft", { turn, done: true, failed: true });
    hub.broadcast(sessionId);
    if (!(err instanceof ProviderError)) console.error("GM turn failed:", err);
    return;
  }

  // Chain monster turns until it's a player's turn.
  const after = await getSession(sessionId);
  if (after && after.status === "live") {
    const l = liveState(after);
    const names = upcomingMonsterNames(l);
    // Don't let monsters loop forever if every character is down; the host takes over then.
    const anyoneStanding = (await loadParty(after.campaignId)).characters.some((c) => c.hp > 0);
    if (l.combat.active && names.length && anyoneStanding) void runGmTurn(sessionId, { type: "combat_monster", monsterNames: names });
  }
}

function tail(md: string, lines: number): string {
  const all = md.split("\n");
  return all.length > lines ? ["…", ...all.slice(-lines)].join("\n") : md;
}

/** Move to the next combatant who can act, `steps` times. Increments the round when wrapping. */
export function advanceCombatTurn(live: LiveState, party: Map<string, Character>, steps = 1) {
  const c = live.combat;
  if (!c.active || !c.order.length) return;
  for (let s = 0; s < steps; s++) {
    for (let guard = 0; guard < c.order.length; guard++) {
      c.turnIndex++;
      if (c.turnIndex >= c.order.length) {
        c.turnIndex = 0;
        c.round++;
      }
      if (canAct(live, party, c.order[c.turnIndex])) break;
    }
  }
}

function canAct(live: LiveState, party: Map<string, Character>, who: { kind: "pc" | "monster"; id: string }): boolean {
  if (who.kind === "monster") return !live.combat.monsters.find((m) => m.id === who.id)?.defeated;
  const pc = party.get(who.id);
  return Boolean(pc && pc.hp > 0);
}

/** Consecutive monsters whose turn it is, starting at the current index. */
export function upcomingMonsterNames(live: LiveState): string[] {
  const c = live.combat;
  if (!c.active) return [];
  const names: string[] = [];
  for (let i = 0; i < c.order.length; i++) {
    const who = c.order[(c.turnIndex + i) % c.order.length];
    if (who.kind !== "monster") break;
    const m = c.monsters.find((x) => x.id === who.id);
    if (m && !m.defeated) names.push(m.name);
    if ((c.turnIndex + i + 1) % c.order.length === 0 && i + 1 < c.order.length) break; // stop at round end
  }
  return names;
}

/** Combat turn for the current PC, or null when it isn't a PC's turn. */
export function currentCombatPc(live: LiveState): string | null {
  if (!live.combat.active) return null;
  const who = live.combat.order[live.combat.turnIndex];
  return who?.kind === "pc" ? who.id : null;
}
