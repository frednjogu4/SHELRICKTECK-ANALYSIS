# SHELRICKTECK hybrid cloud increment

> **Status on `main` (owner decisions, batch 1–2):** the hybrid server, analysis worker and migrations are committed as **dormant code**: nothing starts them. `render.yaml` and `npm start` are **unchanged** (the current free Render service still runs `server/server.js`); the proposed blueprint is in `docs/render-proposals/`. `bridge/cloud_monitor.py` and its test were **not committed**.

## Verdict: PARTIAL — NOT ACCEPTED — DEPLOYMENT BLOCKED

The requested complete hosted system is **not finished**. A read-only cloud monitoring/persistence/analysis foundation is implemented locally. There is **no verified Render URL**, managed PostgreSQL instance, native Windows-agent run, authenticated Exness/Deriv session or accepted current-market paper engine. No commit, push, merge, cloud migration or deployment was performed. No actual DEMO or REAL broker orders were sent.

Branch: `arena/a3c9e72d-shelrickteck-analysis`.

Exact base HEAD: `b914e2fbec81a2fcf9dc1566d4dbd203ee4a7f17`; changes remain **uncommitted**, so that SHA alone does not identify this working-tree delivery. `verification/hybrid-cloud/results.json` freezes23changed/added mission source hashes and records results. Existing extensive dirty work was retained.

## 1. Audit and preservation

`HYBRID_CLOUD_AUDIT.md` was written before implementation from the inspected application, stores, bridge, scanner, Supabase migrations and Render/Cloudflare configuration. It distinguishes existing/partial/missing functionality. Main finding: publishing the existing loopback/single-operator JSON/SQLite-backed API unchanged on ephemeral Render disk would be unsafe.

`verification/hybrid-cloud/preservation-before.json` records422pre-edit source hashes, initial branch/HEAD/status and four private-store comparisons. Ten planned existing files were backed up privately to ignored `downloads/hybrid-cloud-source-before.tar`; isolated extraction/source hash verification passed. This is **source-only**, not an owner database backup. The protected four owner SQLite/sidecar/owner-file hashes remain unchanged. No owner database was opened/imported/migrated. All inventoried Cloudflare sources are unchanged. Historical rollback original baselines remain intact: additive reversible source adaptations document the new cloud boundary/UI, and unchanged rollback assertions pass.

## 2. Architecture and implemented changes

