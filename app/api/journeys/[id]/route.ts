import { getDb } from "@/lib/db";
import { removeJourney } from "@/lib/journeys-repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const ok = removeJourney(getDb(), Number(id));
  return ok ? new Response(null, { status: 204 }) : Response.json({ error: "Introuvable" }, { status: 404 });
}
