import { and, desc, eq, inArray } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  AdventureBible,
  CampaignSettings,
  NewCampaignInput,
  generateJoinCode,
  isWellFormedJoinCode,
  normalizeJoinCode,
} from "@dm/shared";
import { requireUser } from "../auth/auth.js";
import { getDb, schema } from "../db/client.js";
import { generateAdventure } from "../gm/adventureGen.js";
import { addEntry, deleteEntry, listLedger, seedLedgerFromBible, updateEntry, type LedgerKind } from "../gm/ledger.js";
import { campaignDir, refreshStoryFiles, renderStory } from "../gm/storyFile.js";
import { liveState, getCampaign, getCharacter, getCharacterRow, getMembership, openSessionFor, partyCharacters, requireHost, requireMember } from "../game/repo.js";
import { sessionsForCampaign } from "../game/sessionService.js";
import { badRequest, conflict, cryptoRandomInt, forbidden, newId, notFound, slugify } from "../lib/util.js";

async function uniqueJoinCode(): Promise<string> {
  const db = getDb();
  for (let i = 0; i < 20; i++) {
    const code = generateJoinCode(cryptoRandomInt);
    const hit = await db.select({ id: schema.campaigns.id }).from(schema.campaigns).where(eq(schema.campaigns.joinCode, code)).limit(1);
    if (!hit.length) return code;
  }
  throw new Error("Couldn't generate a unique join code.");
}

const LedgerInput = z.object({
  kind: z.enum(["npc", "location", "faction", "fact", "event", "quest", "thread"]),
  name: z.string().trim().min(1).max(100),
  data: z.record(z.string(), z.unknown()),
  visibility: z.enum(["party", "gm"]).default("party"),
});

const LEDGER_DEFAULTS: Record<LedgerKind, Record<string, unknown>> = {
  npc: { role: "", description: "", attitude: "neutral", voice: "", secret: "", location: "", status: "alive", notes: [], met: true },
  location: { description: "", region: "", secrets: "", visited: false },
  faction: { goal: "", attitude: "" },
  fact: { fact: "" },
  event: { summary: "", turn: 0 },
  quest: { status: "active", description: "", objective: "" },
  thread: { text: "", resolved: false },
};

