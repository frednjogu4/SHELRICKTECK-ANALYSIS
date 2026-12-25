# SMC / ICT chart playbooks

`server/lib/smc/playbooks.js` (`smc-playbooks-v3`) turns the reference
charts into deterministic, closed-candle classifiers. It is **analysis only**:
no order path imports it, every response carries `analysisOnly: true` /
`executionImplied: false`, and a missing structure produces a `null` level —
never an invented pip distance.

## API

```
POST /api/orb/playbooks   { "symbol": "XAUUSD", "timeframe": "15M" }
```

- Same guard/rate-limit as the other `/api/orb/*` routes (analysis-only
  release policy required; `AURUM_ORB_ENABLED=false` disables).
- Fetches 1D/4H/1H/15M/5M through the existing feed, best-effort per
  timeframe; unavailable frames are listed in `availableFrames` as missing,
  not fabricated. The forming candle of every frame is dropped.
- `GET /api/orb/config` publishes the playbook keys and engine version.
- The chart panel (`#chartPlaybooks` under the SMC checklist) calls this
  endpoint for the selected market, at most once per completed M5 close.
  On the hosted Worker build the endpoint does not exist (smaller API
  subset) and the panel says so instead of showing stale tiles.

## The eight playbooks

### 1. `structure-anchored-levels` — “How to set SL & TP”

Sequence: MSS (close through the internal swing after a lower low / higher
high) → last higher low (BUY) / lower high (SELL) → BOS.

- **SL**: below the last higher low (BUY) / above the last lower high
  (SELL), plus a small structure buffer (0.1·ATR, ≥2 ticks). Losing that
  anchor invalidates the leg — it is not a pip count.
- **TP**: the previous higher high (BUY) / lower low (SELL) — the highest
  confirmed swing before the structure low, where liquidity sits.
- **Entry**: two references are returned — the 50 % FVG midpoint of the
  MSS displacement leg (or demand-zone top when no live FVG exists) and
  the BOS close level (“entry above the zone breakout”). RR is computed
  for both; below the 1:2 floor the card is `REJECTED_RR` and the stop is
  never moved to make the maths work.

### 2. `mtf-ladder` — “Only 1% traders know this setup”

Four layers, in order, each reported separately:

| Layer | Reading |
| --- | --- |
| Daily / 4H | Direction from confirmed swing structure (HH/HL vs LH/LL) |
| 1H | Liquidity: nearest buy-/sell-side swing pools + any aligned sweep-and-reclaim in the last 5 bars |
| 15M | BOS / CHoCH on closes, aligned with the HTF direction |
| 5M | Place-of-trade zone: the chart-1 structural plan on 5M when complete, otherwise the aligned FVG zone only (no SL/TP invented) |

Overall `ALIGNED` only when the HTF direction, the 15M break and the 5M
entry all agree. Otherwise `WAITING`/`CONFLICT` with the first open layer
named in `nextRequiredCondition`. The “1:7” on the chart is the chart’s
claim; the ladder reports the RR the actual anchors give.

### 3. `cup-and-handle` — XAUUSD 4H chart

Detects a rounded accumulation cup (depth ≥ 4·ATR, U-shaped quarter-window
check, ≥75 % recovery) under a rim neckline, plus a contracting handle
(≤35 % of cup depth) after the first right-side neckline touch. Both
outcomes are always reported side by side — confirmation decides, never a
prediction:

- **Option A (breakout & rally)**: 4H close above the neckline zone, then
  a held retest. Status `OPTION_A_AWAITING_RETEST` →
  `OPTION_A_BREAKOUT_HELD`. References: measured-move target
  (neckline + cup depth) and a stop below the handle low.
- **Option B (rejection & drop)**: bearish rejection at the neckline
  and/or a close below the handle low. Status `OPTION_B_REJECTION`.

### 4. `ema-crossover-smc` — “9 & 21 EMA bearish crossover + SMC”

Charted as SELL; implemented in both directions (the mirror flips every
level). Stages, in order:

1. Liquidity sweep into supply/demand with reclaim (within 40 bars before
   the cross).
2. 9 EMA crosses 21 EMA (in the trade direction) within the last 60 bars.
3. MSS/BOS shift aligned with the cross.
4. Entry on the retest reaction — FVG retest or the 9 EMA acting as
   dynamic support/resistance — after price has extended beyond the zone
   (the leg bars themselves can never count as their own retest).

SL sits beyond the sweep extreme (above the supply high for SELL); TP is
the major prior swing high/low liquidity beyond the entry. A crossover
with no SMC sequence stays `FORMING`, never `CONFIRMED`.

### 5. `ict-ote-reversal` — ICT strategy chart

Charted as SELL after a bullish push; implemented in both directions:

1. Prior expansion (HH/HL order flow into the sweep).
2. Buy-side (BSL) / sell-side (SSL) sweep: wick through a confirmed swing,
   close back inside (fake-out). Penetration beyond 1.6·ATR is treated as
   a break, not a sweep.
