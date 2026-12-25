# Signal Analyzer redesign

Reference: *Sleek Forex Signal Analysis Dashboard* (owner-supplied image). The owner's written
requirements take precedence over the sample values in the image. No value shown on the page
comes from the image.

## 1. Replacement plan (written before implementation)

### 1.1 What existed (inspected on `main` 05b1af0)

| Item | Where | Decision (owner, 15 Dec) |
|---|---|---|
| Route / view | `index.html` `<section class="view" id="view-signals">` (one sidebar entry `data-view="signals"` with the `#navSigCount` badge) | **Kept** as the single canonical route; contents replaced |
| 7-timeframe confluence matrix (`mtf*`) | `evaluateAndRenderMtfMatrix`, `initMtfConfluenceUi` (mtf part) | Removed |
| Structured Forex Analyst (`fxa*`) | `runForexAnalyst`, `renderForexAnalystResult`, `tickForexAnalystAutomation` … | Removed |
| AI "Analyze a symbol" (`az*`) incl. session history, exposure check, pipeline flow, AI budget pill | `azAnalyze`, `renderAz`, `azUseSetup`, `loadPipelineFlow`, `azFetchBudget` | Removed. The Settings → AI keys "Spent today" line that `azFetchBudget` also filled is kept through a small read-only `fetchAiBudget()` |
| Market scanner card grid (`sigGrid`, `refreshSigs`, `sigStamp`) | `renderSignals`, card refresher interval | Removed (grid). The background scan `scanSignals()` is **kept headless**: Command Centre, alerts and the nav badge read `state.signals` |
| Backtest on the page (`bt*` in this view) | `$('#btRun').onclick` | Removed (the separate **Backtest** view is untouched) |
| Rule-based setups (`su*`) | block after the backtest handler | Removed |
| Chart patterns + playbook (`pat*`, `#playbook`) | pattern block | Removed (`src/patterns.js` stays; other code imports it) |
| Supabase online history (`cld*`) | `cldLoad` handler | Removed (Settings → Cloud sync and stored rows untouched) |
| "Use setup in ticket" / "Load into Ticket" | `azUse`, signal-card buttons | Removed — the page has **no path to the order ticket** |
| TradingView "7-TF Confluence ↗" | `#tvAnalyzeMtfBtn` | Re-pointed: opens the new Signal Analyzer on the same symbol |

### 1.2 Shared dependencies and data services reused (no new dependency)

