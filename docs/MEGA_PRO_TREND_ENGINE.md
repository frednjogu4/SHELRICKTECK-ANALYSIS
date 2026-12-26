# MEGA PRO — Advanced Trend Following Intelligence Engine

Owner request (25 Dec 2026): a real-time moving-average-crossover trend engine —
automatic market scanning, multi-timeframe confirmation, BUY / SELL / HOLD /
WAITING FOR CONFIRMATION states, chart markers and entry/SL/TP levels, risk
controls, and a historical backtester — integrated into the existing Sniper
Desk, scanner, dashboard and signal worker. **No duplicate engine was built:**
one pure decision core is shared by every surface, and real-money execution
remains exactly as disabled as before (see *Safety* below).

## Architecture (one core, four surfaces)

| Surface | File | Role |
|---|---|---|
| Pure decision core | `server/lib/trendcore.js` | Config validation, aligned EMA/SMA series, closed-bar crossovers, RSI/MACD/ADX/ATR/Bollinger snapshot, previous-day/hour context, support/resistance, strength formula, swing/ATR stop plan. No I/O; imported by server and browser alike. |
| Worker shaping | `server/lib/trendengine.js` | Turns a core decision into a durable scanner signal (content-hash id, SIGNALS_ONLY, evidence block). |
| Durable worker lane | `server/lib/snipersignalworker.js` | Second pass per cycle over the *same cached reads* as the breakout lane (bounded HTF fetch only where a fresh crossover exists). Commits through the same lease-fenced store; failures are counted (`trendErrors`) and never pause the breakout lane. |
| Sniper Desk | `src/sniperdesk/decision.ts` (+ `engine.ts`, `desk.ts`) | `decide()` attaches a `TrendRead` per selected timeframe (state, strength, fast/slow EMA, crossover, plan, MTF agreement) shown in the Signal card and the scanner's Trend column. Shown as evidence, never scored (same rule as house S1 — the four desk models already read the same closes). |
| Chart Desk | `src/chartdesk/trendview.ts`, `render.ts`, `store.ts` | Crossover markers (▲/▼ small), confirmed BUY/SELL arrows anchored at the confirmation bar's low/high, and Entry/SL/TP1/TP2 levels while the latest closed bar still confirms. Closed candles only — markers never repaint. |
| Backtest | `server/lib/trendbacktest.js` | Bar-by-bar replay through the *same* core, next-bar-open modeled fills, stop-first same-bar rule, declared costs. Read-only, `realEligible:false`. |

Timeframes: **M1, M5, M15, M30, H1, H4, D1**. M30 became a first-class signal
timeframe in `SIGNAL_TIMEFRAMES` (`server/lib/snipersignalstrategy.js`); the
config timeframe cap rose 6 → 7. Higher timeframes set direction, the signal
timeframe must confirm on closed candles.

### States

- `BUY` / `SELL` — fresh closed-bar EMA crossover inside the confirmation
  window **and** structure break, RSI zone, MACD agreement, ADX ≥ minimum,
  MA-pair alignment ≥ 50%, multi-timeframe agreement (when required), strength
  ≥ minimum, cooldown elapsed, verified spread within limits, and a valid
  swing/ATR plan (risk > 0 and ≤ 10% of entry; TP1 = 2R, TP2 = 3R by default).
- `WAITING_FOR_CONFIRMATION` — a fresh crossover exists but one or more gates
  are pending; every pending reason is returned with a code (e.g.
  `ADX_BELOW_MINIMUM`, `MTF_UNAVAILABLE`, `COOLDOWN_ACTIVE`).
- `HOLD` — no fresh crossover, stale data, excessive verified spread,
  insufficient history, or unusable candles. HOLD never fabricates a signal.

Provisional (intrabar) crosses are not signals: only closed candles are ever
evaluated, on every surface.

## Configuration

The trend configuration lives under the **`trend`** key of the existing
durable-scanner signal config (`server/snipersignalapi.js` →
`validateSignalConfig` → store → worker). Legacy stored configs without the
key validate with defaults; invalid values are rejected at save time with
`INVALID_TREND_CONFIGURATION` — the core never silently substitutes defaults
for operator error.

