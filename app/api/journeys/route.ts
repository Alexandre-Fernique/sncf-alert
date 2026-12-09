import { config } from "@/lib/config";
import { getDb } from "@/lib/db";
import { findTrips } from "@/lib/gtfs-static";
import { addJourney, listJourneys } from "@/lib/journeys-repo";
import { getMonitor } from "@/lib/monitor";
import { isoToYmd, nowS, parisDate } from "@/lib/time";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json({
    journeys: listJourneys(getDb()),
    webhookConfigured: Boolean(config.haWebhookUrl),
  });
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as {
    tripId?: string;
    trainNumber?: string;
    date?: string;
    fromStopId?: string;
    toStopId?: string;
  } | null;
  if (!body?.tripId || !body.trainNumber || !body.date || !body.fromStopId || !body.toStopId)
    return Response.json({ error: "Champs manquants" }, { status: 400 });

  const date = isoToYmd(body.date);
  if (date < parisDate(nowS())) return Response.json({ error: "Cette date est passée" }, { status: 400 });

  const db = getDb();
  const trip = findTrips(db, body.trainNumber, date).find((c) => c.tripId === body.tripId);
  if (!trip) return Response.json({ error: "Train introuvable à cette date" }, { status: 404 });

  const fromIdx = trip.stops.findIndex((s) => s.stopId === body.fromStopId);
  const toIdx = trip.stops.findIndex((s) => s.stopId === body.toStopId);
  if (fromIdx < 0 || toIdx <= fromIdx)
    return Response.json({ error: "La gare de descente doit être après la gare de montée" }, { status: 400 });

  const journey = addJourney(db, {
    trainNumber: trip.trainNumber,
    date,
    tripId: trip.tripId,
    fromIdx,
    toIdx,
    stops: trip.stops,
  });
  getMonitor().kick();
  return Response.json(journey, { status: 201 });
}
