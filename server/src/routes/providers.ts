import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireUser } from "../auth/auth.js";
import { getDb, schema } from "../db/client.js";
import { env } from "../env.js";
import { encryptSecret, newId, notFound } from "../lib/util.js";
import { createProvider, DEFAULT_MODELS, providerChoices, resolveConfig, type ProviderConfig } from "../ai/registry.js";
import { PROVIDER_KINDS, ProviderError } from "../ai/provider.js";

const ProviderInput = z.object({
  name: z.string().trim().min(1).max(60),
  kind: z.enum(PROVIDER_KINDS).exclude(["mock"]),
  baseUrl: z.string().trim().max(500).optional().default(""),
  /** Omit or leave empty on update to keep the stored key. */
  apiKey: z.string().trim().max(500).optional(),
  defaultModel: z.string().trim().max(200).default(""),
  apiVersion: z.string().trim().max(40).optional().default(""),
  deployment: z.string().trim().max(200).optional().default(""),
});

function publicView(p: ProviderConfig) {
  return {
    id: p.id,
    name: p.name,
    kind: p.kind,
    baseUrl: p.baseUrl,
    defaultModel: p.defaultModel,
    apiVersion: p.extra?.apiVersion ?? "",
    deployment: p.extra?.deployment ?? "",
    hasKey: Boolean(p.apiKey),
    supportsTools: p.supportsTools,
    system: p.system,
  };
}

/** Quick connectivity + tool-calling check. */
export async function testProvider(cfg: ProviderConfig, model?: string) {
  const provider = createProvider(cfg, model, "low");
  let pinged = false;
  try {
    const res = await provider.runTurn({
      system: "You are a connectivity test. Follow instructions exactly.",
      user: "Call the `ping` tool with word set to \"hello\". After you get its result, reply with the single word: done",
      tools: [{ name: "ping", description: "Connectivity test tool.", schema: { type: "object", properties: { word: { type: "string" } }, required: ["word"] } }],
      maxSteps: 4,
      executeTool: async (name) => {
        if (name === "ping") pinged = true;
        return { content: "pong", isError: false };
      },
      signal: AbortSignal.timeout(90_000),
    });
    return {
      ok: true,
      supportsTools: pinged,
      message: pinged
        ? `Connected to ${provider.model}. Tool calling works.`
        : `Connected to ${provider.model}, but it didn't call the tool. Turn tool support off for this provider to use the JSON fallback. Reply: ${res.text.slice(0, 120)}`,
    };
  } catch (e) {
    const msg = e instanceof ProviderError ? e.message : (e as Error).message;
    return { ok: false, supportsTools: false, message: msg };
  }
}

export async function providerRoutes(app: FastifyInstance) {
  app.get("/api/providers", async (req) => {
    const user = requireUser(req);
    return { providers: (await providerChoices(user.id)).map(publicView), defaultModels: DEFAULT_MODELS };
  });

  app.post("/api/providers", async (req) => {
    const user = requireUser(req);
    const body = ProviderInput.parse(req.body);
    const id = newId("p_");
    await getDb().insert(schema.aiProviders).values({
      id,
      ownerId: user.id,
      name: body.name,
      kind: body.kind,
      baseUrl: body.baseUrl || null,
      apiKeyEnc: body.apiKey ? encryptSecret(body.apiKey, env.appSecret) : null,
      defaultModel: body.defaultModel || DEFAULT_MODELS[body.kind],
      extra: { apiVersion: body.apiVersion, deployment: body.deployment },
    });
    return { id };
  });

  app.put("/api/providers/:id", async (req) => {
    const user = requireUser(req);
    const { id } = req.params as { id: string };
    const body = ProviderInput.parse(req.body);
    const db = getDb();
    const where = and(eq(schema.aiProviders.id, id), eq(schema.aiProviders.ownerId, user.id));
    const [row] = await db.select().from(schema.aiProviders).where(where).limit(1);
    if (!row) throw notFound("Provider not found.");
    await db
      .update(schema.aiProviders)
      .set({
        name: body.name,
        kind: body.kind,
        baseUrl: body.baseUrl || null,
        ...(body.apiKey ? { apiKeyEnc: encryptSecret(body.apiKey, env.appSecret) } : {}),
        defaultModel: body.defaultModel || DEFAULT_MODELS[body.kind],
        extra: { apiVersion: body.apiVersion, deployment: body.deployment },
        supportsTools: null,
      })
      .where(where);
    return { ok: true };
  });

  app.patch("/api/providers/:id/tools", async (req) => {
    const user = requireUser(req);
    const { id } = req.params as { id: string };
    const body = z.object({ supportsTools: z.boolean() }).parse(req.body);
    await getDb()
      .update(schema.aiProviders)
      .set({ supportsTools: body.supportsTools })
      .where(and(eq(schema.aiProviders.id, id), eq(schema.aiProviders.ownerId, user.id)));
    return { ok: true };
  });

  app.delete("/api/providers/:id", async (req) => {
    const user = requireUser(req);
    const { id } = req.params as { id: string };
    await getDb().delete(schema.aiProviders).where(and(eq(schema.aiProviders.id, id), eq(schema.aiProviders.ownerId, user.id)));
    return { ok: true };
  });

  app.post("/api/providers/:id/test", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req) => {
    const user = requireUser(req);
    const { id } = req.params as { id: string };
    const { model } = z.object({ model: z.string().max(200).optional() }).parse(req.body ?? {});
    const cfg = await resolveConfig(id, user.id);
    if (cfg.id !== id) throw notFound("Provider not found.");
    const result = await testProvider(cfg, model);
    if (!cfg.system && result.ok)
      await getDb().update(schema.aiProviders).set({ supportsTools: result.supportsTools }).where(eq(schema.aiProviders.id, id));
    return result;
  });
}
