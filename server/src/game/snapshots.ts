/**
 * Undo points. A snapshot captures everything a GM turn can change, taken right before
 * the turn starts. Restoring it rewinds the turn completely (used by host undo, by
 * AI failures, and by crash recovery).
 */
import { and, desc, eq, gt, gte, max } from "drizzle-orm";
import { CharacterSchema, type ActionDraft, type Character, type LiveState } from "@dm/shared";
import { getDrafts, replaceDrafts } from "./drafts.js";
import { getDb, schema } from "../db/client.js";
import { newId } from "../lib/util.js";
import { saveCharacter, type CampaignRow } from "./repo.js";

interface SnapshotData {
  live: LiveState;
  characters: Character[];
  ledger: (typeof schema.ledger.$inferSelect)[];
  campaign: { storySummary: string; currentLocation: string; bible: unknown };
  logSeq: number;
  drafts: Record<string, ActionDraft>;
}

export async function takeSnapshot(sessionId: string, turn: number, live: LiveState, party: Character[], campaign: CampaignRow): Promise<string> {
  const db = getDb();
  const ledger = await db.select().from(schema.ledger).where(eq(schema.ledger.campaignId, campaign.id));
  const [{ m }] = await db.select({ m: max(schema.logEntries.seq) }).from(schema.logEntries).where(eq(schema.logEntries.sessionId, sessionId));
  const data: SnapshotData = {
    live: structuredClone(live),
    characters: structuredClone(party),
    ledger,
    campaign: { storySummary: campaign.storySummary, currentLocation: campaign.currentLocation, bible: campaign.bible },
    logSeq: m ?? 0,
    drafts: await getDrafts(sessionId),
  };
  const id = newId("s_");
  await db.insert(schema.snapshots).values({ id, sessionId, turn, data });
  // Keep the last 30 undo points per session.
  const all = await db.select({ id: schema.snapshots.id }).from(schema.snapshots).where(eq(schema.snapshots.sessionId, sessionId)).orderBy(desc(schema.snapshots.turn));
  for (const o of all.slice(30)) await db.delete(schema.snapshots).where(eq(schema.snapshots.id, o.id));
  return id;
}

export async function latestSnapshot(sessionId: string) {
  const [row] = await getDb().select().from(schema.snapshots).where(eq(schema.snapshots.sessionId, sessionId)).orderBy(desc(schema.snapshots.turn)).limit(1);
  return row ?? null;
}

/**
 * Restore a snapshot and delete it plus any later ones. Returns the restored live state.
 * With restoreDrafts, the players' actions from before the turn come back (not marked ready).
 */
export async function restoreSnapshot(snapshotId: string, opts: { restoreDrafts?: boolean } = {}): Promise<LiveState> {
  const db = getDb();
  const [row] = await db.select().from(schema.snapshots).where(eq(schema.snapshots.id, snapshotId)).limit(1);
  if (!row) throw new Error("Snapshot not found");
  const data = row.data as SnapshotData;
  const [session] = await db.select().from(schema.sessions).where(eq(schema.sessions.id, row.sessionId)).limit(1);
  if (!session) throw new Error("Session not found");

  for (const c of data.characters) {
    const current = await db.select({ id: schema.characters.id }).from(schema.characters).where(eq(schema.characters.id, c.id)).limit(1);
    if (current.length) await saveCharacter(CharacterSchema.parse(c));
  }
  await db.delete(schema.ledger).where(eq(schema.ledger.campaignId, session.campaignId));
  if (data.ledger.length) await db.insert(schema.ledger).values(data.ledger);
  await db
    .update(schema.campaigns)
    .set({ storySummary: data.campaign.storySummary, currentLocation: data.campaign.currentLocation, bible: data.campaign.bible as never })
    .where(eq(schema.campaigns.id, session.campaignId));
  await db.delete(schema.logEntries).where(and(eq(schema.logEntries.sessionId, row.sessionId), gt(schema.logEntries.seq, data.logSeq)));
  await db.update(schema.sessions).set({ live: data.live, updatedAt: Date.now() }).where(eq(schema.sessions.id, row.sessionId));
  await db.delete(schema.snapshots).where(and(eq(schema.snapshots.sessionId, row.sessionId), gte(schema.snapshots.turn, row.turn)));
  if (opts.restoreDrafts && data.drafts) {
    const drafts = Object.fromEntries(Object.entries(data.drafts).map(([k, d]) => [k, { ...d, ready: false }]));
    await replaceDrafts(row.sessionId, { ...(await getDrafts(row.sessionId)), ...drafts });
  }
  return data.live;
}
