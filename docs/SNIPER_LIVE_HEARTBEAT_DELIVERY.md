# Sniper Desk — 5-second live heartbeat & compact terminal delivery

Branch: `arena/66caccb5-shelrickteck-analysis` (from `main` `bf82fa682207ea202d6e4c4cc3e7a27cf374af75`).
Scope: additive architecture on the existing Shelricktech Investment – Sniper Desk. No replacement app,
no simulated broker connection, no new order path, no automatic REAL trading, no changes to Exness MT5
Python bridge risk/execution policy.

## What changed

### 1. Pure 5-second heartbeat model — `src/sniperdesk/live.ts` (new)
- `HEARTBEAT_MS = 5000`, `QUOTE_LIVE_MS = 15000`, `QUOTE_DELAYED_MS = 300000`.
- `quoteFrom` / `quoteBatchFrom`: validate bid/ask, timestamp, point/digits and crossed quotes; grade
  `LIVE | DELAYED | STALE | UNAVAILABLE`; parse `unresolved` diagnostics; map Exness-suffixed broker
  symbols (`XAUUSDm` → `XAUUSD`).
- `signalCategory`: `STRONG_BUY | BUY | STRONG_SELL | SELL | WAIT | INVALIDATED | EXPIRED` from measured
  decision evidence only. Executability additionally requires a LIVE quote, complete directional
  decision, entry/SL/TP, adequate R:R, spread within configured max, no `CONNECTION LOST`, no
  `STALE DATA`, and no active emergency stop. Stop crossing is an `INVALIDATED` **price observation**,
  never a broker fill. Confidence remains the model score, never an invented probability.
- `dedupeSignals` / `rankLiveSignals`: one setup per instrument/direction/timeframe/entry/SL/TP2, ranked
  by quality (executable STRONG/BUY/SELL first, then WAIT/EXPIRED/INVALIDATED).
- `alertDiff`: deduped `NEW_BUY`, `NEW_SELL`, `INVALIDATED`, `EXPIRED`, `TP1/TP2_REACHED`,
  `SL_OBSERVED`, `BROKER_DISCONNECTED`, `SCANNER_FAILURE`, `EXECUTION_REJECTION`, `STOP_ACTIVATED`
  keyed by setup/level/connection with a `seenKeys` guard so price alerts do not repeat every tick.
- `scanDue`: single-flight, backoff-aware incremental analysis trigger (only expired/failed readings,
  never a full historical rescan every 5 seconds).

### 2. Scanner integration — `src/sniperdesk/scanner.ts`
- One injected 5-second `heartbeatTick` timer (no duplicate loops): batched `refreshQuotes`,
  `ageQuotes`, `refreshLiveStatus`, `heartbeatSnapshot`, `notifyHeartbeat`, expiry and `scanDue`.
- Cached LIVE quotes are reused inside `analyseOne` instead of requesting a second quote per symbol.
- Consecutive quote transport failures downgrade cached quotes to `STALE`, set `CONNECTION LOST`,
  block executability immediately, emit a disconnect alert, and recover automatically on the next
  successful tick. Per-symbol failures (`failedSymbols`) are isolated and surfaced in diagnostics.
- Successful-scan timestamp advances only when a cycle has no failures or missing essential timeframe.
- Added persisted configurable `maxSpreadPoints` control and health/diagnostic elements.
- New handle methods: `heartbeat`, `subscribeHeartbeat`, `setTimeframe`, `setSearch`,
  `setMaxSpreadPoints`, `stageManual`, `size`, `summary` includes balance/freeMargin,
  optional `setInterval`/`clearInterval` injection for deterministic tests.
- `stopped()` guard on automatic starts, scans and staged orders; order rejections enter the alert feed.

### 3. Compact institutional live terminal — `index.html`, `src/sniperdesk/livecentre.ts`, `src/sniperdashboard.js`
- Dark navy/gold (`#070b12`, `#0d131e`, `#e0b45c`) with BUY green `#2ecc8f`, SELL red `#f0616d`,
  WAIT grey `#9aa5b6`, responsive breakpoints at 1280 / 980 / 560 px.
- Four separated sections inside Overview: **A · Live Market Overview**, **B · Sniper Signal Centre**,
  **C · Automatic Market Scanner**, **D · Market Execution**, plus a deduped alerts strip with
  sound/desktop preferences persisted under `sniperLiveAlerts.v1`.
