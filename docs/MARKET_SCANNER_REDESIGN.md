# Market Scanner redesign: market intelligence terminal

The Markets view (`#view-markets`) is now a React + TypeScript Market Scanner. It replaces the old 26-row Markets table. The **Broker-discovered markets** catalogue below it is unchanged.

The scanner is **analysis only**. It has no order, ticket or "Trade" button. It does not call any broker command endpoint, and it never changes the execution policy.

## What it shows

| Area | Content | Source |
|---|---|---|
| Header | Backend status, data feed status, last scan time, next-scan countdown, Auto Scan ON/OFF, SCAN NOW, settings | `/api/health` reachability, the page's price stream, and the hosted scanner's scan state |
| Metrics | Total markets, active opportunities (STRONG/VALID), bullish signals, bearish signals, volatility mix | Rows built from real readings only |
| Filters | Asset class, the 12 instruments, timeframe M1–D1, direction, minimum setup score, minimum R:R, volatility, trend strength, session, search | `model.ts` `applyFilters`. Filters are applied on every change and persisted |
| Table | Instrument, Price, Trend, TF, RSI, MACD, EMA, ATR, Signal, Confidence (setup score), R:R, Status, Action "View Analysis" | Engine reading plus closed-candle analysis of the selected timeframe |
| Intelligence panel | Setup score breakdown, trade setup preview, Trend (EMA 20/50/200, structure, H4/D1 direction, S/R), Momentum (RSI14, MACD, Stochastic 14-3-3), Volatility (ATR14, Bollinger), Price action, multi-timeframe D1/H4/H1/M15/M5 with conflicts | `priceaction.ts`, `setupscore.ts` and the shared `buildAnalysis` |
| History | BUY/SELL setups, invalidated, expired, simulated TP / simulated SL. Filters: instrument, TF, date, status | `history.ts`, localStorage `shelricktech-market-scanner-history-v1` (max 300 records) |
| Automation | Independent toggles: auto scan, auto signal detection, notifications, history, market alerts | Analysis only. Nothing places orders |

**Universe.** The scanner covers 19 markets: XAUUSD, EURUSD, GBPUSD, USDJPY, GBPJPY, AUDUSD, US30, NAS100, US500 (app symbol `SPX500`), GER40, BTCUSD, ETHUSD and — since 31 Dec 2026 — XAGUSD, USDCHF, USDCAD, NZDUSD, EURJPY, EURGBP and UK100. A market that is missing from the app catalogue is left out (the diagnostics name it); it is never invented. Not listed, with the reason shown in the diagnostics: US100 (duplicate of NAS100), WTI / BRENT oil and AAPL / MSFT / NVDA (not in the app instrument catalogue; no price stream, engine scan or keyed intraday provider).

**Index CFDs.** US30, NAS100, US500, GER40 and UK100 have live intraday data only through Exness MT5 in the PC app. On the web, these rows show **DAILY ONLY** (the Yahoo daily context reading); their timeframe analysis runs on **D1** only (the same rule as the Command Centre, `commandCanAnalyze`) and intraday timeframes show *unsupported*.

**Volatility (31 Dec 2026).** The class comes from the canonical `volatilityState` (`src/sniperdashboardmodel.js`): the newest Wilder ATR(14) is ranked within its own previous 100 values on the same timeframe; top third High, bottom third Low, otherwise Normal. No fixed multiplier. The overview counts High · Normal · Low · **Unavailable** over every listed market (they always add up to the total); a stale analysis is not measured.

**Active opportunities and diagnostics (31 Dec 2026).** A list of STRONG / VALID setups (symbol, side, TF, score, price, setup, signal time) sits under the metrics; when it is empty it says why. A STRONG / VALID setup whose entry window has closed is **EXPIRED** and never counted. The collapsible *Scanner diagnostics* panel shows configured / receiving data / analysed / stale / unavailable / pending / unsupported, BUY / SELL / WAIT / no reading, volatility buckets, failed reads (time, market, TF, code), last scan, last successful scan and scan duration, and marks each identity as reconciling or not.

## Signal decision and the shared setup score

There is still **one signal engine**. The existing scan (`scanSignalsPreferred`: Exness MTF first, then the labelled Deriv/Yahoo fallback, then `localDecision` and `validateAsterSignal`) decides **BUY / SELL / WAIT** and the entry, stop and TP1/TP2 levels. The scanner does not recompute those values.

On top of the engine, `src/scanner/setupscore.ts` computes a weighted **setup score** (0–100):

