import path from "node:path";
import crypto from "node:crypto";
import dotenv from "dotenv";

const root = path.resolve(process.cwd(), process.cwd().endsWith("server") ? ".." : ".");
// One .env at the project root, whether started from the root or from server/.
dotenv.config({ path: path.join(root, ".env"), quiet: true });

/** An env var, treating "" (e.g. copied from .env.example) as unset. */
function str(name: string, fallback = ""): string {
  const v = process.env[name]?.trim();
  return v ? v : fallback;
}
function num(name: string, fallback: number): number {
  const n = Number(str(name));
  return str(name) && Number.isFinite(n) && n > 0 ? n : fallback;
}

function dataDir(): string {
  return path.resolve(root, str("DATA_DIR", "data"));
}

export const env = {
  port: num("PORT", 3001),
  host: str("HOST", "0.0.0.0"),
  production: process.env.NODE_ENV === "production",
  dataDir: dataDir(),
  databaseUrl: str("DATABASE_URL", `file:${path.join(dataDir(), "dungeon.db")}`),
  databaseAuthToken: str("DATABASE_AUTH_TOKEN") || undefined,
  /** Used to encrypt stored API keys. Must be stable across restarts. */
  appSecret: str("APP_SECRET"),
  /** If set, new accounts must provide this code to register. */
  registrationCode: str("REGISTRATION_CODE"),
  /** Built client served by the server in production. */
  clientDist: path.resolve(root, "client/dist"),
  /** Auto-pause a live session after everyone has been gone this long. */
  autoPauseMs: num("AUTO_PAUSE_MS", 5 * 60_000),
  rollTimeoutMs: num("ROLL_TIMEOUT_MS", 30_000),
  actionWindowMs: num("ACTION_WINDOW_MS", 120_000),
  secureCookies: process.env.SECURE_COOKIES === "true",
};

if (!env.appSecret) {
  if (env.production) {
    throw new Error("APP_SECRET must be set in production (any long random string). It encrypts stored API keys.");
  }
  // Dev convenience: derive a stable per-machine secret so restarts keep working.
  env.appSecret = crypto.createHash("sha256").update(`dungeon-man-dev:${env.dataDir}`).digest("hex");
}
