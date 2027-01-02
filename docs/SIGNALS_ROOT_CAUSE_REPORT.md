# Signals engine — root-cause report and repair (29 Dec 2026)

Scope: Signals page (Signal Analyzer), Market Scanner, seven-timeframe engine, Sniper analytical feed.
Mode: **ANALYSIS_ONLY is unchanged.** No order, close, modify or execution path was added or enabled; no broker
credentials, account settings, journals, private stores or emergency controls were touched.

## 1. Request flow (as traced)

```
Signals view ─ initSignalAnalyzer (src/main.js) ─ mountSignalAnalyzer (src/signalanalyzer.js)
  refreshAnalysis()
    ├─ candles(symbol, granularity, 400)
    │     PC + MT5 connected → bridge.bridgeHistory (Exness MT5 local, read-only)   ← now first
    │     otherwise / fallback → historyCandles → POST /api/history/candles
    │          PC: server/app.js → derivfeed (validatePublicCandles) | indices (Yahoo daily)
    │          Website: cloudflare/worker.js → Deriv socket (validatePublicCandles) | Yahoo daily
    ├─ buildAnalysis (signalanalyzermodel) → server/lib/analyzer.analyzeTimeframe
    │     contract: server/lib/analysiscontract (OHLC, order, alignment, freshness, closed candles)
    ├─ scan([symbol]) → scanSignalsPreferred
    │     PC + MT5 → exnessSignalFor per market (bridge candles → analyzer + localdecision + signalgates)
    │     PC      → apiSignalScanRequest → POST /api/signals/scan
    │     Website → createHostedScanner (in-browser Deriv) → cloud /api/signals/scan for failures
    ├─ mtfCandles × 7 (1m 5m 15m 30m 1h 4h 1D) → loadMultiTimeframeAnalysis (signalanalyzermtfmodel)
    └─ GET /api/health, /api/sniper/signals/status, /api/sniper/signals/history (read-only)
```

## 2. Root causes found

| # | Defect | Where | Effect the user saw |
|---|--------|-------|---------------------|
| 1 | `buildSignal`/`summaryCards`/`evidenceRecord` dereferenced indicators of an **INVALID_DATA** analysis (one malformed provider bar) → `TypeError` inside `refreshAnalysis`; there was no `finally`, so `busy` stayed `true` | signalanalyzermodel.js, signalanalyzer.js | Page stuck on "Analyzing…", Analyze button disabled, polling silently stopped — the **freeze / blank page** |
| 2 | `refreshAnalysis` awaited candles and scan with **no deadline**; one request that never answered blocked every later refresh | signalanalyzer.js | Freeze; refresh "broken" |
| 3 | `historyCandles` had no timeout | main.js | Same as 2 for chart/history |
| 4 | Seven-timeframe loader used `Promise.allSettled` over seven reads **with no deadline** | signalanalyzermtfmodel.js | Multi-timeframe panel never completed |
| 5 | Exness scan read markets with **no per-market bound** | main.js `scanSignalsPreferred` | Scan slow / stalled by one symbol |
| 6 | Website scan: **one failed chunk threw away every other chunk's results** | main.js `apiSignalScan` | Scanner empty on the website although most markets answered |
| 7 | Hosted (in-browser) scanner awaited each market read with no deadline | hostedscan.js | Website scan could hang |
| 8 | Health panel hard-coded a port in its text | signalanalyzer.js | Misleading diagnostics on a different port |
| 9 | ~~History route lacks OHLC validation~~ — **false positive**: both runtimes already refuse incoherent series at the provider boundary (`validatePublicCandles` → `strictCandleSeries`). Now covered by a regression test instead. | — | — |
| 10 | `/api/history/candles` answered every stock index with a bare `unknown_symbol` (Worker) or sent it to Deriv and returned `feed_unavailable` (PC — the catalogue lists index CFDs **with no Deriv code**, and the route matched the key only) | server/app.js, cloudflare/worker.js | US30/NAS100/GER40… "no data", local vs Cloudflare inconsistent |
| 11 | With MT5 connected, the single-timeframe chart read Deriv while the scan/MTF read Exness MT5 — **two providers combined in one verdict** | main.js `initSignalAnalyzer` | Contradictory BUY/SELL vs chart |
| 12 | No single decision state: a WAIT/NO_SIGNAL did not say *why*; stale or invalid data could still look like a reading | signalanalyzermodel.js, signalanalyzer.js | "BUY/SELL/WAIT missing" |

## 3. Fixes

