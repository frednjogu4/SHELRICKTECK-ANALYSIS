# Render hybrid preparation — NOT DEPLOYMENT APPROVAL

> **PROPOSAL — NOT APPLIED.** Owner decision: Render stays as it is. The blueprint this runbook refers to is `docs/render-proposals/render.hybrid.yaml`, not `render.yaml`. `bridge/cloud_monitor.py` was **not committed**, so the companion steps below cannot be run from `main`. Applying any of this needs a separate owner approval (paid plans).

## Status and boundaries

This is an additive staging foundation, not completion of the overall acceptance request. Existing local application/V2/Windows bridge remain. No installed application is replaced. Cloudflare code/config is unchanged. No push, commit, deployment, cloud migration, project access, broker login, or actual DEMO/REAL order was performed for this work.

Flow:

```
Existing browser dashboard + Supabase Auth sign-in
    -> Render Node read-only web/API (same origin, bearer verified through Auth /user)
    -> isolated Render PostgreSQL namespace (explicit member/owner authorization)
Windows logged-in MT5 terminal
    -> read-only companion -> HTTPS pairing/session/snapshot routes
Render analytical worker -> existing Deriv candle fetcher + closed-candle strategy
    -> fenced PostgreSQL scan/error/signal/event journal
Cloudflare staging -> existing read-only handler, no private database/agent credentials
```

Logical services: one web/API, one background worker, one PostgreSQL database. No queue is required for bounded scheduled scans. The worker runs without a browser. It does not run broker execution, current-market paper fills or broker transaction notifications. Analytical outcomes are reference observations, not positions/fills/profits. Signal strategy currently supports M1/M5/M15/H1/H4/D1, **not M30**; the full seven-timeframe acceptance remains incomplete.

## Configuration and manual staging sequence

1. Review `HYBRID_CLOUD_AUDIT.md`, new source/tests and all failing full-suite evidence. Do NOT deploy while required gates fail. Verify Render owner account, repository mapping, branch/commit and external build integrations before any future push. Current branch is fixed by Arena. Never publish production just because a file exists.
2. Choose staging-only Render project and a separate existing or approved Supabase Auth staging project. No Supabase project has been inspected. Do not select a production project by guessing. Existing Supabase browser sync tables are separate from Render PostgreSQL. Do not run the historical Supabase migrations against Render.
3. `render.yaml` is a manual, paid staging Blueprint: Node22.16, web Starter, worker Starter, PostgreSQL basic-256mb, Frankfurt, private DB allowlist empty. These are explicit requested-plan identifiers for later dashboard validation, **not a verified account quote or purchase**. Confirm region, current availability/pricing, tax, egress and backup retention before Apply. Cost = 2 × current Starter service price + selected PostgreSQL price + storage/backups/egress and any Auth/provider fees. Exact monthly amount is unverified; no paid resource created.
4. Populate only private provider environment settings: `DATABASE_URL` via Render DB binding; `AGENT_SESSION_SIGNING_KEY` generated server-only ≥32 bytes; `PUBLIC_ORIGIN` exact final HTTPS staging origin without slash; `SUPABASE_URL` exact chosen `https://<project>.supabase.co`; `SUPABASE_PUBLISHABLE_KEY` public/anon key, never service-role. Optional private `HYBRID_DATABASE_CA_PEM` if verified database CA needed. Never disable TLS certificate checks or append sslmode overrides. No broker credentials belong on Render. Do not request tokens in chat.
5. Initial deploy intentionally fails without an approved schema. Before starting services, run migration from a private administration environment with database reachability and verified CA. Run `npm ci`, set private DB env and `HYBRID_MIGRATION_APPROVAL=REVIEWED_NEW_EMPTY_CLOUD_SCHEMA`, then `npm run hybrid:db:migrate`. Script transaction/advisory-lock creates only **new** `shelrickteck_cloud`; existing compatible version is unchanged; unknown schema fails. No web-start auto-migration. `npm run hybrid:db:check` must succeed. With this first-boot gating, use provider private admin shell/one-off job or an approved temporary private administration runner; no public DB opening as a shortcut.
6. Provision owner only from a verified subject UUID in chosen Supabase Auth dashboard, in private admin env `HYBRID_OWNER_USER_ID`, `HYBRID_MEMBER_APPROVAL=REVIEWED_AUTHENTICATED_OWNER`; `node scripts/hybrid-db.mjs --enroll-owner`. Insert-only: existing members/roles untouched. Viewer membership requires explicit reviewed SQL administration. Account Auth alone grants no membership or broker authority. Current implementation supports owner/viewer, not self-service registration/organization roles.
7. Start manually: web `npm run hybrid:start`, worker `npm run hybrid:worker`. Web binds `0.0.0.0:$PORT`, default4100. Worker uses `HYBRID_SCAN_SYMBOLS` and `HYBRID_SCAN_TIMEFRAMES` allowlists, uncached actual candles and 15s cycle spacing. Lease expires30s; stale owner cannot commit; errors persist with no invented signals. Missing history/provider blocked => no valid signal. Missing DB => no in-memory record fallback.
8. Verify hosted `/api/health` (DB schema, runtime, environment/build), `/api/platform/status`, `/app` desktop/mobile, exact content ID and separately actual deployed commit, logs without secrets, sign-in and non-member/viewer rejection, pairing/revoke, SQL persisted data across restart and two authenticated devices, worker/browser-closed progress, feed timestamp/errors, disabled broker/risk/control routes, logout/session expiry. Health is not evidence that Windows/brokers/feeds/worker are connected. Do not infer URL or deployment success from local tests.

