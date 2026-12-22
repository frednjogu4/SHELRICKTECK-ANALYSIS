# Master Implementation Prompt — Security Audit (Phase 1)

Date: 23 November 2026 (Nairobi). Base: `main` at `d1312f2`.
Scope: documents only. Nothing in this PR changes a route, a policy file, the bridge or a deployment.

The owner's scope decision is **`keep_pc`**:

- **PC (127.0.0.1:8788 + the MT5 bridge):** owner-approved execution stays exactly as merged. That means manual
  Exness orders and closes with a fresh preview and per-order confirmation, DEMO AUTO and Sniper AUTO, all behind
  the #147 gates.
- **Website (Cloudflare Worker) and hosted server (Render):** strictly read-only. The server must refuse every order,
  modify, close, pending, deposit, withdrawal and transfer request, and refusal tests must prove it.

## 1. Summary

| Surface | Can it reach a broker today? | Why / why not | Phase 2 action |
| --- | --- | --- | --- |
| Cloudflare Worker | **No** | Route **allowlist** (17 analysis routes, all GET or analysis POST). `/api/deriv`, `/api/risk` and `/api/ctl` are refused for every method before routing. `/api/sniper/loop/{start,configure,target}` are refused too. Anything else returns 501 `cloudflare_route_not_migrated`. No broker credential binding. | Add a refusal test that walks the full list of execution paths (section 3) against the Worker. Behaviour stays the same. |
| Render (`server/server.js`) | **No, but only through two indirect locks** | It runs the **same `server/app.js` as the PC**. Execution is refused because (a) `release_policy.json` has `executionAvailable:false`, which blocks the mutation set, and (b) `localSecurity` needs a local API token that Render does not have unless one is configured. Nothing says "this is the hosted server, refuse" on its own. | Add an explicit **hosted read-only guard** that does not depend on the release file or the token (section 4). |
| PC server (`server/app.js` on loopback) | Deriv: only if the release policy opens. Exness: via the bridge. | Same mutation gate; loopback plus token/cookie. | Unchanged (`keep_pc`). |
| MT5 bridge (PC) | **Yes, by owner approval** | `bridge/manual_execution_policy.json` v2 (DEMO + REAL, PC-local app only, preview + confirmation, 0.1 lot / 1% / 3% caps). `bridge/autotrade_policy.json` (DEMO + REAL automation, plus `sniper_real` phrase; 0.25% risk / 1% daily). | Unchanged; documented here. Policy files are not touched without asking. |

## 2. Findings

