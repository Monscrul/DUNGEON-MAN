/**
 * The canon ledger: NPCs, locations, factions, pinned facts, timeline events, quests and
 * open threads. It is the single source of truth that STORY.md is rendered from.
 */
import { and, asc, eq } from "drizzle-orm";
import type { AdventureBible } from "@dm/shared";
import { getDb, schema } from "../db/client.js";
import { newId } from "../lib/util.js";

export type LedgerKind = "npc" | "location" | "faction" | "fact" | "event" | "quest" | "thread";

export interface NpcData {
  role: string;
  description: string;
  attitude: "friendly" | "neutral" | "wary" | "hostile";
  voice: string;
  secret: string;
  location: string;
  status: "alive" | "dead" | "missing" | "captured" | "departed";
  notes: string[];
  /** false = known to the GM (from the adventure bible) but not yet met by the party. */
  met: boolean;
}
export interface LocationData {
  description: string;
  region: string;
  secrets: string;
  visited: boolean;
}
export interface FactionData {
  goal: string;
  attitude: string;
}
export interface FactData {
  fact: string;
}
export interface EventData {
  summary: string;
  turn: number;
}
export interface QuestData {
  status: "active" | "completed" | "failed";
  description: string;
  objective: string;
}
export interface ThreadData {
  text: string;
  resolved: boolean;
}

export interface LedgerEntry<T = unknown> {
  id: string;
  campaignId: string;
  kind: LedgerKind;
  name: string;
  data: T;
  visibility: "party" | "gm";
  sessionNumber: number | null;
  createdAt: number;
  updatedAt: number;
}

export async function listLedger(campaignId: string): Promise<LedgerEntry[]> {
  const rows = await getDb()
    .select()
    .from(schema.ledger)
    .where(eq(schema.ledger.campaignId, campaignId))
    .orderBy(asc(schema.ledger.createdAt));
  return rows as LedgerEntry[];
}

export function byKind<T>(entries: LedgerEntry[], kind: LedgerKind): LedgerEntry<T>[] {
  return entries.filter((e) => e.kind === kind) as LedgerEntry<T>[];
}

export const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

export async function findEntry<T>(campaignId: string, kind: LedgerKind, name: string): Promise<LedgerEntry<T> | null> {
  const rows = await getDb()
    .select()
    .from(schema.ledger)
    .where(and(eq(schema.ledger.campaignId, campaignId), eq(schema.ledger.kind, kind)));
  return (rows.find((r) => norm(r.name) === norm(name)) as LedgerEntry<T> | undefined) ?? null;
}

export async function addEntry<T>(
  campaignId: string,
  kind: LedgerKind,
  name: string,
  data: T,
  opts: { visibility?: "party" | "gm"; sessionNumber?: number | null } = {},
): Promise<LedgerEntry<T>> {
  const now = Date.now();
  const row = {
    id: newId("g_"),
    campaignId,
    kind,
    name: name.trim(),
    data: data as unknown,
    visibility: opts.visibility ?? "party",
    sessionNumber: opts.sessionNumber ?? null,
    createdAt: now,
    updatedAt: now,
  };
  await getDb().insert(schema.ledger).values(row);
  return row as LedgerEntry<T>;
}

export async function updateEntry<T>(entry: LedgerEntry<T>, patch: Partial<T>, visibility?: "party" | "gm"): Promise<LedgerEntry<T>> {
  const data = { ...entry.data, ...patch };
  const updatedAt = Date.now();
  await getDb()
    .update(schema.ledger)
    .set({ data, updatedAt, ...(visibility ? { visibility } : {}) })
    .where(eq(schema.ledger.id, entry.id));
  return { ...entry, data, updatedAt, visibility: visibility ?? entry.visibility };
}

export async function deleteEntry(id: string) {
  await getDb().delete(schema.ledger).where(eq(schema.ledger.id, id));
}

/** Seed the ledger with the adventure bible's NPCs, locations and factions (hidden until met). */
export async function seedLedgerFromBible(campaignId: string, bible: AdventureBible) {
  const existing = await listLedger(campaignId);
  const has = (kind: LedgerKind, name: string) => existing.some((e) => e.kind === kind && norm(e.name) === norm(name));
  for (const n of bible.npcs)
    if (!has("npc", n.name))
      await addEntry<NpcData>(campaignId, "npc", n.name, {
        role: n.role, description: n.description, attitude: n.attitude, voice: n.voice, secret: `${n.secret}${n.motive ? ` (Motive: ${n.motive})` : ""}`,
        location: "", status: "alive", notes: [], met: false,
      }, { visibility: "gm" });
  for (const l of bible.locations)
    if (!has("location", l.name))
      await addEntry<LocationData>(campaignId, "location", l.name, { description: l.description, region: "", secrets: l.secrets, visited: false }, { visibility: "gm" });
  for (const f of bible.factions)
    if (!has("faction", f.name)) await addEntry<FactionData>(campaignId, "faction", f.name, { goal: f.goal, attitude: f.attitude }, { visibility: "gm" });
  if (!existing.some((e) => e.kind === "thread"))
    await addEntry<ThreadData>(campaignId, "thread", "The hook", { text: bible.hook, resolved: false });
}
