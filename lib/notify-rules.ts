import { DELTA_MIN } from "./config";
import { formatHm, ymdToIso, ymdToShort } from "./time";
import type { Journey, JourneyState, NotifiedState, WebhookPayload } from "./types";

export function shouldNotify(
  prev: NotifiedState | null,
  curr: JourneyState,
  thresholdMin: number,
): boolean {
  if (curr.status === "no_data" || curr.status === "scheduled") return false;
  if (curr.status === "cancelled") return prev?.status !== "cancelled";
  if (prev?.status === "cancelled") return true; // rétablissement
  if (curr.status === "partially_cancelled") {
    if (prev?.status !== "partially_cancelled") return true;
    if (curr.skippedStops.some((s) => !prev.skippedStops.includes(s))) return true;
  }
  const pd = prev?.delayMin ?? 0;
  if (curr.delayMin >= thresholdMin && pd < thresholdMin) return true;
  if (Math.abs(curr.delayMin - pd) >= DELTA_MIN && (pd >= thresholdMin || curr.delayMin >= thresholdMin))
    return true;
  return false;
}

export function toNotified(s: JourneyState): NotifiedState {
  return { status: s.status, delayMin: s.delayMin, skippedStops: s.skippedStops };
}

function line(j: Journey, s: JourneyState | null, withDelays: boolean): string {
  const from = j.stops[j.fromIdx];
  const to = j.stops[j.toIdx];
  const d = (n: number) => (withDelays && n > 0 ? ` (+${n})` : "");
  const dep = from.dep ?? from.arr ?? 0;
  const arr = to.arr ?? to.dep ?? 0;
  return `${from.name} ${formatHm(dep)}${d(s?.departureDelayMin ?? 0)} → ${to.name} ${formatHm(arr)}${d(s?.arrivalDelayMin ?? 0)}`;
}

export function buildPayload(
  j: Journey,
  s: JourneyState,
  kind?: "rescheduled" | "restored",
): WebhookPayload {
  const t = `Train ${j.trainNumber}`;
  let title: string;
  let message: string;
  if (kind === "restored") {
    title = `${t} — rétabli`;
    message = `${line(j, null, false)} · ${ymdToShort(j.date)}`;
  } else if (kind === "rescheduled") {
    title = `${t} — horaires modifiés`;
    message = `${line(j, null, false)} · ${ymdToShort(j.date)}`;
  } else if (s.status === "cancelled") {
    title = `${t} — SUPPRIMÉ${s.plannedCancellation ? " (suppression prévue)" : ""}`;
    message = `${line(j, null, false)} · ${ymdToShort(j.date)}`;
  } else if (s.status === "partially_cancelled") {
    title = `${t} — arrêts supprimés`;
    message = `Non desservi : ${s.skippedStops.join(", ")} · ${line(j, s, true)}`;
  } else if (s.delayMin > 0 && s.status === "delayed") {
    title = `${t} — retard ${s.delayMin} min`;
    message = line(j, s, true);
  } else {
    title = `${t} — de nouveau à l'heure`;
    message = line(j, s, false);
  }
  return {
    title,
    message,
    train_number: j.trainNumber,
    date: ymdToIso(j.date),
    status: kind ?? s.status,
    delay_minutes: s.delayMin,
    departure_delay_minutes: s.departureDelayMin,
    arrival_delay_minutes: s.arrivalDelayMin,
    skipped_stops: s.skippedStops,
    from: j.stops[j.fromIdx].name,
    to: j.stops[j.toIdx].name,
  };
}

export function testPayload(): WebhookPayload {
  return {
    title: "Test suivi trains SNCF",
    message: "Le webhook fonctionne.",
    train_number: "",
    date: "",
    status: "test",
    delay_minutes: 0,
    departure_delay_minutes: 0,
    arrival_delay_minutes: 0,
    skipped_stops: [],
    from: "",
    to: "",
  };
}