3. MSS: close through the internal swing formed before the sweep.
4. FVG left in the displacement leg.
5. **OTE**: the 61.8–79 % Fibonacci retracement band of the
   sweep-extreme → leg-extreme displacement. `CONFIRMED` only when price
   retraces into the band and rejects on a close before invalidation.

Invalidation is beyond the sweep extreme. Target is the next opposing
liquidity pool beyond the sweep, or — labelled as such — a 61.8 % measured
move when no pool exists.

### 6. `macd-crossover-model` — MACD (12, 26, 9) trading model

- **Crossover**: MACD line (12 EMA − 26 EMA) crosses the 9 EMA signal line
  within the last 20 bars — the entry reference is that bar's close.
- **Momentum**: MACD above signal = bullish momentum; below = bearish
  (the SELL read mirrors every level and sign).
- **Histogram expansion**: |histogram| must be expanding (last bar greater
  than the previous bar and at least the bar 3 back) — the chart's
  "stronger trend" rule. A crossover with a flat/shrinking histogram stays
  `FORMING`.
- **Price structure pairing**: SL anchors below the confirmed swing
  support (BUY) and TP at the prior major swing high (resistance); SELL
  mirrors. No anchors ⇒ no levels; RR below 1:2 ⇒ `REJECTED_RR`.

### 7. `multiple-confluences` — minimum 3 confluences

Five confluences are counted on closed candles (BUY form; SELL mirrors):

1. **Trendline third touch** — ascending trendline through 3 rising swing
   lows, no close breaking the line, third touch within the last 20 bars.
2. **Support / demand zone** — the trigger bar reacts inside the most
   recent swing-low demand zone.
3. **Structure** — a BOS or MSS close in the lookback.
4. **FVG** — a live (not fully mitigated) fair value gap.
5. **Engulfing confirmation** — bullish engulfing within the last 6 bars;
   this is the trigger and is required.

`CONFIRMED` needs the engulfing trigger **and** at least 3 confluences in
total. SL anchors below the demand/trendline low; TP at the prior major
swing high; RR below 1:2 ⇒ `REJECTED_RR`. The count is reported as
evidence strength for study — more alignment removes noise, but it is
never presented as a win probability.

### 8. `fvg-execution-model` — FVG Execution Model (precision entry)

The seven-step sequence from the chart, enforced in order:

1. **Market structure** identified from confirmed swings (HH/HL vs LH/LL).
2. **BOS / CHoCH** — a close through the last confirmed swing, classified
   BOS when the prevailing structure already agrees, CHoCH when it flips.
3. **Strong displacement** — the existing displacement detector
   (body ≥1.8× median, ≥1.5 ATR net travel, limited opposition) on the
   leg starting at the break.
4. **Fair value gap** inside the displacement leg (live ones preferred).
5. **Retracement** — price trades back into the gap; a close through the
   far edge invalidates it (`INVALIDATED`).
6. **Lower timeframe MSS** — an MSS (lower low → close through the
   internal swing) on the next-lower timeframe inside the retracement
   window. The orchestrator passes the largest supplied frame below the
   primary (15M→5M, 5M→1M, …). Without LTF candles the card stays
   `FORMING` with the stage reported missing — never assumed.
7. **Entry from the FVG zone** — reference entry is the 50 % midpoint
   (consequent encroachment); SL sits beyond the far edge of the gap,
   TP at the prior major swing high/low, RR floor 1:2 enforced.

A pre-leg liquidity sweep is reported as context (`liquiditySweep`) when
present — the chart lists liquidity as a key concept, but its execution
steps do not gate on it, so it never blocks the entry stage.

## Reference charts not implemented as playbooks

The VSA and order-flow charts need per-tick traded volume, delta and
footprint data. The public Deriv candle frames this app consumes publish
`volume: null` (see `server/lib/intel/frames.js`), so those playbooks
would be fabricated precision and are deliberately not built. Candlestick
and chart-pattern detection already lives in `server/lib/patterns.js`;
the risk-management chart's rules are the platform's existing RR/risk
policy (`server/lib/smc/plan.js` floors), not a separate classifier.

## Shared rules

- Closed candles only; a swing must be confirmed (span bars on both sides)
  before it can be swept or broken. No look-ahead.
- Stages advance strictly in order; out-of-order events are evidence,
  never progress.
- Every level names its anchor in `stopBasis` / `takeProfitBasis` /
  `entryBasis`. When the anchor does not exist the level is `null`.
- Status vocabulary: `CONFIRMED` / `ALIGNED` / `OPTION_A_*` /
  `OPTION_B_REJECTION` (complete), `FORMING` / `WAITING*` (sequence
  started, named blocker), `REJECTED_RR` / `REJECTED_GEOMETRY`
  (structure exists, plan rejected — levels shown for study),
  `INVALIDATED`, `NONE`, `UNAVAILABLE`.

## Tests

`server/tests/smc-playbooks.test.mjs` (rule-level fixtures in
`server/tests/helpers/orb-fixtures.mjs`) and the `/api/orb/playbooks`
cases in `server/tests/orb-api.test.mjs`. Run:

```
node --test server/tests/smc-playbooks.test.mjs server/tests/orb-api.test.mjs server/tests/smc-flow.test.mjs
```
