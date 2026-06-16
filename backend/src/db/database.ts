import { DatabaseSync } from "node:sqlite";
import { config } from "../config.ts";
import { SCHEMA } from "./schema.ts";

/**
 * Uses Node's built-in SQLite (node:sqlite) so there is zero native-module
 * compilation. The database file is persistent on disk, which is the heart of
 * the "consistent, persistent store" capability.
 */
export let db = new DatabaseSync(config.dbPath);

db.exec("PRAGMA journal_mode = WAL;");
db.exec("PRAGMA foreign_keys = ON;");
db.exec(SCHEMA);

export function nowIso(): string {
  return new Date().toISOString();
}

/**
 * Close the current connection and re-open a fresh one pointing at the same
 * file. Required after restoring from a backup since the old connection may
 * hold stale WAL/SHM references.
 */
export function reconnect(): void {
  try {
    db.close();
  } catch {
    // already closed or corrupted — safe to ignore
  }
  db = new DatabaseSync(config.dbPath);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(SCHEMA);
  console.log(`[${nowIso()}] [DB] Reconnected to ${config.dbPath}`);
}
