# Mallah Unified Model — live diagnostics integration

**What this is:** the "Mallah Unified Model" (S.T.D.P.E.) wired into the Signal
Analyzer and the server signal diagnostics as **additive, advisory confluence
diagnostics**. It evaluates the same sequence a manual trader would journal —
liquidity sweep, market-structure shift with displacement, point-of-interest
tap, confirmation — and reports an observational grade (A+ / A / B) next to the
existing signal. It is educational analysis only: every result carries
`analysisOnly: true, executionImplied: false`, it places no orders, and it never
changes any gate, threshold, confidence, level, or verdict.

_Date: 2027-01-02 · Engine: `mallah-unified-v1` (`server/lib/mallah.js`) ·
Surface: Signal Analyzer indicator table (all markets, generic per-symbol
candle sets) + `signalDiagnostics(...).mallahUnified` on every API surface._

---

## 1. The collapsed sequence (Model A, reversal)

The Mallah method collapses five ICT/Smart-Money concepts into one five-step
checklist. BUY and SELL mirror exactly (sells invert every level, sweep type,
confirmation candle, and premium/discount requirement):

| Step | What must be present | Detector (finished candles only) |
| --- | --- | --- |
| **S — Sweep** | Equal highs/lows (preferred) or a prior swing pool wicked beyond and **closed back inside** | Centred 5-bar pivots; two swing lows within 0.1·ATR = equal pool; a later bar wicks through it and closes back |
| **T — MSS/CHOCH** | On M15, close breaks the last opposing swing **after** the sweep | First close beyond the most recent opposing pivot after the sweep bar |
| **D — Displacement** | The MSS leg carries a large-body candle (≥ 0.5·ATR14) leaving a fair-value gap inside the new range | Bullish FVG (three-candle gap) overlapping the MSS close; middle candle body ≥ 0.5·ATR. **No FVG ⇒ no Model A.** |
| **P — POI tap** | Retracement taps the overlap of the last opposing order block and that displacement FVG (the "A+ OB"); Breaker/FVG-50% are the invalidation fallback | Last down-candle (OB) ∩ FVG band; first bar touching the band after the FVG |
| **E — Confirmation** | On M5 (or the same series in single-TF scope), a bullish engulfing / rejection-wick / reclaim close **at the POI** | Engulfing body, ≥60% lower-wick bullish candle, or close reclaiming the zone top — inside the tap window |

**Context (not a step): premium/discount.** Longs are only considered in
discount (dealing-range position < 50%), shorts only in premium. Near 50%
(equilibrium) the model stands aside. The dealing range is the last 120 bars;
H1 supplies it in MTF scope when it carries ≥ 40 valid bars, otherwise M15 does.

**Targets and stops** follow the model's own geometry, never arbitrary pips:
stop beyond the sweep extreme + 0.1·ATR buffer (or the POI edge when no sweep
exists); target = the strongest opposing swing pool in an 80-bar lookback.
References are reported as diagnostics only, are `null` whenever the geometry
cannot be read honestly (no POI, no opposing pool, stop on the wrong side),
and always carry their basis strings.

## 2. Grades, bonuses, vetoes

- **A+** — all six checks (premium/discount + S·T·D·P·E) present, no trap
  veto, and ≥ 2 bonuses.
- **A** — all checks present, no veto, < 2 bonuses.
- **B** — any mandatory check missing or any veto fires: *no setup* (journal
  the skip). `nextRequiredCondition` names the first missing step in sequence
  order (`SWEEP_MISSING`, `MSS_MISSING`, …, `CONFIRMATION_MISSING`).

Bonuses: equal pool swept · inducement trap before the MSS · BOS after the MSS ·
prior reactions of the zone · MTF agreement (last M1 bar bullish + M5
confirmation in-window) · unfilled HTF FVG aligned.

Trap vetoes (force grade B, listed by code): **V1** zone without sweep+MSS
behind it · **V2** against HTF bias deep in premium/discount (≥ 65%) · **V3**
POI at ~50% equilibrium · **V4** MSS without displacement FVG · **V5** stale
repeat tap (≥ 2 taps) without fresh confirmation · **V6** news-style sweep wick
(within 25% of a close-through on a ≥ 2.5·ATR range — a *range proxy* for the
macro-release wick; see limitations).

## 3. Where it appears

- **Signal Analyzer (all markets):** three rows appended after the Volume
  Analysis Engine rows — *Mallah Unified grade*, *Mallah sequence (S·T·D·P·E)*,
  *Mallah POI & references*. Direction follows the read (`BUY · Grade A+`
  etc.); when the series cannot support the evaluation, a single honest
  "Unavailable" row states the reason. These rows never count toward the
  confirmation score and never feed badges elsewhere.
- **Server/API diagnostics:** `signalDiagnostics(...)` now carries
  `mallahUnified: { engine, version, scope:'mtf', available, buy, sell }`
  computed from the same finished M1/M5/M15/H1 sets used by the gates. BTC,
  gold, FX, indices and commodities all flow through the same generic
  per-symbol sets — there is no per-market special-casing.

## 4. Deterministic detector rules (what the code actually does)

- Pure ESM, zero dependencies, no I/O: `server/lib/mallah.js`.
  Exports: `MALLAH_ENGINE`, `evaluateMallahUnified({m1,m5,m15,h1})`,
  `evaluateMallahSingleTf(candles,{timeframe})`, `mallahUnavailable(reason,scope)`,
  `selectMallahSide(result,preferredSide)`.
- Hygiene mirrors `evaluateSingleTimeframe`: finite OHLC rows only;
  timestamps required and strictly increasing **as supplied** (never sorted);
  fewer than 40 valid bars ⇒ unavailable with a coded reason.
- Both sides are always evaluated; SELL runs through the mirrored-price path
  so symmetry is exact by construction.
- Confirmation window: same series, ≤ 6 bars after the tap; MTF scope, M5 bars
  inside `[tapTime, tapTime + 2·M15 widths]`.
- The result rides on the gate-frames object **non-enumerably**, so the
  enumerated keys stay exactly `['1m','5m','15m']`; call sites are untouched.

## 5. Limitations (read before trusting a grade)

- **Sequence, not probability.** A+/A/B describes sequence completeness. It is
  not a win rate, an expectancy, or a promise; no backtest claim is made.
- **Range-proxy vetoes.** V6 approximates the macro-news exclusion from candle
  range alone (the live feed carries no news calendar). V3/V2 read
  premium/discount from price range, not a true Daily/4H bias state.
- **Replayed histories.** The Analyzer evaluates whatever finished series it
  was given (closed-candle sets), which may be delayed or replayed. A grade
  describes that series, never live execution conditions.
- **First-model-only.** Continuation structures (Model B) are out of scope;
  the evaluator reports the reversal sequence and nothing else.
- **Advisory only.** Grades do not loosen or tighten the four mandatory gates;
  a Mallah A+ with failing gates is still WAIT/INVALID DATA, and vice versa.

## 6. Verification

`tests/platform/mallah-unified.test.mjs` (9 tests, shard 0): full-sequence A+
in MTF scope with OB+FVG POI and ordered references; exact mirror SELL A+;
single-TF A+; pre-sweep truncation ⇒ B with `SWEEP_MISSING` first; insufficient /
disordered / timestamp-less series fail closed; gate-frame enumerable keys
unchanged with the four gates intact; diagnostics fallback without sets;
Analyzer rows appended last without affecting confirmation counts.
Row-count expectations in `signal-analyzer`, `ma-strategy`, and
`hosted-markets` moved 17 → 20 (13 classic + 4 Volume + 3 Mallah rows).
