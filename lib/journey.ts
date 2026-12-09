import type { Journey, JourneyState, RtStop, RtTrip } from "./types";

const toMin = (s: number) => Math.max(0, Math.round(s / 60));

/** État du trajet de l'utilisateur (gare de montée → gare de descente). */
export function computeJourneyState(
  j: Journey,
  rt: RtTrip | undefined,
  now: number,
  thresholdMin: number,
): JourneyState {
  const base: JourneyState = {
    status: "no_data",
    departureDelayMin: 0,
    arrivalDelayMin: 0,
    delayMin: 0,
    skippedStops: [],
    plannedCancellation: false,
    updatedAt: now,
  };
  if (!rt) return base;
  if (rt.canceled) return { ...base, status: "cancelled" };

  const byStop = new Map<string, RtStop>(rt.stops.map((s) => [s.stopId, s]));
  const from = byStop.get(j.stops[j.fromIdx].stopId);
  const to = byStop.get(j.stops[j.toIdx].stopId);
  if (from?.skipped || to?.skipped) return { ...base, status: "cancelled" };

  // Propagation GTFS-RT : un arrêt sans info hérite du dernier retard connu en amont.
  let last = 0;
  let depDelay = 0;
  let arrDelay = 0;
  for (let i = 0; i <= j.toIdx; i++) {
    const u = byStop.get(j.stops[i].stopId);
    if (i === j.fromIdx) depDelay = u?.depDelay ?? u?.arrDelay ?? last;
    if (i === j.toIdx) arrDelay = u?.arrDelay ?? u?.depDelay ?? last;
    if (u && !u.skipped) last = u.depDelay ?? u.arrDelay ?? last;
  }

  const skippedStops = j.stops
    .slice(j.fromIdx + 1, j.toIdx)
    .filter((s) => byStop.get(s.stopId)?.skipped)
    .map((s) => s.name);

  const departureDelayMin = toMin(depDelay);
  const arrivalDelayMin = toMin(arrDelay);
  const delayMin = Math.max(departureDelayMin, arrivalDelayMin);
  const status = skippedStops.length
    ? "partially_cancelled"
    : delayMin >= thresholdMin
      ? "delayed"
      : "on_time";

  return { ...base, status, departureDelayMin, arrivalDelayMin, delayMin, skippedStops };
}
