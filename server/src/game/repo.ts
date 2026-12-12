/**
 * Data access helpers shared by routes, the realtime layer and the GM engine.
 */
import { and, asc, desc, eq, inArray, max } from "drizzle-orm";
import {
  CampaignSettings,
  CharacterSchema,
  emptyLiveState,
  type AdventureBible,
  type Character,
  type LiveState,
  type LogEntry,
  type LogKind,
} from "@dm/shared";
import { getDb, schema } from "../db/client.js";
import { forbidden, newId, notFound } from "../lib/util.js";

// --- Characters ------------------------------------------------------------

export async function getCharacter(id: string): Promise<Character | null> {
  const [row] = await getDb().select().from(schema.characters).where(eq(schema.characters.id, id)).limit(1);
  return row ? CharacterSchema.parse(row.data) : null;
}

export async function getCharacterRow(id: string) {
  const [row] = await getDb().select().from(schema.characters).where(eq(schema.characters.id, id)).limit(1);
  return row ?? null;
}

export async function getCharacters(ids: string[]): Promise<Character[]> {
  if (!ids.length) return [];
  const rows = await getDb().select().from(schema.characters).where(inArray(schema.characters.id, ids));
  return rows.map((r) => CharacterSchema.parse(r.data));
}

export async function saveCharacter(c: Character): Promise<void> {
  c.updatedAt = Date.now();
  const db = getDb();
  const existing = await db.select({ id: schema.characters.id }).from(schema.characters).where(eq(schema.characters.id, c.id)).limit(1);
  if (existing.length)
    await db.update(schema.characters).set({ name: c.name, data: c, updatedAt: c.updatedAt }).where(eq(schema.characters.id, c.id));
  else await db.insert(schema.characters).values({ id: c.id, ownerId: c.ownerId, name: c.name, data: c, createdAt: c.createdAt, updatedAt: c.updatedAt });
}

export async function ownedCharacter(userId: string, id: string): Promise<Character> {
  const c = await getCharacter(id);
  if (!c) throw notFound("Character not found.");
  if (c.ownerId !== userId) throw forbidden("That's not your character.");
  return c;
}

// --- Campaigns ---------------------------------------------------------------

export type CampaignRow = typeof schema.campaigns.$inferSelect;

export async function getCampaign(id: string): Promise<CampaignRow | null> {
  const [row] = await getDb().select().from(schema.campaigns).where(eq(schema.campaigns.id, id)).limit(1);
  return row ?? null;
}

export function campaignSettings(row: CampaignRow) {
  return CampaignSettings.parse(row.settings);
}

export function campaignBible(row: CampaignRow): AdventureBible | null {
  return (row.bible as AdventureBible | null) ?? null;
}

export async function getMembership(campaignId: string, userId: string) {
  const [m] = await getDb()
    .select()
    .from(schema.campaignMembers)
    .where(and(eq(schema.campaignMembers.campaignId, campaignId), eq(schema.campaignMembers.userId, userId)))
    .limit(1);
  return m ?? null;
}

export async function requireMember(campaignId: string, userId: string) {
  const campaign = await getCampaign(campaignId);
  if (!campaign) throw notFound("Campaign not found.");
  const m = await getMembership(campaignId, userId);
  if (!m || m.status !== "active") throw forbidden("You're not a member of this campaign.");
  return { campaign, membership: m, isHost: m.role === "host" };
}

export async function requireHost(campaignId: string, userId: string) {
  const r = await requireMember(campaignId, userId);
  if (!r.isHost) throw forbidden("Only the host can do that.");
  return r;
}

export async function activeMembers(campaignId: string) {
  return getDb()
    .select({
      userId: schema.campaignMembers.userId,
      characterId: schema.campaignMembers.characterId,
      role: schema.campaignMembers.role,
      status: schema.campaignMembers.status,
      displayName: schema.users.displayName,
      username: schema.users.username,
    })
    .from(schema.campaignMembers)
    .innerJoin(schema.users, eq(schema.users.id, schema.campaignMembers.userId))
    .where(eq(schema.campaignMembers.campaignId, campaignId));
}

/** Characters of active members in this campaign. */
export async function partyCharacters(campaignId: string): Promise<Character[]> {
  const members = await activeMembers(campaignId);
  const ids = members.filter((m) => m.status === "active" && m.characterId).map((m) => m.characterId!) ;
  return getCharacters(ids);
}

// --- Sessions ------------------------------------------------------------------

export type SessionRow = typeof schema.sessions.$inferSelect;

export async function getSession(id: string): Promise<SessionRow | null> {
  const [row] = await getDb().select().from(schema.sessions).where(eq(schema.sessions.id, id)).limit(1);
  return row ?? null;
}

export function liveState(row: SessionRow): LiveState {
  return { ...emptyLiveState(), ...(row.live as Partial<LiveState>) };
}

export async function saveLive(sessionId: string, live: LiveState, extra: Partial<typeof schema.sessions.$inferInsert> = {}) {
  await getDb().update(schema.sessions).set({ live, updatedAt: Date.now(), ...extra }).where(eq(schema.sessions.id, sessionId));
}

export async function openSessionFor(campaignId: string): Promise<SessionRow | null> {
  const rows = await getDb()
    .select()
    .from(schema.sessions)
    .where(and(eq(schema.sessions.campaignId, campaignId), inArray(schema.sessions.status, ["lobby", "live", "paused"])))
    .orderBy(desc(schema.sessions.number))
    .limit(1);
  return rows[0] ?? null;
}

export async function lastEndedSession(campaignId: string): Promise<SessionRow | null> {
  const rows = await getDb()
    .select()
    .from(schema.sessions)
    .where(and(eq(schema.sessions.campaignId, campaignId), eq(schema.sessions.status, "ended")))
    .orderBy(desc(schema.sessions.number))
    .limit(1);
  return rows[0] ?? null;
}

// --- Log -------------------------------------------------------------------------

export async function appendLog(entry: {
  sessionId: string;
  kind: LogKind;
  text: string;
  turn: number;
  authorId?: string | null;
  authorName?: string | null;
  characterId?: string | null;
  data?: Record<string, unknown> | null;
}): Promise<LogEntry> {
  const db = getDb();
  const [{ m }] = await db.select({ m: max(schema.logEntries.seq) }).from(schema.logEntries).where(eq(schema.logEntries.sessionId, entry.sessionId));
  const row = {
    id: newId("l_"),
    sessionId: entry.sessionId,
    seq: (m ?? 0) + 1,
    turn: entry.turn,
    kind: entry.kind,
    authorId: entry.authorId ?? null,
    authorName: entry.authorName ?? null,
    characterId: entry.characterId ?? null,
    text: entry.text,
    data: entry.data ?? null,
    createdAt: Date.now(),
  };
  await db.insert(schema.logEntries).values(row);
  return row as LogEntry;
}

export async function sessionLog(sessionId: string, opts: { limit?: number; afterSeq?: number } = {}): Promise<LogEntry[]> {
  const rows = await getDb()
    .select()
    .from(schema.logEntries)
    .where(eq(schema.logEntries.sessionId, sessionId))
    .orderBy(desc(schema.logEntries.seq))
    .limit(opts.limit ?? 200);
  return rows.reverse().filter((r) => opts.afterSeq === undefined || r.seq > opts.afterSeq) as LogEntry[];
}

export async function fullSessionLog(sessionId: string): Promise<LogEntry[]> {
  return (await getDb().select().from(schema.logEntries).where(eq(schema.logEntries.sessionId, sessionId)).orderBy(asc(schema.logEntries.seq))) as LogEntry[];
}
