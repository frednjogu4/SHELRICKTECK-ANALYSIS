# Complete Signal Analyzer integration refix — 24 December 2026

Branch: `arena/490a7902-shelrickteck-analysis` (from `main` `9e96e61076f6857ca34173f618e4d1670b1e7b42`).
Scope: repository-wide audit and repair of the Signal Analyzer and the analysis modules it compares
evidence with. The app remains **educational and read-only**: no order, modification, closure,
automation or broker-authorization path was added or enabled, and no production data was touched.

## 1. Audit findings and root causes

| # | Finding | Root cause | Repair |
|---|---|---|---|
| SIG-01 | Analysis surfaces could compare candle snapshots with different validation, freshness and provenance rules | `src/supervisor.js`, `src/signalanalyzermodel.js`, `src/sniperdashboardmodel.js`, `src/signalanalyzermtfmodel.js`, `server/lib/asterevidence.js` and `server/lib/snipersignalstrategy.js` each validated rows differently | New shared pure-ESM contract `server/lib/analysiscontract.js`; `server/lib/tfevaluation.js` became the single strict single-timeframe evaluator; all analysis models and strategies consume its snapshot |
| SIG-02 | Corrupt, duplicate, out-of-order or unaligned candles were silently dropped, sorted or resampled in some paths, so a bad series could still produce an indicator reading | Lenient per-module row filters; legacy MTF confluence `resample: true` | Whole-series rejection in `validateAnalysisSnapshot` and `evaluateSingleTimeframe` (one bad row invalidates the frame); MTF uses direct series only (`resample: false`) |
| SIG-03 | Stale candles could look current after a weekend/holiday gap, or a dead feed could be excused by a large gap | Staleness compared only the last *closed* candle age | Snapshot tracks both `analysisTimeMs` and `feedTimeMs`, `feedLive`, `sourceAgeMs` and `staleThresholdMs`; a forming candle within settle time proves the feed is live across a real session break, while a dead feed is marked STALE |
| SIG-04 | Payloads for another instrument or timeframe could be compared against the selected market | Symbol/timeframe identity not checked at the evaluation boundary | Identity guard in the contract (`SYMBOL_MISMATCH`, `TIMEFRAME_MISMATCH`), MT5 `reply.symbol` check in `src/main.js`, and `buildSignal` scan-symbol check |
| SIG-05 | Conflicts between timeframes and indicator disagreements were hidden inside one aggregate score | MTF model emitted only a total; UI had no conflict list | `EVIDENCE_CATEGORIES` (`CONSISTENT`, `CONFLICTING`, `INSUFFICIENT`, `STALE`, `INVALID`, `UNAVAILABLE`), per-frame `evidenceCategory`/`snapshot`/`gaps`, aggregate `conflicts`/`issues`, and visible `#mtfConflicts` and `#sigRationale` lines |
| SIG-06 | Seven-timeframe Market Intelligence used legacy resampling and the `gateConfluence` import, disagreeing with the Signal Analyzer | `fetchMultiTimeframeCandles` stitched lower timeframes and substituted empty arrays on failure | Seven direct `allSettled` canonical requests with per-timeframe `histories`/`errors`, ISO `fetched_at`, no resampling/empty substitution; Market Intelligence now calls `buildMultiTimeframeAnalysis` |
| SIG-07 | ASTER evidence duplicated `ema`/`rsi` and silently dropped the newest bar even when the caller had already passed closed candles | Local indicator copies and unconditional `slice(0, -1)` | Reuses `server/lib/indicators.js` and `validateCandleRow`; drops the newest bar only when it is actually still forming at `nowSec` |
| SIG-08 | Sniper strategy's candle gate used a different row validator from the Signal Analyzer | Local row filter | `validateAnalysisSnapshot` with `minClosed: 60`, exposed `snapshot`, strict intraday step alignment and 3600 s GMT tolerance only across H4/D1 session breaks |
| SIG-09 | Sniper desk gate window differed from the shared scan/MTF `GATE_FRAME_CANDLES` | `gateFrameOf` selected 110/110/240 | `gateFrameOf` now uses `SA_GATE_FRAME_CANDLES = 240` on every frame, distinct from the shared scan/MTF `GATE_FRAME_CANDLES` (`1m:110, 5m:110, 15m:240`) |

### Intentionally distinct contracts (not consolidated, with proof)

The prompt requires not merging implementations with different evidence or candle-alignment
contracts without proving equivalence. The following remain unchanged and are covered by their own
regression suites:

* `server/app.js` `POST /api/history/candles` and `src/derivhistory.js` `normalizeCandles`:
  browser/public Deriv history sanitation for the Learn/Calculator lab and cloud viewer. They
  normalize string numerics and drop individual junk rows (`server/tests/historycandles.test.mjs`,
  `tests/platform/deriv-history.test.mjs`). They are **not** inputs to the Signal Analyzer's
  evidence comparison.
* `src/marketstate.js` `cleanCandles`, `src/hostedscan.js` `LIVE_MAX_AGE_SEC = 300`,
  `src/supervisor.js` quote-age gate and `server/lib/derivfeed.js` `ttlFor`: separate market-state
  and feed-cache contracts with their own documented freshness windows.
* `src/signalgates.js` remains the fail-closed re-export of the mandatory signal gates
  (`contextFrame: '15m'`, 1m/5m/15m alignment, `minRewardRisk: 1.5`).

## 2. Files changed and purpose

