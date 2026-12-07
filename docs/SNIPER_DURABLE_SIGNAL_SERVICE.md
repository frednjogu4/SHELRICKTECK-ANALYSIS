# Sniper Command Centre — durable continuous analytical signals

## Readiness and scope

**SIGNALS ONLY, always. No broker execution dependency or activation is introduced.**

This replaces a browser-lifetime scan as the primary signal-publication mechanism **when the dashboard is served by the Node API with the durable signal runtime available**. The older browser analysis loop remains explicitly labelled as a fallback on unsupported runtimes and is stopped/hidden when the durable service is available.

This is not a claim of live-provider acceptance, owner Windows installation, Cloudflare background-worker support, production deployment, or profitable/executable signals. The final local acceptance/regression pipeline passed as recorded below; external acceptance gaps remain explicit. The live provider's domain is outside this development sandbox's permitted outbound hosts; no live provider result is fabricated or substituted for acceptance.

## Architecture

- `server/lib/snipersignalstrategy.js`: versioned `closed-breakout-atr-v1`, reusing the existing `analyzeTimeframe` indicator and integrity engine. It does **not** change the shared M1/M5/H1 strategy, ASTER publication rules, release policy, entry policy, financial risk settings or execution candidates.
- `server/lib/snipersignalstore.js`: separate private SQLite database, schema version 1, WAL and FULL synchronous transactions. Each signal mutation and its replay event commit together. Unique deterministic IDs cover strategy/source/symbol/timeframe/closed-candle timestamp/direction. Existing signals, all status-change events and configuration survive restart. No rolling deletion is performed.
- `server/lib/snipersignalworker.js`: two read-only worker lanes, durable lease ownership with epoch fencing and configuration-revision fencing, scheduling independent of browser sessions. It continues across signals/no-setup results and normal provider failures; 30 seconds after cycle completion is the default interval.
- `server/snipersignalruntime.js`: production Node lifecycle, dedicated uncached existing Deriv candle fetcher, no provider retry inside a job. Broker sessions/tokens/order adapters are not injected into the scanner.
- `server/snipersignalapi.js`: authenticated operator API, optimistic configuration revisions, paginated history, snapshots and replayable SSE.
- `src/snipersignalstream.js`: authenticated fetch-based SSE with a private header/cookie rather than credential URLs; replay cursor advances only after successful application, repeated sequence IDs are ignored, bounded buffers/backoff and a 20-second inactivity watchdog.
- `src/snipersignalpanel.js`: multiple concurrent signals and persisted history, automatic status updates, backend pause/resume and supported scope configuration. All provider/signal text is rendered via text nodes. No signal is copied into canonical execution state.
- `bridge/signalstream.py`: bounded, incrementally flushed SSE relay for authenticated port 8788, preserving existing Host/Origin/token/rate denials. Loopback HTTP upstream only, no redirects/proxies/token URLs. The 8787 compatibility socket refuses this stream instead of buffering it. `If-Match` is forwarded for configuration updates.

### Runtime and scope

Node **22.13 or later** is required for built-in `node:sqlite` (experimental warning on Node 22 is expected). SQLite is probed lazily using the runtime built-in capability API. An older Node runtime can still import/serve legacy diagnostics, but the new scanner reports unavailable rather than silently using memory. No new npm database dependency or external hosted account is required. Start the normal Node service (`npm start` or the existing packaged API launcher) on persistent local disk.

The default enabled scope is **20 catalogue instruments with an actual server-side Deriv public candle mapping × M1/M5/M15/H1/H4/D1**, not all possible broker markets. Six catalogue stock-index CFDs lack this server adapter, appear unsupported, and cannot be enabled by HTTP configuration. This worker never guesses their MT5 symbol, falls back to daily Yahoo prices, or relabels public data as authenticated MT5 history. Adding server-side MT5 coverage is a separate adapter task; the existing browser/bridge analysis path remains available independently.

The dashboard does not need to stay open. **The Node process and its provider connection still need to run.** A sleeping/free host, powered-off PC or stopped process cannot scan. No application can guarantee uninterrupted operation through those conditions; durable recovery resumes when the service returns.

