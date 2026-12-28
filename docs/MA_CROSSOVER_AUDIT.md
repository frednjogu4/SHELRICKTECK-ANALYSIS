# Moving-Average Crossover Intelligence — Full Audit & Implementation Report

Date: 2026-12-27 · Repository: `frednjogu4/SHELRICKTECK-ANALYSIS`
Reference specification: supplied dashboard images (Fast MA blue / Slow MA white,
BUY/SELL markers, "Sideways market — crossovers reverse too late", false-signal
count, cumulative pips result) and the 10-phase brief. Recommendation followed:
**integrate into the existing Market Command Centre and Chart Desk — one engine,
one chart system, one performance interface. No duplicate indicator, chart, or
dashboard was created.**

---

## Phase 1 — Audit findings (pre-existing state)

Method: inspected `server/lib/indicators.js`, `indicators.ext.js`, `mastrategy.js`,
`trendcore.js`, `trendengine.js`, `trendbacktest.js`, `server/v2/backtest.js`,
`src/chartdesk/*`, `src/command/*`, `src/sniperdesk/*`, the rollback ledger, and
the test suites. Every claim below was verified in code, not by names.

### Fully implemented (reused, not rebuilt)

| Capability | Where | Notes |
|---|---|---|
| EMA series (SMA seed, k=2/(n+1)) | `server/lib/indicators.js` `emaSeries` | Compacted output; convention shared repo-wide |
| Aligned SMA/EMA series | `server/lib/trendcore.js` `smaSeries`, `alignSeries`, `movingAverageSeries` | Full-length, null-padded |
| ATR (Wilder, repo seed convention) | `indicators.js` `atr` | TR[0]=h−l, seed=mean(TR[0..n−1]) at n−1 |
| ADX/DMI (Wilder) | `indicators.ext.js` `adx`, `wilder` | Reused for series parity |
| Crossover marks | `trendcore.js` `crossoverMarks` | Pure index math on aligned series |
| Gated BUY/SELL/WAIT trend signals | `trendcore.js` `evaluateTrendDecision` (MEGA PRO) | Multi-filter scanner engine with RR plans — a different purpose from this monitor |
| Fixed EMA 20/50 evidence state | `server/lib/mastrategy.js` | Persistent sign + latest-bar crossover, supplemental only |
| Chart Desk EMA/SMA overlays | `src/chartdesk/indicators.ts` `IND_DEFS` | User-addable instances, presets incl. EMA 9 |
| Chart Desk crossover markers + plan levels | `src/chartdesk/trendview.ts` | Closed-bar, no-repaint, memoised |
| MCC chart EMA 20/50/200 overlays | `src/command/components/Chart.tsx`, `indicators.ts` | Toggleable per-bar overlays |
| Backtesting with costs, IS/OOS gates | `trendbacktest.js`, `server/v2/backtest.js` | Signal-quality gates for the scanner engine |
| MCC selected instrument/timeframe candle flow | `src/command/store.ts` `chartState()` | Closed analysis bars per symbol/TF, incl. finished-week W1 bars |

### Partially implemented (gaps the brief exposed)

- `mastrategy.js`: fixed 20/50, no configuration, no history, no sideways or
  false-signal accounting, crossover reported for the latest bar only.
- `trendcore.js`: configurable periods exist (default 21/50) but it is a gated
  trade-signal engine (MTF + MACD + structure + swing/ATR plan). It has no
  sideways-episode statistics, no follow-through false-signal definition, no
  pip-denominated simulated P&L, and no dashboard.
- Chart Desk: EMA 9 could be added manually, but there were no default blue
  fast / white slow monitor lines, no filtered-crossover markers, and no
  developing (intrabar) distinction.
- MCC: no MA-crossover performance tile strip at all (the reference image's
  core ask); EMA 9/21 were not among the chart overlays.

### Missing (implemented in this change)

- Configurable fast/slow MA monitor engine with EMA 9 / EMA 21 defaults,
  SMA option, configurable periods/timeframe-agnostic candle input.
- Slopes, separation (raw + ATR-relative), trend direction/strength.
- Composite sideways classification with individually toggleable sub-filters.
- Confirmed vs developing (still-forming bar) signal separation in the UI.
- Filtered-crossover explanations (why a cross was not confirmed).
- Historical simulation: next-bar-open entries (no look-ahead), opposite-signal
  exits, per-trade pip costs, realised vs developing separation, refresh-safe
  dedupe key, max drawdown on realised pips.
