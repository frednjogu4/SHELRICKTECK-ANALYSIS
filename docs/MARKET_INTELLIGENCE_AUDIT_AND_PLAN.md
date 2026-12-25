# Market Intelligence — audit, plan and Increment 1 delivery report

**Date:** 2026-12-25 · **Scope:** the "Complete Market Intelligence, Automated Analysis & Signal Quality Enhancement" brief
**Mode:** `ANALYSIS_ONLY` · `executionAvailable: false` · `automaticEntries: false` · `automaticClosures: false` · `realExecution: false`

This brief is delivered in increments, one PR each, as the owner asked for the earlier master prompt (audit first, then
one phase per PR). **Increment 1 (this PR)** is the server-side analysis core with its tests, API and this report.
The dashboard UI is **Increment 2**, because any UI change needs `npm run build:all` and the full re-ship order.
Nothing in this PR changes a broker path, a gate, a policy file or an existing store.

---

## A. Existing architecture audit (what was there before this PR)

Read together with `docs/MASTER_PROMPT_REPOSITORY_AUDIT.md`, `docs/MASTER_PROMPT_ARCHITECTURE.md` and
`docs/ALL_MARKETS_SIGNAL_CHECK.md` (PR #150 / #163).

| Area | Where | Finding |
| --- | --- | --- |
| Market data | `server/lib/derivfeed.js` | Keyless Deriv public WebSocket; TTL cache, in-flight dedupe, 4-slot concurrency cap, retries. Candles carry **no volume** (`candlevalidation.js` sets `volume: 0` meaning *absent*). Granularities 60 s … 86 400 s, so 1M, 5M, 15M, 30M, 1H, 2H, 4H and 1D are all published. |
| Indices | `server/lib/indices.js` | US30, NAS100, US100 (alias), SPX500, GER40, UK100 come from Yahoo's public **daily** chart only. No intraday source. |
| Catalogue | `server/lib/symbols.js` | 26 fixed instruments. No oil, gas, stocks or ETFs. "US500" is named SPX500. |
| Indicators | `server/lib/indicators.js`, `indicators.ext.js`, `v2/technical.js` | Reference SMA/EMA, **Wilder** RSI and ATR, MACD with a correct signal series, Bollinger, ADX(+DI/−DI), session VWAP, PSAR. The earlier audit (IND-1) counted 7 RSI and 5 ATR copies across engines; `server/v2/signals.js` RSI/ATR are not Wilder. |
| Decision engines | `analyzer.js`, `tfevaluation.js`, `signalgates.js`, `forexanalyst.js`, `proscalper.js`, `strength.js`, `snipersignalstrategy.js` | At least six engines. BUY/SELL is gated by #147 (`signalgates.js`) on the scan/analyze surfaces. Watchlist, Pro Scalper, Intel and Market State do not use the gates. |
| Scanners | `server/lib/snipersignalworker.js` | A durable, signals-only worker: catalogue instruments with a Deriv code, six timeframes, 30 s cycles, SQLite with fencing. It produces Sniper strategy signals, not market-condition classification. |
| Intelligence Centre (UI) | `src/intel/` (2 800 lines TS) | The existing "AI Market Intelligence" dashboard. Its technical engine (`src/intel/technical.ts`) runs **in the browser** on the Chart Desk indicators (`src/chartdesk/indicators.ts`); its universe follows the catalogue and Watchlist; its history is kept in browser localStorage. A second indicator stack, separate from `server/lib/indicators.js`. |
| News | `server/lib/newsintel.js` + `server/newsintelapi.js` | Calendar (Trading Economics when keyed, else the ForexFactory weekly JSON), feeds, central banks, health. Events carry previous/forecast/actual, source and verification. |
| Security | `localsecurity.js`, `hostedguard.js`, `releasepolicy.js` | Loopback + token for `/api/*`; the hosted guard refuses every non-listed POST on Render/Railway; release policy is `ANALYSIS_ONLY`. |
| Hosted site | `cloudflare/worker.js` | Allow-list of read-only routes, otherwise 501. No background execution. |

## B. Defects and gaps found

| # | Finding | Status |
| --- | --- | --- |
| B1 | No module computed Stochastic, Stoch RSI, Williams %R, CCI, ROC, Momentum, Keltner, Donchian, historical volatility, Aroon, Supertrend, Ichimoku, OBV, MFI or CMF. | **Fixed** in `server/lib/intel/indicatorsuite.js`, one definition each. Existing references are reused, not copied. |
| B2 | No engine read 2H or 30M; nothing produced an eight-timeframe alignment matrix. | **Fixed** (`engine.js`). |
| B3 | Indicator agreement was counted per indicator in places, so correlated oscillators could look like independent confirmations. | **Fixed for the new engine:** one vote per family. The older engines are unchanged (see K). |
| B4 | Volume-based studies had no notion of *unavailable* volume vs zero. | **Fixed:** `volumeKind` is `exchange`, `tick` or `unavailable`. Unavailable volume is reported as **missing**, never as negative. |
| B5 | No market registry: availability was a fixed list, and catalogue instruments the provider stopped listing were not reported. | **Fixed** (`registry.js`): built-in list + live Deriv active symbols + daily index sources, de-duplicated by provider code. |
| B6 | No record of market-condition history or later outcomes. | **Fixed** (`store.js`, new `server/data/intel.sqlite`). |
| B7 | Found while testing this PR: Deriv's live list names `R_75`, the catalogue names it `VOL 75`, so a name-based merge counted one market twice. | **Fixed before commit:** de-duplication by provider code, covered by a test. |
| B8 | Oil, natural gas, stocks and ETFs have **no configured provider**. | **Reported, not faked:** these categories show as unavailable with the reason. Twelve Data or FMP adapters are the next step (D). |
| B9 | The owner's uploaded scaffold (`feedrouter.js`, `singleflight.js`, `viewlease.js`, `readonlyguard.js` at the repo root) is not imported anywhere. | Left untouched. It belongs to the UI test-failure track described in `SHELRICKTECK_ANALYSIS.md`. |
| B11 | Two indicator stacks: server (`server/lib/indicators.js`) and browser (`src/chartdesk/indicators.ts`, used by the Intelligence Centre and Chart Desk). Their results are not cross-checked. | **Planned** (Increment 2): a parity test on shared fixtures, then the Intelligence Centre reads `/api/intel/analyze` on the PC. |
| B10 | The repo-root review `SHELRICKTECK_ANALYSIS.md` reports 59 failing Node tests. | Not reproduced on this branch: see I. That review was written without a checkout (its §6). |

## C. New modules and modified files

```mermaid
flowchart LR
  subgraph Providers
    D[Deriv public WS<br/>derivfeed.js]
    Y[Yahoo daily<br/>indices.js]
    N[News intel service<br/>newsintel.js]
  end
  R[registry.js<br/>dynamic market list]
  F[frames.js<br/>per-TF closed candles]
  I[indicatorsuite.js<br/>families A-E]
  P[pricestructure.js<br/>swings, BOS/CHoCH, S/R,<br/>algorithmic candidates]
  E[engine.js<br/>matrix + evidence score]
  S[scanner.js<br/>rate limit, breaker,<br/>retry, single-flight]
  DB[(intel.sqlite<br/>store.js)]
  RS[research.js<br/>walk-forward]
  API[routes.js<br/>GET /api/intel/*]
  D --> R
  D --> F
  Y --> F
  R --> S
  F --> S
  F --> E
  I --> E
  P --> E
  N --> E
  S --> E
  S --> DB
  E --> API
  DB --> API
  F --> RS
  RS --> API
```

**New (server/lib/intel/):**

| File | Purpose |
| --- | --- |
| `indicatorsuite.js` | All indicator families A–E; `closedOnly()`; volume-kind rules. |
| `pricestructure.js` | Family F/G: confirmed pivots, HH/HL/LH/LL, BOS/CHoCH, S/R clusters, breakouts, failed breakouts, retests, consolidation, candlestick patterns, Fibonacci, previous day/week high-low, session ranges. Also liquidity-sweep, FVG, order-block and supply/demand **candidates**, labelled `interpretation: 'algorithmic'`. |
| `engine.js` | Timeframe readings, alignment matrix, family votes, weighted evidence score, classification, explanation. |
| `registry.js` | Dynamic market registry and category filter. |
| `frames.js` | Per-provider, per-timeframe candle fetch with a short cache and sanitised errors. |
| `scanner.js` | Background scanner: interval slots, single-flight, crash recovery, bounded concurrency, token-bucket rate limit, exponential backoff with jitter, circuit breaker, outcome bookkeeping. |
| `store.js` | SQLite store (new file, additive `CREATE TABLE IF NOT EXISTS`) plus an in-memory twin. |
| `research.js` | Walk-forward evaluation, chronological splits with an embargo, metrics, calibration bins, naive baseline. |
| `service.js` | Lazy wiring: nothing connects, opens or starts until first used. |
| `routes.js` | GET-only HTTP API. |

**Modified:** `server/app.js` gets one import and a mount after local security and the hosted guard. The rollback
manifest declares that amendment. `.env.example` documents the four `INTEL_*` settings. The two local update
packages are refreshed.

**Tests (new):** `server/tests/intel-indicators`, `intel-engine`, `intel-registry-scanner`, `intel-research` and
`intel-api` (`.test.mjs`), plus `helpers/intel-fixtures.mjs`.

## D. Provider integration status

| Provider | Status in this PR | Instruments | Timeframes | Limits (published) | Auth | Licensing / limitations |
| --- | --- | --- | --- | --- | --- | --- |
| **Deriv public WS** | **Integrated** (existing feed, reused) | Forex, metals, crypto, synthetics, as listed live by `active_symbols` | 1M–1D natively (no resampling) | Not published as a number. The app already caps concurrency at 4 and the scanner adds 120 req/min. | None | No traded volume. Weekend gaps for forex and metals. |
| **Yahoo public chart** | **Integrated** (existing source, reused) | US30, NAS100/US100, SPX500, GER40, UK100 | **1D only** | Unpublished; cached 15 min, scanner 20 req/min | None | Unofficial public endpoint. Daily candles open at the exchange session, not UTC midnight, and are never merged with Deriv. |
| Twelve Data | Not integrated (needs the owner's key) | US stocks/ETFs, forex, crypto, commodities on paid tiers | 1min–1month | Basic: 8 credits/min, 800/day; paid tiers per minute, no daily cap | API key | The Basic plan is for personal or internal use; public display needs a business plan. |
| Alpha Vantage | Not integrated | US equities (EOD on free), FX/crypto intraday on premium | Daily on free; intraday premium | Free: 25 requests/day; premium 75–1 200/min | API key | Returns rate-limit notes inside HTTP 200 bodies, which must be detected. |
| Financial Modeling Prep | Not integrated | Equities, ETFs, indices, commodities | Intraday on paid tiers | Free: 250 calls/day; paid 300–3 000/min | API key | Bandwidth-based fair-use policy. |
| Trading Economics | **Already integrated for the calendar** (keyed, optional) | Economic calendar | — | Plan-dependent | API key (server only) | Key never leaves the server (`newsintel.js`). |
| FRED | Not integrated | US macro series | Release schedule | 120 requests/min per key | API key | Macro context only, not prices. |
| TradingView | Chart widget only (existing) | — | — | — | — | No data API is used. Widget terms only; values are never scraped from the chart. |

Every adapter must normalise to `{ time (UTC seconds, candle open), open, high, low, close, volume }` plus `volumeKind`.
Two providers are never assumed to share candle boundaries, prices or symbol names. The registry keeps each
instrument on **one** provider, and the engine never mixes candles from two.

## E. Indicators implemented and verified

| Family | Indicators | Reference test |
| --- | --- | --- |
| A Moving averages | EMA 9/20/50/100/200, SMA 20/50/100/200, crossovers (EMA9/20, EMA20/50, SMA50/200), price position, EMA20 slope (ATR units), EMA20–50 separation | Closed forms on a ramp; equality with `lib/indicators.js` |
| B Momentum | RSI 14 (Wilder), MACD 12/26/9, Stochastic 14/3/3, Stoch RSI 14/14/3/3, Williams %R 14, CCI 20, ROC 12, Momentum 10 | Hand-derived Wilder RSI (70.464 → 66.249); brute-force definitions for the rest |
| C Volatility | ATR 14 (Wilder), Bollinger 20/2, Keltner (EMA20 ± 2·ATR10), Donchian 20, historical volatility 20 (annualised), regime (ATR vs its 50-bar mean; Bollinger-width percentile) | Closed forms: zero volatility on constant growth; alternating returns give `r·√(n/(n−1))` |
| D Trend strength | ADX/+DI/−DI (Wilder), Aroon 25, Supertrend 10/3, Parabolic SAR 0.02/0.2, Ichimoku 9/26/52 (cloud = spans from 26 bars back) | Directional cases; brute-force Tenkan; warm-up guards |
| E Volume | Volume MA 20, OBV, session VWAP, MFI 14, CMF 20, volume–price divergence | Brute-force OBV, MFI and CMF. Unavailable volume returns no value. |
| F/G Structure | See C (`pricestructure.js`) | Non-repainting pivot test; Fibonacci closed forms; previous-day levels |

Every function returns `null` on insufficient history. Nothing is padded or estimated.

## F. Multi-timeframe analysis

Eight rows (1D, 4H, 2H, 1H, 30M, 15M, 5M, 1M), each computed **independently** from that timeframe's own closed
candles:

- **Direction:** moving-average vote and price-structure vote.
- **Momentum:** Strong, Moderate or Weak, from the momentum family.
- **Condition:** `Confirmed` when direction, momentum and trend agree. `Conflicting` when the row opposes the
  higher-timeframe bias (1D 0.5, 4H 0.3, 2H 0.2). Otherwise `Mixed`.
- **Other fields:** structure, volatility regime, staleness.

The higher-timeframe bias is kept separate from short-term rows. A short-term move against it marks those rows
`Conflicting`, and when the analysis timeframe itself opposes it the classification is **WAIT**
(`HIGHER_TIMEFRAME_OPPOSES`). This is tested.

**Classification** (`INTEL_RULES`, version `intel-rules-2026-12-25`, research defaults, not optimised):

| Component | Weight | Kind |
| --- | --- | --- |
| Higher-timeframe trend | 20 | directional |
| Price action & structure | 20 | directional |
| Momentum | 15 | directional (one family vote) |
| Trend strength | 10 | directional (one family vote, scaled by ADX) |
| Volume | 10 | directional; **missing** when the provider has no volume |
| Support / resistance room | 10 | directional |
| Volatility suitability | 10 | context (scales strength, never sets direction) |
| Data quality | 5 | context |

The classes are:

- **UNAVAILABLE:** analysis-timeframe data is missing, invalid or too short, or less than 50% of the weight is present.
- **WAIT:** market closed, stale data, coverage under 70%, ≥ 35% of the directional evidence opposing,
  higher timeframes opposing, extreme volatility, or a high-impact event for the instrument's currency within
  30 minutes.
- **BULLISH / BEARISH:** |score| ≥ 25 and evidence strength ≥ 30.
- **NEUTRAL:** everything else.

The *evidence strength* (0–100) is **not a probability** and is labelled that way in every API body and explanation.

## G. Automatic scanner status

- **Built and tested:** interval slots, single-flight, skip of a slot that already completed (also after a
  restart), scans left `RUNNING` by a crash are marked `ABANDONED`, concurrency 1–6, per-provider token bucket,
  backoff with jitter, circuit breaker (open → half-open → closed), structured log lines, and a provider outage
  that never fails the scan.
- **Default: off.** Set `INTEL_SCANNER_MINUTES` (≥ 5) on the PC to enable it. It was left off so this PR adds
  no new provider load until the owner opts in. Without it, `/api/intel/analyze` works on demand.
- **Where it can run:**
  - PC local server: yes, while the process runs. It pauses while the computer sleeps.
  - Render: only while the instance is awake (free instances sleep), so not continuous.
  - Cloudflare Worker: **no**, because it has no background execution, and `/api/intel/*` is not on its allow-list.
- **Overlap:** the Sniper signal worker is a second Deriv reader (D, A). Converging the two on one candle cache
  is listed in the plan.

## H. Historical performance validation

`research.js` and `GET /api/intel/research` (1H, 4H or 1D; horizon 1–48 bars; one run at a time; cached 1 h):

- **Bias controls:** walk-forward at each closed bar using only candles closed by then; chronological
  train/validation/test (60/20/20) with an embargo of `horizon` bars; no parameter search; confirmed pivots only.
- **Metrics:** accuracy, precision and recall per direction, false-positive rate, false-alarm-on-flat rate,
  false-negative rate, directional accuracy, confusion matrix, observed hit rate per evidence-strength bin,
  per-regime and per-family agreement.
- **Comparison and reproducibility:** a naive persistence baseline runs on the same points, and the report
  carries the sha256 of its inputs.
- **Labels:** outcome is UP or DOWN beyond 0.5·ATR, otherwise FLAT.

**Validated results: none yet.** This sandbox cannot reach Deriv, so no real-market history was evaluated. The
module was tested for correctness (no look-ahead, splits, hand-checked metrics, reproducibility), and one run on
**generated random-walk data** was used only to time it (444 points in 3.4 s). That run's numbers are meaningless
as accuracy and are not reported as such. **No accuracy improvement is claimed.** The first real run should be
made on the PC (`/api/intel/research?symbol=EUR/USD&tf=1H&horizon=12`), and only the **test** segment, read once,
should be quoted.

## I. Unit and integration test results

Run on this branch after the changes (2026-12-25):

| Suite | Result |
| --- | --- |
| Node, whole suite (`node scripts/run-node-tests.mjs`) | **3 044 tests: 3 037 pass, 7 skipped (the same 7 as before this PR), 0 fail** |
| New Market Intelligence tests (included above) | 36: indicators 10, engine 11, registry/store/scanner 10, research 4, API 1 (corrected in Increment 2; this row first said 37) |
| Python (`tests/`, unittest) | 516 OK, 2 skipped |
| Smoke (`tests/smoke.mjs`) | 387 PASS, ALL GOOD |
| Rollback manifest (`tests/platform/november30-rollback`) | 3/3, with the declared `server/app.js` amendment |
| Update packages (`refresh_local_update_packages.py --check`) | both in sync |

No existing test was skipped, weakened or edited. Two defects were found by the new tests while writing them and
fixed before commit: the registry double-count (B7), and a test fixture that never advanced its feed clock.

## J. Security and data-quality audit

- **Routes:** GET only. Every response carries `mode: ANALYSIS_ONLY`, `executionAvailable: false`,
  `automaticEntries: false`, `automaticClosures: false` and `realExecution: false`. POSTs to `/api/intel/*` are
  not routes (tested), and the hosted guard refuses them before routing.
- **Isolation:** no import from bridge, execution, order, PAT, MT5 or kill-switch modules. `server/lib/intel/`
  imports only indicators, indices, symbols, derivfeed (read), hostedguard (read) and Node built-ins.
- **Gates:** the classification is market condition, not a trade signal. It does not feed the #147 gates, DEMO
  AUTO or Sniper AUTO, and none of them read it.
- **Secrets:** no secret is read, logged or returned. Provider errors are sanitised ("Provider request failed;
  sensitive details suppressed.").
- **Data:** a new, separate `server/data/intel.sqlite` (mode 600, WAL), with additive schema only, git-ignored,
  opened lazily. Tests use temporary paths and assert `server/data` is unchanged.
- **Data quality:** closed candles only; OHLC and timestamp validation; staleness relative to granularity;
  market-closed kept distinct from stale; gap share; history length. Missing evidence lowers coverage and is
  never scored as negative.
- **News:** only provider-published values (previous/forecast/actual) are passed through. Missing news is reported
  as unavailable.

## K. Remaining limitations

1. **Dashboard UI integration — delivered in Increment 2.** See `docs/MARKET_INTELLIGENCE_INCREMENT2_REPORT.md`. The existing Intelligence Centre (`src/intel/`) now reads verified `/api/intel/*` responses, shows the eight-timeframe matrix, indicator-family evidence, market registry, server history, walk-forward research and deployed commit SHA, and shares the indicator suite with the server. The Cloudflare Worker serves the bounded static registry only and answers `501 unsupported_service` for the analytical routes.
2. **Missing providers:** oil, natural gas, stocks and ETFs (needs the owner's Twelve Data or FMP key).
3. **Indices** have 1D only, so their intraday rows are UNAVAILABLE.
4. **Deriv has no volume,** so the volume family is missing for every Deriv market (coverage 90%).
5. **The older engines** (Watchlist, Pro Scalper, Intel, Market State, v2 signals) still use their own
   indicators. Migrating them to `indicatorsuite.js` is a later increment that will touch the #147 surfaces and
   needs the owner's gate decision (options 1–3 in `docs/ALL_MARKETS_SIGNAL_CHECK.md`).
6. **Unvalidated:** the weights and thresholds are research defaults, and the score is not calibrated.
7. **Scanner overlap** with the Sniper signal worker: two Deriv readers.

## L. Deployment readiness

| Target | Ready? | Notes |
| --- | --- | --- |
| PC local server | **Yes, analysis API** | Restart the server after updating. Optional: `INTEL_SCANNER_MINUTES=15`. |
| Render | Yes (read-only GETs) | Scanner stays off unless set; it will not be continuous on a sleeping plan. |
| Cloudflare staging | Unaffected | No Worker change. Staging deploys remain blocked until `CLOUDFLARE_ACCOUNT_ID` is set. |
| Production | **Not requested** | No production deploy without the owner's approval. |

## Plan for the next increments (file by file)

| Inc. | Files | Content |
| --- | --- | --- |
| 2 | `src/intel/technical.ts`, `src/intel/overview.ts`, `src/intel/IntelCentre.tsx`, `src/intel/history.ts`, `tests/platform/intel-centre-engine.test.mjs` (new) | **Upgrade the existing Intelligence Centre**, not a new view. On the PC it reads `/api/intel/overview`, `/analyze` and `/history`: overview, analysis table, detail panel (matrix, indicators, structure, S/R, volume, economic context, conflicts, explanation), server-side history. The browser engine stays as the hosted-site fallback, labelled as such. A parity test checks Chart Desk vs server indicators on shared fixtures, and the dashboard values come from the API response, with a test. DOM APIs only. Rebuild and re-ship. |
| 3 | `server/lib/intel/frames.js`, `server/lib/intel/providers/twelvedata.js` (new), `.env.example` | Keyed adapters (Twelve Data first) with normalisation, 200-with-error detection, per-provider limits. Adds stocks, ETFs and energy when the owner adds a key. |
| 4 | `server/lib/snipersignalworker.js` (read path only), `server/lib/intel/frames.js` | One shared candle cache for both scanners. |
| 5 | `server/v2/signals.js`, `server/lib/proscalper.js`, watchlist/intel engines | Move to `indicatorsuite.js` (Wilder everywhere). Requires the owner's gate decision first. |
| 6 | `server/lib/intel/research.js` | First real-history report from the PC, test segment quoted once; calibration study before any probability wording. |

## API reference (Increment 1)

All routes are `GET`, need the local API token like every `/api/*` route, and return `no-store` JSON with the
read-only flags.

| Route | Query | Returns |
| --- | --- | --- |
| `/api/intel/registry` | `category` (forex, metals, indices, commodities, stocks, etfs, crypto, synthetics), `available=true\|false` | Providers with status, per-category totals, duplicates found, instruments with provider/timeframes/volume kind/availability reason |
| `/api/intel/analyze` | `symbol`, `tf` (default 1H) | Classification, evidence score, evidence strength, coverage, conflict, components with weights and stance, missing and conflicting lists, 8-row matrix, per-timeframe indicator and structure readings, economic context, explanation |
| `/api/intel/overview` | — | Totals, provider status, last successful scan, condition counts, warnings, table rows (Market / Direction / Trend / Momentum / Volatility / Confidence / Status) |
| `/api/intel/history` | `symbol`, `tf`, `limit` ≤ 500 | Past classifications with previous class, scores, timestamps and later outcome (exact bar only) |
| `/api/intel/scanner` | — | Background on/off, interval, environment note, recent scans, breaker states |
| `/api/intel/research` | `symbol`, `tf` (1H, 4H, 1D), `horizon` 1–48 | Walk-forward report: segments with engine and baseline metrics, calibration bins, regime and family breakdowns, inputs hash, disclaimer |
