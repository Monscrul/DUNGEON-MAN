import fs from "node:fs";
import Fastify, { type FastifyInstance } from "fastify";
import cookie from "@fastify/cookie";
import rateLimit from "@fastify/rate-limit";
import fastifyStatic from "@fastify/static";
import { ZodError, z } from "zod";
import { registerAuth } from "./auth/auth.js";
import { env } from "./env.js";
import { HttpError } from "./lib/util.js";
import { RealtimeHub } from "./realtime/hub.js";
import { campaignRoutes } from "./routes/campaigns.js";
import { characterRoutes } from "./routes/characters.js";
import { providerRoutes } from "./routes/providers.js";
import { sessionRoutes } from "./routes/sessions.js";
import { BESTIARY, CLASSES, ANCESTRIES, PERKS, ITEM_CATALOG, STORY_ARCHETYPES, GENRES } from "@dm/shared";

declare module "fastify" {
  interface FastifyInstance {
    io: RealtimeHub | null;
  }
}

export async function buildApp(opts: { logger?: boolean; serveClient?: boolean } = {}): Promise<FastifyInstance> {
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 4 * 1024 * 1024, trustProxy: true });
  app.decorate("io", null);
  await app.register(cookie);
  await app.register(rateLimit, { global: false });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof ZodError) return reply.status(400).send({ error: "Some of that input isn't valid.", details: z.prettifyError(err).split("\n").filter(Boolean) });
    if (err instanceof HttpError) return reply.status(err.status).send({ error: err.message, details: err.details });
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status < 500) return reply.status(status).send({ error: (err as Error).message });
    app.log.error(err);
    console.error(err);
    return reply.status(500).send({ error: "Something went wrong on the server." });
  });

  await registerAuth(app);
  await app.register(characterRoutes);
  await app.register(campaignRoutes);
  await app.register(sessionRoutes);
  await app.register(providerRoutes);

  app.get("/api/health", async () => ({ ok: true }));
  app.get("/api/rules", async () => ({ classes: CLASSES, ancestries: ANCESTRIES, perks: PERKS, items: ITEM_CATALOG, bestiary: BESTIARY, archetypes: STORY_ARCHETYPES, genres: GENRES }));

  if (opts.serveClient && fs.existsSync(env.clientDist)) {
    await app.register(fastifyStatic, { root: env.clientDist, wildcard: false });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith("/api/") || req.url.startsWith("/socket.io")) return reply.status(404).send({ error: "Not found." });
      return reply.sendFile("index.html");
    });
  }
  return app;
}

export function attachRealtime(app: FastifyInstance): RealtimeHub {
  const hub = new RealtimeHub(app.server, env.rollTimeoutMs);
  app.io = hub;
  return hub;
}