- Objective false-signal definition (follow-through test) + rate.
- Instrument-aware pip conversion (no hard-coded Gold pip anywhere).
- MCC performance dashboard (current signal/evaluation, cumulative, counts,
  win rate, false signals, sideways occurrences, max drawdown, last signal).
- Chart Desk monitor lines + taken/filtered/developing markers.

### Broken calculations

None found in the pre-existing MA/ATR/ADX paths. Parity was re-verified during
this work: the new ATR/ADX series end exactly where `atr()` / `adx()` end
(difference 0.0), and EMA 9/21 match an independent in-test implementation to
<1e-9. One latent trap was avoided by design: MCC chart bars carry millisecond
times while Chart Desk bars carry seconds — the engine accepts either (times
are labels; ordering is what matters) and each surface passes its native shape.

### Duplicate implementations (avoided)

The new core (`server/lib/macrossover.js`) reuses `emaSeries`, `smaSeries`,
`alignSeries`, and `wilder` — it introduces no second EMA/ATR/ADX definition.
It is distinct from `trendcore.js` by purpose: trendcore decides gated scanner
signals with entry/SL/TP plans; macrossover is the single-timeframe,
educational monitor + simulation accountant the dashboard and chart overlay
need. `mastrategy.js` (fixed 20/50 evidence) is untouched.

### Performance notes

Series are O(n); the follow-through scan is bounded by the configured horizon
and exits at the first threshold hit. Chart Desk evaluation is memoised
(one-entry cache, trendview precedent); the MCC dashboard recomputes only when
symbol/timeframe/bar-identity inputs or its own filter/cost controls change,
over the chart's closed-bar window (hundreds of bars), which is far below any
noticeable threshold. No new network fetches: both surfaces reuse candles the
app already loads.

### Recommended corrections (all applied)

1. One configurable monitor core instead of per-surface MA math.
2. Closed-candle confirmation everywhere; intrabar crosses labelled developing.
3. Sideways = unanimous ADX + separation + repeated-crossover evidence, with
   the slow-slope as a veto guard (see Methodology).
4. False signal defined by follow-through, never by loss alone.
5. Simulation entries at next-bar open; exits on taken opposite crosses;
   costs in pips via an explicit instrument pip size.
6. Dashboard + chart integration in MCC/Chart Desk; no `server/app.js` change
   (the November-30 rollback ledger is therefore untouched — verified clean).

---

## Calculation methodology

**Series.** Fast/slow MAs are aligned full-length. EMA: SMA seed of the first
`n` closes at index n−1, then k=2/(n+1) (repo convention). SMA: rolling mean.
ATR: TR[0]=h−l, seed mean(TR[0..n−1]) at n−1, Wilder after. ADX: Wilder DM/TR
from bar 1, DX, Wilder — first ADX value at bar 2p−1, last value identical to
`indicators.ext.js adx()`.

**Crossover.** UP at bar i when fast[i−1] ≤ slow[i−1] and fast[i] > slow[i]
(DOWN mirrored), both MAs defined. Evaluated on closed bars only.

**Trend.** Direction = sign(fast−slow) at the last closed bar. Strength
0–100: separation/ATR saturates at 2×ATR → 0–100, halved when both slopes
oppose the separation sign, ×0.75 when one does. Slopes are per-bar
(fast[i]−fast[i−slopeBars])/slopeBars.

**Sideways (per bar).** Core votes (each abstains without data): ADX ≤ adxMax
(default 20); |separation|/ATR < minSeparationAtr (0.25); crossovers in the
last `lookbackBars` ≥ maxCrossovers (3 in 20; abstains when zero recent
crosses). Sideways ⇔ gate on AND every available enabled core vote is
range-like. The slow-slope test is a **guard**: slow |slope|/ATR ≥ 0.15/bar
vetoes sideways (the slow MA is trending); it never declares sideways alone —
the fast slope is scale-free noise in a tight range, and even the slow slope
peaks exactly where a sine crosses its mean. Every sub-filter (gate, ADX,
separation, slope guard, repeated, price-side) is individually toggleable.

**Signal classification.** Crossover on the last closed bar → candidate.
Filtered to WAIT (with named reasons) when sideways and/or the price-side
test fails (BUY needs close ≥ slow MA; SELL close ≤ slow MA). Otherwise
confirmed BUY/SELL. No cross on the last bar → WAIT, trend still reported.
A still-forming bar can only produce a *developing* reading (provisional sign
flip vs the last closed bar), displayed as unconfirmed and never simulated.

