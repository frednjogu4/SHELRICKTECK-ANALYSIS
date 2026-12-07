# OX ALPHA repair — durable isolated synthetic paper replay

**Broker DEMO: OFF. REAL: OFF. Overall fully functional multi-broker objective: NOT_READY.**

This release adds an executable, authenticated **PAPER REPLAY lab**, not live-market paper trading, broker DEMO, broker connectivity acceptance or profitability evidence. It uses fixed synthetic prices/account/risk assumptions. It does not feed invented data into the scanner/analyzer, market charts or actual trade history. Existing live analysis remains separate and fails closed on missing/stale data.

## Audit and architecture

Pre-edit findings and runtime boundaries: [`audits/DEMO_PAPER_REPAIR_AUDIT.md`](audits/DEMO_PAPER_REPAIR_AUDIT.md). Prior source/packages were backed up privately under `.arena/demo-paper-repair-before/`; no owner runtime database was present or modified.

```mermaid
flowchart LR
  FEED[Existing verified public candles / read-only MT5] --> SCAN[Existing durable scanner]
  SCAN --> SIGNALS[(Signal SQLite + SSE + history)]
  SIGNALS --> UI[Existing navy/gold Command Centre]
  UI -->|explicit review + confirmation| PAPERAPI[Authenticated /api/paper-replay]
  PAPERAPI --> SERVICE[Bounded replay authorization / dedupe / STOP]
  SERVICE --> DB[(Separate private paper SQLite audit)]
  SERVICE --> LOOP[Existing createSniperLoop coordinator]
  LOOP --> JOURNAL[Fsynced paper intent snapshot journal]
  LOOP --> ADAPTER[Closed synthetic PAPER adapter]
  ADAPTER --> MODEL[Scripted bid/ask reference / costs / outcomes]
  AUTH[Independent broker authority / release policy] -. remains denied .-> BROKER[Exness / Deriv]
```

The existing `sniperloop.js` remains the sole continuous coordinator used here. No second scanner/coordinator was introduced. The older standalone CLI synthetic protocol exercise remains unchanged and has its original tests. The new adapter is a separate server-owned replay use case: its identity/quote tape cannot be supplied or changed by HTTP.

## Implemented repairs

### Executable paper feature

- The Node production entrypoint creates the new **separate** private `server/data/paper-replay.sqlite` and registers the authenticated replay API. Initialization failure yields UNAVAILABLE, never an in-memory fallback.
- Additive transactional schema 1 uses a dedicated application namespace, WAL/FULL synchronous mode, integrity check and exclusive single-process authority. Foreign/newer databases are rejected without changing their contents. Existing signal/legacy databases are not migrated or copied.
- Fixed identity `PAPER_REPLAY_ONLY` / reserved `PAPER_XAUUSD`; no account, credential, endpoint, fixture, signal, risk override or broker-selection input. The adapter has no network or broker transport imports.
- Review/confirm is operator-bound, command-bound, single-use and valid for 30 seconds. Each confirmed command authorizes at most one synthetic cycle. Backend checks execute independently of the UI checkbox.
- The existing coordinator performs independent authorization/risk/STOP checks before every virtual ENTER/CLOSE, persists pending intent before its virtual send, and requires virtual acknowledgement/settlement/flat evidence before completion.
- Target presets **$2/$3/$4/$5/$10/custom ($0.01–$100)** are supported. They are triggers, not promised profits or a mechanism that changes the scripted result.
- Protected risk imports remain **0.25% entry / 1% daily / RR≥2 / one exposure**. The replay assumes $1,000 equity, two synthetic units, a one-price-unit stop, modeled $0.25 round-trip costs and $2.25 planned loss (0.225%). These are synthetic assumptions, not broker sizing or actual fees. The scripted reference moves from 100 to 94, producing $11.75 modeled net on its SELL scenario; it is not actual P&L or a forecast.
- Strict scenarios exercise stale/missing quote, REAL identity mismatch, excess risk, exhausted daily budget, external position, expired signal, unverified costs and unknown entry. Invalid scenarios result in WAIT/no simulated trade. They do not contact real endpoints.
- Durable idempotency returns the previous run/result without rerunning it; conflicting requests reject. Twenty replays per rolling 24 hours bound frequency. RUNNING jobs become INTERRUPTED after restart, not replayed. An uncertain run blocks new mutations and makes availability explicitly false.
- Append-only SQLite audit triggers reject updates/deletes. Per-run fsynced loop journals remain in `server/data/paper-replay-runs/`. A failed durable audit/write prevents virtual mutation; uncertain records are retained.
- Global server STOP is checked in addition to a paper-specific durable halt with reason/time. Paper STOP never clears global STOP or liquidates anything. No paper reset/rebind endpoint exists.

