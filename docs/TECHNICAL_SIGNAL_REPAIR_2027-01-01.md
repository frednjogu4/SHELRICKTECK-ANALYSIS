# Technical Signal Repair — Final Report (2027-01-01)

Critical repair of the Technical Signal module (all markets), which continuously
displayed WAIT. Educational, read-only analysis only: no broker execution, no
automatic trading, and **no manufactured signals** — after the repair the
synthetic signal distribution is still predominantly WAIT, decided by the same
mandatory gates at the same thresholds.

All test evidence below is from deterministic synthetic fixtures unless stated
otherwise. Nothing in this report is a live-market verification.

## 1. Root causes

The pipeline is: provider candles → `closedCandleSets()` → initial directional
vote (`runDeterministicAnalysis()`, M1/M5/H1) → `localDecision()`
(`technicalDecision()` + `applyGates()`) → mandatory gates on M1/M5/M15 → scan
reading → card. The PC server, Cloudflare Worker, hosted-browser scanner, and
the browser Exness path each run this pipeline. Audit found four defects:

1. **Direction-blind alignment exception (logic bug).**
   `server/lib/signalgates.js` allowed a 1-minute WAIT reading to confirm a
   direction when `frame.score > 50`. But `score` in the shared timeframe
   evaluator is `max(buyStrength, sellStrength)` — the larger of the two
   strengths regardless of direction. A 1m frame leaning SELL (score 70 from
   sell strength, buy strength 20) therefore "confirmed" a BUY. Reproduced
   with a deterministic probe before the fix. This is a correctness bug in the
   permissive direction: it could pass a BUY that the engine should have
   withheld. Fixed to test the needed direction's own strength
   (`buyStrength` for BUY, `sellStrength` for SELL), falling back to `score`
   only for legacy frames that carry no strengths. The sniper desk imports the
   same module, so it inherits the fix.

2. **No gate evidence reached any surface.** `applyGates()` in
   `server/lib/gateddecision.js` originally kept only the first failure line.
   When a confirmed BUY/SELL became WAIT, the user saw WAIT with no reason,
   and no way to tell a gate rejection from a feed failure. Gate records now
   carry the outcome of **all four gates** (PASS/FAIL, structure zone and
   position, alignment readings and conflicts, EMA200 distance in ATR, RR),
   and `signalDiagnostics()` returns a per-instrument diagnostics payload on
   scan and analyze responses across all four surfaces.

3. **Integrity failures collapsed into ordinary WAIT.** Candle-integrity and
   indicator-output failures were reported through the same `FEED_ERROR` path
   as an empty feed, so invalid data was indistinguishable from an honestly
   empty market. They now report `INVALID_DATA` end-to-end and render an
   explicit **INVALID DATA** card state (no confidence, no lean, no levels).
   An actually-empty feed remains `FEED_ERROR` / ordinary WAIT.

4. **Browser/server gate-frame divergence.** The browser scanner's frames
   (`src/signalanalyzermodel.js`) lacked `buyStrength`/`sellStrength` and the
   fib pullback pivots the server frames carry, so hosted-browser gating
   evaluated weaker frames than the PC/Worker path. Frames now carry the same
   fields. The shared evaluator also now exposes `ema21` in its indicators
   object (it was computed nowhere on that path before).

Contributing condition (not changed): the EMA200 extension gate (no BUY more
than 1.5×ATR above EMA200 on the 15-minute frame) is the dominant legitimate
blocker — in synthetic probes the median gate-confirmed signal sits ~8×ATR
from EMA200. Per the repair constraints, thresholds were **not** loosened;
changing the extension rule requires controlled historical testing, which is
recorded as a follow-up decision, not an ad-hoc edit.

## 2. Files inspected and repaired

Inspected (full pipeline): `server/lib/analyzer.js`, `localdecision.js`,
`gateddecision.js`, `signalgates.js`, `indicators.js`, `indicatorseries.js`,
`tfevaluation.js`, `closedcandles.js`, `analysiscontract.js`, `rrpolicy.js`,
`symbols.js`, `derivfeed.js`, `server/app.js`, `cloudflare/worker.js`,
`src/hostedscan.js`, `src/main.js`, `src/signalanalyzermodel.js`,
`src/signalanalyzer.js`, `src/proscalper/technical.ts`, `indicators.ts`,
`engine.ts`, `src/chartdesk/indicators.ts`, `src/sniperdesk/decision.ts`.

Repaired:

