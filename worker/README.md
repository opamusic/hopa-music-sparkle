# OPA Airtable Proxy (Cloudflare Worker)

Tiny HTTP proxy that accepts contact-form submissions from the OPA websites and writes them to Airtable. The Airtable Personal Access Token lives only as a Cloudflare Worker secret — it never touches the frontend bundle or git.

Two sites post to this Worker: this repo's app (opamusic.co.il) and the OPA Music Group rebrand (`opa-music-copy.ilaiattias.chatgpt.site`, moving to opamusic.co.il). See `docs/opa-music-group-airtable.md`.

## Architecture

```
Browser (opamusic.co.il / OPA Music Group form)
        │  POST /lead  (JSON)
        ▼
Cloudflare Worker  ── verifies CORS
                   ── rate-limits by IP (5 req / 60s)
                   ── validates groomName + brideName + phone
                   ── picks the site (OPA or Rona) from the request's `Origin`
                   ── maps form fields → Hebrew Airtable fields for that site's table
                   ── forwards to Airtable
                   ── on Airtable success: forwards the original form JSON to that site's Make webhook
        │
        ▼
Airtable base `appEZlJMMqIFotqrE`, OPA table or Rona table
        +
Make webhook (OPA or Rona)
```

### Routing by site

The site is decided once per request from the `Origin` header (`src/sites.ts`) and picks both the Airtable table and the Make webhook:

| Origin | Airtable table | Status written | Make webhook secret |
|---|---|---|---|
| `https://ronaweddings.co.il`, `https://rona-exact-copy.ilaiattias.chatgpt.site` | `ליד חדש - רונה` (`AIRTABLE_RONA_TABLE_ID` = `tbl3nAVaLoQ0IYAiM`) | `פנייה ראשונית רונה` | `MAKE_RONA_LEAD_WEBHOOK_URL` |
| anything else (including no `Origin`) | `הופה  - ליד חדש` (`AIRTABLE_TABLE_ID` = `tblKyjUANobKqOa9C`) | `פנייה ראשונית` | `MAKE_LEAD_WEBHOOK_URL` |

A Rona lead is written only to the Rona table, never to the OPA table.

### Make webhook

After Airtable accepts the record, the worker POSTs the request body **as received** (raw JSON text, every field and value, no mapping) with `content-type: application/json` to the site's Make webhook. Logic lives in `src/forward-to-make.ts`.