| Key | Default | Meaning |
|---|---|---|
| `enabled` | `true` | Trend lane on/off (breakout lane unaffected). |
| `fastEma` / `slowEma` | `21` / `50` | Crossover pair (slow must exceed fast). |
| `emaPeriods` | `[9, 21, 50, 200]` | EMA alignment chain shown/scored. |
| `smaPeriods` | `[20, 50, 200]` | SMA alignment chain. |
| `signalTimeframes` | `['M15', 'H1']` | Lane timeframes (subset of M1…D1, ≤7). |
| `confirmationTimeframes` | `['H4', 'D1']` | HTF confirmation set travelled by the worker. |
| `adxPeriod` / `adxMin` | `14` / `20` | Trend-strength gate. |
| `requireMacdAgree` | `true` | MACD histogram must agree with the cross. |
| `requireStructureBreak` | `true` | Latest close must break prior bar high/low. |
| `requireMtf` | `true` | HTF data required and must not oppose. |
| `rsiLongMin` / `rsiOverbought` | `50` / `80` | RSI confirmation zones (mirrored for shorts). |
| `confirmWindowBars` | `3` | Max bars between cross and confirmation. |
| `cooldownBars` | `3` | Bars after a signal before the next may fire. |
| `whipsawMinSeparationAtr` | `0.1` | Close-to-slow-EMA minimum separation (×ATR). |
| `maxSpreadAtr` | `0.25` | Verified spread cap (×ATR); unverified spread is reported, never invented. |
| `minStrength` | `55` | Minimum signal strength (0.40·MA alignment + 0.30·ADX/50 + 0.20·RSI momentum + 0.10·MTF). |
| `swingWindow` / `atrStopBuffer` | `10` / `0.25` | Stop = swing extreme ∓ buffer×ATR. |
| `rrTp1` / `rrTp2` | `2` / `3` | Reward multiples for TP1/TP2. |
| `expiryBars` | `3` | Signal lifetime in lane timeframes. |

Per-surface notes:

- **Worker**: uses the stored config as-is. Trend commits carry
  `executionEligible:false`, `confidence:null` (the core's strength travels in
  the evidence block), and dedupe through the store's content identity plus
  the core cooldown — no duplicate orders/signals by construction.
- **Sniper Desk**: evaluates with default periods over the selected
  timeframe's closed-candle evidence; higher-timeframe evidence already on the
  desk is supplied for confirmation. A verified fresh quote spread
  (ask − bid) feeds the spread gate; without one the reading says so.
- **Chart Desk**: a pane holds one timeframe, so arrows/levels are computed
  with `requireMtf:false` and labelled *"confirmed on this timeframe"*.
  Higher-timeframe confirmation is applied in the desk and the worker — the
  chart never claims it.

## Backtest

```js
import { runTrendBacktest } from './server/lib/trendbacktest.js';

const report = runTrendBacktest({
  synthetic: false, // true only for generated rule-mechanics fixtures
  config: { fastEma: 21, slowEma: 50 },          // optional; defaults otherwise
  costs: { spreadPrice: 0.0002, slippagePrice: 0.00005, commissionPerUnit: 0, unitValueUsd: 100000, lotStep: 1000 },
  initialEquityUsd: 10000, riskPerTradePercent: 1,
  series: [{ symbol: 'EUR/USD', timeframe: 'M15', candles, htf: [{ timeframe: 'H4', candles: h4 }] }],
});
```

Output: per-series and aggregate win rate, profit factor, expectancy ($ and
R), average win/loss, max closed-equity drawdown (plus a modeled adverse-
excursion bound), per-trade and annualized Sharpe (basis documented in the
payload), per-symbol and per-timeframe rollups, rejection counts, and explicit
limitations. Fills are modeled (next contiguous bar open, stop-first on
both-hit bars, declared costs); `null` spread means costs were **not** modeled
and is flagged as such. Historical performance is not a guarantee of future
results; `realEligible` is always `false`.