| File | Change |
|---|---|
| `server/lib/signalgates.js` | Side-correct 1m-WAIT alignment exception using the direction's own strength; alignment readings carry both strengths; contract comment updated. |
| `server/lib/gateddecision.js` | Gate records gain `results` (all four gates); exported `TIMEFRAME_CONTRACT` and `signalDiagnostics(det, dec)` (per-frame indicators incl. EMA21, structure, initial direction, gates, final state). |
| `server/lib/tfevaluation.js` | Indicators include `ema21`; validated alongside the other EMAs. |
| `server/lib/analyzer.js` | Timeframe contract documented once; `waitReason()` maps candle/indicator integrity failures to `INVALID_DATA`. |
| `server/app.js`, `cloudflare/worker.js`, `src/hostedscan.js` | `diagnostics` added to scan/analyze payloads. |
| `src/main.js` | Exness browser reading carries diagnostics; new `techDiagnosticsHtml()` panel (instrument, provider, freshness, M15 indicators, structure, initial direction, every gate PASS/FAIL with detail, all rejection reasons) rendered in the market detail panel. |
| `src/signalanalyzermodel.js` | Browser gate frames carry `buyStrength`/`sellStrength` and fib `lastPivotHigh`/`lastPivotLow`. |
| `src/proscalper/technical.ts` | New `INVALID DATA` card state with `—`, null confidence/lean/levels; diagnostics passed through on every card. |
| `tests/platform/technical-signal-repair.test.mjs` | New deterministic regression suite (16 tests), registered in shard 0. |
| `docs/verification/rollback-november30/source-manifest.json` | Declared adaptations/amendments for the touched files; rollback baselines untouched. |

## 3. Indicator findings (Phase 3)

Parity probe (server scalar indicators vs the aligned-series implementation
used by the chart desk): EMA9, EMA21, EMA50, EMA200, Wilder RSI14, Wilder
ATR14, MACD(12,26,9) line/histogram, Bollinger upper/mid — **MATCH within
1e-9**. Initialization, indexing and NaN handling are therefore consistent
between surfaces; no indicator formula was changed. The only indicator gap was
EMA21 absent from the shared gate evaluator's output — added. Candle integrity
validation (`validateCandleRow`, `validateIndicatorOutputs`) already rejected
non-finite/ill-ordered values fail-closed; the repair makes those failures
visible as `INVALID DATA` instead of silent WAIT. Volume confirmation exists
in frame evaluation (volume ratio) and was left as-is.

## 4. Timeframe findings (Phase 2)

One contract now governs all surfaces, stated in `analyzer.js` and exported as
`TIMEFRAME_CONTRACT` from `gateddecision.js`:

- **Initial direction vote:** M1 / M5 / H1 finished candles (110 per frame;
  bias 2-of-3, confirmation = ≥2 agreeing full votes).
- **Mandatory gates:** M1 / M5 / M15 strength alignment; structure, EMA200,
  ATR and trade levels from the M15 context (up to 240 finished M15 candles,
  which is what makes EMA200 computable).
- Each frame is evaluated on its own timeframe's completed candles only.
  Missing, stale (`current=false`: close 0 or ≥600 s behind newest) or
  erroring frames abstain in the vote and fail closed in the gates, and are
  named individually in diagnostics. No timeframe is ever substituted for
  another, and no confirmation requirement was removed.

Index CFDs (US30, NAS100, SPX500/US500, US100, GER40, UK100) have no intraday
Deriv mapping by design; the options API rejects them, so they use Yahoo
**daily** context only. They are displayed as daily context / WAIT with the
reason shown — never as intraday signals. PC analyze returns
`422 unsupported_timeframe` for them, which is the correct contract.

## 5. Provider findings (Phase 5)

All 35 symbols are mapped in `server/lib/symbols.js`. Deriv-covered
instruments (major/minor FX pairs, XAU/USD, XAG/USD, BTC/USD, ETH/USD, the
volatility indices) fetch M1/M5/H1 plus the M15 gate context on every surface;
absence of any frame fails closed and is reported per frame. Index CFDs above
are daily-only (Yahoo `^DJI`, `^NDX`, `^GSPC`, `^GDAXI`, `^FTSE`, `CL=F`,
`BZ=F`) and remain explicitly daily. Synthetic checks confirmed identical
outcomes across PC scan = PC analyze = Cloudflare scan for the Deriv set.
Live per-instrument verification with the owner's PC (`npm run check:markets`)
remains an owner-side step — see §8.

## 6. Gate-rejection statistics (synthetic, NOT live)

60 deterministic seeds per instrument set (fixtures only):

- **Baseline (before repair):** EUR/USD, VOL25/75/100 — WAIT 54 / BUY 4 /
  SELL 2 on PC scan, PC analyze and CF scan (identical). US30: scan WAIT 60,
  PC analyze ERROR 60 (`422 unsupported_timeframe`), CF scan WAIT 60.
  EUR/USD: 43 gate-confirmed; 37 blocked (OVEREXTENDED 29, TF_CONFLICT 20,
  RR_BELOW_MIN 19, WRONG_EDGE 9, MID_RANGE 3); held-back structural RR median
  1.39.
- **After repair:** WAIT 53 / BUY 5 / SELL 2 on all three Deriv surfaces.
  US30 unchanged (daily-only by design). EUR/USD lean breakdown:
  GATE_BLOCKED 35 (pre-gate BUY_CONFIRMED 16, SELL_CONFIRMED 26),
  MTF_NO_ALIGNMENT 8, NO_CONFIRMATION 11, MTF_CONFLICT 6,
  MTF_LEAN_NOT_CONFIRMED 4, leans 7. Held-back gates: extension OVEREXTENDED
  28, alignment TF_CONFLICT 15, RR RR_BELOW_MIN 15, structure WRONG_EDGE 6,
  MID_RANGE 3. Held-back structural RR median 2.16 (≥1.5 in 20/35) — the RR
  gate is not the binding constraint; extension and alignment are.