### Strategy and validity

Every enabled pair receives its own analysis; these are versioned **per-timeframe analytical setups**, not a claim that six timeframes unanimously confirm the canonical multi-timeframe trade strategy.

- Whole-series OHLC/numeric/volume integrity via the existing indicator engine; minimum 61 supplied / 60 completed bars, maximum 1,000.
- Strict ordered, timeframe-aligned integer epochs; no future bars; recent provider history must reach the present timeframe bucket (15-second close-publication allowance).
- Only completed candles enter the setup. Two consecutive latest completed bars are required after a session pause. No repaired/sorted/synthetic production OHLC.
- BUY: existing indicator confluence gives BUY, trend is up, completed candle is bullish and closes above the previous candle high. SELL is the exact bearish inverse. Otherwise **NO_SETUP**, with no persisted BUY/SELL replacement.
- Entry reference is the completed candle close. Stop reference uses the last ten completed-bar swing extreme plus 0.25 ATR. Targets are explicitly **model-projected 2.1R and 3R**, not claimed broker-supplied targets. Positive finite directional geometry, risk below 10% of reference price, and unrounded TP1 RR ≥2 are required. This price-distance guard is **not account-equity sizing** and does not alter the protected 0.25% entry/1% daily execution caps.
- Source, provider candle-close timestamp, observed/created time, strategy version, evidence and expiration are persisted. Device/request time is never substituted for the provider candle timestamp.
- News/spread/account risk remain explicitly UNVERIFIED/NOT_EVALUATED. These analytical records are **not executable**, do not bypass independent news/cost/freshness/permission/risk gates, and carry no success/profit/fill guarantee.

## Persistence, statuses and recovery

`server/data/sniper-signals.sqlite` is the default private path. `AURUM_SIGNAL_DATABASE` can point to a private persistent volume. Never use `dist/`, `public/` or another web-served path. Default data directories are already ignored/excluded from release packages. Preserve the database **and WAL/SHM sidecars**; use an SQLite-consistent backup or stop the service cleanly before offline copying. Never delete it as a retry/recovery technique. Existing legacy data stores, execution journals, STOP and credentials are not migrated or reset.

- `ACTIVE` → `TP1_OBSERVED` → `TP2_OBSERVED`, or `INVALIDATED`, `AMBIGUOUS`, `UNVERIFIABLE`, `EXPIRED` as evidence permits.
- Target/stop observations are completed-candle **reference touches**, NOT order entry, broker fills, closures or realised P&L. Stop and target within the same candle yields AMBIGUOUS, never a guessed intrabar path. Missing intervening bars yield UNVERIFIABLE. At three timeframe periods the signal expires, with no trade outcome inferred. An independent 5-second lease heartbeat publishes expiry even when a full market cycle is still running; provider-dependent touches still require validated closed bars.
- Provider errors/stale/corrupt history produce explicit job diagnostics, no signal. A normal disconnect is retried in the next bounded cycle. A timed-out underlying request retains its slot until it actually settles; no overlapping retry storm. If a provider read never settles, the service remains draining; restoring/restarting the service is an operator task, not a promise of infinite automatic recovery.
- SQLite ownership lease prevents duplicate workers from committing concurrently. Expired owners, changed scope/revision, pause and stopped workers cannot publish late responses. A crashed writer's lease can expire and a fresh worker takes over; deterministic database IDs prevent replay duplicates. This automatic takeover is analysis-only and **does not** reset any financial journal owner marker or reconcile trading activity.
- Storage/disk/corruption errors pause/fail closed; original data is retained. Signal+event publication is transactional. No in-memory-only success is emitted after a failed commit.
- Saved scope and pause/running state are persistent. On initial creation the scanner is enabled in SIGNALS ONLY. `AURUM_SIGNAL_SCANNER_ENABLED=false` forces startup pause and persists that pause. Merely removing that override does not override a saved pause; use authenticated Resume.
- Pause stops new scanning/publication; does not erase history or close positions. While paused/offline, the UI cannot claim current status; elapsed lifetimes are marked awaiting server reconciliation. Resume expires/revalidates records rather than replaying financial actions.
- All events remain durable. SSE is **at least once**, not an exactly-once delivery claim: sequence cursors, deterministic IDs and signal revisions make application idempotent. Snapshot and cursor are atomic. An ahead-of-database cursor receives reset/snapshot. Slow clients are disconnected under backpressure and replay on reconnect.
- Initial UI snapshot includes all open records plus latest 100 signals. Older history is paginated; UI retains up to 2,000 records, while full history remains in SQLite/API. No browser-only history is treated as authoritative.

