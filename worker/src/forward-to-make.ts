import { errorMessage } from "./error-message";
import { LogEvent, LogLevel, LogReason, logEvent } from "./log";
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
 * throws: every outcome is logged and the form still gets its normal success response.
 * The webhook URLs are secrets and are kept out of the logs; the payload is already on the
 * `request` log line. A Rona lead never falls back to OPA's webhook.
 */
export async function forwardLeadToMake(site: LeadSite, urls: MakeWebhookUrls, rawBody: string): Promise<void> {
  const webhookUrl = urls[site];

  if (!webhookUrl) {
    logEvent(LogLevel.Error, LogEvent.MakeForwardFailed, {
      site,
      reason: LogReason.MissingSecret,
      secret: SECRET_NAME_BY_SITE[site],
    });
    return;
  }

  try {
    const res = await fetch(webhookUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: rawBody,
      signal: AbortSignal.timeout(MAKE_WEBHOOK_TIMEOUT_MS),
    });
    if (res.ok) {
      logEvent(LogLevel.Info, LogEvent.MakeForwarded, { site, status: res.status });
      return;
    }
    const errText = await res.text();
    logEvent(LogLevel.Error, LogEvent.MakeForwardFailed, {
      site,
      reason: LogReason.Non2xx,
      status: res.status,
      error: errText.slice(0, MAX_LOGGED_ERROR_BODY_CHARS),
    });
  } catch (err) {
    logEvent(LogLevel.Error, LogEvent.MakeForwardFailed, {
      site,
      reason: LogReason.RequestFailed,
      error: errorMessage(err),
    });
  }
}
