import crypto from "node:crypto";
import { hash, verify } from "@node-rs/argon2";
import { and, eq, gt, lt } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { getDb, schema } from "../db/client.js";
import { env } from "../env.js";
import { HttpError, badRequest, conflict, newId } from "../lib/util.js";

export const COOKIE = "dm_session";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface AuthUser {
  id: string;
  username: string;
  displayName: string;
}

declare module "fastify" {
  interface FastifyRequest {
    user: AuthUser | null;
  }
}

const tokenHash = (token: string) => crypto.createHash("sha256").update(token).digest("hex");

export async function createAuthSession(userId: string): Promise<string> {
  const token = crypto.randomBytes(32).toString("base64url");
  await getDb().insert(schema.authSessions).values({ id: tokenHash(token), userId, expiresAt: Date.now() + SESSION_TTL_MS });
  return token;
}

export async function userFromToken(token: string | undefined): Promise<AuthUser | null> {
  if (!token) return null;
  const db = getDb();
  const rows = await db
    .select({ id: schema.users.id, username: schema.users.username, displayName: schema.users.displayName })
    .from(schema.authSessions)
    .innerJoin(schema.users, eq(schema.users.id, schema.authSessions.userId))
    .where(and(eq(schema.authSessions.id, tokenHash(token)), gt(schema.authSessions.expiresAt, Date.now())))
    .limit(1);
  return rows[0] ?? null;
}

export function readCookieToken(cookieHeader: string | undefined): string | undefined {
  if (!cookieHeader) return undefined;
  for (const part of cookieHeader.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === COOKIE) return decodeURIComponent(v.join("="));
  }
  return undefined;
}

export function requireUser(req: FastifyRequest): AuthUser {
  if (!req.user) throw new HttpError(401, "Please log in.");
  return req.user;
}

function setCookie(reply: FastifyReply, token: string) {
  reply.setCookie(COOKIE, token, {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: env.secureCookies,
    maxAge: SESSION_TTL_MS / 1000,
  });
}

const Credentials = z.object({
  username: z
    .string()
    .trim()
    .min(3, "Username must be at least 3 characters")
    .max(24)
    .regex(/^[a-zA-Z0-9_.-]+$/, "Username can only use letters, numbers, and _ . -"),
  password: z.string().min(8, "Password must be at least 8 characters").max(200),
});

export async function registerAuth(app: FastifyInstance) {
  app.decorateRequest("user", null);
  app.addHook("onRequest", async (req) => {
    req.user = await userFromToken(req.cookies?.[COOKIE]);
  });

  app.post("/api/auth/register", { config: { rateLimit: { max: 10, timeWindow: "10 minutes" } } }, async (req, reply) => {
    const body = Credentials.extend({
      displayName: z.string().trim().max(40).optional(),
      registrationCode: z.string().optional(),
    }).parse(req.body);
    if (env.registrationCode && body.registrationCode !== env.registrationCode)
      throw badRequest("That registration code isn't right. Ask whoever runs this server for it.");
    const db = getDb();
    const username = body.username.toLowerCase();
    const existing = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.username, username)).limit(1);
    if (existing.length) throw conflict("That username is taken.");
    const id = newId("u_");
    await db.insert(schema.users).values({
      id,
      username,
      displayName: body.displayName || body.username,
      passwordHash: await hash(body.password),
    });
    setCookie(reply, await createAuthSession(id));
    return { user: { id, username, displayName: body.displayName || body.username } };
  });

  app.post("/api/auth/login", { config: { rateLimit: { max: 20, timeWindow: "10 minutes" } } }, async (req, reply) => {
    const body = z.object({ username: z.string(), password: z.string() }).parse(req.body);
    const db = getDb();
    const [u] = await db.select().from(schema.users).where(eq(schema.users.username, body.username.trim().toLowerCase())).limit(1);
    if (!u || !(await verify(u.passwordHash, body.password))) throw new HttpError(401, "Wrong username or password.");
    await db.delete(schema.authSessions).where(and(eq(schema.authSessions.userId, u.id), lt(schema.authSessions.expiresAt, Date.now())));
    setCookie(reply, await createAuthSession(u.id));
    return { user: { id: u.id, username: u.username, displayName: u.displayName } };
  });

  app.post("/api/auth/logout", async (req, reply) => {
    const token = req.cookies?.[COOKIE];
    if (token) await getDb().delete(schema.authSessions).where(eq(schema.authSessions.id, tokenHash(token)));
    reply.clearCookie(COOKIE, { path: "/" });
    return { ok: true };
  });

  app.get("/api/auth/me", async (req) => ({
    user: req.user,
    registrationCodeRequired: Boolean(env.registrationCode),
  }));
}
