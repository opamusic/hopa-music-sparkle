import { LeadSite } from "./sites";

const MAKE_WEBHOOK_TIMEOUT_MS = 10_000;
const MAX_LOGGED_ERROR_BODY_CHARS = 500;

const SECRET_NAME_BY_SITE: Record<LeadSite, string> = {
  [LeadSite.Opa]: "MAKE_LEAD_WEBHOOK_URL",
  [LeadSite.Rona]: "MAKE_RONA_LEAD_WEBHOOK_URL",
};

export type MakeWebhookUrls = Record<LeadSite, string | undefined>;

/**
 * Forwards the original form JSON to the Make webhook for the site that sent it. Never
 * throws: any failure is logged so the form still gets its normal success response.
 * The webhook URLs and the payload (lead PII) are deliberately kept out of the logs.
 * A Rona lead never falls back to OPA's webhook.
 */
export async function forwardLeadToMake(site: LeadSite, urls: MakeWebhookUrls, rawBody: string): Promise<void> {
  const webhookUrl = urls[site];
  const logPrefix = `make webhook (${site})`;

  if (!webhookUrl) {
    console.error(`${logPrefix} skipped: ${SECRET_NAME_BY_SITE[site]} is not set`);
    return;
  }

  try {
    const res = await fetch(webhookUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: rawBody,
      signal: AbortSignal.timeout(MAKE_WEBHOOK_TIMEOUT_MS),
    });
    if (!res.ok) {
      const errText = await res.text();
      console.error(`${logPrefix} error`, res.status, errText.slice(0, MAX_LOGGED_ERROR_BODY_CHARS));
    }
  } catch (err) {
    console.error(`${logPrefix} request failed`, err instanceof Error ? err.message : String(err));
  }
}