| ID | Severity | Finding | Evidence | Phase 2 fix |
| --- | --- | --- | --- | --- |
| SEC-01 | High | The hosted Render server is read-only only **indirectly**: the release file plus the missing local token. If either changed (for example a future PC release opening `executionAvailable`, or `AURUM_LOCAL_API_TOKEN` set on Render), Render would accept the same execution routes as the PC. | `render.yaml` runs `npm start` = `node server/server.js`; `server/app.js` l.212–217 mutation gate reads `releasePolicy.executionAvailable`; `server/lib/localsecurity.js` token. | `hostedReadOnly` middleware in `server/app.js`, active when `RENDER`/`RENDER_SERVICE_ID` (or `SHELRICKTECK_HOSTED=1`) is set **or** the server is not bound to loopback. It refuses every path in section 3 with 403 `HOSTED_READ_ONLY` before any other handler. It is code-owned: no query, header or storage flag can lift it. |
| SEC-02 | Medium | The mutation set does not include the Deriv PAT session/quote routes: `/api/deriv/pat/session`, `/pat/proposal`, `/pat/refresh`, `/pat/contract_status`, `/pat/portfolio`, nor `/api/deriv/connect` and `/diagnose`. They place no trade, but they open an authenticated broker session from a hosted server. | `server/app.js` l.212, l.979–1220. | Refused by the hosted guard (all of `/api/deriv/*` except public market data). PC unchanged. |
| SEC-03 | Medium | `/api/deriv/order` defaults to "browser execution allowed" for loopback peers and also honours `DERIV_ALLOW_BROWSER_EXEC=true` on remote hosts. It is in the release-gated mutation set, but the env switch is a hosted bypass waiting to happen. | `server/app.js` l.930–958. | Hosted guard refuses it regardless of env. |
| SEC-04 | Medium | The Deriv PAT is kept in browser `sessionStorage` (`aurum_pat`) and sent as `x-deriv-pat`. Any script injection on the page could read it. | `src/main.js` `patStore` l.370–382 (legacy `localStorage` copies are removed on load). | Hosted build: never read or send a PAT (the Worker already refuses `/api/deriv`). PC: unchanged now, listed as a follow-up. |
| SEC-05 | Low | `/api/platform/status` on Render reports `runtime:'local'`, so the UI cannot tell Render from the PC by that field. | `server/app.js` `platformStatus({runtime:'local'})`. | Report `runtime:'render-readonly'` when the hosted guard is active. The UI already hides execution when `runtime==='cloudflare-readonly'`; extend it to `render-readonly`. |
| SEC-06 | Info | REAL execution on the PC exists by owner approval: manual v2 (`environments:["demo","real"]`) and automation (`environments:["demo","real"]`, `confirmPhrases.sniper_real`, added in `4e82a69` and `bd4bc25`). This is the "local policy override" the prompt refers to. | `bridge/manual_execution_policy.json`, `bridge/autotrade_policy.json`, `bridge/mt5_bridge.py` `_mt5_manual_account_gate`. | **Kept** (`keep_pc`). Phase 2 adds a test that pins it to the PC-local app (`LOCAL_APP_REQUIRED` for a non-loopback peer or a foreign origin). |
| SEC-07 | Info | The bridge accepts extra browser origins from `AURUM_BRIDGE_ALLOWED_ORIGINS`. Execution still needs `_local_app_context`: a strict loopback peer **and** an origin listed in `manual_execution_policy.json` `localAppOrigins` (127.0.0.1:8788 / localhost:8788). So an extra origin can read but cannot place, close or enable AUTO. | `bridge/mt5_bridge.py` l.232, l.416, l.3044; `autotrader.py` l.537. | Test: a hosted origin added via the env still gets `LOCAL_APP_REQUIRED` for `order`, `close`, `place_pending`, `management_submit` and `autotrade_enable`. |
| SEC-08 | Info | `/api/wa/push` sends a WhatsApp message through the Meta Graph API. It is not a financial transaction. It needs the local token and server credentials. | `server/app.js` l.1369. | Refused on hosted (an outbound side effect). PC unchanged. |
| SEC-09 | Info | No route anywhere implements deposits, withdrawals, transfers or permission changes. The bridge refuses raw `buy/sell/transfer` payloads; the Deriv proxy rejects mixed requests. | `server/derivproxy.js` l.264; grep for `deposit`, `withdraw`, `transfer` in routes. | Refusal tests still cover `/api/*/deposit`, `/withdraw` and `/transfer` patterns, so any future route is refused on hosted by default. |
| SEC-10 | Info | `server/server.js` CSP is report-only. The shell (`server/shell/app.js`) has a strict CSP, a same-origin check and CSRF. | `server/app.js` l.181. | Out of scope for Phase 2; listed. |

## 3. Execution-capable paths (the refusal list for Phase 2)

These must answer 403 on the Worker and on a Render-configured server, for every method. Public market data such as
`/api/markets/deriv*` is a different namespace and stays open.

