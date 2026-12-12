import crypto from "node:crypto";
import type { DieRoller } from "@dm/shared";

export function newId(prefix = ""): string {
  return prefix + crypto.randomBytes(12).toString("base64url");
}

/** Cryptographically secure die roll in [1, sides]. */
export const cryptoDie: DieRoller = (sides) => crypto.randomInt(1, sides + 1);
export const cryptoRandomInt = (n: number) => crypto.randomInt(0, n);

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export const badRequest = (msg: string, details?: unknown) => new HttpError(400, msg, details);
export const forbidden = (msg = "You don't have access to that.") => new HttpError(403, msg);
export const notFound = (msg = "Not found.") => new HttpError(404, msg);
export const conflict = (msg: string) => new HttpError(409, msg);

export function slugify(s: string): string {
  return (
    s
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^\w\s-]/g, "")
      .trim()
      .replace(/[\s_]+/g, "-")
      .replace(/-+/g, "-")
      .slice(0, 50) || "campaign"
  );
}

/** Serializes async work per key (one GM turn / state change at a time per session). */
export class KeyedMutex {
  private tails = new Map<string, Promise<unknown>>();
  run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.tails.get(key) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(fn);
    this.tails.set(key, next);
    next.finally(() => {
      if (this.tails.get(key) === next) this.tails.delete(key);
    }).catch(() => undefined);
    return next;
  }
}

// --- API-key encryption (AES-256-GCM) --------------------------------------

function keyFrom(secret: string): Buffer {
  return crypto.createHash("sha256").update(`dm-key:${secret}`).digest();
}

export function encryptSecret(plain: string, secret: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", keyFrom(secret), iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString("base64")}:${tag.toString("base64")}:${enc.toString("base64")}`;
}

export function decryptSecret(blob: string, secret: string): string {
  const [v, iv, tag, enc] = blob.split(":");
  if (v !== "v1" || !iv || !tag || !enc) throw new Error("Unrecognized encrypted secret");
  const decipher = crypto.createDecipheriv("aes-256-gcm", keyFrom(secret), Buffer.from(iv, "base64"));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(enc, "base64")), decipher.final()]).toString("utf8");
}
