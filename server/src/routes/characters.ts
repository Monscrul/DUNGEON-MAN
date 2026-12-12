import { desc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  CharacterDraft,
  CharacterSchema,
  LevelUpChoice,
  deriveStats,
  levelForXp,
  validateBuild,
  validateItemBudget,
} from "@dm/shared";
import { requireUser } from "../auth/auth.js";
import { getDb, schema } from "../db/client.js";
import { applyLevelUpChoice, buildCharacter, clampResources, equipItem } from "../game/characters.js";
import { getCharacterRow, ownedCharacter, saveCharacter } from "../game/repo.js";
import { badRequest, conflict, newId } from "../lib/util.js";

const ProfilePatch = CharacterDraft.pick({
  name: true,
  pronouns: true,
  portraitUrl: true,
  appearance: true,
  personality: true,
  ideals: true,
  flaws: true,
  backstory: true,
  customAncestryName: true,
}).partial();

export async function characterRoutes(app: FastifyInstance) {
  app.get("/api/characters", async (req) => {
    const user = requireUser(req);
    const rows = await getDb()
      .select()
      .from(schema.characters)
      .where(eq(schema.characters.ownerId, user.id))
      .orderBy(desc(schema.characters.updatedAt));
    return { characters: rows.map((r) => ({ ...CharacterSchema.parse(r.data), lockedSessionId: r.lockedSessionId })) };
  });

  app.post("/api/characters/validate", async (req) => {
    requireUser(req);
    const draft = CharacterDraft.parse(req.body);
    try {
      const c = buildCharacter("preview", draft);
      return { ok: true, errors: [], preview: { character: c, stats: deriveStats(c) } };
    } catch (e) {
      const details = (e as { details?: string[] }).details;
      return { ok: false, errors: details ?? [(e as Error).message] };
    }
  });

  app.post("/api/characters", async (req) => {
    const user = requireUser(req);
    const draft = CharacterDraft.parse(req.body);
    const c = buildCharacter(user.id, draft);
    await saveCharacter(c);
    return { character: c };
  });

  app.get("/api/characters/:id", async (req) => {
    const user = requireUser(req);
    const { id } = req.params as { id: string };
    const c = await ownedCharacter(user.id, id);
    const row = await getCharacterRow(id);
    return { character: { ...c, lockedSessionId: row?.lockedSessionId ?? null }, stats: deriveStats(c) };
  });

  /** Edit roleplay details any time. */
  app.patch("/api/characters/:id", async (req) => {
    const user = requireUser(req);
    const { id } = req.params as { id: string };
    const patch = ProfilePatch.parse(req.body);
    const c = await ownedCharacter(user.id, id);
    Object.assign(c, patch);
    await saveCharacter(c);
    return { character: c };
  });

  /** Rebuild mechanics (class, ancestry, scores…) — only before the character has played. */
  app.put("/api/characters/:id/build", async (req) => {
    const user = requireUser(req);
    const { id } = req.params as { id: string };
    const old = await ownedCharacter(user.id, id);
    const row = await getCharacterRow(id);
    if (old.xp > 0 || old.level > 1 || row?.lockedSessionId)
      throw conflict("This character has already adventured. You can still edit their story and appearance.");
    const draft = CharacterDraft.parse(req.body);
    const rebuilt = buildCharacter(user.id, draft);
    rebuilt.id = old.id;
    rebuilt.createdAt = old.createdAt;
    await saveCharacter(rebuilt);
    return { character: rebuilt };
  });

  app.delete("/api/characters/:id", async (req) => {
    const user = requireUser(req);
    const { id } = req.params as { id: string };
    await ownedCharacter(user.id, id);
    const row = await getCharacterRow(id);
    if (row?.lockedSessionId) throw conflict("This character is in a live session. Leave it first.");
    await getDb().delete(schema.characters).where(eq(schema.characters.id, id));
    await getDb().update(schema.campaignMembers).set({ characterId: null }).where(eq(schema.campaignMembers.characterId, id));
    return { ok: true };
  });

  app.post("/api/characters/:id/equip", async (req) => {
    const user = requireUser(req);
    const { id } = req.params as { id: string };
    const body = z.object({ itemId: z.string(), equipped: z.boolean() }).parse(req.body);
    const c = await ownedCharacter(user.id, id);
    const summary = equipItem(c, body.itemId, body.equipped);
    await saveCharacter(c);
    app.io?.notifyCharacterChanged(c, summary);
    return { character: c, stats: deriveStats(c), summary };
  });

  app.post("/api/characters/:id/level-up", async (req) => {
    const user = requireUser(req);
    const { id } = req.params as { id: string };
    const choice = LevelUpChoice.parse(req.body);
    const c = await ownedCharacter(user.id, id);
    const summary = applyLevelUpChoice(c, choice);
    await saveCharacter(c);
    app.io?.notifyCharacterChanged(c, summary);
    return { character: c, stats: deriveStats(c), summary };
  });

  app.get("/api/characters/:id/export", async (req, reply) => {
    const user = requireUser(req);
    const { id } = req.params as { id: string };
    const c = await ownedCharacter(user.id, id);
    reply.header("content-disposition", `attachment; filename="${c.name.replace(/[^\w-]+/g, "_")}.character.json"`);
    return { format: "dungeon-man/character", version: 1, exportedAt: Date.now(), character: c };
  });

  app.post("/api/characters/import", { bodyLimit: 5 * 1024 * 1024 }, async (req) => {
    const user = requireUser(req);
    const body = z.object({ format: z.literal("dungeon-man/character"), character: z.unknown() }).parse(req.body);
    const c = CharacterSchema.parse(body.character);
    // Re-check everything: an imported file could have been edited by hand.
    const errors = validateBuild(c);
    if (levelForXp(c.xp) < c.level) errors.push("Level is higher than XP allows.");
    for (const item of c.inventory) errors.push(...validateItemBudget(item));
    if (errors.length) throw badRequest("This character file breaks the rules and can't be imported.", errors);
    c.id = newId("c_");
    c.ownerId = user.id;
    c.createdAt = Date.now();
    c.conditions = [];
    clampResources(c);
    await saveCharacter(c);
    return { character: c };
  });
}