**Historical simulation.** Chronological over closed candles. Entry at the
next bar's open after a taken crossover; exit at the next bar's open after
the next taken opposite crossover (one position at a time; same-direction
re-crosses while in a position never add a duplicate). Costs
(spread + commission + slippage, in pips) deduct once per round trip.
Realised cumulative excludes any still-open position, which is reported
separately as developing/unrealised. Max drawdown is peak-to-trough on the
realised cumulative pip curve (and % of peak where peak > 0).

**False signals.** For each taken trade, from its entry bar: favourable
excursion ≥ 0.5×ATR(signal bar) first → genuine; adverse excursion ≥ 1.0×ATR
first → false; same-bar tie counts adverse (conservative); neither within
`horizonBars` (10) → unresolved (`null`), never guessed. Losing trades that
first enjoyed favourable follow-through are genuine losses, not false signals
(proven by test).

**Pips.** All pip results use a caller-supplied `pipSize`. The dashboard
derives it from the instrument's display digits (5→0.0001, JPY 3→0.01,
2→0.01, 0→1) — no instrument is hard-coded, and the engine works in price
units whenever no pip size is supplied.

**No double counting.** The simulation is a pure function of
(candles, config, pipSize); identical inputs give byte-identical outputs,
appending newer bars never rewrites closed trades, and a stable
`simulationKey` identifies a run for refresh-safe dedupe.

---

## Files changed

New:
- `server/lib/macrossover.js` — monitor engine + historical simulation.
- `server/lib/macrossover.d.ts` — types for TS consumers.
- `server/tests/macrossover.test.mjs` — 17 engine acceptance tests.
- `tests/platform/ma-crossover-wiring.test.mjs` — 6 dashboard/chart wiring tests.
- `src/chartdesk/mawview.ts` — Chart Desk monitor lines + markers view.
- `src/command/components/MaCrossoverPanel.tsx` — MCC dashboard + pure view-model.
- `docs/MA_CROSSOVER_AUDIT.md` — this report.

Modified:
- `src/chartdesk/store.ts`, `render.ts`, `ChartPane.tsx` — monitor lines/markers plumbing.
- `src/command/CommandApp.tsx` — dashboard panel below the chart.
- `src/command/components/Chart.tsx` — EMA 9 (blue) / EMA 21 (white) overlays + toggles.
- `src/command/indicators.ts`, `types.ts`, `store.ts` — ema9/ema21 bar fields and indicator toggles (default on).

No server route, credential, account, or execution path was touched; the
feature is analysis-only (scanner remains `SIGNALS_ONLY`, real-money execution
remains disabled behind its existing typed-phrase controls).

## Acceptance mapping (brief Phase 10)

| # | Criterion | Evidence |
|---|---|---|
| 1 | EMA 9/21 vs independent data | `macrossover.test.mjs` "EMA 9 and EMA 21 match an independent calculation" |
| 2 | BUY crossover detected | "BUY crossover is detected on the closed bar…" (index cross-checked naively) |
| 3 | SELL crossunder detected | "SELL crossunder is detected symmetrically" |
| 4 | Developing ≠ confirmed | "a forming-bar crossover is developing only…" + chart future marker test |
| 5 | Sideways detection | flat/chop fixtures; filtered-as-whipsaw assertions (engine + wiring) |
| 6 | False-signal definition | adverse-first vs favourable-first vs loss-not-false tests |
| 7 | No double counting | idempotence, prefix-stability, non-overlap, simulationKey tests |
| 8 | Instrument-aware pips | digits table + 100× scaling Gold-vs-FX test; no-pipSize price fallback |
| 9 | Dashboard updates on instrument change | wiring test (symbol + timeframe in period line, different results) |
| 10 | Dashboard updates on timeframe change | same wiring test (H1 vs M15) |
| 11 | Missing data → clear error state | wiring test: failed/loading/insufficient kinds |
| 12 | MCC still operational | `command-centre-terminal` suite green; dashboard sits behind existing PanelBoundary |
| 13 | No broker execution introduced | analysis-only module; no order paths; diff review |
| 14 | All CI tests pass | full CI on the PR (Node 22/24, Python 3.11/3.13) before merge |

## Outstanding issues

- **Screenshots**: the sandbox lacks Chromium libraries (same limitation as
  prior UI audits), so dashboard screenshots are a workstation verification
  step, not claimed here. The wiring tests exercise the exact view-model and
  marker production the UI renders.
- Dashboard filter/cost controls are session-local (not persisted to MCC
  settings) — deliberate minimal scope; persistence can follow if wanted.
- The monitor's history window is the chart's loaded closed bars (MCC analysis
  bars / Chart Desk series), not a separate long-history fetch; the period and
  sample size are always displayed so the basis is never ambiguous.
