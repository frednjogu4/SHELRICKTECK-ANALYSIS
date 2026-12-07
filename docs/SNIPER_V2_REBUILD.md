# Sniper Command Centre v2.0 — clean standalone rebuild

**State: runnable clean-room foundation; NOT_READY for broker DEMO or REAL.**

No legacy signal, execution, risk, indicator, dashboard or coordinator module is imported by the new runtime. Shared third-party dependencies are Express, `ws`, and Node's built-in SQLite. This is a separate runtime and schema, not a readiness-flag change to v1.

## What is built

| Module | New implementation | Boundaries |
|---|---|---|
| Configuration | `server/v2/config.json`, `config.js` | Validated immutable configuration. Cannot raise protected limits, lower confluence/RR or unlock REAL. No broker keys or endpoints accepted. |
| Central event bus and log | `server/v2/journal.js` | SQLite WAL/FULL, dedicated application ID/schema, append-only audit triggers, exclusive owner file, persistence before event delivery. Unknown/newer databases rejected without modification. Failed writes retain the ownership barrier. |
| Data | `server/v2/data.js` | Read-only official Deriv public history transport, four mapped instruments, M1/M5/M15/H1/H4/D1, bounded reconnect backoff, request timeout, closed OHLC validation, ordered/gap-free/freshness checks. Live connectivity not verified here. |
| Signals | `server/v2/signals.js` | Independently implemented EMA50/200, RSI14, ATR14, prior-range breakout, closed-candle trigger and H4 alignment. Three confirmations minimum, configured ordinal confidence threshold. BUY / SELL / NO-TRADE with entry/SL/TP1/TP2, source, candle time, timestamp and timeframe. |
| Risk | `server/v2/risk.js` | Fresh bid/ask and signal, provenance, confluence, directional brackets, modeled net RR, cost/slippage-aware unit sizing, daily loss, exposure and three-loss checks. Default 0.25% per entry / 1% daily / one position. |
| Execution | `server/v2/execution.js` | **Synthetic adapter only.** Automatic market or modeled pending limit/stop flow, brackets, durable intents/confirmation, maximum three retries only after explicit NOT_SENT+safeToRetry. Ambiguous sends/acknowledgements/timeouts halt and require reconciliation. |
| Runtime | `server/v2/runtime.js` | One scheduler coordinates independent streams. Live public readings never route to the synthetic adapter. A confirmed 60-second session permits one automatic modeled order. The built-in synthetic tape reaches TP1 after five seconds; it is not a prediction. |
| Go-live gates | `server/v2/gates.js` | REAL is code-locked; synthetic orders/daily reports never count toward seven broker DEMO days. No report-upload or unlock endpoint. |
| API | `server/v2/server.js` | New `/api/v2` namespace only; local HttpOnly SameSite session plus a same-origin in-memory capability for cookie-blocked preview frames, CSRF and exact Origin checks, Host allowlist, strict commands, no legacy passthrough. No capability is placed in URLs, localStorage or logs. No password/owner-identity authentication or production RBAC is claimed. |
| Dashboard | `public/v2/{index.html,style.css,dashboard.js}` | Clean navy/gold responsive layout: mode lock, live-data state, signal table/chart, capital protection, explicit synthetic authorization, order monitor, release gates and central journal. No sample profits or win rates. |

### Runtime flow

```text
Public read-only feed → six closed-candle validations → signal decisions → LIVE_PUBLIC journal/dashboard
                                                                            (no order route)
Explicit synthetic session → labeled fixture feed → signal engine → risk checks
    → durable RISK_APPROVED + ORDER_INTENT → synthetic adapter → ORDER_CONFIRMED
    → modeled SL/TP monitoring → POSITION_CLOSED → account/loss-limit checks

Any ambiguous execution state → HALT + RECONCILIATION_REQUIRED → no replay on restart
```

First closed-candle decisions are retained and restored from the journal. Later revisions under the same candle identity cannot repaint the displayed decision or substitute a different decision into execution. Confidence is an ordinal rule-coverage score, **not a calibrated probability or historical accuracy**. RSI uses a rolling gain/loss window; no proprietary strategy or performance result is copied.

## Start and configuration

Requires Node **22.13+**, installed dependencies, and private persistent writable local storage:

```sh
npm ci
npm run build:v2
npm run test:v2
npm run sniper:v2
```

Dashboard: `http://127.0.0.1:4190/v2/`. Arena preview binds `0.0.0.0:4190`; all browser calls are relative same-origin URLs. Port override: `SNIPER_V2_PORT`. Optional **public application ID**, not a broker credential: `SNIPER_V2_PUBLIC_APP_ID`.