export async function campaignRoutes(app: FastifyInstance) {
  app.get("/api/campaigns", async (req) => {
    const user = requireUser(req);
    const db = getDb();
    const memberships = await db.select().from(schema.campaignMembers).where(and(eq(schema.campaignMembers.userId, user.id), inArray(schema.campaignMembers.status, ["active", "pending"])));
    if (!memberships.length) return { campaigns: [] };
    const rows = await db.select().from(schema.campaigns).where(inArray(schema.campaigns.id, memberships.map((m) => m.campaignId))).orderBy(desc(schema.campaigns.updatedAt));
    const out = [];
    for (const c of rows) {
      const m = memberships.find((x) => x.campaignId === c.id)!;
      const open = await openSessionFor(c.id);
      const members = await db.select({ userId: schema.campaignMembers.userId }).from(schema.campaignMembers).where(and(eq(schema.campaignMembers.campaignId, c.id), eq(schema.campaignMembers.status, "active")));
      const character = m.characterId ? await getCharacter(m.characterId) : null;
      out.push({
        id: c.id,
        name: c.name,
        role: m.role,
        status: m.status,
        genre: (c.settings as CampaignSettings).genre,
        bibleStatus: c.bibleStatus,
        memberCount: members.length,
        character: character ? { id: character.id, name: character.name, level: character.level, classId: character.classId } : null,
        openSession: open ? { id: open.id, number: open.number, status: open.status } : null,
        updatedAt: c.updatedAt,
      });
    }
    return { campaigns: out };
  });

  app.post("/api/campaigns", async (req) => {
    const user = requireUser(req);
    const body = NewCampaignInput.parse(req.body);
    if (body.settings.minLevel > body.settings.maxLevel) throw badRequest("Minimum level can't be above maximum level.");
    const id = newId("k_");
    const db = getDb();
    await db.insert(schema.campaigns).values({
      id,
      hostId: user.id,
      name: body.name,
      slug: slugify(body.name),
      joinCode: await uniqueJoinCode(),
      settings: body.settings,
      bibleStatus: body.generate ? "generating" : "none",
    });
    await db.insert(schema.campaignMembers).values({ campaignId: id, userId: user.id, characterId: null, role: "host", status: "active" });
    if (body.generate) void generateAdventure(id);
    return { id };
  });

  app.get("/api/campaigns/:id", async (req) => {
    const user = requireUser(req);
    const { id } = req.params as { id: string };
    const { campaign, membership, isHost } = await requireMember(id, user.id);
    const db = getDb();
    const members = await db
      .select({ userId: schema.campaignMembers.userId, characterId: schema.campaignMembers.characterId, role: schema.campaignMembers.role, status: schema.campaignMembers.status, displayName: schema.users.displayName, username: schema.users.username })
      .from(schema.campaignMembers)
      .innerJoin(schema.users, eq(schema.users.id, schema.campaignMembers.userId))
      .where(and(eq(schema.campaignMembers.campaignId, id), inArray(schema.campaignMembers.status, ["active", "pending"])));
    const chars = await Promise.all(members.map(async (m) => (m.characterId ? await getCharacter(m.characterId) : null)));
    const open = await openSessionFor(id);
    const ledger = await listLedger(id);
    const party = await partyCharacters(id);
    const story = renderStory({ campaign, ledger, party, live: open ? liveState(open) : null }, isHost ? "gm" : "party").markdown;
    return {
      campaign: {
        id: campaign.id,
        name: campaign.name,
        hostId: campaign.hostId,
        joinCode: campaign.joinCode,
        codeLocked: campaign.codeLocked,
        settings: campaign.settings,
        bibleStatus: campaign.bibleStatus,
        bibleError: campaign.bibleError,
        bible: isHost ? campaign.bible : null,
        hostNotes: isHost ? campaign.hostNotes : "",
        storyPath: isHost ? campaignDir(campaign) : null,
        createdAt: campaign.createdAt,
      },
      isHost,
      me: { userId: user.id, characterId: membership.characterId, role: membership.role },
      members: members.map((m, i) => ({
        ...m,
        character: chars[i] ? { id: chars[i]!.id, name: chars[i]!.name, level: chars[i]!.level, classId: chars[i]!.classId, ancestry: chars[i]!.ancestry, portraitUrl: chars[i]!.portraitUrl } : null,
      })),
      sessions: await sessionsForCampaign(id),
      openSession: open ? { id: open.id, number: open.number, status: open.status } : null,
      story,
    };
  });

  app.patch("/api/campaigns/:id", async (req) => {
    const user = requireUser(req);
    const { id } = req.params as { id: string };
    await requireHost(id, user.id);
    const body = z.object({ name: z.string().trim().min(1).max(80).optional(), settings: CampaignSettings.optional(), hostNotes: z.string().max(10000).optional() }).parse(req.body);
    await getDb()
      .update(schema.campaigns)
      .set({ ...(body.name ? { name: body.name } : {}), ...(body.settings ? { settings: body.settings } : {}), ...(body.hostNotes !== undefined ? { hostNotes: body.hostNotes } : {}), updatedAt: Date.now() })
      .where(eq(schema.campaigns.id, id));
    const c = await getCampaign(id);
    if (c) await refreshStoryFiles(c, await openSessionFor(id));
    return { ok: true };
  });

  app.delete("/api/campaigns/:id", async (req) => {
    const user = requireUser(req);
    const { id } = req.params as { id: string };
    await requireHost(id, user.id);
    const open = await openSessionFor(id);
    if (open?.status === "live") throw conflict("Pause or end the live session first.");
    const db = getDb();
    const sessions = await db.select({ id: schema.sessions.id }).from(schema.sessions).where(eq(schema.sessions.campaignId, id));
    const ids = sessions.map((s) => s.id);
    if (ids.length) {
      await db.delete(schema.logEntries).where(inArray(schema.logEntries.sessionId, ids));
      await db.delete(schema.snapshots).where(inArray(schema.snapshots.sessionId, ids));
      await db.update(schema.characters).set({ lockedSessionId: null }).where(inArray(schema.characters.lockedSessionId, ids));
    }
    await db.delete(schema.sessions).where(eq(schema.sessions.campaignId, id));
    await db.delete(schema.ledger).where(eq(schema.ledger.campaignId, id));
    await db.delete(schema.campaignMembers).where(eq(schema.campaignMembers.campaignId, id));
    await db.delete(schema.campaigns).where(eq(schema.campaigns.id, id));
    return { ok: true };
  });

  app.post("/api/campaigns/:id/regenerate-adventure", async (req) => {
    const user = requireUser(req);
    const { id } = req.params as { id: string };
    const { campaign } = await requireHost(id, user.id);
    if (campaign.bibleStatus === "generating") throw conflict("An adventure is already being generated.");
    const sessions = await sessionsForCampaign(id);
    if (sessions.some((s) => s.status !== "lobby")) throw conflict("This campaign has already been played, so its adventure can't be regenerated.");
    // Remove hidden, not-yet-met entries from the previous bible.
    for (const e of await listLedger(id)) if (e.visibility === "gm") await deleteEntry(e.id);
    void generateAdventure(id);
    return { ok: true };
  });

  app.post("/api/campaigns/:id/join-code", async (req) => {
    const user = requireUser(req);
    const { id } = req.params as { id: string };
    await requireHost(id, user.id);
    const body = z.object({ regenerate: z.boolean().optional(), locked: z.boolean().optional() }).parse(req.body);
    const patch: Partial<typeof schema.campaigns.$inferInsert> = {};
    if (body.regenerate) patch.joinCode = await uniqueJoinCode();
    if (body.locked !== undefined) patch.codeLocked = body.locked;
    await getDb().update(schema.campaigns).set(patch).where(eq(schema.campaigns.id, id));
    const c = await getCampaign(id);
    return { joinCode: c!.joinCode, codeLocked: c!.codeLocked };
  });

  /** Look up a campaign by join code (before choosing a character). */
  app.get("/api/join/:code", async (req) => {
    requireUser(req);
    const code = normalizeJoinCode((req.params as { code: string }).code);
    if (!isWellFormedJoinCode(code)) throw notFound("That code doesn't look right. Codes are 6 letters and numbers, like K7Q-F3M.");
    const [c] = await getDb().select().from(schema.campaigns).where(eq(schema.campaigns.joinCode, code)).limit(1);
    if (!c) throw notFound("No campaign uses that code. Check it with your host.");
    const s = c.settings as CampaignSettings;
    const [host] = await getDb().select({ displayName: schema.users.displayName }).from(schema.users).where(eq(schema.users.id, c.hostId)).limit(1);
    return { campaign: { id: c.id, name: c.name, genre: s.genre, minLevel: s.minLevel, maxLevel: s.maxLevel, itemPolicy: s.itemPolicy, joinApproval: s.joinApproval, locked: c.codeLocked, host: host?.displayName ?? "" } };
  });

  app.post("/api/join", async (req) => {
    const user = requireUser(req);
    const body = z.object({ code: z.string(), characterId: z.string() }).parse(req.body);
    const code = normalizeJoinCode(body.code);
    const db = getDb();
    const [c] = await db.select().from(schema.campaigns).where(eq(schema.campaigns.joinCode, code)).limit(1);
    if (!c) throw notFound("No campaign uses that code.");
    const settings = CampaignSettings.parse(c.settings);
    const existing = await getMembership(c.id, user.id);
    if (existing?.status === "kicked") throw forbidden("The host removed you from this campaign.");
    if (c.codeLocked && !existing) throw forbidden("The host has locked this campaign to new players.");
    const character = await getCharacter(body.characterId);
    if (!character || character.ownerId !== user.id) throw forbidden("That's not your character.");
    if (character.level < settings.minLevel || character.level > settings.maxLevel)
      throw badRequest(`This campaign is for levels ${settings.minLevel}–${settings.maxLevel}; ${character.name} is level ${character.level}.`);
    const open = await openSessionFor(c.id);
    if (existing?.characterId && existing.characterId !== character.id && open?.status === "live")
      throw conflict("You can't switch characters during a live session.");
    const active = await db.select({ userId: schema.campaignMembers.userId }).from(schema.campaignMembers).where(and(eq(schema.campaignMembers.campaignId, c.id), eq(schema.campaignMembers.status, "active"), eq(schema.campaignMembers.role, "player")));
    if (!existing && active.length >= settings.maxPlayers) throw conflict(`This campaign is full (${settings.maxPlayers} players).`);
    // Another member already playing this exact character? (Can't happen across owners, but be safe.)
    const row = await getCharacterRow(character.id);
    if (row?.lockedSessionId && row.lockedSessionId !== open?.id) {
      const [other] = await db.select({ status: schema.sessions.status }).from(schema.sessions).where(eq(schema.sessions.id, row.lockedSessionId)).limit(1);
      if (other?.status === "live") throw conflict(`${character.name} is in another live session right now.`);
    }
    const status = existing?.status === "active" ? "active" : settings.joinApproval && c.hostId !== user.id ? "pending" : "active";
    if (existing) await db.update(schema.campaignMembers).set({ characterId: character.id, status }).where(and(eq(schema.campaignMembers.campaignId, c.id), eq(schema.campaignMembers.userId, user.id)));
    else await db.insert(schema.campaignMembers).values({ campaignId: c.id, userId: user.id, characterId: character.id, role: c.hostId === user.id ? "host" : "player", status });
    return { campaignId: c.id, status };
  });

  /** Host chooses (or changes) their own character, e.g. a host who also plays. */
  app.put("/api/campaigns/:id/my-character", async (req) => {
    const user = requireUser(req);
    const { id } = req.params as { id: string };
    const { campaign, membership } = await requireMember(id, user.id);
    const body = z.object({ characterId: z.string().nullable() }).parse(req.body);
    const open = await openSessionFor(id);
    if (open?.status === "live") throw conflict("You can't switch characters during a live session.");
    if (body.characterId) {
      const character = await getCharacter(body.characterId);
      if (!character || character.ownerId !== user.id) throw forbidden("That's not your character.");
      const s = CampaignSettings.parse(campaign.settings);
      if (character.level < s.minLevel || character.level > s.maxLevel) throw badRequest(`This campaign is for levels ${s.minLevel}–${s.maxLevel}.`);
    }
    await getDb().update(schema.campaignMembers).set({ characterId: body.characterId }).where(and(eq(schema.campaignMembers.campaignId, id), eq(schema.campaignMembers.userId, membership.userId)));
    return { ok: true };
  });

  app.post("/api/campaigns/:id/members/:userId", async (req) => {
    const user = requireUser(req);
    const { id, userId } = req.params as { id: string; userId: string };
    await requireHost(id, user.id);
    const body = z.object({ action: z.enum(["approve", "kick"]) }).parse(req.body);
    if (userId === user.id) throw badRequest("You can't do that to yourself.");
    await getDb()
      .update(schema.campaignMembers)
      .set({ status: body.action === "approve" ? "active" : "kicked" })
      .where(and(eq(schema.campaignMembers.campaignId, id), eq(schema.campaignMembers.userId, userId)));
    if (body.action === "kick") {
      const open = await openSessionFor(id);
      if (open) {
        const m = await getMembership(id, userId);
        if (m?.characterId) await getDb().update(schema.characters).set({ lockedSessionId: null }).where(eq(schema.characters.id, m.characterId));
        await app.io?.kick(open.id, userId);
      }
    }
    return { ok: true };
  });

  app.post("/api/campaigns/:id/leave", async (req) => {
    const user = requireUser(req);
    const { id } = req.params as { id: string };
    const { isHost } = await requireMember(id, user.id);
    if (isHost) throw badRequest("The host can't leave; delete the campaign instead.");
    const open = await openSessionFor(id);
    if (open?.status === "live") throw conflict("Leave the live session first (or ask the host to pause it).");
    await getDb().delete(schema.campaignMembers).where(and(eq(schema.campaignMembers.campaignId, id), eq(schema.campaignMembers.userId, user.id)));
    return { ok: true };
  });

  // ---- Story & ledger --------------------------------------------------------

  app.get("/api/campaigns/:id/story", async (req) => {
    const user = requireUser(req);
    const { id } = req.params as { id: string };
    const { campaign, isHost } = await requireMember(id, user.id);
    const open = await openSessionFor(id);
    const story = renderStory({ campaign, ledger: await listLedger(id), party: await partyCharacters(id), live: open ? liveState(open) : null }, isHost ? "gm" : "party");
    return { markdown: story.markdown, audience: isHost ? "gm" : "party" };
  });

  app.get("/api/campaigns/:id/ledger", async (req) => {
    const user = requireUser(req);
    const { id } = req.params as { id: string };
    await requireHost(id, user.id);
    return { entries: await listLedger(id) };
  });

  app.post("/api/campaigns/:id/ledger", async (req) => {
    const user = requireUser(req);
    const { id } = req.params as { id: string };
    const { campaign } = await requireHost(id, user.id);
    const body = LedgerInput.parse(req.body);
    const entry = await addEntry(id, body.kind, body.name, { ...LEDGER_DEFAULTS[body.kind], ...body.data }, { visibility: body.visibility });
    await refreshStoryFiles(campaign, await openSessionFor(id));
    return { entry };
  });

  app.patch("/api/campaigns/:id/ledger/:entryId", async (req) => {
    const user = requireUser(req);
    const { id, entryId } = req.params as { id: string; entryId: string };
    const { campaign } = await requireHost(id, user.id);
    const body = z.object({ data: z.record(z.string(), z.unknown()).optional(), visibility: z.enum(["party", "gm"]).optional(), name: z.string().trim().min(1).max(100).optional() }).parse(req.body);
    const entry = (await listLedger(id)).find((e) => e.id === entryId);
    if (!entry) throw notFound("Ledger entry not found.");
    await updateEntry(entry, (body.data ?? {}) as never, body.visibility);
    if (body.name) await getDb().update(schema.ledger).set({ name: body.name }).where(eq(schema.ledger.id, entryId));
    await refreshStoryFiles(campaign, await openSessionFor(id));
    return { ok: true };
  });

  app.delete("/api/campaigns/:id/ledger/:entryId", async (req) => {
    const user = requireUser(req);
    const { id, entryId } = req.params as { id: string; entryId: string };
    const { campaign } = await requireHost(id, user.id);
    const entry = (await listLedger(id)).find((e) => e.id === entryId);
    if (!entry) throw notFound("Ledger entry not found.");
    await deleteEntry(entryId);
    await refreshStoryFiles(campaign, await openSessionFor(id));
    return { ok: true };
  });

  // ---- Export / import ---------------------------------------------------------

  app.get("/api/campaigns/:id/export", async (req, reply) => {
    const user = requireUser(req);
    const { id } = req.params as { id: string };
    const { campaign } = await requireHost(id, user.id);
    const db = getDb();
    const sessions = await db.select().from(schema.sessions).where(eq(schema.sessions.campaignId, id));
    const logs = sessions.length ? await db.select().from(schema.logEntries).where(inArray(schema.logEntries.sessionId, sessions.map((s) => s.id))) : [];
    const ledger = await listLedger(id);
    reply.header("content-disposition", `attachment; filename="${campaign.slug}.campaign.json"`);
    return {
      format: "dungeon-man/campaign",
      version: 1,
      exportedAt: Date.now(),
      campaign: { name: campaign.name, settings: campaign.settings, bible: campaign.bible, storySummary: campaign.storySummary, hostNotes: campaign.hostNotes, currentLocation: campaign.currentLocation },
      ledger: ledger.map(({ kind, name, data, visibility, sessionNumber, createdAt }) => ({ kind, name, data, visibility, sessionNumber, createdAt })),
      sessions: sessions.map((s) => ({
        number: s.number,
        status: s.status === "ended" ? "ended" : "paused",
        live: { ...liveState(s), gmStatus: "idle", pendingRoll: null },
        recap: s.recap,
        sessionMd: s.sessionMd,
        startedAt: s.startedAt,
        endedAt: s.endedAt,
        log: logs.filter((l) => l.sessionId === s.id).map(({ seq, turn, kind, authorName, text, data, createdAt }) => ({ seq, turn, kind, authorName, text, data, createdAt })),
      })),
    };
  });

  app.post("/api/campaigns/import", { bodyLimit: 50 * 1024 * 1024 }, async (req) => {
    const user = requireUser(req);
    const body = z
      .object({
        format: z.literal("dungeon-man/campaign"),
        campaign: z.object({ name: z.string().min(1).max(80), settings: z.unknown(), bible: z.unknown().nullable(), storySummary: z.string().default(""), hostNotes: z.string().default(""), currentLocation: z.string().default("") }),
        ledger: z.array(z.object({ kind: z.string(), name: z.string(), data: z.unknown(), visibility: z.enum(["party", "gm"]), sessionNumber: z.number().nullable(), createdAt: z.number() })),
        sessions: z.array(z.object({ number: z.number(), status: z.enum(["ended", "paused"]), live: z.unknown(), recap: z.string(), sessionMd: z.string(), startedAt: z.number().nullable(), endedAt: z.number().nullable(), log: z.array(z.object({ seq: z.number(), turn: z.number(), kind: z.string(), authorName: z.string().nullable(), text: z.string(), data: z.unknown(), createdAt: z.number() })) })),
      })
      .parse(req.body);
    const settings = CampaignSettings.parse(body.campaign.settings);
    settings.provider = { configId: null, model: "", effort: settings.provider.effort };
    const bible = body.campaign.bible ? AdventureBible.parse(body.campaign.bible) : null;
    const db = getDb();
    const id = newId("k_");
    await db.insert(schema.campaigns).values({
      id, hostId: user.id, name: body.campaign.name, slug: slugify(body.campaign.name), joinCode: await uniqueJoinCode(),
      settings, bible, bibleStatus: bible ? "ready" : "none", storySummary: body.campaign.storySummary, hostNotes: body.campaign.hostNotes, currentLocation: body.campaign.currentLocation,
    });
    await db.insert(schema.campaignMembers).values({ campaignId: id, userId: user.id, characterId: null, role: "host", status: "active" });
    for (const e of body.ledger)
      await db.insert(schema.ledger).values({ id: newId("g_"), campaignId: id, kind: e.kind, name: e.name, data: e.data as object, visibility: e.visibility, sessionNumber: e.sessionNumber, createdAt: e.createdAt, updatedAt: Date.now() });
    if (bible && !body.ledger.length) await seedLedgerFromBible(id, bible);
    for (const s of body.sessions) {
      const sid = newId("x_");
      await db.insert(schema.sessions).values({ id: sid, campaignId: id, number: s.number, status: s.status, live: s.live as object, drafts: {}, recap: s.recap, sessionMd: s.sessionMd, startedAt: s.startedAt, endedAt: s.endedAt });
      for (const l of s.log)
        await db.insert(schema.logEntries).values({ id: newId("l_"), sessionId: sid, seq: l.seq, turn: l.turn, kind: l.kind, authorId: null, authorName: l.authorName, characterId: null, text: l.text, data: (l.data as object) ?? null, createdAt: l.createdAt });
    }
    const c = await getCampaign(id);
    if (c) await refreshStoryFiles(c, null);
    return { id };
  });
}
