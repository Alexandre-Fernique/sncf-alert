import type { WebhookPayload } from "./types";

/** POST vers Webhook. Ne lève jamais : renvoie true seulement sur 2xx. */
export async function sendWebhook(
  url: string | undefined,
  p: WebhookPayload,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  if (!url) {
    console.warn("[webhook] WEBHOOK_URL non configurée :", p.title);
    return false;
  }
  try {
    const res = await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(p),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      console.error(`[webhook] HTTP ${res.status} pour « ${p.title} »`);
      return false;
    }
    console.log(`[webhook] envoyé : ${p.title} — ${p.message}`);
    return true;
  } catch (e) {
    console.error(`[webhook] échec pour « ${p.title} » :`, e);
    return false;
  }
}
