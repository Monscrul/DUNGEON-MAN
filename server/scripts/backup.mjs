#!/usr/bin/env node
/**
 * Make a timestamped backup of a local install:
 *   data/backups/<timestamp>/dungeon.db   (a consistent copy, safe while the server runs)
 *   data/backups/<timestamp>/campaigns/   (the STORY.md / JOURNAL.md / session files)
 *
 * Usage: npm run backup            (from the project root)
 * Cloud installs that use Turso should use Turso's own backups or the in-app campaign export.
 */
import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
import { createClient } from "@libsql/client";

const root = path.resolve(process.cwd(), process.cwd().endsWith("server") ? ".." : ".");
dotenv.config({ path: path.join(root, ".env"), quiet: true });
const dataDir = path.resolve(root, process.env.DATA_DIR || "data");
const url = process.env.DATABASE_URL || `file:${path.join(dataDir, "dungeon.db")}`;

if (!url.startsWith("file:")) {
  console.error(`DATABASE_URL points to a remote database (${url.split("?")[0]}).`);
  console.error("Back that up with your provider's tools, or export campaigns from the app.");
  process.exit(1);
}
const dbFile = path.resolve(url.slice("file:".length));
if (!fs.existsSync(dbFile)) {
  console.error(`No database found at ${dbFile}. Start the server once to create it.`);
  process.exit(1);
}

const stamp = new Date().toISOString().replace(/[:.]/g, "-").replace("T", "_").slice(0, 19);
const outDir = path.join(dataDir, "backups", stamp);
fs.mkdirSync(outDir, { recursive: true });

// VACUUM INTO writes a clean, consistent snapshot even while the server has the DB open (WAL mode).
const target = path.join(outDir, "dungeon.db");
const client = createClient({ url });
await client.execute({ sql: "VACUUM INTO ?", args: [target] });
client.close();

const campaigns = path.join(dataDir, "campaigns");
if (fs.existsSync(campaigns)) fs.cpSync(campaigns, path.join(outDir, "campaigns"), { recursive: true });

const size = (fs.statSync(target).size / 1024).toFixed(0);
console.log(`Backup written to ${outDir} (database ${size} KB).`);
console.log(`To restore: stop the server, then copy ${path.join(outDir, "dungeon.db")} over ${dbFile}.`);