## Windows outbound monitor (native acceptance required)

Existing MT5 stays on owner's Windows PC. Companion `bridge/cloud_monitor.py` is separate from the execution bridge; no inbound listener, port forwarding, remote command evaluator, login/password arguments, symbol-select or order calls. It attaches to the existing terminal with `initialize()` and reads account, positions and existing Market Watch ticks only. No AutoTrading/permission changes. Exness company/server and demo/real mode must be recognized. Identity is locally HMAC-pseudonymized; display login masked; no raw tickets uploaded. Server label is uploaded for monitoring as requested; company is checked locally but not uploaded. Positions include pseudonymous ticket, symbol/side/volume/profit; these remain sensitive account data.

Install existing Windows bridge requirements in an approved environment; use existing MT5 terminal session (a read-only investor login is recommended). From cloud overview, signed-in owner explicitly creates a one-use five-minute pairing code. On PC:

```
python bridge/cloud_monitor.py --origin https://<verified-staging-host> --pair
python bridge/cloud_monitor.py --origin https://<verified-staging-host>
```

The pairing code is entered through a non-echoing prompt, not a shell argument/log/chat. It is NOT a broker credential. Windows current-user DPAPI encrypts the seven-day monitoring credential, origin and identity salt in `%LOCALAPPDATA%\SHELRICKTECK\monitor.dpapi`; no plaintext/non-Windows fallback. Never package this file. Dashboard revoke/new enrollment deactivates previous agents. Five-minute HMAC sessions, per-session increasing sequence and timestamp validation reject replay/expiry. On401/403 agent stops; temporary errors reconnect with bounded backoff. Disconnected/stale snapshots withdraw metrics; heartbeat45s. Starting/restarting agent never enables paper or clears local STOP. Use a user-level Windows Task Scheduler entry only after manual test; no task is installed by this code.

**Not yet verified natively:** DPAPI, installed MetaTrader5, Windows Task Scheduler, Exness session modes/reconnect, identity switch, 24h monitoring, internet/TLS/network, or authenticated Deriv private account. Terminal source is owner-agent reported, not cryptographically attested by broker. A malicious owner/device can fabricate its own report; the interface labels that boundary. Do not use this monitor as proof of broker fills or permission. No actual orders during tests.

