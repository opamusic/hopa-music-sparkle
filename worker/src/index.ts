import { errorMessage } from "./error-message";
import { forwardLeadToMake } from "./forward-to-make";
import { buildAirtableFields } from "./lead-fields";
import { LogEvent, LogLevel, LogReason, levelForStatus, logEvent } from "./log";
import { LeadSite, siteFromOrigin } from "./sites";
import type { AirtableCreateResponse, LeadPayload, RequestLogContext } from "./types";
import { hasRequiredLeadFields } from "./validation";

interface RateLimit {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface Env {
  AIRTABLE_TOKEN: string;
  AIRTABLE_BASE_ID: string;
  AIRTABLE_TABLE_ID: string;
  AIRTABLE_RONA_TABLE_ID: string;
  ALLOWED_ORIGINS: string;
  // Optional so a missing secret is logged instead of breaking lead submission.
  MAKE_LEAD_WEBHOOK_URL?: string;
  MAKE_RONA_LEAD_WEBHOOK_URL?: string;
  RATE_LIMIT: RateLimit;
}

const JSON_HEADERS = { "content-type": "application/json" };

function corsHeaders(origin: string | null, allowed: string[]): Record<string, string> {
  const allowOrigin = origin && allowed.includes(origin) ? origin : allowed[0] ?? "*";
  return {
    "access-control-allow-origin": allowOrigin,
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers": "content-type",
    "access-control-max-age": "86400",
    vary: "origin",
  };
}

async function handleRequest(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
  log: RequestLogContext,
): Promise<Response> {
  const origin = request.headers.get("origin");
  const allowed = env.ALLOWED_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean);
  const cors = corsHeaders(origin, allowed);

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: cors });
  }

  const url = new URL(request.url);
  if (request.method !== "POST" || url.pathname !== "/lead") {
    return new Response("Not found", { status: 404, headers: cors });
  }

  const clientIp = request.headers.get("cf-connecting-ip") ?? "unknown";
  log.clientIp = clientIp;
  const { success: withinLimit } = await env.RATE_LIMIT.limit({ key: clientIp });
  if (!withinLimit) {
    log.reason = LogReason.RateLimited;
    return new Response(JSON.stringify({ error: "rate_limited" }), {
      status: 429,
      headers: { ...cors, ...JSON_HEADERS, "retry-after": "60" },
    });
  }

  // Keep the raw text so Make receives the original form JSON unchanged.
  let rawBody = "";
  let body: LeadPayload;
  try {
    rawBody = await request.text();
    body = JSON.parse(rawBody) as LeadPayload;
    log.payload = body;
  } catch {
    log.reason = LogReason.InvalidJson;
    log.payload = rawBody;
    return new Response(JSON.stringify({ error: "invalid json" }), {
      status: 400,
      headers: { ...cors, ...JSON_HEADERS },
    });
  }

  if (!hasRequiredLeadFields(body)) {
    log.reason = LogReason.MissingRequiredFields;
    return new Response(JSON.stringify({ error: "groomName, brideName and phone are required" }), {
      status: 400,
      headers: { ...cors, ...JSON_HEADERS },
    });
  }

  const site = siteFromOrigin(origin);
  log.site = site;
  const tableId = site === LeadSite.Rona ? env.AIRTABLE_RONA_TABLE_ID : env.AIRTABLE_TABLE_ID;
  const fields = buildAirtableFields(site, body);

  const airtableUrl = `https://api.airtable.com/v0/${env.AIRTABLE_BASE_ID}/${tableId}`;
  const airtableRes = await fetch(airtableUrl, {
    method: "POST",
    headers: {
      authorization: `Bearer ${env.AIRTABLE_TOKEN}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ records: [{ fields }], typecast: true }),
  });

  log.airtableStatus = airtableRes.status;
  if (!airtableRes.ok) {
    log.reason = LogReason.AirtableRejected;
    log.airtableError = await airtableRes.text();
    return new Response(JSON.stringify({ error: "upstream failed" }), {
      status: 502,
      headers: { ...cors, ...JSON_HEADERS },
    });
  }
  // The record ID is only for tracing a log line to the Airtable row; the lead is saved without it.
  const created = (await airtableRes.json().catch(() => ({}))) as AirtableCreateResponse;
  log.airtableRecordId = created.records?.[0]?.id;

  // Runs after the response is sent so the form isn't delayed by Make.
  ctx.waitUntil(
    forwardLeadToMake(
      site,
      { [LeadSite.Opa]: env.MAKE_LEAD_WEBHOOK_URL, [LeadSite.Rona]: env.MAKE_RONA_LEAD_WEBHOOK_URL },
      rawBody,
    ),
  );

  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: { ...cors, ...JSON_HEADERS },
  });
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const startedAt = Date.now();
    const log: RequestLogContext = {};
    const requestFields = () => ({
      method: request.method,
      path: new URL(request.url).pathname,
      origin: request.headers.get("origin"),
      ray: request.headers.get("cf-ray"),
      durationMs: Date.now() - startedAt,
      ...log,
    });

    try {
      const response = await handleRequest(request, env, ctx, log);
      logEvent(levelForStatus(response.status), LogEvent.Request, { ...requestFields(), status: response.status });
      return response;
    } catch (err) {
      // Logged here and rethrown so the runtime still answers with its usual 500. The fixed fields
      // come last so a reason recorded before the crash doesn't hide it.
      logEvent(LogLevel.Error, LogEvent.Request, {
        ...requestFields(),
        status: 500,
        reason: LogReason.UnhandledException,
        error: errorMessage(err),
      });
      throw err;
    }
  },
};
