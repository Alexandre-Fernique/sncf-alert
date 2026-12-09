import { config } from "@/lib/config";
import { testPayload } from "@/lib/notify-rules";
import { sendWebhook } from "@/lib/webhook";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST() {
  const ok = await sendWebhook(config.haWebhookUrl, testPayload());
  return Response.json({ ok });
}