- It runs via `ctx.waitUntil` after the response is sent, so Make's latency never delays the form.
- It is best-effort. A missing secret, a non-2xx reply, a network error or a timeout (10 s) is logged as a `make_forward_failed` event (see [Logging](#logging)), and the form still gets `{ ok: true }`. Failed calls are not retried, so a lead can end up in Airtable without reaching Make.
- A Rona lead never falls back to the OPA webhook. If `MAKE_RONA_LEAD_WEBHOOK_URL` is missing, the forward is skipped and logged.
- It is never called when validation fails or Airtable rejects the write.
- The webhook URL is never logged.

## Logging

Every log line is one JSON object (`src/log.ts`), so Workers Logs indexes its fields and the dashboard can filter on them, e.g. `event = request AND status = 502`.

| `event` | When | Level | Fields |
|---|---|---|---|
| `request` | Once per request, including `OPTIONS`, `404` and unhandled exceptions | `info` for 2xx/3xx, `warn` for 4xx, `error` for 5xx | `method`, `path`, `origin`, `ray` (the `cf-ray` header), `status`, `durationMs`, and when they apply: `clientIp`, `site`, `reason`, `payload`, `airtableStatus`, `airtableRecordId`, `airtableError`, `error` |
| `make_forwarded` | Make replied 2xx | `info` | `site`, `status` |
| `make_forward_failed` | Secret missing, non-2xx reply, network error or timeout | `error` | `site`, `reason`, and when they apply: `secret`, `status`, `error` |

`reason` values come from the `LogReason` enum in `src/log.ts`: `rate_limited`, `invalid_json`, `missing_required_fields`, `airtable_rejected` or `unhandled_exception` on `request`; `missing_secret` (with the secret's name in `secret`), `non_2xx` or `request_failed` on `make_forward_failed`.

**The full lead payload is logged** (names, phone, email, notes) on the `request` line: the parsed JSON, or the raw text when it isn't valid JSON. Logs are persisted (`[observability.logs] persist = true`), so anyone with access to the Cloudflare account can read them during Workers Logs retention.

## When it runs

The worker runs **on every HTTP request** to its URL — it's serverless, there is no "it's up / it's down". Cloudflare auto-scales across ~300 edge PoPs. Cold starts are milliseconds (V8 isolates, not containers).

- Public URL: `https://opa-airtable-proxy.hadarhubara10.workers.dev`
- Free-tier quota: 100k requests/day. A contact form will never approach this.
- Observability is enabled in `wrangler.toml`, so logs are viewable in the Cloudflare dashboard under **Workers & Pages → opa-airtable-proxy → Logs**.

## Endpoints

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/lead` | Create a new lead in Airtable. Body: `{ groomName, brideName, phone, weddingDate?, venue?, email?, dj?, packages?, notes?, lang? }`. Returns `{ ok: true }` on success (even if the Make forward fails), `400` on invalid JSON or missing required fields, `429` when rate-limited, `502` when Airtable rejects the write. |
| `OPTIONS` | `/lead` | CORS preflight. |

Any other path or method returns 404.

## One-time setup

Run wrangler through the local binary (`./node_modules/.bin/wrangler`). `npx wrangler` fails in this folder with `Missing script: "wrangler"`.

```bash
cd worker
npm install
./node_modules/.bin/wrangler login                       # opens browser, authenticates your Cloudflare account
./node_modules/.bin/wrangler secret put AIRTABLE_TOKEN   # paste the Airtable PAT when prompted
./node_modules/.bin/wrangler secret put MAKE_LEAD_WEBHOOK_URL        # paste the OPA Make webhook URL when prompted
./node_modules/.bin/wrangler secret put MAKE_RONA_LEAD_WEBHOOK_URL   # paste the Rona Make webhook URL when prompted
./node_modules/.bin/wrangler deploy                      # first deploy
```

The Airtable PAT needs these scopes on base `appEZlJMMqIFotqrE`:
- `data.records:write` (required to create leads)
- `schema.bases:read` (only needed if you want to re-run the inspection script)

Create the token at <https://airtable.com/create/tokens>.

## Deploy updates

Any time `src/index.ts` or `wrangler.toml` changes:

```bash
cd worker
./node_modules/.bin/wrangler deploy
```

This bundles the worker, uploads it, and atomically swaps it in. Takes ~10 seconds. The URL stays the same.

To roll back:
```bash
./node_modules/.bin/wrangler rollback                    # revert to the previous version
```

## Local development

Run the worker locally against real Airtable:

```bash
cd worker
./node_modules/.bin/wrangler dev                         # http://localhost:8787
```

`wrangler dev` uses the secrets already stored in Cloudflare (remote mode by default) or reads `worker/.dev.vars` (local mode). To test POST:

```bash
curl -sS -X POST http://localhost:8787/lead \
  -H "content-type: application/json" \
  -d '{"fullName":"Local Test","phone":"0500000000","lang":"he"}'
```

## Tailing live logs

```bash
cd worker
./node_modules/.bin/wrangler tail                        # streams requests + their log events
```

Useful when debugging a 502 from Airtable — the real Airtable error message is in the `airtableError` field of the `request` event.

## Inspecting Airtable from the CLI

Two helper scripts use the same `AIRTABLE_TOKEN` env var (loaded from `worker/.env` via Node 20.6+'s `--env-file` flag).

```bash
cd worker
node --env-file=.env scripts/inspect-airtable.mjs   # dump base schema to /tmp/at_summary.json
node --env-file=.env scripts/fetch-leads.mjs        # fetch 5 newest leads to /tmp/at_leads.json
```

Both write non-sensitive summaries — the token never appears in their output.

`worker/.env` must contain `AIRTABLE_TOKEN=pat...`. The file is gitignored.

## Configuration (`wrangler.toml`)

| Setting | Purpose |
|---|---|
| `AIRTABLE_BASE_ID` | Airtable base. Change only if the base itself is replaced. |
| `AIRTABLE_TABLE_ID` | OPA leads table. |
| `AIRTABLE_RONA_TABLE_ID` | Rona leads table, used for requests from the Rona origins in `src/sites.ts`. |
| `ALLOWED_ORIGINS` | Comma-separated CORS whitelist. Must include every domain the site is served from. |
| `[[unsafe.bindings]]` (`RATE_LIMIT`) | 5 submissions per IP per 60 seconds. Raise the `limit` if you expect bursts. |

Changes to `wrangler.toml` take effect on the next `wrangler deploy`.

## Field mapping (worker → Airtable)

### OPA table (`הופה  - ליד חדש`)

| Form payload | Airtable field | Notes |
|---|---|---|
| `groomName` | `שם חתן` | Required. |
| `brideName` | `שם כלה` | Required. |
| `phone` | `מספר פלאפון` | Required. |
| `weddingDate` | `תאריך חתונה` | Optional. `YYYY-MM-DD`. |
| `venue` | `שם אולם` | Optional. |
| `email` | `אימייל` | Optional. |
| `dj` = `"ILAY ATTIAS"` | `די ג׳י מבוקש` = `["עילאי אטיאס"]` | Multi-select. |
| `dj` = `"ORI HOLLANDER"` | `די ג׳י מבוקש` = `["הולנדר"]` | |
| `dj` = `"ITAY ROZENGART"` | `די ג׳י מבוקש` = `["רוזי"]` | |
| `dj` = `"DORON MAYO"` | `די ג׳י מבוקש` = `["דורון מאיו"]` | Sent by the OPA Music Group site only. |
| `packages` = `["full"]` / `["second"]` | `סוג שירות` = `"חתונה מלאה "` / `"סבב שני "` | Choice names have a trailing space. |
| `dj` = `"Rona"` / `"רונה | Rona"` | `? ליד רונה ` = `"כן"` (no multi-select) | Flags the lead as Rona's. |
| `dj` = anything else | (no DJ field written) | Covers "haven't decided". |
| `notes` | `? משהו שתרצו להוסיף ` | Optional. |
| (always) | `סטטוס` = `"פנייה ראשונית"` | Hard-coded default status. |

### Rona table (`ליד חדש - רונה`)

| Form payload | Airtable field | Notes |
|---|---|---|
| `groomName`, `brideName`, `phone` | `שם חתן`, `שם כלה`, `מספר פלאפון` | Required. |
| `weddingDate`, `venue`, `email` | `תאריך חתונה`, `שם אולם`, `אימייל` | Optional. |
| `notes` | `תוספות` | Optional. |
| `dj`, `packages` | (not written) | OPA form only. The Rona form doesn't send them and the table has no such fields. |
| (always) | `סטטוס` = `"פנייה ראשונית רונה"` | Hard-coded default status. |

All mappings live in `src/lead-fields.ts` as named constants — edit there if a field name changes in Airtable.

## Frontend integration

The frontend expects `VITE_API_BASE_URL` to be set to the worker URL at build time.

- **Local dev**: set in `.env.local` (gitignored).
- **Production**: set as a GitHub Actions repository variable named `VITE_API_BASE_URL`. The `deploy.yml` workflow reads it into the build environment.

If that variable is missing, `submitLead()` throws synchronously before any network call — the form shows the generic error message and DevTools Network tab stays empty. That's the signature of a missing build-time env var.
