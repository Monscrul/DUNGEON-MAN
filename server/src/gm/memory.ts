/**
 * Layered memory: the campaign's "Story So Far" summary (in STORY.md), session recaps,
 * and the director pass that keeps the adventure bible in step with what happened.
 */
import { eq } from "drizzle-orm";
import { AdventureBible, DirectorUpdate } from "@dm/shared";
import type { LLMProvider } from "../ai/provider.js";
import { getDb, schema } from "../db/client.js";
import { fullSessionLog, type CampaignRow, type SessionRow } from "../game/repo.js";
import { renderTranscript } from "./prompts.js";
import { addEntry, findEntry, listLedger, type NpcData } from "./ledger.js";

const MAX_TRANSCRIPT_CHARS = 60_000;

function clip(s: string): string {
  return s.length > MAX_TRANSCRIPT_CHARS ? "…" + s.slice(-MAX_TRANSCRIPT_CHARS) : s;
}

/** Fold new play since the last checkpoint into the campaign's Story So Far. */
export async function updateStorySummary(provider: LLMProvider, campaign: CampaignRow, session: SessionRow, sinceSeq: number): Promise<number> {
  const log = (await fullSessionLog(session.id)).filter((e) => e.seq > sinceSeq);
  if (!log.length) return sinceSeq;
  const text = await provider.complete({
    system:
      "You maintain the 'Story So Far' section of a tabletop campaign's canon file. Merge the new events into the existing summary. Keep it factual and in past tense, use only what the transcript states (no new facts), keep names exactly as written, and fold older detail into shorter sentences. Keep it under 450 words. Output only the summary text.",
    prompt: `# Existing summary\n${campaign.storySummary || "(empty, this is the start of the campaign)"}\n\n# New play (session ${session.number})\n${clip(renderTranscript(log))}`,
    maxTokens: 4000,
  });
  const summary = text.trim();
  if (summary) {
    await getDb().update(schema.campaigns).set({ storySummary: summary, updatedAt: Date.now() }).where(eq(schema.campaigns.id, campaign.id));
    campaign.storySummary = summary;
  }
  return log[log.length - 1].seq;
}

export async function writeRecap(provider: LLMProvider, session: SessionRow, campaignName: string): Promise<string> {
  const log = await fullSessionLog(session.id);
  if (!log.some((e) => e.kind === "narration" || e.kind === "action")) return "Nothing happened this session.";
  const text = await provider.complete({
    system:
      "Write the end-of-session recap for a tabletop campaign: one or two short paragraphs covering what the party did, who they met, key rolls and fights, loot and level-ups, and where things stand. Use ONLY facts from the transcript. Output only the recap.",
    prompt: `Campaign: ${campaignName}, session ${session.number}\n\n${clip(renderTranscript(log))}`,
    maxTokens: 3000,
  });
  return text.trim();
}

/** After a session: update the hidden adventure bible from what actually happened. */
export async function directorPass(provider: LLMProvider, campaign: CampaignRow, recap: string): Promise<void> {
  const bible = campaign.bible as AdventureBible | null;
  if (!bible) return;
  const ledger = await listLedger(campaign.id);
  const update = await provider.generateJson({
    name: "DirectorUpdate",
    schema: DirectorUpdate,
    system:
      "You are the campaign's story director. Given the adventure notes, the canon and the latest session recap, adjust the plan so the story responds to the players' choices. Mark acts as active or complete, mark villain timeline steps that have now happened (by 0-based index), add up to 5 short director notes on how the story should adapt, up to 5 new hooks, and new NPCs only if the story needs them.",
    prompt: `# Adventure notes\n${JSON.stringify(bible)}\n\n# Canon ledger\n${ledger.map((e) => `${e.kind}: ${e.name}`).join("\n")}\n\n# Story so far\n${campaign.storySummary}\n\n# Latest session recap\n${recap}`,
    maxTokens: 8000,
  });
  const next: AdventureBible = structuredClone(bible);
  for (const a of update.actStatus) {
    const act = next.acts.find((x) => x.number === a.number);
    if (act) act.status = a.status;
  }
  for (const i of update.villainStepsHappened) if (next.villain.timeline[i]) next.villain.timeline[i].happened = true;
  next.directorNotes = [...next.directorNotes, ...update.newNotes].slice(-30);
  for (const n of update.newNpcs) {
    if (!next.npcs.some((x) => x.name.toLowerCase() === n.name.toLowerCase()) && next.npcs.length < 20) next.npcs.push(n);
    if (!(await findEntry<NpcData>(campaign.id, "npc", n.name)))
      await addEntry<NpcData>(campaign.id, "npc", n.name, { role: n.role, description: n.description, attitude: n.attitude, voice: n.voice, secret: `${n.secret} (Motive: ${n.motive})`, location: "", status: "alive", notes: [], met: false }, { visibility: "gm" });
  }
  for (const h of update.newHooks) await addEntry(campaign.id, "thread", h.slice(0, 80), { text: h, resolved: false }, { visibility: "gm" });
  const parsed = AdventureBible.safeParse(next);
  if (parsed.success) await getDb().update(schema.campaigns).set({ bible: parsed.data, updatedAt: Date.now() }).where(eq(schema.campaigns.id, campaign.id));
}
