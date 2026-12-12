import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { CampaignSettings, ItemDef, deriveStats, validateItemBudget } from "@dm/shared";
import { requireUser } from "../auth/auth.js";
import { getDb, schema } from "../db/client.js";
import { runGmTurn } from "../gm/engine.js";
import { renderSessionMd } from "../gm/storyFile.js";
import { addXp, clampResources, itemFromCatalog, itemFromDef } from "../game/characters.js";
import { appendLog, fullSessionLog, getCampaign, getCharacter, getSession, liveState, requireHost, requireMember, saveCharacter, saveLive } from "../game/repo.js";
import { createSession, endSession, maybeResolve, pauseSession, startOrResume, undoLastTurn } from "../game/sessionService.js";
import { badRequest, conflict, notFound } from "../lib/util.js";

async function sessionAccess(sessionId: string, userId: string, hostOnly = false) {
  const session = await getSession(sessionId);
  if (!session) throw notFound("Session not found.");
  const r = hostOnly ? await requireHost(session.campaignId, userId) : await requireMember(session.campaignId, userId);
  return { session, ...r };
}

export async function sessionRoutes(app: FastifyInstance) {
  app.post("/api/campaigns/:id/sessions", async (req) => {
    const user = requireUser(req);
    const { id } = req.params as { id: string };
    const { campaign } = await requireHost(id, user.id);
    if (campaign.bibleStatus === "generating") throw conflict("The adventure is still being written. Give it a moment.");
    const s = await createSession(id);
    return { session: { id: s.id, number: s.number, status: s.status } };
  });

  app.get("/api/sessions/:id", async (req) => {
    const user = requireUser(req);
    const { id } = req.params as { id: string };
    const { session, isHost, campaign } = await sessionAccess(id, user.id);
    return { session: { id: session.id, number: session.number, status: session.status, campaignId: session.campaignId, campaignName: campaign.name, recap: session.recap }, isHost };
  });

  app.post("/api/sessions/:id/start", async (req) => {
    const user = requireUser(req);
    const { id } = req.params as { id: string };
    const { session, isHost, campaign } = await sessionAccess(id, user.id);
    const settings = CampaignSettings.parse(campaign.settings);
    if (!isHost && !(session.status === "paused" && settings.membersCanResume)) throw badRequest("Only the host can start this session.");
    return startOrResume(id);
  });

  app.post("/api/sessions/:id/pause", async (req) => {
    const user = requireUser(req);
    const { id } = req.params as { id: string };
    await sessionAccess(id, user.id, true);
    await pauseSession(id, "The host paused the session.");
    return { ok: true };
  });

  app.post("/api/sessions/:id/end", async (req) => {
    const user = requireUser(req);
    const { id } = req.params as { id: string };
    await sessionAccess(id, user.id, true);
    await endSession(id);
    return { ok: true };
  });

  /** Host: resolve now with whatever actions are written (or a stuck combat turn). */
  app.post("/api/sessions/:id/resolve", async (req) => {
    const user = requireUser(req);
    const { id } = req.params as { id: string };
    await sessionAccess(id, user.id, true);
    await maybeResolve(id, true);
    return { ok: true };
  });

  app.post("/api/sessions/:id/undo", async (req) => {
    const user = requireUser(req);
    const { id } = req.params as { id: string };
    await sessionAccess(id, user.id, true);
    if (!(await undoLastTurn(id))) throw badRequest("There's no GM turn to undo.");
    return { ok: true };
  });

  /** Host: "That's wrong": send the GM a correction. */
  app.post("/api/sessions/:id/correction", async (req) => {
    const user = requireUser(req);
    const { id } = req.params as { id: string };
    const { session } = await sessionAccess(id, user.id, true);
    if (session.status !== "live") throw badRequest("The session isn't live.");
    const { note } = z.object({ note: z.string().trim().min(1).max(1000) }).parse(req.body);
    const entry = await appendLog({ sessionId: id, kind: "system", text: `Host correction: ${note}`, turn: liveState(session).turn });
    app.io?.emit(id, "log", entry);
    void runGmTurn(id, { type: "correction", note });
    return { ok: true };
  });

  app.post("/api/sessions/:id/dismiss-flag", async (req) => {
    const user = requireUser(req);
    const { id } = req.params as { id: string };
    const { session } = await sessionAccess(id, user.id, true);
    const live = liveState(session);
    live.flaggedTurn = null;
    await saveLive(id, live);
    app.io?.broadcast(id);
    return { ok: true };
  });

  app.get("/api/sessions/:id/log", async (req) => {
    const user = requireUser(req);
    const { id } = req.params as { id: string };
    await sessionAccess(id, user.id);
    return { log: await fullSessionLog(id) };
  });

  app.get("/api/sessions/:id/markdown", async (req) => {
    const user = requireUser(req);
    const { id } = req.params as { id: string };
    const { session, campaign } = await sessionAccess(id, user.id);
    return { markdown: session.sessionMd || renderSessionMd(session, campaign.name, await fullSessionLog(id)) };
  });

  app.delete("/api/sessions/:id", async (req) => {
    const user = requireUser(req);
    const { id } = req.params as { id: string };
    const { session } = await sessionAccess(id, user.id, true);
    if (session.status === "live") throw conflict("Pause or end the session before deleting it.");
    const db = getDb();
    await db.delete(schema.logEntries).where(eq(schema.logEntries.sessionId, id));
    await db.delete(schema.snapshots).where(eq(schema.snapshots.sessionId, id));
    await db.update(schema.characters).set({ lockedSessionId: null }).where(eq(schema.characters.lockedSessionId, id));
    await db.delete(schema.sessions).where(eq(schema.sessions.id, id));
    return { ok: true };
  });

  /** Host manual edits to a party character (fix mistakes, award legendary items, etc.). */
  app.post("/api/sessions/:id/host/character", async (req) => {
    const user = requireUser(req);
    const { id } = req.params as { id: string };
    const { session, campaign } = await sessionAccess(id, user.id, true);
    const body = z
      .object({
        characterId: z.string(),
        hp: z.number().int().min(0).optional(),
        focus: z.number().int().min(0).optional(),
        goldDelta: z.number().int().min(-100000).max(100000).optional(),
        xpDelta: z.number().int().min(1).max(30000).optional(),
        addCatalogItem: z.string().optional(),
        addItem: ItemDef.optional(),
        removeItemId: z.string().optional(),
        reason: z.string().max(200).default("Host adjustment"),
      })
      .parse(req.body);
    const member = await getDb().select().from(schema.campaignMembers).where(eq(schema.campaignMembers.characterId, body.characterId));
    if (!member.some((m) => m.campaignId === campaign.id && m.status === "active")) throw badRequest("That character isn't in this campaign.");
    const c = await getCharacter(body.characterId);
    if (!c) throw notFound("Character not found.");
    const notes: string[] = [];
    const stats = deriveStats(c);
    if (body.hp !== undefined) {
      c.hp = Math.min(body.hp, stats.maxHp);
      if (c.hp > 0) c.conditions = c.conditions.filter((x) => x.name !== "Unconscious");
      notes.push(`HP set to ${c.hp}`);
    }
    if (body.focus !== undefined) {
      c.focus = Math.min(body.focus, stats.maxFocus);
      notes.push(`Focus set to ${c.focus}`);
    }
    if (body.goldDelta) {
      if (c.gold + body.goldDelta < 0) throw badRequest(`${c.name} only has ${c.gold} gp.`);
      c.gold += body.goldDelta;
      notes.push(`${body.goldDelta > 0 ? "+" : ""}${body.goldDelta} gp`);
    }
    if (body.xpDelta) notes.push(addXp(c, body.xpDelta).summary);
    if (body.addCatalogItem) {
      const item = itemFromCatalog(body.addCatalogItem, 1, campaign.name, campaign.id);
      c.inventory.push(item);
      notes.push(`gained ${item.name}`);
    }
    if (body.addItem) {
      // The host may award anything up to legendary, but it must still fit its rarity budget.
      const errs = validateItemBudget(body.addItem);
      if (errs.length) throw badRequest(errs.join(" "));
      const item = itemFromDef(body.addItem, 1, campaign.name, campaign.id);
      c.inventory.push(item);
      notes.push(`gained ${item.name} (${item.rarity})`);
    }
    if (body.removeItemId) {
      const item = c.inventory.find((i) => i.id === body.removeItemId);
      if (!item) throw badRequest("Item not found.");
      c.inventory = c.inventory.filter((i) => i.id !== body.removeItemId);
      notes.push(`lost ${item.name}`);
    }
    clampResources(c);
    await saveCharacter(c);
    const entry = await appendLog({ sessionId: id, kind: "system", text: `Host: ${c.name} ${notes.join(", ")}. (${body.reason})`, turn: liveState(session).turn, characterId: c.id });
    app.io?.emit(id, "log", entry);
    app.io?.broadcast(id);
    return { character: c };
  });
}