* **Candles:** `historyCandles(symbol, granularity, count, {acrossClosures:true})` in `src/main.js` —
  Deriv public candles read by the browser on the hosted site, otherwise `POST /api/history/candles`
  (PC app: Exness/Deriv per the server's existing provider chain). Granularities M1 60 · M5 300 ·
  M15 900 · M30 1800 · H1 3600 · H4 14400 · D1 86400 (all already allowed by the API).
* **Validation of candles:** `closedCandles()` from `src/sniperdashboardmodel.js` (rejects the
  whole series on one corrupt row, keeps closed candles only).
* **Analysis engine:** `analyzeTimeframe()` from `server/lib/analyzer.js` (trend, bias, levels,
  indicators) — the same function the rest of the app uses.
* **Indicators:** `emaSeries`, `rsi`, `macd`, `bollingerBands`, `atr` from `server/lib/indicators.js`.
  Chart series are computed with the same formulas; unit tests assert the last point equals the
  library value.
* **Validated multi-timeframe signal + confidence:** `scanSignalsPreferred([symbol])` →
  `currentFallbackReading()` → `signalAnalysis()` / `referenceLevels()` from
  `src/sniperdashboardmodel.js` (status WAIT / WATCH / ANALYSIS COMPLETE / DATA UNAVAILABLE).
* **Durable history + database health:** `GET /api/sniper/signals/history`, `GET /api/sniper/signals/status`
  (PC app only; reported as unavailable on hosted surfaces). **App health:** `GET /api/health`.
* **Auth / user:** existing `state.user` (display only).

### 1.3 New components

* `src/signalanalyzermodel.js` — pure functions: timeframes, indicator series, analysis build,
  indicator table, summary cards, confirmation, history merge/filter, health view, EAT formatting.
* `src/signalanalyzer.js` — controller: mounts on `#signalAnalyzer`, GET-only requests,
  `textContent` only, SVG chart (candles, EMA 20/50/200, Bollinger 20/2, RSI 14, MACD 12/26/9),
  no polling while hidden or while another view is open.
* `#view-signals` markup + `.sa-*` styles in `index.html` (palette #0A0E16 / #10151F / #141A26 /
  #1A2130, gold #E0B45C, green #2ECC8F, red #F0616D).
* `tests/platform/signal-analyzer.test.mjs`.

### 1.4 Safety rules for the new page

* Read-only: no order, close, modify, TP/SL submission or broker call; no element with an order
  handler; only GET requests and the existing candle read.
* Confidence is shown only from a validated, current scan reading; never derived on the page.
* "Fresh" is shown only when the last closed candle is within two candle periods; otherwise STALE.
* Reference levels are labelled informational — not orders.
* History rows are *analyses*; validation status comes only from the durable tracker; device rows say
  "Not validated (analysis record)".
* No sample data. Empty / unavailable states are stated in words.

## 2. What was built

One page, the existing route `#view-signals` (sidebar entry **Signal Analyzer**, highlighted when
open; no second page or nav entry was added). From top to bottom:

1. **Page header bar:** "SHELRICKTECK ANALYSIS · Professional Market Intelligence", system status
   (from the health checks below), a live EAT clock, a read-only badge and the signed-in user.
2. **Title row:** "Signal Analyzer · Advanced market analysis and signal detection", instrument
   selector (the app's instrument list), timeframe pills M1 M5 M15 M30 H1 H4 D1, the gold
   **Analyze Market** button and a refresh line ("Last successful refresh … · next refresh in …").
3. **Four cards:**
   * Signal Status: ANALYSIS COMPLETE / WATCH / WAIT / DATA UNAVAILABLE, plus the confirming timeframe.
   * Market Direction: Bullish / Bearish / Neutral, with trend and structure.
   * Confidence: shown only when the validated reading is current, with a bar and a class.
   * Analysis Time: last closed candle in EAT, a FRESH / STALE / UNKNOWN badge and its age.
4. **Price chart (SVG):**
   * Closed candles, EMA 20/50/200, Bollinger (20, 2) band and the verified reference price.
   * RSI (14) pane with 70/30 guides and a MACD (12, 26, 9) pane with histogram.
   * Price and time scales, and hover/tap read-out of a candle.
   * Data-source line with the candle count; loading and unavailable messages.
   * 120 candles on wide screens, 60 under 600 px.
5. **Technical Indicators table:** RSI, MACD, ATR, EMA 20/50/200 and Bollinger, each with value and reading badge.
6. **Signal Analysis panel:**
   * Instrument, status, informational reference level, support and resistance, trend structure.
   * Indicator confirmation, overall assessment and rationale.
   * The level notice and a collapsible note on how confidence is computed, with replay-measured figures.
7. **Recent Analyses:** time (EAT), instrument, direction, TF, status and validation.
   * Filters for instrument, timeframe and direction, plus **View All**.
   * Rows are called *analyses*, never transactions.
   * Rows come from the durable signal history (PC app) merged with analyses run on this device.
8. **System Health:** analysis engine, market data, database, app connection and last successful refresh.
   * States: Operational / Connected / Warning / Unavailable / Error.
   * An overall line summarises them.

The page refreshes every 60 s while it is open and the tab is visible. It never polls in the
background. A failed refresh keeps the previous analysis on screen and says so; that analysis
turns STALE when its age exceeds two candle periods plus 60 s.

## 3. Files

**Added:**
* `src/signalanalyzermodel.js`
* `src/signalanalyzer.js`
* `tests/platform/signal-analyzer.test.mjs`
* this document
* `docs/verification/signal-analyzer-redesign/*.png`

**Modified:**
* Page and app code:
  * `index.html`: old `#view-signals` markup replaced; `.sa-*` styles added.
  * `src/main.js`: old tools removed, `initSignalAnalyzer()` added, `#tvAnalyzeMtfBtn` re-pointed, small `fetchAiBudget()` for Settings.
* Rebuilt outputs: `dist/*`, `bridge/app.html`, `bridge/pwa/*`.
* Packages: both update ZIPs refreshed.
* `docs/verification/rollback-november30/source-manifest.json`: re-pinned; earlier hashes kept.
* `scripts/screenshot-gold-strength.mjs`: drops the removed strength block.
* Tests rewritten to assert the new page or the absence of the removed tools:
  * `tests/smoke.mjs`
  * `tests/platform/hosted-markets.test.mjs`
  * `tests/platform/command-centre.test.mjs`
  * `tests/platform/market-state.test.mjs`
  * `tests/platform/notification-sniper-signals.test.mjs`
  * `tests/platform/signallease-command.test.mjs`
  * `tests/sourceconsistency.test.mjs`
  * `server/tests/cloudflare-worker.test.js`

**Removed:** `tests/forexAnalystUi.test.mjs`, the test of the removed Structured Forex Analyst UI.

**Tests deleted from `hosted-markets.test.mjs`:**
* 11 tests that only exercised the removed scanner card grid were deleted.
* Their underlying behaviour is still covered by the Markets-table, Sniper-alert and Gold-monitor tests in the same file.
* Three analyzer tests were converted to the new page:
  * browser reading
  * closed market → STALE, no confidence
  * no feed → no chart, DATA UNAVAILABLE

**Not touched:**
* Server modules: `server/lib/forexanalyst.js`, `patterns.js`, `smcplaybook.js`, and `/api/pipeline/analyze`. Other code and tests still use them.
* Other views: the Backtest view, Intelligence view, Settings → Cloud sync and stored rows.
* Execution controls: every execution file and policy (`bridge/*policy*.json`, `bridge/mt5_bridge.py`, `src/localmanual.js`).

## 4. Data and execution

* **Data:** no database, table, migration, stored history or account was changed. Device history
  is a new localStorage key (`shelricktech-signal-analyzer-history-v1`, max 100 rows).
* **Execution:** the page has no order, close, modify, TP/SL or broker path.
  * Its controller issues only GET requests: `/api/health`, `/api/sniper/signals/status` and `/api/sniper/signals/history`.
  * Data comes through the existing candle and scan readers.
  * Rendering uses `textContent` and SVG DOM only.
  * The removed "Use setup in ticket" and "Load into Ticket" buttons have no replacement.
  * Manual local execution scope, caps and the hosted read-only policy are unchanged.

## 5. Known limitations

* On hosted surfaces (Cloudflare and Render) the durable signal history and database check are
  reported as unavailable. Only analyses run on that device are listed.
* Screenshots use a labelled synthetic harness (every API stubbed; banner "SYNTHETIC PREVIEW DATA")
  and an offline harness (every API answers 503). They are not live-market evidence.
* The PC updater does not delete files removed from the repository (unchanged behaviour).

## 6. Verification (15 Dec 2026, branch from `main` 05b1af0)

| Check | Result |
|---|---|
| `npm test` (smoke + full Node suite) | **PASS**: smoke "ALL GOOD"; 2021 tests, 2014 pass, 0 fail, 7 skipped |
| `tests/platform/signal-analyzer.test.mjs` | **PASS**: 14/14 (indicator maths vs library, chart data, signal/cards, history, health, mounted controller, read-only source checks) |
| Python `unittest discover -s tests` | **PASS**: 407 tests, OK (2 skipped) |
| `npm run build` | **PASS**: dist verified (11 files) |
| ZIP parity (`refresh_local_update_packages.py --check`) | **PASS**: both in sync |
| Synthetic browser harness (desktop 1536, tablet 820, mobile 390) | **PASS**: no page errors; TF, instrument, View All and direction filter all work |
| Offline browser harness (all APIs 503) | **PASS**: DATA UNAVAILABLE, no candles, no confidence, health shows errors |
| Live market data in a real browser | **NOT RUN** in this sandbox (no Deriv/Exness access) |

## 7. Integration refix (24 Dec 2026)

The shared validated read-only analysis contract, seven-timeframe conflict reporting, indicator
parity and full verification results of the 24 December integration refix are documented in
[`SIGNAL_ANALYZER_REFIX.md`](SIGNAL_ANALYZER_REFIX.md). That refix introduced
`server/lib/analysiscontract.js` and consolidated candle validation across the Signal Analyzer,
Market Intelligence, ASTER evidence and the Sniper candle gate without changing the read-only or
safety boundaries.
