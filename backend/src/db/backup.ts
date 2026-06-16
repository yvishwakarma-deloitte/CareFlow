import fs from "node:fs";
import path from "node:path";
import { config } from "../config.ts";

const backupPath = () => config.dbPath.replace(/\.db$/, ".backup.db");

export function createBackup(): { path: string; ts: string; sizeBytes: number } {
  const src = config.dbPath;
  const dest = backupPath();

  if (!fs.existsSync(src)) {
    throw new Error(`Database file not found: ${src}`);
  }

  fs.copyFileSync(src, dest);

  const stat = fs.statSync(dest);
  const ts = new Date().toISOString();
  console.log(`[${ts}] [BACKUP] Created backup: ${dest} (${stat.size} bytes)`);

  return { path: dest, ts, sizeBytes: stat.size };
}

export function hasBackup(): { exists: boolean; ts: string | null; sizeBytes: number | null } {
  const dest = backupPath();
  if (!fs.existsSync(dest)) {
    return { exists: false, ts: null, sizeBytes: null };
  }
  const stat = fs.statSync(dest);
  return {
    exists: true,
    ts: stat.mtime.toISOString(),
    sizeBytes: stat.size,
  };
}

export function restoreFromBackup(): { restored: boolean; ts: string } {
  const dest = backupPath();
  const src = config.dbPath;

  if (!fs.existsSync(dest)) {
    throw new Error("No backup file found to restore from");
  }

  fs.copyFileSync(dest, src);
  const ts = new Date().toISOString();
  console.log(`[${ts}] [BACKUP] Restored database from backup: ${dest}`);

  return { restored: true, ts };
}

export function removeBackup(): boolean {
  const dest = backupPath();
  if (fs.existsSync(dest)) {
    fs.unlinkSync(dest);
    console.log(`[${new Date().toISOString()}] [BACKUP] Removed backup file: ${dest}`);
    return true;
  }
  return false;
}
