# Signal Engine Master Repair — residual defect report

Date: 2026-12-30 · Base: `main` @ `7fa107a` (PR #222 merged) · Prior repair lineage: `6fc9e9f` (PR #218), PR #221, PR #222

## Summary

The master task required re-verifying every Phase 1–12 claim in the shipped root-cause documents
against current code, and fixing only proven residual defects. The Phase 2 mechanisms from
`6fc9e9f` (bounded deadlines, in-flight dedupe, backoff, `finally` busy reset, explicit
UNAVAILABLE/ERROR states, scan-chunk isolation, index-history parity) are present and pinned by
29 tests in `tests/platform/signal-engine-repair.test.mjs`; they were **not** re-implemented.
This repair closes the residual lifecycle, provider-mixing, and unbounded-wait defects that the
full re-audit found underneath them, with regression tests that fail on the pre-fix code.

`ANALYSIS_ONLY` is preserved throughout (pinned by the existing safety test). No order path was
added or touched.

## Residual defects fixed

| # | Defect | Fix | Test evidence |
|---|--------|-----|---------------|
| R-1 | `SignalAnalyzer.start()` awaited `isHosted()` unbounded: a hosted check that never answers left the controller "running" with no timer and no refresh loop behind it | Bounded with the existing health deadline (`bounded(..., limits.health, 'Hosted-mode check')`) | Fails pre-fix (start wedges 2 s), passes after |
| R-2 | `refreshHealth()` had no in-flight dedupe on the direct `refresh()` path, and a slow answer could paint over a fresh mount after stop/start | `healthBusy` single-flight + `ioGeneration` guard: answers from a previous generation are dropped, never painted | Fails pre-fix on both counts |
| R-3 | `refreshHistory()` had the same late-answer class | Same generation guard; `finally` still unblocks a later restart | Covered by suite + code path identical to R-2 |
| R-4 | A Signal Review Panel mount failure (e.g. storage denied) threw out of `mountSignalAnalyzer`; a `review.update` throw could break the repaint; a `paintClock` throw blocked refresh scheduling in `tick()`; a first-paint throw failed the mount itself | Inert-panel fallback at mount; `update`/`paintClock` guarded; mount `paint()` guarded with busy-paint fallback | Storage-denied mount test fails pre-fix |
| R-5 | The seven-timeframe aggregate could publish over fresh frames from **mixed providers** if a connection swapped mid-load (the single-timeframe path already refused this) | Aggregate withheld when fresh frames span >1 provider family; explicit conflict + issue text | Fails pre-fix (`ok:true` over Deriv+MT5 frames) |
| R-6 | Hosted scanner awaited `cloudScan` unbounded: one hung cloud read froze every scan and refresh behind it | 120 s `CLOUD_SCAN_TIMEOUT_MS` via the scanner's injected timers; timeout lands as explicit `FEED_ERROR` rows; late answers are ignored and never cached | Timer-armed deadline test |
| R-7 | PC `apiSignalScan` issued 14-symbol chunks strictly sequentially: one slow chunk serialized the whole scan | Chunks issued concurrently (PC server pool still bounds execution); one 35 s whole-scan deadline (`scanAllWithDeadline`); late chunks dropped, chunks that answered kept | Concurrency + deadline vm tests |
| R-8 | Intel scanner (`server/lib/intel/scanner.js`) had concurrency 2 and per-frame timeouts but **no whole-scan deadline**: a wedged scan held the single in-flight slot indefinitely | `scanDeadlineMs` (default 10 min) aborts through the existing scan signal; scan ends `ABANDONED` with explicit stats | Server suite green |
| R-9 | `goto()` had no containment: a throwing `render()` broke navigation itself; `initSignalAnalyzer()` mount throw propagated into navigation | `render(view)` guarded (explicit failure panel, navigation state already committed); analyzer lifecycle calls guarded; mount wrapped with explicit unavailable state | Source pins + analyzer tests |
| R-10 | `sharedAnalysis` served a settled entry on `now < expires` alone | Explicit `expires > 0` guard (defence in depth; contract pinned) | Dedupe/reuse/expiry vm test |

## Investigated and dispositioned (not defects, or deliberately not changed)

- **Hosted fallback cross-call dedupe — attempted, reverted.** Merging concurrent
  `fallbackSignalBatch` calls into one scan was implemented and test-pinned, then reverted after
  `hosted-markets.test.mjs` proved the per-caller scan semantics are intentional product
  behaviour: each caller (sign-in pick, repeated pick after entering, Markets table) drives its
  own scan report, and the dashboard counts them. Duplicate concurrent scans are already bounded
  downstream (Deriv browser queue 6 in flight / 180 per minute, cloud TTL cache), so no
  unbounded path remains. The regression and revert are recorded here for transparency.
- **Supervisor resampling.** `src/supervisor.js` `computeMultiTimeframeConfluence` resamples
  missing frames from lower timeframes (legacy restored behaviour, `resample:true` default).
  The Signal Analyzer's own seven-frame loader fetches every frame independently with
  `resample:false`, and now also withholds mixed-provider aggregates (R-5). Changing the
  supervisor's resampling is a product decision for the owner; it is not presented as an
  independent fetch anywhere it is labelled.
- **Two bias engines.** `server/lib/analyzer.js` `detectSignalBias` (gated decision path) and
  `server/lib/tfevaluation.js` (per-frame evaluation) coexist by design on different surfaces;
  the audit found no unlabeled contradictory publication between them.
- **`api()` caller-passed timeouts.** Signal-path callers pass explicit `timeoutMs` deadlines
  (history, scans). A blanket default timeout in `api()` was not introduced: it would silently
  change long legitimate broker calls.
- **Transport layer.** Re-verified sound, unchanged: server candle fetcher (4 active / 64 queue /
  160 cache / in-flight dedupe / 2 retries, whole-series validation), Worker deadline-budgeted
  multi-candidate transport, Deriv browser client (6 in flight, 180/min budget, candle-boundary
  cache), `/api/history/candles` rate budgets and D1-only index parity on both stacks,
  hosted freshness conversions to explicit `STALE_DATA` rows, setup-score no-trade overrides.

## Rollback governance

`src/main.js` and `src/hostedscan.js` are November-30 **restored** files. Their manifest
adaptations were regenerated with the established simulate-before-write procedure
(segment-tracked spans; the one woven adaptation pair 98/99 does not intersect any edit and is
untouched): `main.js` adaptations 18, 133, 140, 175 and `hostedscan.js` adaptations 1, 5, 6.
`tests/platform/november30-rollback.test.mjs` passes 3/3, and the manifest round-trips
byte-identically (`JSON.stringify(m, null, 1) + '\n'`). `src/signalanalyzer.js`,
`src/signalanalyzermtfmodel.js`, and `server/lib/intel/scanner.js` are in neither pinned list,
so no amendment was required for them. One test-harness fix: `demo-ticket-isolation.test.mjs`
now provides `setTimeout/clearTimeout` in its vm sandbox (the extracted PC-scan code now
legitimately uses timers); its assertions are unchanged.

## Verification (this sandbox; no network — live provider health is owner-probed)

- New regression tests: `signal-engine-repair.test.mjs` 29 → 38 tests. The hosted-check wedge,
  health dedupe, health stale-drop, review-panel mount, and mixed-provider tests were verified
  to **fail on the pre-fix sources** (selective stash A/B) and pass after.
- Focused suites: signal-analyzer family, hosted family, scanner/watchlist/Sniper suites,
  rollback 3/3, windows-rollback-check 12/12 — green (see flakes note).
- Server suite: 1065 pass / 0 fail / 1 skipped (identical to baseline).
- Worker: 15/15. Python bridge: 549 OK (2 skipped). Typecheck clean.
- Build: `dist` verified (11 files), both update ZIPs refreshed and in sync, `verify:local` clean.
- Full platform suite: 2242 pass / 2 fail / 3 skipped. Both failures are sandbox load flakes:
  the board test and hosted-markets test 52 each pass in isolation on this code, and the same
  flakes occurred on earlier merged work with green GitHub CI. The one deterministic failure
  found during the run (PC-scan vm sandbox missing timers) was fixed and passes.
- Not reproduced in sandbox (egress-blocked; owner network authoritative): live Deriv/Exness
  reachability, Render/Worker deployment behaviour.

## Owner-side actions after merge

1. Deploy the merge commit on Render manually (`render.yaml` has `autoDeploy: false`).
2. Publish the Worker with the rotated `CLOUDFLARE_API_TOKEN`.
3. Run live probes from the owner network (`node scripts/probe-deriv.mjs`) to confirm provider
   behaviour end to end.
