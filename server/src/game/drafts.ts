import { eq } from "drizzle-orm";
import type { ActionDraft } from "@dm/shared";
import { getDb, schema } from "../db/client.js";
import { KeyedMutex } from "../lib/util.js";

const draftMutex = new KeyedMutex();

export async function getDrafts(sessionId: string): Promise<Record<string, ActionDraft>> {
  const [row] = await getDb().select({ drafts: schema.sessions.drafts }).from(schema.sessions).where(eq(schema.sessions.id, sessionId)).limit(1);
  const d = row?.drafts;
  return (typeof d === "string" ? JSON.parse(d) : d) ?? {};
}

async function writeDrafts(sessionId: string, drafts: Record<string, ActionDraft>) {
  await getDb().update(schema.sessions).set({ drafts }).where(eq(schema.sessions.id, sessionId));
}

export function updateDraft(sessionId: string, draft: ActionDraft): Promise<Record<string, ActionDraft>> {
  return draftMutex.run(sessionId, async () => {
    const drafts = await getDrafts(sessionId);
    if (!draft.text.trim() && !draft.ready) delete drafts[draft.characterId];
    else drafts[draft.characterId] = draft;
    await writeDrafts(sessionId, drafts);
    return drafts;
  });
}

export function clearDrafts(sessionId: string, characterIds: string[]): Promise<void> {
  if (!characterIds.length) return Promise.resolve();
  return draftMutex.run(sessionId, async () => {
    const drafts = await getDrafts(sessionId);
    for (const id of characterIds) delete drafts[id];
    await writeDrafts(sessionId, drafts);
  });
}

export function replaceDrafts(sessionId: string, drafts: Record<string, ActionDraft>): Promise<void> {
  return draftMutex.run(sessionId, () => writeDrafts(sessionId, drafts));
}

/** After a failed GM turn: keep the text but require players to press Ready again. */
export function unreadyDrafts(sessionId: string, characterIds: string[]): Promise<void> {
  if (!characterIds.length) return Promise.resolve();
  return draftMutex.run(sessionId, async () => {
    const drafts = await getDrafts(sessionId);
    for (const id of characterIds) if (drafts[id]) drafts[id].ready = false;
    await writeDrafts(sessionId, drafts);
  });
}