- DOM-only presentation using `createElement` / `textContent` (no `innerHTML`, no fetch, no new order
  path). Execution buttons delegate to the existing `scanner.stageManual()` → DEMO preview + explicit
  confirmation; STOP ALL delegates to the existing emergency stop handler. REAL execution stays
  behind explicit operator confirmation on the MT5 ticket.
- `src/sniperdashboard.js` mounts the terminal once alongside the existing six-tab shell; tab switches
  never remount the scanner or terminal; `dispose()` cleans up listeners/timers.

### 4. Measured TP2 & wiring — `src/sniperdesk/decision.ts`, `src/sniperdesk/scanstate.ts`, `src/main.js`
- `decision.ts` publishes `tp2` only when a next opposing structural level satisfies the quality
  threshold; otherwise `null` (never invented).
- `scanstate.ts` persists optional `maxSpreadPoints` (finite `0 < v <= 10000`).
- `main.js` wires `stopped`, `onAlerts`, `onExecutionRejection` (sharing live terminal dedupe keys and
  sound/desktop preferences) and passes `stopAll`, `notify`, `enableDesktopAlerts`, `desktopPermission`
  to the terminal. Navigation across Market Overview, Market Scanner, Signal Analyzer, Sniper Desk /
  Sniper Entry, Sniper Alerts, Pro Scalper, Market Execution, Performance and System Diagnostics is
  preserved in the existing sidebar + six-tab shell.

### 5. Tests & release artifacts
- New `tests/platform/sniper-live-heartbeat.test.mjs` — 11 tests covering freshness grading, Exness
  symbol suffix mapping, all signal categories, conservative blocking, duplicate/ranking, alert dedupe,
  `scanDue` single-flight/backoff, measured TP2, one 5-second timer, stale/CONNECTION LOST/recovery,
  STOP ALL, REAL protection, compact controls and notification dedupe.
- Updated `tests/platform/sniper-dashboard.test.mjs` so the no-order-verbs assertion applies to the
  analysis part of the page while the separated Market Execution panel is checked separately.
- Refreshed `dist/*`, `bridge/app.html`, `bridge/pwa/*`, and both local-update ZIPs via
  `npm run build:all` and `python3 scripts/refresh_local_update_packages.py --refresh`.

## Verification results (all run on this branch, 24 Dec 2026)
| Check | Result |
| --- | --- |
| `npm run typecheck` | PASS (strict TypeScript) |
| `npm test` (smoke + all Node suites, network guard ON) | **2979 tests / 2972 pass / 0 fail / 7 skipped** (baseline 2968 / 2961 / 0 / 7 → +11 new tests) |
| Targeted `tests/platform/sniper-*.test.mjs` | **258 / 258 pass** (includes 11 new L1–L10 tests) |
| `npm run test:worker` | 14 / 14 pass |
| `npm run build:all` (MAIN + V2) | PASS; `dist/index.html` 3,800.35 kB, build `bfda40cbb8804` |
| `npm run verify:dist` | PASS (11 files) |
| `npx wrangler deploy --dry-run --config wrangler.jsonc` | PASS (164.31 KiB upload, analysis-only Worker) |
| `python3 -m unittest discover -s tests -p 'test_*.py'` | **Ran 515 tests — OK (skipped=2)** |
| `python3 scripts/refresh_local_update_packages.py --check` | both ZIPs in sync |

The historical November 30 rollback manifest (`docs/verification/rollback-november30/source-manifest.json`)
was updated with 4 declared adaptation entries so the restored source still matches its pinned SHA-256
byte for byte. No live broker, MT5 terminal, market-data provider, Cloudflare deploy or Windows PC
acceptance was performed in this sandbox. All automated tests use deterministic in-test fixtures; a
passing suite is **not** evidence of live Exness connectivity or live order acceptance.

## Deployment / operator requirements
1. On the owner's Windows PC with Exness MT5 installed, unpack `FREDRICK_AURUM_LOCAL_UPDATE.zip`
   (or use the in-app local updater) and start the local bridge on `http://127.0.0.1:8788/app#/automation`.
   Keep `bridge/bridge_token.txt` and `bridge/terminal_path.txt` private and out of Git.
2. Verify account/mode/symbols/bid-ask/spread/specs from the connected Exness MT5 terminal. DEMO
   automation is manual-preview + explicit confirmation; REAL requires explicit operator authorization
   and confirmation and is never enabled automatically.
3. Confirm broker-side stops/targets, 0.25% risk per trade, 1% daily loss stop, max spread, max open
   positions, duplicate-order protection and emergency STOP ALL on the PC bridge before live use.
4. The hosted/Cloudflare surface stays ANALYSIS_ONLY (read-only); it cannot send orders.
