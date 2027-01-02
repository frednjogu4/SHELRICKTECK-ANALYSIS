# Volume Profile, Fair Value Gap & Volume Imbalance Engine — Implementation Report

## Phase 1 — Audit (existing architecture, reused — not replaced)

**Volume data reality by path** (the constraint every design decision follows):

| Path | Volume | Kind |
|---|---|---|
| Deriv public feed (browser-direct + `/api/history/candles` Deriv branch) | none — legacy wire `0` with non-enumerable `volumeAvailable=false` marker (`server/lib/candlevalidation.js`) | `unavailable` |
| Yahoo daily (indices/oil via `/api/history/candles`, canonical `yahoo`) | exchange daily volume | `exchange` |
| Twelve Data / Finnhub (canonical service, keyed) | provider volume | `exchange` |
| Alpha Vantage (canonical, keyed) | equities real / FX not exchange-grade (`volumeKind:'mixed'` in `universalregistry.js`) | labelled `tick` (conservative) |
| MT5 bridge (PC local, `bridge/mt5_bridge.py` `tick_volume`) | tick volume | `tick` |
| Deriv tick-count proxy (Pro Scalper `attachDerivTickVolume`) | quote-observation counts, coverage-validated over latest 21 candles | `estimated` |

**Existing reusable pieces found:**
- `server/lib/intel/indicatorsuite.js` `volumeStudies()` — OBV/MFI/CMF/VWAP gated on a declared `volumeKind`; browser path currently hard-codes `'unavailable'` (`signalanalyzermodel.js:251`). The hook exists; it just needs the derived kind.
- `src/chartdesk/indicators.ts` `volumeProfile()` — visible-range binning (no VAH/VAL/HVN/developing).
- `src/strategy/zones.ts` `detectFvgs()` + `src/chartdesk/smc.ts` — displacement-based FVG/BOS/CHoCH/sweeps for the chart (statuses UNFILLED/PARTIAL/FILLED; no mitigation/invalidation lifecycle).
- `src/sniperdesk/decision.ts` `decide()` — the weighted confirmation engine (4 models + structure + context + shared signal gates; min-RR 1:2 desk default over the 1.5 analysis floor in `server/lib/rrpolicy.js`; expired→WAIT; missing data→WAIT with reason, never a forced signal).
- `server/lib/proscalper.js` `attachDerivTickVolume()` — labelled tick-count proxy with coverage validation.

**Design:** one new pure shared engine (`server/lib/volumeengine.js`, browser-safe like `analyzer.js`) producing a `volume` block attached by `buildAnalysis()`; consumed by `evidenceFrom()`/`decide()` as weighted evidence (never a hard gate when unavailable — Deriv markets keep working exactly as today), the Sniper Command Centre (new Volume Intelligence module), Signal Analyzer detail rows, Market Scanner status, dashboard strip, and Pro Scalper output. Chartdesk keeps its visual FVG/profile drawing; detection semantics are mirrored (displacement middle candle) so surfaces agree.

## Implementation (executed)

### Engine (`server/lib/volumeengine.js`) — new, pure, dependency-free, browser-safe
- `deriveVolumeKind(history, candles)` — declares `exchange | tick | estimated | unavailable`
  from explicit declaration → per-candle `volumeSource` → history `source` text → conservative
  `tick` for undeclared positive volume; Deriv sources always resolve `unavailable` unless a
  tick-count proxy provenance is present; <50% positive bars ⇒ `unavailable`. Labels:
  "Exchange volume" / "Tick volume" / "Estimated volume (tick-count proxy)" / "Volume unavailable".
- `normalizeVolumeCandles` — validates the series (finite OHLC, consistent ranges, strictly
  increasing times); corrupt/duplicate/unordered series reject the whole block (never sorted or
  silently dropped). Accepts second- or millisecond-stamped rows.