## Authenticated API

All routes use the existing local-operator token/cookie, same-origin/CSRF and rate boundaries. No passwords or tokens in query strings. No execution flags accepted.

| Method | Route | Contract |
|---|---|---|
| GET | `/api/sniper/signals/status` | SIGNALS_ONLY, worker phase/diagnostics, saved scope, supported catalogue |
| GET | `/api/sniper/signals/snapshot` | atomic event cursor + open records + latest 100 + configuration |
| GET | `/api/sniper/signals/history?before=N&limit=100` | created-sequence pagination; limit 1–500 |
| GET | `/api/sniper/signals/events?after=N` | SSE replay; alternatively `Last-Event-ID`; scanner heartbeat every 5s |
| POST | `/api/sniper/signals/config` | exact `{enabled,symbols,timeframes,intervalMs}`, with `If-Match: <revision>` |

Mutations require a configuration revision (428 if missing; 409 if stale). Unknown fields including execution activation are rejected. Interval bounds are 10 seconds to 1 hour after cycle completion. SSE allows 20 clients and 100-event replay batches. Backpressure ends the stream after flushing the already bounded frame (5-second deadline), rather than destroying a large reset mid-frame or building an unbounded buffer. The port-8788 relay rotates connections after 55 seconds/2MB; durable cursors resume them.

## Deployment and rollback

This is a **Node + persistent local SQLite** service, not a Cloudflare scheduled/Durable Object/D1 implementation. Existing Cloudflare deployments return unavailable for the new service; the UI says so and never pretends a browser loop survives tab closure. Wrangler dry-run checks the existing Worker/static build only, not deployment of the new scanner.

Do not change Render's existing free-plan blueprint into a paid service, attach a billable disk, expose local ports publicly, disable origin security or push/deploy as part of this change. The existing free/sleeping/ephemeral blueprint is **not sufficient** for durable continuous acceptance. An owner-approved always-on Node host/private persistent disk and exact trusted origins are required before remote operation can be accepted. Keep the default loopback/private-access security model unless separately reviewed.

Before any owner-controlled update: back up private runtime/configuration, inspect `START_HERE_LOCAL_PACKAGE.txt`, explicitly target the intended installation and downloaded ZIP, and inspect the updater dry-run. Ordinary GitHub-main updater cannot retrieve unmerged local changes. Packages contain no scanner runtime data.

Rollback: stop the Node scanner service cleanly, preserve the SQLite file/sidecars and legacy private data, restore the prior verified application package. Older code need not read the new standalone database; do not overwrite/delete it. Future schema versions are refused instead of silently downgraded. Reinstalling this scanner can reuse its database. No broker positions/STOP changes are part of rollback.

## Acceptance evidence

All test candles, accounts and provider results below are **synthetic fixtures** unless explicitly stated otherwise.