## Persistence, backup, restore and rollback

- All new private records are PostgreSQL, not ephemeral Render disk. Source assets are immutable build output. No owner JSON/SQLite is opened/imported. Protected-store hashes are compared separately.
- Before any existing DB migration, take encrypted provider snapshot plus `pg_dump --format=custom --schema=shelrickteck_cloud` using private connection env/service config. Preserve old database/roles/secrets. **Never test restore on owner/prod database.** Snapshot retention/encryption/access must be confirmed with chosen provider plan.
- Restore to separately named disposable staging DB using `pg_restore --exit-on-error --no-owner --no-privileges`, appropriate reviewed role grants and TLS; compare row counts, owners, max sequence, audit/event order and schema, then validate sign-in, stale-agent withdrawal and restart. Revoke restored agent credentials before reconnect to avoid clone replay. Preserve backup until approved retention expiry.
- Local PGlite tests execute PostgreSQL SQL and logical table copy/restore; they are NOT `pg_dump`/managed-service/native-Windows restore evidence. No actual Render DB exists yet. Do not claim owner backup/restore success.
- Schema is additive: rollback service to reviewed previous read-only cloud build and restore separate cloud DB if needed; never start old unsafe local API publicly, drop owner stores, reset STOP, or restore over production as an experiment. Database rollback and code rollback are separate approvals.

## Security and operations limitations (release blockers)

1. User token verified server-side via chosen Supabase `/auth/v1/user`; active DB membership/role required. Device scope monitoring-only. Strict same-origin browser checks, body limits, validation, generic errors, no logged requests/secrets. PostgreSQL connection verifies CA; managed deployment must prove TLS/roles.
2. Snapshot/settings/audit RLS is transaction-subject scoped. **Managed PostgreSQL connection from Blueprint is privileged, potentially BYPASSRLS/superuser: production requires reviewed restricted runtime roles and separate migration credentials plus real RLS adversarial tests.** Application queries also enforce user filters, but this is not a substitute for that deployment gate. Server-only pairings/agent metadata not exposed via Supabase/public REST.
3. Rate limits currently process-local, bounded maps, fail closed at capacity. With proxy trust disabled they may bucket all Render proxy traffic together; never trust arbitrary X-Forwarded-For. Shared durable per-principal/edge limiting plus actual proxy-chain validation/load test is required before public acceptance. Do not solve this by trusting every forwarded header or disabling throttling.
4. New dashboard monitoring panel reuses existing Cloud Sync sign-in/refresh. Pairing secret is transient and cleared after expiry/navigation; no browser cloud agent credential. Existing full UI CSP is report-only historically; full XSS/dependency/CSP review remains required. No third-party monitoring/alerting service has been configured; errors are redacted stdout codes, worker health in DB. Provider alerts and access retention must be configured and tested.
5. Data retention/size controls for snapshots/audits need an approved policy and owner consent; none deleted automatically. At10s heartbeat, storage will grow. Operational plan must budget that or implement a reviewed retention/rollup policy before ongoing hosted operation.
6. Current-market Sniper paper engine, seven-timeframe confluence, $2/$3/$4/$5/$10/custom target UI and lifecycle, full cloud notification delivery and durable tenant settings edits, mobile/native hosted browser acceptance, licensed/current feeds and independently authenticated Deriv status are incomplete. Paper route is intentionally absent, paper OFF/unavailable. Existing synthetic replay remains separately labelled synthetic. No production approval implied.

Production requires separate database/auth audience/agent credentials/origin and explicit reviewed production environment approval; `SHELRICKTECK_PRODUCTION_APPROVED=READ_ONLY_REVIEWED` is a startup guard, not real approval or trading permission. Do not set it until all user-required tests and staging evidence are accepted. Cloudflare staging receives no database/session signing/MT5 secrets and remains read-only.
