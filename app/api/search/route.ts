import { getDb } from "@/lib/db";
import { findTrips, staticImportedAt } from "@/lib/gtfs-static";
import { isoToYmd } from "@/lib/time";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const number = url.searchParams.get("number")?.trim() ?? "";
  const date = url.searchParams.get("date") ?? "";
  if (!/^\d{1,6}$/.test(number) || !/^\d{4}-\d{2}-\d{2}$/.test(date))
    return Response.json({ error: "Numéro de train ou date invalide" }, { status: 400 });

  const db = getDb();
  if (staticImportedAt(db) === null)
    return Response.json({ error: "Plan de transport en cours de chargement, réessaie dans une minute" }, { status: 503 });

  const candidates = findTrips(db, number, isoToYmd(date));
  if (candidates.length === 0)
    return Response.json(
      { error: `Aucun train ${number} le ${date.split("-").reverse().join("/")}` },
      { status: 404 },
    );
  return Response.json({ candidates });
}
