import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { DatabaseSync } from "node:sqlite";
import { parse } from "csv-parse";
import yauzl from "yauzl";
import { getMeta, setMeta } from "./db";
import { gtfsTimeToEpoch } from "./time";
import type { PlannedStop, TripCandidate } from "./types";

type OpenEntry = (name: string) => Promise<NodeJS.ReadableStream>;

async function* rows(stream: NodeJS.ReadableStream): AsyncGenerator<Record<string, string>> {
  const parser = (stream as Readable).pipe(
    parse({ columns: true, bom: true, skip_empty_lines: true, relax_column_count: true }),
  );
  for await (const r of parser) yield r as Record<string, string>;
}

/** Charge un lot de lignes dans une transaction (évite une transaction géante en mémoire). */
async function bulkInsert(
  db: DatabaseSync,
  sql: string,
  source: AsyncGenerator<Record<string, string>>,
  map: (r: Record<string, string>) => (string | number | null)[] | null,
): Promise<number> {
  const stmt = db.prepare(sql);
  let n = 0;
  db.exec("BEGIN");
  try {
    for await (const r of source) {
      const vals = map(r);
      if (!vals) continue;
      stmt.run(...vals);
      if (++n % 50000 === 0) {
        db.exec("COMMIT");
        db.exec("BEGIN");
      }
    }
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  return n;
}

/**
 * Construit les tables *_new. À appeler sur une connexion dédiée : l'import est asynchrone
 * et ses transactions ne doivent pas englober les écritures de l'appli.
 */
export async function buildNewTables(db: DatabaseSync, openEntry: OpenEntry): Promise<{ trips: number; stopTimes: number }> {
  db.exec(`
    DROP TABLE IF EXISTS trips_new; DROP TABLE IF EXISTS calendar_dates_new;
    DROP TABLE IF EXISTS stops_new; DROP TABLE IF EXISTS stop_times_new;
    CREATE TABLE trips_new(trip_id TEXT PRIMARY KEY, number TEXT, service_id TEXT);
    CREATE TABLE calendar_dates_new(service_id TEXT, date TEXT, PRIMARY KEY(service_id, date));
    CREATE TABLE stops_new(stop_id TEXT PRIMARY KEY, name TEXT);
    CREATE TABLE stop_times_new(trip_id TEXT, seq INTEGER, stop_id TEXT, arr TEXT, dep TEXT);
  `);

  const t = await bulkInsert(
    db,
    "INSERT OR REPLACE INTO trips_new VALUES (?, ?, ?)",
    rows(await openEntry("trips.txt")),
    (r) => [r.trip_id, (r.trip_headsign ?? "").trim(), r.service_id],
  );
  await bulkInsert(
    db,
    "INSERT OR IGNORE INTO calendar_dates_new VALUES (?, ?)",
    rows(await openEntry("calendar_dates.txt")),
    (r) => (r.exception_type === "1" ? [r.service_id, r.date] : null),
  );
  await bulkInsert(
    db,
    "INSERT OR REPLACE INTO stops_new VALUES (?, ?)",
    rows(await openEntry("stops.txt")),
    (r) => [r.stop_id, r.stop_name],
  );
  const st = await bulkInsert(
    db,
    "INSERT INTO stop_times_new VALUES (?, ?, ?, ?, ?)",
    rows(await openEntry("stop_times.txt")),
    (r) => [r.trip_id, Number(r.stop_sequence), r.stop_id, r.arrival_time || null, r.departure_time || null],
  );

  if (t === 0 || st === 0) throw new Error("GTFS vide");
  return { trips: t, stopTimes: st };
}

/** Remplace les tables GTFS par les *_new, en une transaction synchrone. */
export function swapTables(db: DatabaseSync): void {
  db.exec("BEGIN");
  try {
    db.exec(`
    DROP TABLE trips; DROP TABLE calendar_dates; DROP TABLE stops; DROP TABLE stop_times;
    ALTER TABLE trips_new RENAME TO trips;
    ALTER TABLE calendar_dates_new RENAME TO calendar_dates;
    ALTER TABLE stops_new RENAME TO stops;
    ALTER TABLE stop_times_new RENAME TO stop_times;
    CREATE INDEX trips_number ON trips(number);
    CREATE INDEX stop_times_trip ON stop_times(trip_id);
    `);
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  setMeta(db, "static_imported_at", String(Math.floor(Date.now() / 1000)));
}

function openZip(file: string): Promise<yauzl.ZipFile> {
  return new Promise((resolve, reject) =>
    yauzl.open(file, { lazyEntries: true, autoClose: false }, (err, zip) =>
      err ? reject(err) : resolve(zip!),
    ),
  );
}

async function zipEntryOpener(file: string): Promise<{ open: OpenEntry; close: () => void }> {
  const zip = await openZip(file);
  const entries = new Map<string, yauzl.Entry>();
  await new Promise<void>((resolve, reject) => {
    zip.on("entry", (e: yauzl.Entry) => {
      entries.set(path.basename(e.fileName), e);
      zip.readEntry();
    });
    zip.on("end", resolve);
    zip.on("error", reject);
    zip.readEntry();
  });
  const open: OpenEntry = (name) =>
    new Promise((resolve, reject) => {
      const e = entries.get(name);
      if (!e) return reject(new Error(`${name} absent du zip`));
      zip.openReadStream(e, (err, s) => (err ? reject(err) : resolve(s!)));
    });
  return { open, close: () => zip.close() };
}

/** Télécharge et importe le GTFS statique. Garde l'ancienne base en cas d'échec. */
export async function refreshStaticGtfs(db: DatabaseSync, url: string, dataDir: string): Promise<boolean> {
  const file = path.join(dataDir, "gtfs.zip");
  try {
    console.log("[gtfs] téléchargement du plan de transport…");
    const res = await fetch(url, { signal: AbortSignal.timeout(120_000) });
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    fs.mkdirSync(dataDir, { recursive: true });
    await pipeline(Readable.fromWeb(res.body as never), fs.createWriteStream(file));
    const { open, close } = await zipEntryOpener(file);
    const importDb = new DatabaseSync(path.join(dataDir, "app.db"));
    importDb.exec("PRAGMA busy_timeout = 10000");
    try {
      const n = await buildNewTables(importDb, open);
      swapTables(db);
      console.log(`[gtfs] import terminé : ${n.trips} trips, ${n.stopTimes} stop_times`);
    } finally {
      importDb.close();
      close();
    }
    return true;
  } catch (e) {
    console.error("[gtfs] échec du rafraîchissement :", e);
    return false;
  }
}

export function staticImportedAt(db: DatabaseSync): number | null {
  const v = getMeta(db, "static_imported_at");
  return v ? Number(v) : null;
}

export function findTrips(db: DatabaseSync, number: string, date: string): TripCandidate[] {
  const trips = db
    .prepare(
      `SELECT t.trip_id FROM trips t
       JOIN calendar_dates c ON c.service_id = t.service_id AND c.date = ?
       WHERE t.number = ?`,
    )
    .all(date, number) as { trip_id: string }[];

  const stopsStmt = db.prepare(
    `SELECT st.stop_id, st.seq, st.arr, st.dep, COALESCE(s.name, st.stop_id) AS name
     FROM stop_times st LEFT JOIN stops s ON s.stop_id = st.stop_id
     WHERE st.trip_id = ? ORDER BY st.seq`,
  );

  const candidates = trips.map(({ trip_id }) => {
    const rows = stopsStmt.all(trip_id) as {
      stop_id: string;
      seq: number;
      arr: string | null;
      dep: string | null;
      name: string;
    }[];
    const stops: PlannedStop[] = rows.map((r) => ({
      stopId: r.stop_id,
      name: r.name,
      seq: r.seq,
      arr: r.arr ? gtfsTimeToEpoch(date, r.arr) : null,
      dep: r.dep ? gtfsTimeToEpoch(date, r.dep) : null,
    }));
    return { tripId: trip_id, trainNumber: number, date, stops };
  });
  return candidates
    .filter((c) => c.stops.length >= 2)
    .sort((a, b) => (a.stops[0].dep ?? 0) - (b.stops[0].dep ?? 0));
}
