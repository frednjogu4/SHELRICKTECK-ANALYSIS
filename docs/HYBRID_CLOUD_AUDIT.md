# Hybrid cloud audit — inventory before implementation

> **Status on `main` (owner decisions, batch 1–2):** the audit's foundation is committed as dormant code only. `render.yaml`/`npm start` are unchanged and `bridge/cloud_monitor.py` was not committed. See `docs/render-proposals/`.

Branch: `arena/a3c9e72d-shelrickteck-analysis`; HEAD `b914e2fbec81a2fcf9dc1566d4dbd203ee4a7f17`, extensive prior dirty work retained. `verification/hybrid-cloud/preservation-before.json` records initial status,422source hashes, ten planned existing files and four protected-store comparisons. Private source-only pre-edit backup is in ignored `downloads/hybrid-cloud-source-before.tar`; this is not an owner database backup. No owner DB is to be migrated without a verified backup/restore and explicit target.

## Existing architecture and findings

| Area | Existing implementation | Status / required work |
|---|---|---|
| Render | `render.yaml`: free Node web, `npm ci --no-fund && npm run build`, `npm start`; autoDeploy false | Inadequate: runtime defaults to loopback, no healthCheckPath, local single-operator credential boundary, persistent paths on ephemeral disk. No Dockerfile/Procfile found. |
| MAIN web/API | `server/server.js`, `server/app.js`, Vite single-file frontend, existing build/dist/PC parity | Keep local entry unchanged by default. Local server is not tenant-authenticated cloud API. Do not publish it unchanged. |
| Public cloud analysis | `cloudflare/worker.js` strict read-only route allowlist; shared deterministic analyzer/provider/indicator modules | Reusable on Node through Request/Response adapter; no broker namespace or credentials needed. Rate-limit bindings must be supplied; do not bypass missing limiter checks. Render must identify itself truthfully, not claim Cloudflare runtime. |
| Persistence | JSON store, local scanner/paper/V2 SQLite; Supabase Auth/browser row-scoped sync; three existing SQL migrations using `auth.users` | Do not run Supabase-specific historical migrations against an arbitrary empty PostgreSQL server. Need additive isolated cloud schema. Never silently import/overwrite historical portfolios or call default synthetic balances actual money. |
| Identity | Local single-operator token/Origin boundary; existing Supabase browser authentication | Reuse Supabase's verified identity for cloud reads/pairing; require server-side verification and explicit DB membership/roles. Never expose local API tokens on public hosting. |
| Windows | Existing Python MT5 bridge/auth/permission/STOP/risk modules; loopback app8788 | Existing bridge remains local. No outbound authenticated cloud monitoring agent currently exists. Add read-only outbound companion using existing MT5/permission primitives, not inbound forwarding or broker-password upload. No remote command interpreter. |
| Accounts | Prior identity masking/freshness/UI read-only fixes; independent Exness/Deriv paths | No actual Windows/broker acceptance. Cloud must report agent heartbeat separately from broker identity/freshness, including unavailable rather than fabricated metrics. |
| Background scanner | Existing `snipersignalstrategy.js` closed-bar strategy, local SQLite fenced worker and independent server lifecycle | Browser-independent local scanner exists. PostgreSQL worker must reuse strategy, preserve source/time/error and use durable leader/fencing so multiple processes cannot race. No queue needed merely to schedule bounded scans. |
| Paper | Durable fixed synthetic replay, V2 synthetic-only runtime, analytical proscalper paper records | Current-market account-bound autonomous paper loop still incomplete; do not rename scripted replay as live-market simulation. Leave unavailable/off rather than inventing broker bid/ask, risk or fills. |
| Notifications/charts/UI | Existing searchable lifecycle history, references/countdowns, official TradingView widgets, mobile settings repairs | Full original acceptance still incomplete. Need cloud agent panel and PostgreSQL scan history; cross-origin widget cannot provide programmatic OHLC verification. |
| Releases/tests | Prior two complete Node suites failed; focused delivery132/132 each, Python256OK2skip, Worker14/14 each; current local changes unpushed | Historical evidence only. Must run fresh gates and retain failures. No deployment until verified. Cloudflare stays read-only. |

## Implementation boundaries for this increment

Prepare additive cloud monitoring/persistence/analysis-worker foundation and manual Render configuration, without replacing local/V2 architecture or modifying owner data. Reuse existing authentication provider, read-only cloud route handler, strategy/indicator engines and MT5 permission projection. Production deployment, current-market paper loop completion and live Windows/broker acceptance are not implied by a configuration file or fixture test.

Render connector lookup returned unsupported; no authenticated Render CLI detected. Supabase connector is enabled but no project was selected or queried, and no migration, credentials lookup or cloud resource mutation was attempted. Actual Render deploy cannot be claimed without access, reviewed passing gates, explicit target and a verified URL/health check. No secret is to be requested in chat.
