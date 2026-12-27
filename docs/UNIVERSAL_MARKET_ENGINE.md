# Universal Market Execution Intelligence Engine — Delivery Notes

Date: 2026-12-27 · Repository: `frednjogu4/SHELRICKTECK-ANALYSIS`
Status: **Phases 1–3 implemented (analysis layer). Phase 4 (broker execution /
live activation) deliberately NOT implemented — locked at preflight only.**

This integrates into the existing platform. It does not create a separate
application, a second chart, a conflicting signal engine, or a new order path.

---

## Architecture summary

```
Closed candles (existing MCC chart feed; seconds or milliseconds)
        │
        ▼
server/lib/universalmarket.js  (pure, deterministic, no I/O)
  ├─ normalizeUniversalCandles     validation + time normalization
  ├─ prepareUniversalContext       aligned EMA/ATR/ADX/RSI/MACD series,
  │                                Donchian, swings, prev-day, volume ratio
  ├─ classifyRegimeAt              9-regime classifier (documented precedence)
  ├─ scoreComponentsAt             unified 0–100 BUY/SELL evidence scoring
  ├─ strategy evaluators           momentum · mean-reversion · trend-following
  │                                pairs · breakout · grid (see defaults below)
  ├─ evaluateUniversalMarket       AUTO selection (abstains on conflict/stale)
  ├─ scanUniversalEvaluations      batch helper + dedupe keys for a worker
  ├─ simulateUniversalHistory      no-look-ahead historical simulation
  ├─ walkForwardUniversalHistory   fixed-rule holdout split (no fitting)
  └─ executionReadiness            preflight checklist — NEVER authorizes
        │
        ▼
src/command/components/UniversalMarketPanel.tsx   (MCC “Universal Market
        Intelligence” panel below the MA Crossover Monitor; strategy selector)
```

**Reuse (no duplicated conventions):** aligned ATR/ADX + pip sizing from
`server/lib/macrossover.js`; EMA alignment, `sessionContext`, `volumeContext`
and timeframe seconds from `server/lib/trendcore.js`; `emaSeries` from
`indicators.js`. Parity is test-enforced: aligned RSI/MACD last values equal
`rsi()`/`macd()`, ATR/ADX equal `atr()`/`adx()` to <1e-9.

**Authoritative neighbours (unchanged):** gated trendcore scanner
(`SIGNALS_ONLY`), Strategy Builder MTF analysis (`src/strategy`), house S1
decision (`src/sniperdesk`), execution panel/store (`src/execpanel`,
`src/manual`), release policy (`BROKER_SCOPE.financialTransactions=false`).

### Strategies and defaults

| Strategy | Default | Rule sketch (all on closed bars) |
|---|---|---|
| Trend following | ON | EMA20/50 alignment + price side + slope + separation |
| Momentum | ON | RSI(14) ≥55/≤45 ∧ MACD-hist sign ∧ ROC(10 bars) ≥0.25 ATR; climax guard |
| Breakout | ON | Last close beyond prior 20-bar Donchian by ≥0.1 ATR (+ volume if verified) |
| Mean reversion | OFF* | ≥1.25 ATR stretch from EMA50 + RSI extreme + confirmation candle; TP back at the mean |
| Pairs | OFF* | Log-ratio z ≥2 over 60 bars → long/short legs stated, z-stop, mean target |
| Grid | OFF | Fixed 0.5-ATR step bracket over ±5 levels; **no martingale, never directional** |

\* Implemented and unit-tested, but disabled by default per the brief’s
recommendation (“start with Momentum, Trend Following and Breakout, then
introduce Mean Reversion and Pairs after validation”). Enable explicitly in
config after reviewing out-of-sample results — the dashboard selector shows
the exact abstention reason while they are off.

### Regimes

`STRONG_BULLISH/BEARISH_TREND` (ADX + separation + slopes + price side agree) →
fresh `BREAKOUT` → `HIGH_VOLATILITY` (ATR ≥2× median) → `CONSOLIDATION`
(20-bar range ≤2 ATR) → `RANGING` (ADX ≤20, separation <0.25 ATR) →
`LOW_LIQUIDITY` (only with verified volume evidence) → `WEAK_*_TREND` →
`UNCERTAIN`. AUTO selection only considers strategies suitable for the regime
and abstains on conflicts within a 5-point score gap.

### Scoring

Directional components (trend .25, momentum .20, structure .15, breakout .15,
entry quality .15, volume .10) each emit separate BUY/SELL evidence 0–1.
Unavailable components **abstain** (zero weight, recorded) — provider volume
is never estimated. Scores are model ratings, **not probabilities**.

### Safety

- `executionReadiness()` mirrors the brief §8 checklist (auth, explicit
  DEMO/REAL mode, identity, balance, live quote age, spread, daily-loss /
  drawdown flags, emergency stop) and **always** returns
  `executionAuthorized: false`. REAL mode returns
  `REAL_TRADING_NOT_ACTIVATED`. Even a fully satisfied DEMO preflight is only
  `eligibleForGatewayPreview` — the existing centralized gateway remains the
  sole order path, untouched.
- Stale candles (>2× timeframe), spread beyond the instrument spec maximum,
  insufficient/invalid data, and forming candles (excluded from confirmation)
  all fail closed to WAIT with exact reasons.
- No credentials, sockets, storage or fetch anywhere in the new code;
  no `server/app.js` change (rollback ledger untouched).