## Safety (unchanged invariants)

- The durable scanner stays **SIGNALS_ONLY** (`executionEnabled:false`,
  `executionEligible:false` on every trend signal). This change adds analysis
  and signals only — no broker calls, no credentials, no order path.
- Real-money execution stays disabled until verified broker authorization +
  explicit owner authorization + acceptance pass (unchanged standing rule).
  Acceptance item 9 (demo execution/reconciliation) remains a workstation
  step; nothing here pre-empts it.
- No fabricated data: missing/stale/spread-unverified inputs produce HOLD /
  WAITING with named reasons; volume context appears only when candle volume
  is present and valid (desk charts carry none, so it reports unavailable).
- No repainting: every marker/decision derives from closed-candle prefixes
  (prefix-stability is test-pinned on worker, desk, chart and backtest).
- Existing risk controls untouched: lease fencing, dedupe, expiry, gates,
  kill switches and broker-permission checks behave exactly as before; the
  trend lane is additive and fails closed into counters, never into the
  breakout lane.

## Deployment

1. Deploy/restart the server as usual (`npm run build:all` for the static
   app). No migration: stored signal configs gain the `trend` defaults on
   their next validation; no schema change.
2. Optional: set `trend.signalTimeframes` (e.g. add `M30`) via the existing
   signal-config API. Invalid combinations fail the save with a named error.
3. Verify: job rows for lane markets carry a `trend` summary
   (`store.diagnostics()`), status counters show `trendSignalsCreated` /
   `trendErrors`, and the Sniper Desk scanner shows the Trend column.
4. Rollback safety: `server/lib/snipersignal{worker,strategy}.js` edits are
   declared in `docs/verification/rollback-november30/source-manifest.json`
   (leading patches; November-30 baselines untouched). The same repair pass
   re-declared PR #191 drift (16 files that merged without ledger amendments,
   leaving the rollback test red on main) — see the 2026-12-26 repin entry.

## Acceptance evidence

| # | Criterion | Evidence |
|---|---|---|
| 1 | Automatic live scanning | Worker trend lane second pass (cached reads, bounded HTF fetch); desk AUTO discovery unchanged with Trend column (`server/tests/trendworker.test.mjs`, `server/tests/trendengine.test.mjs`). |
| 2 | Correct MA calculations | Shared aligned-series EMA/SMA in the core; existing indicator-parity/reference suites unchanged and green. |
| 3 | Correct crossover detection | Closed-bar cross rules; tests pin the exact cross/confirm bars (158/159 fixture) on core, worker, desk, chart, backtest. |
| 4 | MTF confirmation | Core MTF gates; worker HTF fetch only on fresh crosses; desk HTF evidence; `MTF_UNAVAILABLE`/`MTF_OPPOSES` are explicit waits. |
| 5 | Accurate BUY/SELL/HOLD/WAITING | Four-state decisions with coded reasons on every surface; flat-series tests prove no fabricated direction. |
| 6 | Automatic dashboard updates | Worker commits flow through the existing signal API/stream; desk/chart recompute from closed bars on refresh. |
| 7 | Broker-connection verification | Unchanged existing paths (no broker code touched by this feature). |
| 8 | Risk-control enforcement | Spread/stale/cooldown/strength/RR gates in-core; store fencing/dedupe/expiry unchanged; gate-by-gate tests. |
| 9 | Demo execution + reconciliation | **Not enabled by design** — remains an owner-workstation acceptance step under verified auth; manual DEMO flow unchanged. |
| 10 | Automated tests | `server/tests/trendengine.test.mjs` (23), `trendworker.test.mjs` (6), `trendbacktest.test.mjs` (7), `tests/platform/trend-desk-wiring.test.mjs` (6), plus durable-signals (44), sniper-desk and chart-desk suites green; full platform suite in CI. |

Known residual items: the browser UI audit (`scripts/audit-ui-browser.mjs`)
still needs a workstation with Chromium system libraries (unavailable in the
build sandbox); chart arrows are single-timeframe by labelled design (above).