Note on structure: pivot-less strictly-monotonic series classify as RANGING
with null pivots, so a clean trend BUY is judged as a range-top fade. Noisy
realistic paths classify correctly (all-gates-pass BUY and SELL fixtures are
in the regression suite). Whether pivot-less monotonic handling should change
is a policy decision requiring historical testing; it was not silently changed.

## 7. Tests — before/after (Phase 8)

| Suite | Before | After |
|---|---|---|
| New `technical-signal-repair.test.mjs` | did not exist | **16/16 pass** |
| signal-gates, technical-cards, engine-consistency, signal-engine-repair | — | **74/74 pass** |
| Server suite (`npm run test:server`) | 1091 pass / 0 fail / 1 skipped | **1091 pass / 0 fail / 1 skipped (1092 tests)** |
| Platform shard 0 | 416 pass / **2 fail** (rollback manifest pins) | **418/418 pass** after declaring the repair in the manifest |
| Platform shards 1–4 | local-only failures from stale `bridge/`/`dist/` build stamps | **all pass in CI** (below) |
| Python bridge suite | 549 tests, package-parity failures locally | pass in CI after `npm run build` + package refresh (CI does both) |
| All-markets synthetic check | WAIT 54/BUY 4/SELL 2 | WAIT 53/BUY 5/SELL 2; indices unchanged |
| `npx tsc -p tsconfig.json`, `node --check` (edited JS) | — | pass |

GitHub CI on PR #237, commit `45bc7ff3fc90` (11 checks, all pass):
Build/test/dry-run Node 22 + Node 24, PC bridge tests Python 3.11 + 3.13,
platform shards 0–4, shard coverage guard, and **Workers Builds:
cloudflare-staging**.

The new suite covers: confirmed bullish and bearish signals passing all four
gates with levels published; a conflicting case naming every failed gate;
the alignment side-bug regression; EMA crossover direction; EMA21 parity
between evaluator and series implementation; insufficient candles; stale
frame exclusion; invalid OHLC → `INVALID_DATA`; empty feed → `FEED_ERROR`;
flat/invalid ATR fail-closed; RR rejection; `INVALID DATA` card rendering;
diagnostics passthrough; and gated-WAIT level suppression.

## 8. Not verified here — owner-side steps

Honest limits of the sandbox evidence:

- **`npm run check:markets`** requires the PC server on `127.0.0.1:8788`, the
  bridge token (`bridge/bridge_token.txt`), and live Deriv connectivity. None
  exist in the sandbox (it exits at the token gate). Run it on the PC for
  live per-instrument verification of all 35 symbols.
- **Cloudflare staging promotion:** Cloudflare's Git-connected Workers Builds
  built this commit successfully (the `cloudflare-staging` preview check on
  PR #237 passes; preview link is on the check). `wrangler deploy --dry-run`
  validates the bundle (613.62 KiB / gzip 162.20 KiB) with all bindings
  preserved (`SNIPER_MONITOR` Durable Object, `AURUM_SIGNAL_LIMITER`,
  `AURUM_MARKET_LIMITER`, `ASSETS`). Promoting to the staging environment
  (`npm run cf:deploy:staging`) requires the owner's `wrangler login` —
  credentials are never handled in this environment. Production remains
  owner-gated, per standing policy.
- **Extension-gate policy:** whether the 1.5×ATR EMA200 rule should differ for
  trend continuation needs controlled historical testing (owner decision).
- **Monotonic-series structure classification:** policy decision, see §6.

## 9. Remaining unavailable instruments

- US30, NAS100, US500/SPX500, US100, GER40, UK100: no intraday provider
  mapping (Deriv options API rejects index CFD codes); daily Yahoo context
  only, explicitly labelled — not a defect, retained by design.
- All other listed instruments (FX pairs, XAU/USD, XAG/USD, BTC/USD, ETH/USD,
  volatility indices, oil via `CL=F`/`BZ=F` daily) are provider-mapped; live
  availability depends on provider session hours and is surfaced per frame in
  diagnostics (missing/stale frames are named, never silently substituted).

## 10. Deployment status

- **GitHub:** PR #237, commit `45bc7ff3fc90` ("Technical Signal repair:
  side-correct alignment, full diagnostics, INVALID DATA state") on branch
  `arena/0a741368-shelrickteck-analysis`; CI 11/11 pass. Awaiting owner review
  and merge (production publish is owner-gated).
- **Cloudflare:** staging preview built by Workers Builds for this commit
  (check passing on PR #237); bundle + bindings validated by dry-run.
  `cf:deploy:staging` pending owner wrangler login. No database or binding
  changes were made.
- **PC:** `npm run build` + package refresh verified locally; regenerated
  bridge stamps/dist/ZIPs are produced by CI/owner build per repo policy
  (commit `d91d052`), not committed here.
