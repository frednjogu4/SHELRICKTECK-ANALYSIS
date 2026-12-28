# ChartGPT and System Doctor

ChartGPT is the native, read-only educational and software-diagnostics workspace. Open **History & System → ChartGPT** or `#/chartgpt`. It is separate from the trading, broker, execution, settings and Analysis History workspaces. It cannot place, modify or close trades; control accounts; access a broker or database; execute shell commands; call arbitrary URLs; or deploy software. It does not provide personalized investment advice or promise profits.

## What it does

- Explains charts, indicators and software behavior; it does not invent live prices, account state or timestamps.
- Shows a distinct backend/configuration/authorization/provider state. `GET /api/chartgpt/health` is a free configuration/authorization observation: it never calls OpenAI. **Check OpenAI** is an explicit paid probe (`POST /api/chartgpt/health`); a successful chat also demonstrates a provider response.
- Keeps up to 10 conversations and 50 messages per conversation in this browser tab’s `sessionStorage`; it never writes to application records or databases. Clear requires confirmation. If session storage is blocked, history lasts only while the page remains open. The latest 12 messages are sent as context, bounded to fit the 64 KiB request limit.
- Renders a safe Markdown subset, including fenced code and copy controls. Raw HTML is not interpreted; links are restricted to HTTPS or internal `#/view` routes. Never paste credentials, passwords, tokens or account identifiers into chat.
- System Doctor is deterministic and read-only. Each finding includes severity, component, evidence, software remediation and a verification test. It labels browser-reported observations and unavailable checks; it never changes software or data. Chart candle opens and `chart-last-close` are UTC seconds; `fetchedAt` is the actual history fetch in milliseconds when observed, not the candle-close time. A missing fetch remains null.

## Configuration and authorization

### PC-local Express API

- Set `OPENAI_API_KEY` in the local server environment (or the existing `OPENAI_API_KEY` secret on the intended runtime). Do not put it in the browser, a `VITE_*` variable, source control, chat or a URL.
- Optional: `CHARTGPT_MODEL` overrides `OPENAI_MODEL`; the default is `gpt-4o`. `CHARTGPT_TIMEOUT_MS` is an optional 1,000–60,000 ms timeout (default 25,000 ms) for all model/tool rounds in one chat.
- The existing local installation token/cookie boundary protects chat, diagnostics, tools and the explicit provider probe. The PC-local page obtains its existing installation token through the existing loopback bootstrap. `GET /api/chartgpt/health` is public on the local API so configuration/authorization can be distinguished; it does not expose a key or call OpenAI.
- The Python local bridge proxies these same-origin routes and allows 35 seconds for chat/probe, leaving headroom for the default 25-second upstream timeout. If an operator explicitly increases `CHARTGPT_TIMEOUT_MS`, also account for the bridge timeout; do not assume a longer call is supported by the bridge.
- The public Render/Railway Node copy remains read-only and explicitly refuses ChartGPT chat/diagnostics/tools. It reports `runtime: render-readonly` and `available: false` on its public configuration health route.

### Cloudflare staging Worker

- The model is blocked by default. Configure a staging-only Cloudflare Access application and set **both** `CHARTGPT_ACCESS_TEAM_DOMAIN` (bare team name or `<team>.cloudflareaccess.com`) and `CHARTGPT_ACCESS_AUD` (the application audience) as Worker environment values. Keep `OPENAI_API_KEY` in a Worker secret; never use browser-held keys.
- The Worker verifies Access JWT issuer, audience, expiry, algorithm and RS256 signature against the fixed team’s Cloudflare Access certificate endpoint. It accepts the Access assertion header or the Access authorization cookie. Anonymous or invalid requests cannot invoke the model. The `AURUM_SIGNAL_LIMITER` binding is also required and fails closed.
- `GET /api/chartgpt/health` is public but only reports configuration/authorization; it does not invoke the model. All other ChartGPT routes require Access. The static site itself is not required to be globally gated; the paid endpoints are independently gated in the Worker.
- The Worker does not persist chat history, access a database or read platform logs. Its log summary is bounded to observations in the current isolate and is explicitly labelled as such.
- No deployment is performed by ChartGPT. Staging publication remains a separate, explicitly reviewed workflow. The content-addressed page/manifest ID and a Cloudflare deployment SHA are different identities; absent deployment SHA is reported, never invented.

## Approved tools

The model cannot call arbitrary tools. The server validates names and arguments against this fixed allowlist; unapproved requests are blocked and audited without raw messages or credentials:

| Tool | Permission |
| --- | --- |
| `get_application_health` | Application/API reachability only; not a broker or external provider probe |
| `get_provider_status` | Existing provider observations/configuration presence only; never connects or authenticates |
| `get_data_freshness` | Browser-reported feed/chart timestamps and freshness; unknown remains unknown |
| `get_chart_metadata` | Approved symbol and indicator metadata/explanations only; no live prices or execution |
| `search_app_docs` | Bundled application documentation only; no arbitrary URL or filesystem access |
| `get_frontend_errors` | Bounded, sanitized browser-reported frontend errors/health states |
| `get_backend_log_summary` | Aggregate, redacted event counts only; never raw log lines, requests or credentials |
| `get_build_metadata` | Public release/build/deployment identity only |
| `run_system_diagnostics` | Deterministic read-only System Doctor checks |

## API and verification

- `GET /api/chartgpt/health`: backend/configuration/authorization state; no OpenAI call.
- `POST /api/chartgpt/health`: explicit provider probe; accepts `{}` only; requires authorization and may incur model cost.
- `POST /api/chartgpt/chat`: `{ message, history?, context? }`; message 1–4,000 characters, at most 12 prior user/assistant messages, 64 KiB maximum body, fixed tool rounds and output limits.
- `GET /api/chartgpt/diagnostics`: backend-only deterministic checks; `POST` additionally accepts `{ context? }` containing bounded browser observations.
- `GET /api/chartgpt/tools`: approved tool names, descriptions and read-only flag.
- A 401 means authorization is required; a 503 for `authorization_not_configured` means Access configuration is missing; a 503 for `missing_api_key` means model configuration is absent. These are different from provider authorization failures (502 `invalid_api_key`).

Run `npm run typecheck`, `npm test`, `npm run test:worker` and `npm run build` from the checkout. ChartGPT tests mock OpenAI and Cloudflare Access certificates; they do not contact real services or use real credentials. No live OpenAI or Cloudflare secret was accessed or verified by this implementation.
