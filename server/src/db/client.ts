import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createClient, type Client } from "@libsql/client";
import { drizzle, type LibSQLDatabase } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import * as schema from "./schema.js";
import { env } from "../env.js";

export type DB = LibSQLDatabase<typeof schema>;

let client: Client | null = null;
let db: DB | null = null;

function migrationsFolder(): string {
  // Works from src (tsx) and from dist (bundled): look for ../drizzle or ./drizzle near this file.
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [path.resolve(here, "../../drizzle"), path.resolve(here, "../drizzle"), path.resolve(process.cwd(), "drizzle"), path.resolve(process.cwd(), "server/drizzle")];
  const found = candidates.find((p) => fs.existsSync(path.join(p, "meta", "_journal.json")));
  if (!found) throw new Error(`Could not find database migrations (looked in ${candidates.join(", ")})`);
  return found;
}

export async function openDb(url = env.databaseUrl): Promise<DB> {
  if (url.startsWith("file:")) {
    const file = url.slice("file:".length);
    if (file !== ":memory:") fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  }
  client = createClient({ url, authToken: env.databaseAuthToken });
  if (url.startsWith("file:")) {
    // Durability + concurrency for a local file database.
    await client.execute("PRAGMA journal_mode = WAL");
    await client.execute("PRAGMA busy_timeout = 5000");
  }
  db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: migrationsFolder() });
  return db;
}

export function getDb(): DB {
  if (!db) throw new Error("Database not opened");
  return db;
}

export function closeDb(): void {
  client?.close();
  client = null;
  db = null;
}

export { schema };