| File | Purpose |
|---|---|
| `server/lib/analysiscontract.js` | **New.** Shared pure-ESM validator: seven supported frames (+H2 extended), symbol/timeframe identity, strictly increasing aligned timestamps, finite positive OHLC, non-negative volume, closed/forming split, source timestamps, staleness, indicator output validation, evidence categories |
| `server/lib/tfevaluation.js` | Strict whole-series `evaluateSingleTimeframe`; `closedCandles` delegates to the contract and returns `{candles, snapshot}` |
| `src/signalanalyzermodel.js` | Contract imports, unavailable category/reason, `snapshot`, `source`/`feedLive`/`ageMs`/`gaps`/`evidenceCategory`; `SA_CONFIDENCE_RULE` states the quality-score meaning; `buildSignal` rejects stale or mismatched scan symbols; conflicts and timestamps on signals; `gateFrameOf` uses `SA_GATE_FRAME_CANDLES` |
| `src/sniperdashboardmodel.js` | `validSymbol` re-export, contract-backed `closedCandles`, snapshot propagation in `marketAnalysis` |
| `src/signalanalyzermtfmodel.js` | Per-frame categories/statuses/snapshots/gaps, aggregate `conflicts`/`issues`/`evidenceCategory`, direct-series-only confluence |
| `src/signalanalyzer.js` | Conflict display, immutable stale copy on an aging clock that repaints cards/chart/indicators/signal/health together |
| `src/main.js` | Direct 7-timeframe `allSettled` history fetch with MT5 symbol-identity guard and ISO `fetched_at`; async `mtfCandles` with identity guard; Market Intelligence uses `buildMultiTimeframeAnalysis`; removed `gateConfluence` import |
| `server/lib/asterevidence.js` | Shared `ema`/`rsi` and `validateCandleRow`; strict `parseRows`; drop newest bar only when still forming |
| `server/lib/snipersignalstrategy.js` | `validateAnalysisSnapshot` (`minClosed: 60`) and `snapshot` in result |
| `tests/platform/signal-analyzer-contract.test.mjs` | **New.** 14 shared-contract scenarios S1–S14 |
| `tests/platform/indicator-parity.test.mjs` | Added Signal Analyzer EMA/SMA/MACD/Bollinger parity and ASTER shared EMA/RSI parity |
| `tests/platform/platform-repair.test.mjs`, `tests/platform/signal-analyzer-mtf.test.mjs` | Updated assertions to the validated-scan quality rule and broker-symbol MTF wiring |
| `docs/verification/rollback-november30/source-manifest.json` | Declared the 5 new `src/main.js` adaptations and 2 new safety amendments (`asterevidence.js`, `snipersignalstrategy.js`) with reverse-patch verification |
| `FREDRICK_AURUM_LOCAL_UPDATE.zip`, `FREDRICK_AURUM_DEMO_UPDATE.zip` | Refreshed from canonical working tree with `scripts/refresh_local_update_packages.py --refresh` |
| `docs/SIGNAL_ANALYZER_REFIX.md` | **New.** This document |

## 3. Fixes completed and outstanding issues

Completed: all nine defects above, indicator parity across implementations, 14 contract scenarios,
manifest and release-package parity. Outstanding / not part of this refix: the unrelated re-audit
items R-09..R-14 in `docs/FULL_SYSTEM_REAUDIT_2026-12-24.md` (hosted Node read list, hosted rate
limiting, CSP, server cache, unused routes, cloud record policy) remain open owner decisions; no
merged staging/deployment verification was performed. `origin/main` (`0a645f8`, PR #163) was not
merged into this branch because it has unrelated history; its refix prompt was used as the
authoritative specification.

## 4. Test results (full suite, 24 December 2026)

`npm test` → **3011 tests, 3004 passed, 0 failed, 7 skipped** (log: `/tmp/sa-full-3.log`).
Focused analyzer/contract/parity/rollback/scanner suite → **228 passed, 0 failed, 0 skipped**
(log: `/tmp/sa-focused.log`).

The seven skips are pre-existing intentional skips for superseded or out-of-scope controls:
Exness risk reservation on failed entries, three Deriv boundary tests while Deriv account
connectivity is kept (`BROKER_SCOPE.derivConnectivity`), and three superseded restored-DEMO
execution-adapter tests. No failure was hidden or waived.

## 5. Security and data-integrity verification

* `RELEASE_POLICY.mode === 'ANALYSIS_ONLY'`; `executionAvailable`, `automaticEntries`,
  `automaticClosures`, `realExecution` all `false`.
* Analyzer modules make GET reads only; no `innerHTML`, `eval`, broker/order API or `goto('trade')`
  path; provider text is written with `textContent` only.
* November 30 rollback manifest restores all 32 pinned historical sources byte for byte and every
  retained-safety file byte for byte except the explicitly declared amendments.
* Both local-update ZIPs are in sync with the working tree and exclude credentials, logs and user
  data (`tests/test_release_packages.py`, `tests/platform/pc-bridge-attach.test.mjs`).
* No production database, journal, historical record or user file was modified, reset or deleted.

## 6. Pull request URL

https://github.com/frednjogu4/SHELRICKTECK-ANALYSIS/pull/165 (from
`arena/490a7902-shelrickteck-analysis` into `main`; opened for review only — not merged or deployed).

## 7. Deployment-readiness assessment

Ready for **code review only**. No merge, staging publish or production deployment was authorised or
performed. Before any deployment, the owner must reconcile the unrelated `origin/main` history
(PR #163) and verify the live staging/runtime build.