| Component | Weight | Rule |
|---|---|---|
| Higher-timeframe trend | 20 | H4 and D1, 10 each: trend with the side = 10, leaning = 6, neutral = 3, against = 0 |
| Price action | 20 | Structure with the side 8, confirming candle 6, breakout / pullback / structure change 6. An opposing reversal caps this at 8 |
| Setup quality | 20 | Ordered entry/stop/TP1 8; R:R ≥2 = 6, ≥1.5 = 4, ≥1 = 2; engine MTF confirmed 6 or lean 3 |
| Indicators | 15 | 3 points for each of RSI, MACD, EMA 20, EMA 50 and EMA 200 that reads with the side |
| Entry confirmation | 15 | Selected TF agrees 9 (neutral 4). Fresh live price within 0.5 ATR of entry 6 (2 if price has run past the entry) |
| News & conditions | 10 | Calendar clear 6 (release ahead 3). Volatility normal 4, subdued 2, elevated 1 |

**Classes.** 80–100 is STRONG, 70–79 VALID, 50–69 WEAK and below 50 NO TRADE.

**Overrides (any one forces NO TRADE).** These are:
- engine WAIT
- stale or unavailable selected timeframe
- missing or inconsistent levels
- R:R below 1
- selected TF contradicting the engine side
- live price already past the stop
- inside a high-impact news stand-aside window

**Missing data.** A missing or invalid reading, or a daily-only index reading, gets no score at all (`—`).

**Where the score is used.** The scanner publishes the score per market (`state.scannerScores`).
- The **Signal Analyzer** shows it as "Market Scanner score".
- The **Sniper** dashboard shows it "for comparison — Sniper verifies independently". It never changes Sniper's own status.
- A published score older than 15 minutes is not shown as current (`src/scannerscore.js`).
- Alerts and replay still use the engine's own confidence.

**TP3.** The engine produces no TP3, so the setup preview says "Not provided by the engine".

## Data integrity

- **Stale data.** A reading whose candles are old (`STALE_DATA` / `data_state: 'stale'`), or a stale selected timeframe, shows **STALE**, carries no direction and gets no setup preview. Quotes older than 2 minutes are not used for any check, and no price is shown without a live tick.
- **Disconnected states.** A banner appears when the data feed or the signal service is disconnected. When the feed comes back, the scanner reads again once.
- **Duplicates.** A setup is recorded once, keyed by symbol, side, entry and generation time. The same open setup re-read on a later scan is not a new record. A setup is recorded only after the analyses its score uses (selected TF, H4, D1) have answered, so the history keeps the same score the table shows.
- **Network use.**
  - Timeframe analyses are cached per timeframe (M1 60 s … D1 1 h) and failures are retried after 2 minutes.
  - At most 2 requests run at a time, and analyses start only after the first scan has settled which feed works.
  - While this browser's Deriv connection is known to fail, analyses read through the Shelricktech cloud.
  - Polling stops when the view is left.
- **Validation.** Readings are validated (`validReading`): wrong-symbol readings are refused and malformed fields become `null`. Stored filters, settings and history records are validated on load.

## Files

**Frontend (new).** All in `src/scanner/`:
- `types.ts`, `model.ts`, `setupscore.ts`, `priceaction.ts`, `history.ts`, `store.ts`, `styles.ts`
- `ScannerApp.tsx`, `mount.tsx`
- `components/{ui,Header,Metrics,FiltersBar,ScannerTable,IntelligencePanel,HistoryPanel,AutomationPanel}.tsx`

Also new: `src/scannerscore.js`.

**Frontend (changed).**
- `src/main.js`: mounts the scanner, adds `signalCellFor`, `marketStateFor` and the scanner deps, and passes scores to SA and Sniper.
- `index.html`: the `#view-markets` scanner root; old 6-column `#mktTable` CSS removed; score rows added to SA and Sniper.
- `src/hostedscan.js`: `browserPaused()`.
- `src/signalanalyzer.js` and `src/sniperdashboard.js`: score display.

**Build.**
- `package.json`: `react`, `react-dom`, `typescript`, `@types/react`, `@types/react-dom`, `@vitejs/plugin-react` ~5.2, and the `typecheck` script.
- `tsconfig.json` (strict) and `vite.config.js` (React plugin). The single-file build is unchanged. (`tsconfig.json` is a development file; the PC update package does not need it at runtime.)
- CI runs `npm run typecheck`.

**Backend.** No backend, API, auth, database, broker or environment changes.

**Tests.**
- New: `tests/platform/market-scanner.test.mjs`.
- Updated for the scanner DOM: `tests/platform/hosted-markets.test.mjs` and `tests/smoke.mjs`.
- `NODE_ENV` define added to the esbuild bundles in the hosted-markets, branding and app-shell tests and in smoke.

## Deployment

1. Install and type-check: `npm ci && npm run typecheck`
2. Build: `npm run build` (commit `dist/`; CI checks that it matches a fresh build).
3. Test: `npm test`
4. **PC app.** Install the refreshed `FREDRICK_AURUM_LOCAL_UPDATE.zip` (pinned by the november30 manifest), then open http://127.0.0.1:8788/app → Markets.
5. **Render.** Unchanged (`npm ci && npm run build`).