| Path | Kind | PC today | Worker today | Render today |
| --- | --- | --- | --- | --- |
| `/api/deriv/order` | Approve a browser buy | Release-gated (403) | 403 namespace | Release-gated + token |
| `/api/deriv/confirm` | Buy (proxy) | Release-gated + kill switch | 403 | Release-gated + token |
| `/api/deriv/close` | Sell (proxy) / approve close | Release-gated | 403 | Release-gated + token |
| `/api/deriv/fill`, `/api/risk/fill` | Book fills / reservations | Release-gated | 403 | Release-gated + token |
| `/api/deriv/pat/confirm`, `/pat/close` | Server-executed buy/sell | Release-gated | 403 | Release-gated + token |
| `/api/deriv/pat/session`, `/proposal`, `/refresh`, `/contract_status`, `/portfolio` | Broker session / quote | Token only | 403 | **Token only (SEC-02)** |
| `/api/deriv/connect`, `/diagnose`, `/status` | Account diagnostics | Token only | 403 | Token only |
| `/api/autotrade/signal`, `/api/autotrade/universe` | Bridge-only signal for AUTO | Loopback peer + token | 501 | Loopback check refuses |
| `/api/sniper/loop/start` (`/configure`, `/target`) | Broker loop | Release-gated + kill switch | 403 | Release-gated + token |
| `/api/ctl/killswitch*`, `/api/risk/gate` | Control | Token | 403 | Token |
| `/api/wa/push` | Outbound message | Token | 501 | Token |
| Any `…/deposit`, `…/withdraw*`, `…/transfer*`, `…/permission*` | Funding / permissions | Not implemented | 403/501 | Not implemented → 404 |

Bridge commands (PC only, never reachable from hosted surfaces): `order`, `close`, `place_pending`, `cancel_pending`,
`manual_submit`, `management_submit`, `sniper_execute`, `autotrade_enable`, `autotrade_settings`, `risk_limits`,
`emergency_stop`. They are listed in `_NEED_AUTH` (l.341), dispatched through the `HANDLERS` map (l.3006) and guarded
by `_release_guard` → `_local_manual_guarded` (l.3073, l.3033) and `_account_session_guard` (l.3133).

`order_send` call sites (the only lines that can reach Exness):

- `bridge/autotrader.py`: l.1018, 1052, 1295.
- `bridge/mt5_bridge.py`: l.1787, 1963, 2413, 2485.
- `bridge/ordermanagement.py`: l.382.

## 4. Phase 2 design: hosted read-only guard

- **Where:** a new `server/lib/hostedguard.js`, mounted in `server/app.js` right after the security headers and before
  `localSecurity`, so the refusal is the first answer.
- **When active:** `env.RENDER==='true' || env.RENDER_SERVICE_ID || env.SHELRICKTECK_HOSTED==='1' || !loopbackBind`.
  It fails closed: if the bind address is unknown, the guard is active.
- **What it refuses:** the path list in section 3 (prefix rules for `/api/deriv/` except public market data,
  `/api/risk/`, `/api/ctl/`, `/api/autotrade/`, `/api/sniper/loop/(start|configure|target)`, `/api/wa/push`, and
  funding/permission patterns), for every method, with `403 {error:'HOSTED_READ_ONLY'}`. No body is parsed and nothing
  is logged beyond the method and a fixed path class.
- **What it never does:** read a request flag, cookie or storage value that could switch it off; touch
  `release_policy.json`, `brokerscope.js`, `executionmode.js` or any bridge policy (all left as they are).
- **Tests (new `tests/platform/hosted-readonly-refusal.test.mjs`):**
  - The Worker returns 403/501 for every listed path and method.
  - `createApp` with `RENDER=true` returns 403 `HOSTED_READ_ONLY` for every listed path and method, **even with**
    `executionAvailable:true` injected and a valid local token.
  - On the PC configuration, the existing PC tests still pass unchanged, which proves `keep_pc`.
  - `/api/platform/status` reports `render-readonly` on Render.
  - A static test: no hosted bundle module imports the bridge client or local-manual modules.
- **Python tests:** the bridge refuses `order`, `close`, `place_pending`, `management_submit` and `autotrade_enable`
  from a non-loopback peer and from an env-added origin (`LOCAL_APP_REQUIRED`).

## 5. Credentials