**Caution:** `UNKNOWN_ENTRY`, interrupted runs, or custom targets above the fixed tape's reachable modeled net can leave reconciliation required. There is deliberately no automatic reset/replay. Exercise those adversarial scenarios only in a disposable test instance; the ordinary default is SAFE_CYCLE. A reviewed synthetic-only reconciliation/recovery workflow is outstanding—not permission to delete journals or STOP.

### Connection/infrastructure defects

- Deriv account endpoint trust now rejects public-data endpoints, arbitrary proxy hosts, non-TLS URLs, URL credentials, changed/duplicate app IDs and nonstandard ports **before dialing**. Only the documented classic account API host/path and exact configured app ID are accepted. This is endpoint-origin validation, not proof of reachability or DEMO authority.
- `reconnects` now counts actual subsequent socket attempts; disconnected/auth state remains independently denied until a valid authorization reply. Existing rejected/malformed authorization and secret-safe relay regressions remain intact.
- The existing custom-endpoint privacy test was strengthened to assert zero socket construction and `invalid_configuration`; it was not skipped or weakened.
- Node unexpected-error handlers no longer print raw exception stacks/messages that could include credentials. This does not certify every legacy application log as globally secret-free.
- Render blueprint now uses locked `npm ci`, disables implicit autoDeploy, and accurately labels account credentials read-only. Free/sleeping/ephemeral hosting is still not accepted as an always-on durable scanner host. No infrastructure purchase or runtime change occurred.

### UI integration

The existing command centre now includes a responsive, separate **Paper Replay Lab** with scenario/target controls, explicit confirmation, countdown expiry, durable history and STOP. Desktop/mobile reload restores history without executing a run. Uncertain responses never auto-retry; no stored browser toggle arms a session. Broker DEMO/REAL remain visibly OFF and the legacy broker-execute control stays disabled.

This is not completion of the requested twelve-section redesign, production RBAC, calibrated strategy suite, walk-forward backtesting or full broker execution. Existing chart/scanner/indicator/history/diagnostic functionality is retained rather than replaced by duplicate cards or invented readiness indicators.

## API contract

All routes are behind the existing local authentication/Origin/CSRF boundary (a single-operator boundary, not full multi-role RBAC):

| Route | Purpose |
|---|---|
| `GET /api/paper-replay/status` | Truthful replay capability, halt/reconciliation and effective limits; broker DEMO/REAL false |
| `POST /api/paper-replay/review` | Strict `{scenario,targetUsd}`; creates no virtual position |
| `POST /api/paper-replay/execute` | Same command + `reviewId`, opaque `requestId`, exact confirmation string; one bounded replay |
| `POST /api/paper-replay/stop` | Persist paper halt; no reset or broker close |
| `GET /api/paper-replay/history` | Operator's most recent 50 synthetic reports only |
| `GET /api/paper-replay/runs/:id/events` | Owner-scoped durable virtual-order/risk/intent audit |

No API accepts credentials or production endpoint choices. Existing `/api/sniper/loop`, MT5 order paths and Deriv broker mutations retain canonical release denials. Cloudflare has no paper SQLite execution service; it must show UNAVAILABLE, not successful replay or DEMO ON.

## Files changed in this increment

| Files | Repair |
|---|---|
| `server/lib/paperreplay.js`, `paperreplaystore.js` | Closed synthetic adapter, existing-coordinator integration, authorization/risk/STOP, private durable runs/audit |
| `server/paperreplayapi.js`, `server/app.js`, `server/server.js` | Authenticated namespace, startup/shutdown, denied fallback and secret-safe unexpected-error logging |
| `server/lib/derivconn.js` | Official account endpoint trust and truthful reconnect count |
| `server/tests/paper-replay.test.mjs`, `paper-replay-api.test.mjs`, `deriv-endpoint-trust.test.mjs` | New unit/integration/security/schema/restart regressions |
| `server/tests/derivconn-security.test.mjs` | Strengthened existing custom-endpoint privacy assertion to require no socket construction |
| `src/paperreplaypanel.js`, `src/snipercommand.js`, `src/snipercommand.css` | Responsive explicit replay lab integrated into the existing command centre |
| `tests/platform/paper-replay-panel.test.mjs`, `tests/browser/paper-replay-{acceptance,package}.mjs` | UI authorization/no-retry tests, actual built desktop/mobile and packaged production runtime tests |
| `render.yaml` | Locked dependency installation, explicit deployment review, read-only credential comment |
| `START_HERE_LOCAL_PACKAGE.txt`, `LOCAL_UPDATE_NOTES.txt` | Honest paper scope, persistence and recovery cautions |
| Both canonical update ZIPs and generated `dist` / `bridge` UI copies | Matching new build and source; no private runtime |
| Audit/report/verification documents | Root causes, evidence, blockers and rollback |