---

## Configuration

`validateUniversalConfig(input?)` — strict (unknown keys and invalid ranges
throw `TypeError: INVALID_UNIVERSAL_CONFIG`). Defaults: EMA 20/50 (trend 200),
ATR/ADX/RSI 14, Donchian 20, risk = 1.5×ATR stop with 2R/3R targets (min RR
1.5), AUTO minimum score 60 with a 5-point conflict gap, costs
spread/commission/slippage 0 pips.

Instrument specification is **caller-supplied, never assumed**:
`spec: { digits, tickSize, pipSize, minVolume, volumeStep, maxSpread }`.
Levels snap to `tickSize` when provided, else to `digits`. Pip results use the
spec pip size (or the repo digits table) — no instrument is hard-coded.

Timeframes: `M1 M5 M15 M30 H1 H4 D1` (shared `TREND_TIMEFRAME_SECONDS` map).
The selected timeframe drives the decision; `htfCandles` may be supplied for
evidence-only context (never a gate). Previous-day high/low/close and
previous-hour return are computed from the closed series (`sessionContext`)
and returned on every evaluation.

## Files

New:
- `server/lib/universalmarket.js` — engine (matrix, regimes, scoring, simulation, preflight)
- `server/lib/universalmarket.d.ts` — TypeScript declarations
- `server/tests/universalmarket.test.mjs` — 21 engine acceptance tests
- `tests/platform/universal-market-wiring.test.mjs` — 6 dashboard wiring tests
- `src/command/components/UniversalMarketPanel.tsx` — MCC panel + pure view-model
- `docs/UNIVERSAL_MARKET_ENGINE.md` — this document

Modified:
- `src/command/CommandApp.tsx` — one Panel block (`mccUniversal`) + import

**No database migrations. No new environment variables. No server routes.**

## Historical validation

`simulateUniversalHistory`: signal at bar *i* uses data ≤ *i* only, entry at
bar *i+1* open, SL/TP from the plan with SL-first on same-bar ties, one
position at a time, costs deducted once per round trip. Metrics: trades,
win rate, profit factor, net (price + pips), expectancy, avg R, max drawdown.
`walkForwardUniversalHistory` evaluates the identical fixed rules on a holdout
segment (no parameter fitting is performed) and reports segments separately.
Prefix-stability is tested: appending bars never rewrites closed trades, and
re-running is byte-identical (refresh-safe dedupe via `universalSignalKey`).
Simulated results are labelled as such everywhere; they are not broker
performance and prove nothing about live profitability.

## Test results (this change)

- Engine: `node --test server/tests/universalmarket.test.mjs` — **21/21**
  (config strictness, indicator parity vs independent lib values, strong
  up/down regimes + plans, chop abstention, breakout, momentum both sides,
  mean-reversion gated + enabled, pairs legs/z-stop, grid disabled/bracket,
  stale/insufficient/invalid fail-closed, spread block, forming-candle
  exclusion, tick rounding, idempotence, next-open/no-look-ahead/prefix
  stability, pip costs, holdout split, preflight never-authorizes incl. REAL
  block, scan dedupe)
- Wiring: `node --test tests/platform/universal-market-wiring.test.mjs` — **6/6**
  (instrument/timeframe refresh, ordered plan levels, explained WAIT,
  loading/failed/insufficient states, grid abstention text, stale labelling)
- Regression: full CI (Node 22/24, Python 3.11/3.13) on the PR before merge;
  `tsc` clean locally.

## Deployment

None required beyond the normal release flow: the panel rides the existing
MCC build (`npm run build:all` + package refresh, as with every MCC change).
No worker schedule, cron, or server change. The Cloudflare staging publish
token rotation (audit finding 1.1) remains an independent owner action.

## Known limitations (explicit)

1. **Backend scanner loop not rewired.** `scanUniversalEvaluations()` is the
   pure batch/dedupe core a worker can drive with bounded concurrency, but
   the running backend worker (`snipersignalworker`) still drives the house
   engine only. The MCC panel recomputes on the existing chart refresh cycle.
   Wiring the universal matrix into that worker is a follow-up, deliberately
   not attempted against the live scanner in this change.
2. **Pairs needs two instruments.** The single-chart MCC surface has one
   instrument’s candles, so the panel honestly reports pairs as unavailable
   there; the engine evaluates pairs when a caller supplies both legs.
3. **News is not an engine input.** Economic-calendar restrictions exist in
   the preflight only as caller-supplied risk flags; the matrix itself does
   not consume news (the MCC calendar panel remains the news surface).
4. **No paper-trade feed.** Universal signals are not automatically written
   into the existing paper system; simulation (`simulateUniversalHistory`)
   is the validation path in this change.
5. **Phase 4 is locked.** No broker submission path was added or modified.
   Activation requires the separate acceptance in §8 of the brief (verified
   DEMO adapter on Windows/MT5, reconciliation, owner authorization per
   account/mode) — none of which this change claims.
6. Executable bid/ask and real volume remain **provider-dependent**: when the
   feed cannot verify them, the engine abstains on those components instead
   of estimating (unchanged repo-wide finding).

## Rollback

Additive and reversible: revert the feature commits (or simply remove the
`mccUniversal` Panel block + import in `CommandApp.tsx` and delete the three
new engine/panel files). No data migration exists to unwind, no stored state
is written by the new code, and no existing engine behaviour changes if the
panel is removed.