| Credential | Where it lives | Leaves the machine? |
| --- | --- | --- |
| Bridge / local API token | `bridge/bridge_token.txt` (gitignored), env `AURUM_LOCAL_API_TOKEN` | No; HttpOnly SameSite=Strict cookie on loopback only |
| MT5 login | MT5 terminal; the bridge stores no password (session consent `EXNESS_READ_ONLY_SESSION`) | No |
| Deriv PAT | Browser `sessionStorage` (SEC-04); server env `DERIV_API_TOKEN` optional | Sent to the PC/Render server in a header |
| AI keys | Browser headers `x-ai-claude`, `x-ai-openai`, `x-ai-perplexity`, or server env | To the provider via the server |
| Trading Economics | Server env `TRADING_ECONOMICS_API_KEY` (Render dashboard / PC `.env`) | No; never sent to a browser |
| WhatsApp | Server env | No |
| Supabase | Publishable/anon key in `localStorage`; `cloud.js` refuses `service_role` and `sb_secret_` keys | Browser → Supabase |
| Shell sessions | `APP_SESSION_SIGNING_KEY`, `APP_SESSION_ENCRYPTION_KEY`, Postgres (Render env) | No |
| Sentiment (Phase 6) | PC `.env` only: `MYFXBOOK_EMAIL`/`MYFXBOOK_PASSWORD`, `IG_API_KEY`/`IG_USERNAME`/`IG_PASSWORD` | No; the hosted site shows UNAVAILABLE |

`.gitignore` covers `.env`, `.env.*` (except `.env.example`), `bridge_token.txt`, `server/data/`, `*.sqlite*` and
every bridge journal. A tracked-file scan found no secret files (only tests and a screenshot named after token
rejection).

## 6. Background jobs

| Job | Where | Can it trade? | Hosted? |
| --- | --- | --- | --- |
| Autotrader loop (`aurum-autotrader`) | `bridge/autotrader.py` l.642 | **Yes** (PC, DEMO/REAL by policy, owner-enabled, #147-gated) | Never (bridge is PC only) |
| Demo sniper target watcher | `bridge/demosniper.py` l.457 | Closes on target (PC) | Never |
| Bridge sniper run | `bridge/mt5_bridge.py` l.4075 | Through the guarded handlers | Never |
| Sniper loop | `server/lib/sniperloop*` via `/api/sniper/loop` | No adapter registered in production; release-gated | Refused on Worker |
| Sniper signal runtime | `server/snipersignalruntime.js` | No (writes signals to SQLite) | Local runtime only |
| Sniper simulation | `server/snipersimulationruntime.js` | No (modelled); throws on Render | No |
| WhatsApp auto feed | `server/server.js` `setInterval` (15 min, only with `WA_AUTO_SHARE=true`) | No | Possible on Render if configured |
| Updates checker | `server/lib/updatesapi.js` | No; disabled on Render | No |

## 7. Authentication and permissions

- PC API: `localSecurity` checks the origin allowlist (127.0.0.1/localhost on 8788 and 5173, plus `CORS_ORIGIN`). It
  then needs the token header or the loopback same-origin cookie. Rate limit: 600/min per peer.
- Bridge: token auth for `_NEED_AUTH` commands, origin check, `_local_app_context` for execution, emergency STOP
  latch checked first in `_mt5_manual_account_gate`.
- Shell (Render): cookie session, CSRF HMAC, same-origin, rate limits per e-mail and per peer, strict CSP.
- Hybrid: agent enrolment with signed sessions.
- No route changes user permissions or broker permissions. `_api_permission_problem` only *reads* MT5 permissions.

## 8. What Phase 2 will not change

- `bridge/release_policy.json`, `server/lib/release_policy.json`, `brokerscope.js`, `executionmode.js`,
  `bridge/autotrade_policy.json`, `bridge/entry_policy.json` and `bridge/manual_execution_policy.json`.
  If a policy edit turns out to be needed, the owner is asked first.
- PC execution paths, order sizing, SL/TP and confirmations.
- Production data: no store is migrated destructively; no journal is touched.