The authoritative configuration is [`../server/v2/config.json`](../server/v2/config.json). Build synchronizes its non-secret dashboard copy. `npm run build` also generates a deterministic v2 source manifest at `public/v2/build.json` and copies the static dashboard to `dist/v2/`. Its content ID is independent of the unchanged legacy single-file UI ID. Do not use the legacy build ID as proof of v2 backend parity.

Default safety configuration:

```json
{
  "mode": "SIMULATION",
  "realLocked": true,
  "risk": {
    "riskPerTradePercent": 0.25,
    "dailyLossPercent": 1,
    "maxPositions": 1,
    "consecutiveLossLimit": 3,
    "maximumSpreadAtr": 0.15,
    "maximumSlippageAtr": 0.1
  },
  "execution": {
    "maximumSafeRetries": 3,
    "authorizationSeconds": 60,
    "maximumSessionOrders": 1,
    "deadlineMs": 2000
  },
  "acceptance": {"minimumDemoDays": 7}
}
```

Synthetic account assumptions are explicitly configured: USD 10,000 starting equity, USD 1 per price-unit per modeled unit, USD 0.02 round-trip modeled cost per unit, ATR-based modeled slippage. These are **not broker lots, account equity, real costs or actual P&L**. Planned-loss limits cannot guarantee realized limits through gaps. TP1 closes the entire modeled position in this foundation; TP2 is a reported plan level, not claimed partial/trailing execution.

The sample attachment's 1% entry / 3% daily / five-position / TP1 1R values were **not** imported over protected limits. Its backtest figures and eligible verdict were not accepted as evidence. The attached `.sql`/`.java`/`.yml` files are prose specifications/examples, not executed migrations or verified reports.

## Data honesty and execution boundaries

- The public Deriv candle/last-price interface used here does **not** supply a verified executable bid/ask pair or real volume. Both remain null/unavailable. Quotes are never converted into OHLC or fabricated spread/volume.
- Consequently the live stream remains **NO-TRADE** for execution-grade decisions until a trusted bid/ask/instrument/account evidence adapter exists. The dashboard may chart received validated public closed candles independently.
- The provider feed is unconfigured by default and outbound provider access was not tested in this restricted environment. Mock transport tests are not live connectivity evidence.
- SIMULATION is intentionally not labeled broker DEMO. No Exness/Deriv account identity, funded account, terminal permissions or fills were verified.
- REAL has no transport adapter. A mode POST or configuration flag cannot activate it. A real adapter, independent account/product/endpoint authorization, release-policy approval and owner activation are still required **after** genuine DEMO acceptance.
- Under-two-second evidence applies to the local synthetic path only. Network latency, broker rejection/fill latency and end-to-end live automation are not guaranteed or verified.

## STOP, closure and restart

`Halt system` immediately latches a new durable v2 halt and stops new synthetic entries. It does **not** liquidate positions. `Close all synthetic + halt` is a distinct confirmed command, halts first, and requires a fresh reconciled synthetic quote before recording a modeled close. Neither command touches a broker.

There is no reset/unlock/rebind endpoint. Existing Node/bridge STOP files and `AURUM_KILL_SWITCH` are read without modification; malformed STOP evidence blocks entries. A process restart never restores session authorization. An unresolved intent/open modeled order becomes visible as RECONCILIATION_REQUIRED, not a silently forgotten or retried order. Ownership markers are not stolen.

The HTTP halt handler is independent of the signal decision path **but shares the Node event loop**. It is not a separately supervised, freeze-proof emergency liquidation service. That production requirement is outstanding; do not attach REAL execution to this foundation.

## Teardown / archive boundary

See [`archive/SNIPER_V1_ARCHIVE.md`](archive/SNIPER_V1_ARCHIVE.md) and its 23-file content-addressed inventory. The new runtime never loads old Sniper modules or old mutation routes. Historical source is recoverable at commit `76ed4bc`.

**Complete repository-wide removal/default migration is not claimed.** Legacy modules and their launchers remain as rollback/release-compatibility material, with their existing tests unchanged. `npm start`, the owner MT5 bridge and current Cloudflare deployment are not silently redirected to v2. The new runtime is selected explicitly with `npm run sniper:v2`. Neither owner data nor financial logs were deleted.

## Verification and evidence

The initial full regression also caught a prefix-only `node:sqlite` builtin being misclassified as an external dependency by the existing package guard. The new journal now probes the actual built-in capability and fails closed if absent; the existing test is unchanged. Failure evidence is retained.