- `render.yaml`: manual staging Blueprint, separate web/API and analytical worker, managed PostgreSQL, HTTPS origin/auth settings, health path and actual repository build/start commands. Paid plan identifiers are explicitly provisional pending dashboard pricing/availability confirmation. No resource created.
- `server/server.js`: explicitly rejects Render/cloud publishing through local `npm start`; local mode remains default. `scripts/start-hybrid.mjs` is the explicit cloud composition entry. It injects the **existing** strict read-only Cloudflare handler into the cloud Express API, rather than duplicating market analysis or loading execution routes. This also preserves the PC server-folder packaging contract.
- `server/hybrid/app.js`, `server.js`, `database.js`: same-origin static dashboard/read-only API, request size/field/origin checks, bounded process-local limits, redacted failures, verified Supabase user identity, PostgreSQL-only startup/schema check, CA-verified database connection, `0.0.0.0:$PORT`, graceful stop and no JSON/SQLite fallback. Existing local API, V2 and Windows execution bridge are not the hosted backend.
- `server/hybrid/migrations/001_monitoring.sql`, `store.js`, `contract.js`: isolated additive PostgreSQL namespace with version, explicit member roles, pairing metadata, monitoring device credential hashes, sessions/sequence, snapshots, audit, worker leases/jobs/health, analytical signals/events and reserved paper-OFF settings. One-use five-minute pairing, seven-day device credential, five-minute HMAC monitoring-only sessions, credential revocation/re-enrollment, replay rejection, strict timestamps/identity/quotes, stale heartbeat withdrawal and tenant-scoped query projections. Settings/snapshot/audit RLS exists; privileged managed-DB runtime-role hardening remains an acceptance gate.
- `server/hybrid/scanner.js`, `worker.js`: browser-independent actual-candle analytical worker using existing `createCandleFetcher`, catalog and closed-breakout strategy/indicators; PostgreSQL lease epoch fencing, durable errors/signals/events, dedupe/supersession/expiry and restart persistence. Provider failure records unavailability; no invented prices/candles. Scope is explicitly bounded/configured. No queue or broker execution adapter.
- `bridge/cloud_monitor.py`: separate outbound-only Windows MT5 monitor, current terminal account/positions/quotes, Exness server/company/mode check, masked login and locally keyed pseudonymous identity/tickets, identity recheck after reads, disconnection/degraded snapshots, stale quote omission, HTTPS no-redirect/no-inherited-proxy transport, short-lived session renewal and bounded reconnect. Windows current-user DPAPI encrypted monitoring credential, private one-time pairing prompt, no plaintext fallback, no broker password handling, no inbound port and no order/permission/AutoTrading/STOP calls. Tests use fake read-only MT5, not native MT5.
- `src/hybridmonitor.js`, `src/cloud.js`, `src/main.js`, `src/platformworkspace.js`, `server/lib/platformcontract.js`: mount responsive persistent overview monitoring panel only on the server-injected Render runtime marker; reuse existing Cloud Sync sign-in/refresh, report agent/terminal freshness independently, owner pairing/revoke, disclose unverified Deriv private status and paper OFF/unavailable. Local/Cloudflare runtime remains distinct. Main brand remains SHELRICKTECK without blind historical/provider identifier changes.
- `scripts/hybrid-db.mjs`: explicit approval-gated additive migration/check/insert-only owner enrollment, advisory migration lock, unknown schema rejection, no web-start auto-migration or historical owner import. `package.json`/lock add `pg` runtime and PGlite/YAML test dependencies plus cloud scripts. Npm audit found zero vulnerabilities.
- Tests: `tests/hybrid-cloud.test.mjs`, `tests/test_cloud_monitor.py`; existing tests/assertions retained. Canonical builds, PC assets and both update ZIPs synchronized; no installed application replaced.

## 3. What this is NOT

**Current-market Sniper paper automation is unavailable and OFF.** The new service does not implement simulated entries, dollar-target selection, target/stop paper P&L, paper risk sizing or resume-after-STOP. Existing fixed synthetic replay is not relabelled as account/current-market execution. PostgreSQL signal outcomes remain closed-candle reference observations, not broker fills/profit. No remote broker order or risk/control route is installed.

Full seven-timeframe includingM30 confluence, complete requested indicator/signal payload, durable tenant settings edits, notification delivery, live TradingView/feed licensing and independent authenticated Deriv private connectivity remain incomplete or unverified. Existing official TradingView iframe display is not validated OHLC access. Quotes are not OHLC. Authentication never grants transaction permission.

## 4. Verification evidence and phase accuracy

Evidence directory: `docs/verification/hybrid-cloud/`.

| Gate | Actual result | Qualification |
|---|---|---|
| Complete Node22 suite | 1,961 tests; 1,939 pass;21fail;1skip | Completed in~754.5s, before final composition/provenance/package corrections |
| Complete Node24 suite | 1,961 tests; 1,939 pass;21fail;1skip | Completed in~725.1s, same phase |
| Smoke Node22 +24 | Each394pass/8fail | Still fails; no assertions removed |
| Final focused integration Node22 +24 | Each54/54PASS | Includes new cloud tests plus unchanged platform/read-only/sizing/rollback/PC packaging and Python bridge gates, after composition fix |
| Final actual local workerd Node22 +24 | Each14/14PASS | Read-only asset/API/isolation/limiting checks, no hosted deployment |
| Python discovery |262run, OK,2skip | Includes6new companion tests; actual native DPAPI/MT5 not tested |
| PostgreSQL SQL foundation |PASS in local PGlite PostgreSQL engine | Migration, enrollment/replay/revocation/isolation/recreation, provider failure with zero signals, logical table-copy restore; not managed Render PostgreSQL, `pg_dump` restore or runtime-role RLS acceptance |
| Chromium |2cases, desktop1440/mobile390,0pageerrors,0broker mutations | Canonical built page through real Render Express handler with explicit fake auth/store and unavailable provider fixtures; panel fits, runtime correct, unavailable metrics withdrawn, paper OFF |
| Build:all |PASS | MAIN`b309be0e6fc04`, V2`v2-a44288d037634c58` |
| Cloudflare dry-run |PASS | Assets11files verified; unchanged read-only configuration; not deployed |
| Both canonical ZIP parity |PASS | Final check in `package-parity-final.txt` |
| Source-only isolated restore / protected hashes |PASS | Not owner database or native Windows restore |
| Npm production audit / whitespace |0vulnerabilities / PASS | Not a complete penetration test |