The PR also carries previously completed scanner/Deriv/updater repairs still uncommitted at this increment's start. Those are not newly claimed features from this increment; their dedicated reports and full regression remain in the PR.

## Test evidence

Exact final results, source/package hashes and acceptance state: `audits/ISOLATED_PAPER_REPLAY_ACCEPTANCE.json`. Browser evidence: `verification/paper-replay-browser.json`; packaged production-runtime evidence: `verification/paper-replay-package.json`.

The new tests cover auth/origin, strict credential/REAL/endpoint rejection, owner/command/expiry binding, risk and STOP, virtual write-before-send, idempotency conflicts, restart/unknown-outcome non-replay, schema isolation, process ownership, immutable audit, frequency limits, target presets and mobile UI. Prior engine/bridge/scanner/release tests are retained. An intermediate status-change development failure is retained in `verification/paper-status-development-failure.txt`; mutation denials were not relaxed to resolve it.

Every successful PAPER result is **synthetic only**. Existing Python `DEMO fill` messages are test mocks. These results do not prove real-account rejection at a live broker, actual fills, owner Windows operation, live bid/ask/permissions/news/costs, model accuracy or dedicated broker DEMO acceptance.

## Deployment, activation and exact blockers

- Current repair code is on the fixed Arena branch. The requested PR uses this branch, not a newly created/switched branch. The PR is cumulative: prior scanner, connection and updater repairs from this session are included and are covered by the full regression.
- Node localhost API can run the new replay service with Node ≥22.13 and private persistent writable storage. Local production-package tests verify this in a disposable isolated directory with scanner OFF and no broker credentials. The owner's Windows installation/task/terminal is not accessible here.
- No broker/app/Cloudflare deployment credentials are configured in this shell. No broker account was logged in, no order/modify/close/cancel/replay was sent, no permissions or account bindings were changed, and no STOP was reset.
- Cloudflare connector is unsupported in this environment. The CLI is available for bundling/dry-run, but no Cloudflare deployment token is configured. The existing GitHub staging workflow accepts main; dispatching it now would publish different code, not validate this branch. Do not bypass its guards or deploy old main as repair evidence.
- Configured (not newly deployed or freshly live-verified) website: `https://cloudflare-staging.frednjogu4.workers.dev`. Intended owner local URL: `http://127.0.0.1:8788/app`. No new production/deployment URL is claimed.
- Dedicated Exness/Deriv DEMO requires separately verified demo account/product/server/permissions and an authorized Windows/provider runtime. No such credentials or acceptance runtime is available here; do not send passwords in chat. Broker DEMO remains OFF, REAL independently OFF.

Overall objective remains **NOT_READY** until broker adapter/independent authorization, live identity/sizing/exposure/news/cost evidence, dedicated DEMO acceptance, complete dashboard/strategy requirements and matching-code staging/owner regression pass.

## Installation, private data and rollback

Before owner installation, privately back up the exact installation's code/configuration, consistent SQLite databases and sidecars, financial journals, identity binding and STOP reason/time. Never post their contents or package them.

Use the explicit corrected downloaded ZIP / local `--source` override and dry-run in `START_HERE_LOCAL_PACKAGE.txt` / `LOCAL_AUTOMATIC_UPDATES.md`. Updating from main does not install unmerged branch work. Arrange a safe maintenance period, stop only the local app/API/scanner when appropriate, leave MT5 alone, and do not replay uncertain broker actions.

For rollback, stop the Node service safely and restore previous **code only** from the pre-update backup. Keep all newer paper/signal databases, audit journals and STOP files. Do not delete a stale ownership marker to bypass uncertainty. Old code ignores the separate new paper database; a code rollback is not a rollback of financial or simulation history. All credentials remain private. No mode or account-identity transition is part of install/rollback.
