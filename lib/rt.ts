import GtfsRealtimeBindings from "gtfs-realtime-bindings";
import type { RtTrip } from "./types";

const { transit_realtime } = GtfsRealtimeBindings;
const TRIP_CANCELED = transit_realtime.TripDescriptor.ScheduleRelationship.CANCELED;
const STOP_SKIPPED = transit_realtime.TripUpdate.StopTimeUpdate.ScheduleRelationship.SKIPPED;

function delay(ev: { delay?: number | null } | null | undefined): number | null {
  return ev && typeof ev.delay === "number" ? ev.delay : null;
}

export function decodeFeed(buf: Uint8Array): RtTrip[] {
  const feed = transit_realtime.FeedMessage.decode(buf);
  const out: RtTrip[] = [];
  for (const e of feed.entity) {
    const tu = e.tripUpdate;
    if (!tu?.trip?.tripId) continue;
    out.push({
      tripId: tu.trip.tripId,
      startDate: tu.trip.startDate ?? "",
      canceled: tu.trip.scheduleRelationship === TRIP_CANCELED,
      stops: (tu.stopTimeUpdate ?? []).map((s) => ({
        stopId: s.stopId ?? "",
        arrDelay: delay(s.arrival),
        depDelay: delay(s.departure),
        skipped: s.scheduleRelationship === STOP_SKIPPED,
      })),
    });
  }
  return out;
}

export async function fetchFeed(url: string, fetchImpl: typeof fetch = fetch): Promise<RtTrip[]> {
  const res = await fetchImpl(url, {
    headers: { "Accept-Encoding": "gzip" },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`Flux temps réel : HTTP ${res.status}`);
  return decodeFeed(new Uint8Array(await res.arrayBuffer()));
}

export function trainNumberFromTripId(tripId: string): string | null {
  return tripId.match(/^OCESN(\d+)/)?.[1] ?? null;
}

export function matchTrip(
  trips: RtTrip[],
  j: { tripId: string; trainNumber: string; date: string },
): RtTrip | undefined {
  return (
    trips.find((t) => t.tripId === j.tripId && (!t.startDate || t.startDate === j.date)) ??
    trips.find((t) => t.startDate === j.date && trainNumberFromTripId(t.tripId) === j.trainNumber)
  );
}