Final measured results and hashes are in `audits/SNIPER_V2_ACCEPTANCE.json`; browser evidence in `verification/sniper-v2-browser.json`; extracted production ZIP evidence in `verification/sniper-v2-package.json`.

New tests exercise protected config, all six timeframes, invalid/stale/open/missing data, BUY/SELL symmetry, first-decision persistence, costs/sizing/RR, bracket validation, loss/exposure/STOP guards, market/limit/stop simulation, pending expiry, safe retries versus ambiguous sends, write-before-send, durable uncertainty, foreign/newer databases, append-only events, ownership, session/Origin/CSRF/Host rejection, strict credential-input rejection, and permanent REAL locking.

Browser tests use real HTTP + SQLite at 1440px and 390px, with browser web security enabled, no external requests and no document overflow. They verify explicit authorization, automatic modeled execution, reload without replay, REAL lock, and separate close confirmation. Screenshots show the actual initial dashboard, not a design mock.

Retained development evidence records: missing Chromium shared-library setup; a test-browser default `--disable-web-security` flag that suppressed Origin (removed from the harness, **not** bypassed on the server); a Node fetch Host override that was not transmitted (replaced by a real HTTP Host test); and a synthetic-clock fixture ordering bug (aligned to the fixture timestamp). Financial/security assertions were not removed or weakened.

## Seven-day acceptance — NOT PERFORMED

Minimum seven consecutive real-time broker DEMO days cannot be compressed into a unit test or substituted with synthetic sessions. Required outstanding work:

1. Implement a dedicated verified DEMO adapter: exact account/server/product/type, official sandbox endpoint, permissions, symbol specifications, spread, costs, sizing and exposure reconciliation. Reject REAL identities/production endpoints without fallback.
2. Authorize a bounded DEMO forward test on the owner/provider runtime, with no production credentials and no funded orders.
3. Capture seven daily reports and at least 20 signals, linked order confirmations/outcomes, measured latency/fill rate, SL/TP correctness, slippage, downtime, risk/STOP and reconnect evidence. Critical failure restarts acceptance from day one.
4. Independently validate signal outcomes, backtest/walk-forward requirements and all risk gates. No accuracy, fill-rate or profitability claim is presently made.
5. Complete owner/staging/default-migration acceptance and separately authorize any future REAL implementation. Seven elapsed calendar days alone do not unlock REAL.

No staging/production deployment or seven-day job was started. This local preview is not a broker DEMO environment.

## Installation and rollback

Both canonical ZIPs include the new runtime/dashboard/config/build script and v2 tests, with private runtime excluded. Extract to a separate test directory for initial review. They do not automatically replace an owner's default launcher or activate trading.

Private state lives under `server/data/sniper-v2/`, excluded from Git/packages and preserved by existing updates. Back up consistent databases/sidecars, journals, STOP and owner settings privately before an actual owner migration. Never upload them as verification evidence.

To roll back, stop only the v2 Node service safely and restore code from the prior source/ZIP backup. Keep all v2/legacy databases, intents, ownership evidence and STOP state. Do not delete a stale owner file or uncertain order to force startup. An old-code rollback is not a rollback of trading or simulation history.

## Final verification snapshot

- v2 release: **`v2-5ff3a71c97a23063`** (runtime + dashboard source hashes).
- Successful full verifier: Node **1,572 passed / 1 skipped / 0 failed**, Python **232 passed / 2 skipped**, smoke **402 passed**, Worker **14 passed**, build, Wrangler **dry-run**, ZIP/PC parity and extracted production-ZIP checks passed.
- Final current-source v2 suite: **61/61**. Supplemental v2 + PC package/page suite: **70/70**. The full run discovered the earlier 60-case v2 file; the additional strict-config regression and final loader changes are covered by these final focused suites, current build, browser and actual package tests. Do not sum overlapping suites or claim the full run executed 1,574 cases.
- Actual ZIP submission-to-confirmation: **3 ms**, modeled only. Desktop/mobile acceptance: **1440/390px**, web security enabled, cookie-free preview capability tested, no page errors or document overflow.
- Both canonical ZIPs match the current v2 source manifest, carry v2 tests and exclude private runtime. Exact SHA-256 values: `verification/sniper-v2-artifacts.json`.
- Protected risk/release policies unchanged: **3/3** hashes.

These are local/synthetic acceptance results, not seven-day DEMO, staging, owner Windows or REAL acceptance. The initial failed full run remains in the evidence set rather than being relabeled as a pass.