- `computeProfile(bars, 30)` — volume spread pro-rata across overlapped bins; **POC**, **VAH/VAL**
  (70% value area expanded from POC), **HVN** (≥1.5× mean bin) / **LVN** (≤0.5× mean) nodes, full
  histogram. `analyzeVolume` adds the current-UTC-session profile and **developing POC**.
- `computeImbalance` — bar-level buy/sell split from close location (labelled estimate — no feed
  carries aggressor-side ticks); 20-bar **delta %**, bias (±10% band), strength 0–100, **CVD**
  (100-bar window, slope over last 10), OBV + window divergence, **absorption** (≥1.5× volume,
  small body, rejection close) and **exhaustion/climax** (≥2× volume after a 3-bar run ≥1.5 ATR).
- `computeFvgs` — bullish/bearish displacement gaps (same semantics as `src/strategy/zones.ts`:
  middle body ≥50% of range, gap ≥0.15×ATR) with **midpoint, size, size-in-ATR, status
  UNFILLED/PARTIAL/FILLED, fill %, mitigated (+time), invalidated + invalidation price, distance
  from close**. Computed from price alone, so it works even when volume is unavailable.
- `summarizeVolumeMtf` — per-timeframe imbalance agreement headline for the 7-frame Signal Analyzer.
- Every block carries `kind/kindLabel/source/stale/coveragePct/notes` and explicit `reason` when
  withheld. Only caller-supplied (closed) candles are used — no look-ahead, no repainting.

### Wiring (no new connections, no new routes — existing paths only)
- `src/signalanalyzermodel.js buildAnalysis` — derives the kind from the real history envelope
  (replacing the hard-coded `'unavailable'`), feeds it to `indicatorSnapshot` (OBV/MFI/CMF/VWAP
  now activate on exchange/tick paths; `estimated` maps to tick studies but keeps its label),
  and attaches `analysis.volume`.
- `server/lib/analyzer.js analyzeTimeframe` — optional `opts` (kind/source/stale/atr), attaches
  `volume`; default derivation keeps legacy callers working (server scan/backtest paths included).
- `server/lib/proscalper.js analyzeProScalper` — attaches the engine block computed on its own
  closed rows (Deriv tick-count proxy stays `estimated` via row provenance).
- `src/signalanalyzermtfmodel.js` — per-frame `volume` block + `volumeMtf` summary; detail rows:
  kind/coverage, current & relative volume, 20-bar imbalance/CVD/divergence, POC·VAH·VAL·HVN/LVN,
  FVG counts + nearest midpoints, engine notes.
- `indicatorRows` (Signal Analyzer main table) — `volKind`, `volImbalance`, `volProfile`, `fvg` rows
  (test pins updated 13 → 17 rows in `signal-analyzer`, `ma-strategy`, `hosted-markets`).

