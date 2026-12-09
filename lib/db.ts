import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { config } from "./config";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS trips(trip_id TEXT PRIMARY KEY, number TEXT, service_id TEXT);
CREATE INDEX IF NOT EXISTS trips_number ON trips(number);
CREATE TABLE IF NOT EXISTS calendar_dates(service_id TEXT, date TEXT, PRIMARY KEY(service_id, date));
CREATE TABLE IF NOT EXISTS stops(stop_id TEXT PRIMARY KEY, name TEXT);
CREATE TABLE IF NOT EXISTS stop_times(trip_id TEXT, seq INTEGER, stop_id TEXT, arr TEXT, dep TEXT);
CREATE INDEX IF NOT EXISTS stop_times_trip ON stop_times(trip_id);
CREATE TABLE IF NOT EXISTS journeys(
  id INTEGER PRIMARY KEY AUTOINCREMENT, train_number TEXT, date TEXT, trip_id TEXT,
  from_idx INTEGER, to_idx INTEGER, stops_json TEXT, created_at INTEGER,
  state_json TEXT, notified_json TEXT);
`;

export function openDb(file: string): DatabaseSync {
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;");
  db.exec(SCHEMA);
  return db;
}

const g = globalThis as unknown as { __sncfDb?: DatabaseSync };

export function getDb(): DatabaseSync {
  if (!g.__sncfDb) {
    fs.mkdirSync(config.dataDir, { recursive: true });
    g.__sncfDb = openDb(path.join(config.dataDir, "app.db"));
  }
  return g.__sncfDb;
}

export function getMeta(db: DatabaseSync, key: string): string | null {
  const row = db.prepare("SELECT value FROM meta WHERE key = ?").get(key) as
    | { value: string }
    | undefined;
  return row?.value ?? null;
}

export function setMeta(db: DatabaseSync, key: string, value: string): void {
  db.prepare("INSERT OR REPLACE INTO meta(key, value) VALUES (?, ?)").run(key, value);
}