- Focused Node suites including unchanged PC packaging checks: **106 passed**, covering BUY and SELL on all six timeframes; corrupt/stale/future data; no-setup; RR; duplicate prevention; multiple signals; transactional rollback; two-connection fencing; abrupt writer-process exit/takeover; replay; pause/revision conflicts/auth; normal disconnect and hung-slot retention; automatic backend timer cycles without a browser; frontend SSE framing/reconnect/deduplication and rendering; independent expiry heartbeat; large reset frame flushing; missing runtime capability. `/tmp/sniper-durable-final-targeted.log`.
- Python SSE relay: **4 passed**, incremental heartbeat flush, bounded loopback routing, cursor validation and no sensitive error-body forwarding. Two additional package-privacy tests verify database/sidecar exclusion and inclusion of actual scanner source.
- Built desktop/mobile Node+SQLite+SSE browser acceptance: **7 checks, 0 page errors**, build `b15c2a6899846`. Automatic publication, continue/dedup, reconnect missed-event replay, pushed expiration, worker/database restart with no browser, mobile persisted history, pause preservation. `verification/durable-sniper-browser.json`; `/tmp/sniper-durable-browser-final.log`.
- Actual LOCAL ZIP isolated production-entrypoint smoke: **2 checks passed**, correct default 20×6 supported scope, authentication, SIGNALS_ONLY, database/configuration survives full Node process restart. Scanner explicitly forced OFF and broker environment empty; no live-provider/broker action. `verification/durable-sniper-package.json`; `/tmp/sniper-durable-package-final.log`.
- Initial full pipeline **failed**: 1417 Node tests, 1415 passed, 1 failed, 1 skipped. The unchanged PC dependency test classified experimental `node:sqlite` as an npm package because Node's static `builtinModules` list omits it. No assertions were changed, no npm shim dependency added and no case skipped. Lazy runtime capability probing also provides graceful legacy-runtime diagnostics; its absence has an explicit test. Retained failure: `audits/SNIPER_DURABLE_INITIAL_REGRESSION.md`; full initial log `/tmp/sniper-durable-full-verify.log`.
- Final frozen pipeline **passed, exit 0** after that correction and the documented hardening: **402 smoke passed; all 146 Node test files / 1420 tests / 1419 passed / 0 failed / 1 skipped; 234 Python tests / 232 passed / 2 skipped; 14 Worker passed; Wrangler dry-run passed**. Test-file concurrency was explicitly 2, with the same complete inventory/network guard as the existing runner; no test files/cases excluded or timeouts/assertions relaxed. `/tmp/sniper-durable-final-verify.log`. The earlier historical default-concurrency timing failure was not hidden or called a pass; default-concurrency CI has not been remotely revalidated.
- Both canonical ZIPs pass parity; nine bridge artifacts equal dist; diff whitespace check passes; all three protected release/entry policy hashes remain unchanged. No private database, sidecar, journal, credential or other runtime members were found in the packages.

Remaining non-synthetic acceptance: actual supported public-provider reachability/current candles and resource/rate-limit soak; owner Windows Node/bridge upgrade; approved always-on persistent deployment, if wanted. No financial acceptance is required or claimed for this signals-only feature. Current repo branch remains unchanged; no push/merge/deploy or owner installation occurred.

## Final build and delivery

Build **b15c2a6899846** is frozen. Both canonical ZIPs are synchronized and verified. UI content ID does not claim a clean source commit; all changes remain local/uncommitted/unpushed on the fixed branch.

- LOCAL: **2,687,494 bytes**, SHA-256 `0a0d786ad5cc29be547182c60fb2610da1d02492abb2039c4bd0fe1dae7b22c0`.
- DEMO: **2,686,912 bytes**, SHA-256 `ce493d005c3b58e1324d30b3df692eed2db76c26c21862c62fda15ffb4862153`.
- Private LOCAL review download: [SHELRICKTECH_DURABLE_SIGNALS_ONLY_b15c2a6899846.zip](https://drive.google.com/file/d/1cbOtO_w2LmfRL6jnfqd2Im70JFbFnzpK/view?usp=drivesdk). Drive permission listing confirmed **one owner permission only**, no public/domain/other grantees.
- Packaged `START_HERE_LOCAL_PACKAGE.txt` and `LOCAL_UPDATE_NOTES.txt` include the Node/SQLite/SIGNALS ONLY requirements, supported scope, browser independence and backup/rollback limits.
- Machine-readable acceptance: `audits/SNIPER_DURABLE_ACCEPTANCE.json`.

This is **private file delivery**, not a push, merge, production deployment, broker acceptance, public-provider connectivity claim or owner-PC installation. No financial action was performed.