### Signal integration (`src/sniperdesk/engine.ts` + `decision.ts`)
- `evidenceFrom` parses the block defensively into `TfEvidence.volume` (garbage ⇒ null).
- `decide()` scores volume as **weighted confluence, never a gate**: imbalance ≤ ±12 scaled by
  strength (halved when OBV divergence contradicts), profile position vs POC ±3, nearest-FVG
  alignment ±3 (total clamp ±18). **Unavailable volume contributes exactly 0** and is named as a
  limitation — Deriv decisions are unchanged except price-based FVG points (±3). Context-frame
  volume agreement is shown, not scored. Min-R:R (desk 1:2 over the 1.5 analysis floor), expiry,
  and fail-closed gates are untouched. Risk caps unchanged (desk `riskPct` defaults 0.25%, range
  to 5% is the user's existing setting — this change alters no sizing).

### Surfaces
- **Sniper Command Centre** — dedicated *Volume Intelligence* panel (Analysis module): declared
  kind badge, delta %, imbalance + strength, relative volume, POC/VAH/VAL, developing POC, CVD
  slope, OBV divergence, absorption/exhaustion, HVN/LVN counts, nearest FVG midpoints + unfilled
  counts, stale/coverage honesty notes; unavailable ⇒ explicit withheld-state with reason. Scanner
  table gains a **Volume** column (kind + delta %).
- **Dashboard** — volume-kind tally line inside the existing Sniper Command Centre strip
  (`#volStripCounts`), painted from the same scanner rows (zero extra requests).
- **Market Scanner** — declared-kind volume note under each row's status pill (`volumeNoteOf`).
- **Watchlist** — *Volume* KV row in the instrument detail pane (`volumeFacts`).
- **Pro Scalper** — classic panel paints the engine summary line beside its indicators.
- **Chart/Market Structure** — chartdesk SMC layer already draws FVG zones + visible-range profile
  with the same detection semantics; the engine now supplies the numeric lifecycle.

### Markets / timeframes / sources
All eight frames (D1…M1) and every market ride the same paths. Declared kinds by current feed:
Deriv (browser + server + Worker) ⇒ `unavailable` (FVG geometry still shown); Yahoo daily (indices,
oil) ⇒ `exchange`; keyed Twelve Data/Finnhub via the canonical service ⇒ `exchange`; MT5 bridge
(PC-local) ⇒ `tick`; Deriv tick-count proxy (Pro Scalper) ⇒ `estimated`. Nothing is labelled
exchange unless the providing source is an exchange-data feed.

## Verification (executed 30 Dec 2026)
- New unit tests `server/tests/volumeengine.test.mjs`: **17/17** (kind derivation incl. Deriv-zero
  wire, profile POC/VAH/VAL math + histogram conservation, imbalance/CVD/OBV signs, FVG lifecycle
  UNFILLED→PARTIAL(mitigated)→FILLED(invalidated), fail-closed corrupt/duplicate/unordered,
  thin-series withholding, ms-time normalisation, MTF summary).
- New integration tests `tests/platform/volume-integration.test.mjs`: **7/7** (buildAnalysis
  exchange vs Deriv blocks + intel studies activation, evidenceFrom parsing, decide() score lift
  from real volume and ±3-max Deriv behaviour, 7-frame summary, scanner/watch notes).
- Full server suite: **1065 pass / 0 fail** (1066 tests, 1 pre-existing skip).
- Platform suite: first run exposed 7 failures, all diagnosed and fixed at the canonical source:
  three 13→17 indicator-row pins (intentional new rows), rollback manifest declarations (below),
  and stale release ZIPs (refreshed with the sanctioned script; `--check` now in sync). Second
  full run: **2224 pass / 2 fail**, both failures (`hosted-markets` session-close test,
  `proscalper-board` budget test) pass in isolation and on file re-run with identical app code —
  sandbox load flakes, recorded here honestly; CI is the arbiter.
- Worker runtime tests 15/15; `tsc` clean; `npm run build` + `verify:dist` clean (11 files).
- Rollback manifest (`docs/verification/rollback-november30/source-manifest.json`): the volume
  hunks in `index.html`, `src/main.js` (restored) and `server/lib/analyzer.js`,
  `server/lib/proscalper.js` (retained-safety amendments) are declared as new
  adaptations/changes composed before the overlapping pins they weave into; baselines unchanged;
  reconstruction verified byte-exact by the rollback tests (3/3). No pin was rewritten.
- Mocked vs live: all evidence above is from synthetic/mocked candles. No sandbox claim is made
  about live provider reachability (sandbox egress cannot reach Deriv/providers); owner-side
  probes remain `node scripts/probe-deriv.mjs` and `/api/market/providers/health?check=1`.

## Deployment
Unchanged workflow: `render.yaml` remains `autoDeploy:false` — the owner deploys the merge commit
manually on Render; the Cloudflare Worker publishes with the rotated `CLOUDFLARE_API_TOKEN`
(owner-side). No new environment variables, routes, databases or auth surfaces were added.
Post-deploy check: open Signal Analyzer on a Yahoo-served instrument (e.g. US30 D1) to see
`Exchange volume` + profile; on a Deriv pair to see the honest unavailable state with FVGs.