The full failure index is `full-failures.json`. It includes legacy branding contracts, source-time notification fixtures, ticket integration cases and prior DEMO adapter expectations; two additional failures exposed new server-folder composition and mid-run package/provenance inconsistency. Those two were repaired and unchanged focused tests pass afterward. **Entire suites were not rerun after final repairs; do not subtract failures or infer a new full-suite pass count.** Full run and build/package/manifest work overlapped; phase is recorded instead of pretending an immutable release gate.

An intermediate combined Node22 focused+workerd run was58/59: one limiter test received500instead of expected400 during parallel test load. Final unchanged isolated workerd14/14passed on each Node version. That intermittent failure is retained in `delivery-node22.txt` and is **not root-caused or silently discarded**. Node24 intermediate59/59passed. Initial Python failure from a new test inspecting an account `.login` field as if it were a broker-login call was corrected to inspect called methods; no existing assertion changed. Initial package parity failures were repaired through canonical ZIP synchronization.

## 5. Render / database / security acceptance still blocked

| Requested hosted evidence | Result |
|---|---|
| Verified public cloud URL, HTTPS/health/deployed SHA |NONE — not deployed |
| Render account/repository/service mapping |UNVERIFIED; Render connector unsupported, no authenticated CLI located |
| Managed PostgreSQL persistence, restricted runtime roles/RLS, native backup restore |UNVERIFIED; no cloud DB created/accessed |
| Two real devices and browser-closed hosted worker continuity |UNVERIFIED |
| Native Windows DPAPI/MT5 attachment, reconnect, task scheduling |UNVERIFIED |
| Authenticated Exness REAL/DEMO monitoring |UNVERIFIED; must remain read-only |
| Authenticated Deriv private account |UNVERIFIED; public candles do not establish account connectivity |
| Current feed/live TradingView acceptance |UNVERIFIED; offline tests do not establish live market data |
| Current-market labelled paper loop and dollar targets |NOT IMPLEMENTED; OFF |
| Production release/rollback acceptance |BLOCKED |

Required security/operations completion includes restricted application DB roles/separate migrator, real adversarial RLS tests, verified TLS/provider auth audience, proxy-aware/shared durable rate limits, hosted security/CSP checks, monitoring alerts and approved snapshot/audit retention policy. Current per-process limiter may group proxy clients together and is not a scalable distributed limiter. No retention deletion is enabled without owner policy. See runbook limitations rather than relying on an unqualified “secure/production-ready” claim.

## 6. Next safe sequence and costs

1. Fix and verify remaining reproducible full/smoke failures without weakening assertions; root-cause intermittent workerd failure and run immutable final gates.
2. Finish requested current-market paper/notifications/settings/seven-timeframe work behind explicit OFF and no-broker boundaries; test absence/stale/WAIT/contradictory data failclosed.
3. Obtain owner-approved Render access through provider/Arena account configuration, not credentials in chat; confirm staging project, auth project, chosen plans/prices and private DB administration path. No substitution of another host is implied.
4. Follow `HYBRID_CLOUD_RUNBOOK.md` and `HYBRID_CLOUD_ENV.example`: approved new isolated schema, verified backup/restore, membership/runtime roles/TLS, then manual **staging only** deployment after all gates.
5. Verify exact hosted health/assets/API/SHA/DB/native Windows/broker/freshness/paper/isolation evidence and rollback before any production instruction becomes approval.

Blueprint service plan choices: two Render Starter services and PostgreSQL basic-256mb in Frankfurt, pending current dashboard validation. **Exact cost is unverified and no purchase made.** Budget current web+worker+DB prices plus storage/retention/egress and any identity/data licensing. Production needs completely separate services/database/auth audience/agent credentials and explicit approval.
