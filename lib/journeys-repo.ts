import type { DatabaseSync } from "node:sqlite";
import { parisDate } from "./time";
import type { Journey, JourneyState, JourneyView, NotifiedState, PlannedStop } from "./types";

type Row = {
  id: number;
  train_number: string;
  date: string;
  trip_id: string;
  from_idx: number;
  to_idx: number;
  stops_json: string;
  created_at: number;
  state_json: string | null;
  notified_json: string | null;
};

function toView(r: Row): JourneyView {
  return {
    id: r.id,
    trainNumber: r.train_number,
    date: r.date,
    tripId: r.trip_id,
    fromIdx: r.from_idx,
    toIdx: r.to_idx,
    stops: JSON.parse(r.stops_json),
    createdAt: r.created_at,
    state: r.state_json ? JSON.parse(r.state_json) : null,
  };
}

export function addJourney(db: DatabaseSync, j: Omit<Journey, "id" | "createdAt">): Journey {
  const createdAt = Math.floor(Date.now() / 1000);
  const res = db
    .prepare(
      `INSERT INTO journeys(train_number, date, trip_id, from_idx, to_idx, stops_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(j.trainNumber, j.date, j.tripId, j.fromIdx, j.toIdx, JSON.stringify(j.stops), createdAt);
  return { ...j, id: Number(res.lastInsertRowid), createdAt };
}

export function listJourneys(db: DatabaseSync): JourneyView[] {
  const rows = db.prepare("SELECT * FROM journeys").all() as Row[];
  return rows
    .map(toView)
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        (a.stops[a.fromIdx].dep ?? 0) - (b.stops[b.fromIdx].dep ?? 0),
    );
}

export function getJourney(db: DatabaseSync, id: number): JourneyView | null {
  const r = db.prepare("SELECT * FROM journeys WHERE id = ?").get(id) as Row | undefined;
  return r ? toView(r) : null;
}

export function removeJourney(db: DatabaseSync, id: number): boolean {
  return Number(db.prepare("DELETE FROM journeys WHERE id = ?").run(id).changes) > 0;
}

export function saveState(db: DatabaseSync, id: number, s: JourneyState): void {
  db.prepare("UPDATE journeys SET state_json = ? WHERE id = ?").run(JSON.stringify(s), id);
}

export function getNotified(db: DatabaseSync, id: number): NotifiedState | null {
  const r = db.prepare("SELECT notified_json FROM journeys WHERE id = ?").get(id) as
    | { notified_json: string | null }
    | undefined;
  return r?.notified_json ? JSON.parse(r.notified_json) : null;
}

export function saveNotified(db: DatabaseSync, id: number, n: NotifiedState | null): void {
  db.prepare("UPDATE journeys SET notified_json = ? WHERE id = ?").run(n ? JSON.stringify(n) : null, id);
}

export function updateStops(
  db: DatabaseSync,
  id: number,
  tripId: string,
  stops: PlannedStop[],
  fromIdx: number,
  toIdx: number,
): void {
  db.prepare(
    "UPDATE journeys SET trip_id = ?, stops_json = ?, from_idx = ?, to_idx = ? WHERE id = ?",
  ).run(tripId, JSON.stringify(stops), fromIdx, toIdx, id);
}

/** Supprime les trajets dont la date est passée de plus de 7 jours. */
export function purgeOld(db: DatabaseSync, now: number): number {
  const limit = parisDate(now - 7 * 86400);
  return Number(db.prepare("DELETE FROM journeys WHERE date < ?").run(limit).changes);
}
