import { forwardLeadToMake } from "./forward-to-make";
import { buildAirtableFields } from "./lead-fields";
import { LeadSite, siteFromOrigin } from "./sites";
import type { LeadPayload } from "./types";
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

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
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
    const { success: withinLimit } = await env.RATE_LIMIT.limit({ key: clientIp });
    if (!withinLimit) {
      return new Response(JSON.stringify({ error: "rate_limited" }), {
        status: 429,
        headers: { ...cors, ...JSON_HEADERS, "retry-after": "60" },
      });
    }

    // Keep the raw text so Make receives the original form JSON unchanged.
    let rawBody: string;
    let body: LeadPayload;
    try {
      rawBody = await request.text();
      body = JSON.parse(rawBody) as LeadPayload;
    } catch {
      return new Response(JSON.stringify({ error: "invalid json" }), {
        status: 400,
        headers: { ...cors, ...JSON_HEADERS },
      });
    }

    if (!hasRequiredLeadFields(body)) {
      return new Response(JSON.stringify({ error: "groomName, brideName and phone are required" }), {
        status: 400,
        headers: { ...cors, ...JSON_HEADERS },
      });
    }

    const site = siteFromOrigin(origin);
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

    if (!airtableRes.ok) {
      const errText = await airtableRes.text();
      console.error(`airtable error (${site})`, airtableRes.status, errText);
      return new Response(JSON.stringify({ error: "upstream failed" }), {
        status: 502,
        headers: { ...cors, ...JSON_HEADERS },
      });
    }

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
  },
};