* **`src/asyncguard.js` (new):** `withDeadline` (rejects with `DEADLINE_EXCEEDED`, always clears its timer, converts
  synchronous throws), `retryDelayMs` (5 s → 10 s → 20 s → 40 s → 60 s cap), `mapBounded` (concurrency-limited,
  never rejects, input order).
* **refreshAnalysis:** every external call bounded (candles 25 s with the HTTP read itself at 22 s, scan 30 s, MTF frame 25 s, health/JSON reads 12 s);
  `try/catch/finally` always resets `busy`, `aria-busy` and the Analyze button; per symbol+timeframe dedupe
  (`busyKey`); a request token discards answers for an older selection; bounded exponential retry with the reason
  and next attempt shown; previous analysis kept and labelled "Previous analysis (latest refresh failed)".
* **Model:** `usableAnalysis` guards every consumer; `analyticalDecision` yields exactly one of
  **BUY · SELL · WAIT · INSUFFICIENT DATA · STALE · DATA UNAVAILABLE · ERROR** with the exact reason; BUY/SELL only
  when the validated scan is `ANALYSIS COMPLETE`, confirmed, gated, and the timeframe agrees; `signalValidity` shows
  the closed candle, next re-evaluation and STALE withdrawal time. Scores remain labelled as rule agreement, never
  win probability. A scan and a chart from different providers produce WATCH (no confirmation).
* **Seven timeframes:** a per-frame deadline; a missing frame fails alone with its reason; the six others are
  evaluated; conflicts between current frames are shown even while the aggregate is withheld (the aggregate is
  still published only when all seven feeds are current — unchanged contract).
* **Scanning:** Exness per-market 20 s bound; hosted per-market 30 s bound returning an explicit failure that the
  cloud fallback retries; website chunk isolation (throws only when every chunk fails). Existing in-flight dedupe and
  429 handling unchanged.
* **History parity:** index symbols on `/api/history/candles` — D1 from Yahoo Finance daily bars (same source and
  cache as the index scan), keyed to their trading date by `dailyHistoryCandles` (prices untouched, no resampling),
  labelled `yahoo-public-daily`; intraday refused with `422 intraday_unavailable` and a reason. Identical on the PC
  server and the Worker.
* **Single provider per analysis:** with MT5 connected the chart reads MT5 first; if that fails, the whole analysis
  falls back to the public history — never a mix.
* **Dashboard:** new decision chip (`cardDecision`), decision + reason + validity on the signal card
  (`sigDecision`, `sigDecisionReason`, `sigValidity`); health shows the origin actually in use.

## 4. Local vs Cloudflare

| Capability | PC app (server/server.js) | Website (cloudflare/worker.js) |
|---|---|---|
| Deriv public candles | yes (server socket) | yes (Worker socket / browser) |
| Exness MT5 read-only | yes (local bridge) | **no** |
| Index D1 history | yes (Yahoo daily) | yes (Yahoo daily) |
| Index intraday | refused, 422 | refused, 422 |
| Continuous scanner + SQLite signal DB | yes | **no** — on-demand scans only, nothing persisted |
| Orders / execution | disabled (ANALYSIS_ONLY) | disabled (read-only routes) |

## 5. Tests

`tests/platform/signal-engine-repair.test.mjs` (29 tests): deadlines and backoff; bounded concurrency; INVALID_DATA
never throws; BUY, SELL, WAIT, INSUFFICIENT DATA, STALE, DATA UNAVAILABLE, ERROR; provider mismatch; validity
window; mounted page: malformed data, provider timeout, scanner timeout, engine exception, retry/recovery, dedupe,
stale-answer discard, timeframe switch, dispose/remount, origin text; missing timeframe; timeframe conflict;
multi-market hosted scan with a hung market; website chunk isolation; daily index contract; PC/Worker parity for
index D1/intraday (with the production symbol map) and for incoherent provider series; ANALYSIS_ONLY guard.

## 6. Known limitations

* The live providers (Deriv, Yahoo) are not reachable from the build sandbox; runtime checks there verified bounded,
  explicit failures and the provider-free paths (index intraday 422 in ~4 ms). Live data must be confirmed on the PC.
* Stock indices have only **daily** free public candles; intraday index analysis requires the MT5 bridge.
* `/api/signals/analyze` on the PC still returns 502 for indices (pre-existing, unchanged here).
* Exness scanning is still sequential (now bounded per market); `mapBounded` is available for a later change.
* No exchange-holiday calendar is configured.
