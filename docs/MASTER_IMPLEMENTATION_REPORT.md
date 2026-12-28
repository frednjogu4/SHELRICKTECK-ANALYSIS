# Master implementation report — canonical signal service

Date: 2026-12-28 (Africa/Nairobi). Base: `2cdcee8` (= `origin/main`, PR #208
merge). Working branch: `arena/0a741368-shelrickteck-analysis` (unpushed at
time of writing; commit/PR require the explicit request, per standing rule).

## Root causes confirmed in code (Phase 1 audit)

1. **Two timeframe spellings, one contract — applied unevenly.** The shared
   `signalcontract.js` normalises (`H1`↔`1H`, …), but the trend engine's
   `tfList()` validated raw strings against `H1`-style keys, and the durable
   worker's config validation stored whatever spelling arrived. A config
   written as `1h`/`15m` either failed or silently diverged by lane.
2. **Scanner status was incomplete.** `status()` exposed phase/cycle times but
   not last failure, next scheduled scan, consecutive failures, sanitized
   error code, or provider health aggregates — operators could not tell a
   powered-off host from a scanning one from the API alone.
3. **No failure backoff.** Failed cycles rescheduled at the plain interval
   forever (though read-timeout fences existed).
4. **Runtime seconds literal.** `snipersignalruntime.js` kept its own
   `{M1:60,…}` map duplicating the contract.
5. **House signal APIs lacked provenance.** `analyze`/`scan` success/error
   payloads named a display source but no canonical `provider` id or
   `data_quality` token — consumers had to guess staleness.
6. **Hosted honesty gap (Cloudflare).** `/api/sniper/signals/*` had no Worker
   route, so hosted clients got the SPA-fallthrough behaviour instead of an
   explicit unavailable answer; the PC panel wording also predated the
   required sentence.

Already correct — verified, not rebuilt: candle validation (strict OHLC →
`failed-closed` with volume marker, no fabricated candles), Intel in-flight
dedup + same-period cache, Wilder RSI/ATR/ADX in `trendcore`/`indicators`,
`WAIT`+null-levels on invalid ATR (no fabricated fallback), lease-fenced
worker with dedup-by-`signalId` at the DB, SQLite WAL/FULL store,
analysis-only flags everywhere.

## Files changed (verified by tests below)

| File | Change |
|---|---|
| `server/lib/trendcore.js` | `tfList()` normalises via `canonicalTimeframe` before validation. |
| `server/lib/snipersignalworker.js` | Config timeframes normalised; status gains `scanActive`, `lastSuccessfulScanAt`, `lastFailedScanAt`, `lastError` (code+time only), `nextScanAt`, `consecutiveFailures`, `providerStatus{}`; exponential backoff ×2/×4/×8 with reset on success (covers drain-reschedule path too). |
| `server/snipersignalruntime.js` | Seconds from `timeframeSeconds()` contract. |
| `server/snipersignalapi.js` | Unmounted-scanner 503 gains `detail: 'CONTINUOUS SCANNER NOT AVAILABLE IN THIS ENVIRONMENT'`. |
| `server/app.js` | Additive `provider` + `data_quality` on `analyze`, `scan` success/index/invalid/failure entries, `resumedAnswer`, and the 502/500 error paths. Existing fields/wording untouched. |
| `cloudflare/worker.js` | Explicit 503 branch for `/api/sniper/signals/*` before SPA fallthrough. |
| `src/snipersignalpanel.js` | Unavailable sentence now carries the exact required wording. |
| `docs/SIGNAL_API.md` | New: canonical vocabulary, normalisation, endpoint fields, errors/limits. |
| `server/tests/master-implementation.test.mjs` | 9 new tests: alias matrix (both spellings + rejects), worker + trend config normalisation, status fields, backoff/reset, sanitized storage failure, 503 detail, scan/analyze provenance. |
| `tests/platform/hosted-scanner-availability.test.mjs` | 3 new tests: Worker 503 branch (GET/POST, all subpaths), health stays honest, panel sentence + no fake RUNNING. |
| `docs/verification/rollback-november30/source-manifest.json` | Amendments declared for the 5 pinned files (4 extended, 1 new for `snipersignalapi.js`); reversal simulated byte-for-byte before writing. |
| `dist/`, `bridge/`, `FREDRICK_AURUM_*.zip` | Production build regenerated (`npm run build` OK); both release ZIPs refreshed via the sanctioned script. |

## Before / after (by component)

| Component | Before | After | Verification |
|---|---|---|---|
| Timeframe contract | Trend lane rejected alias spellings; worker stored raw | All config surfaces normalise through `canonicalTimeframe` | `master-implementation` alias + config tests |
| Durable scanner status | No failure/next/error/provider fields | Complete status incl. sanitized `lastError`, `providerStatus` | worker status/backoff tests (fake clock) |
| Scanner retry | Plain interval forever on failure | Exponential backoff, reset on success, applies after drain too | fake-timer test (0/10000/20000ms) |
| House signal APIs | Display source only | Canonical `provider` + `data_quality` on every path | scan/analyze provenance tests |
| Hosted (Worker) | Bare fallthrough for `/api/sniper/signals/*` | Explicit 503 + required sentence | hosted-scanner-availability tests |
| PC panel | "Durable scanner unavailable" only | Same + exact required sentence | panel test |
| DB / migrations | — | Unchanged (no schema edit); DBs untouched | `git status` shows no `server/data` changes |
| Execution safety | `ANALYSIS_ONLY`, all execution flags false | Unchanged | asserted in 503/panel/health tests |

## Architecture

```
signalcontract.js  ── canonical timeframe + seconds + strict candles + evidence
        │
        ├── trendcore/trendengine ─ Wilder indicators, structure, weighted score
        ├── snipersignalworker ─── durable scan, lease, dedup, breakout+trend lanes
        └── intel/* ───────────── frames dedup/cache, scoring, registry
snipersignalstore (SQLite WAL/FULL, signalId dedup, fenced commit) ─ history
app.js ─ analyze/scan (canonical provider/data_quality)   snipersignalapi ─ /api/sniper/signals/*
cloudflare/worker.js ─ hosted read-only; scanner APIs 503 explicit
```

## Verification results

- New tests: 12/12 (`master-implementation` 9 + `hosted-scanner-availability` 3).
- `npm run typecheck` — clean.
- `npm run test:server` — **1003 pass / 0 fail** (994 baseline + 9 new).
- Affected platform subsets — 51/51 (`hosted-scanner-availability`,
  `november30-rollback`, `sniper-durable-stream`, `worker-http`,
  `sniper-signals-local-ui`, `hostedscan*`).
- `npm run build` — OK (revision `b14530f567a02`).
- Release ZIPs (both): refreshed via the sanctioned
  `python3 scripts/refresh_local_update_packages.py --refresh` (17 members
  each, incl. the newly packaged `server/tests/master-implementation.test.mjs`);
  subsequent `--check` reports both archives **in sync**, and zip integrity
  verifies cleanly.
- Full platform suite (local, in parts — this sandbox was initially ~30×
  slower than the prior session's under load, e.g. `hosted-markets` took
  819 s alone vs 26 s previously): first concurrency-2 attempt reached
  **531 ok / 0 fail** before `hosted-markets` wedged under load and was
  stopped. The other 176 files were then re-run as one batch (concurrency 2,
  idle sandbox): **2071 tests, 2067 pass, 0 fail** (exit 0). GitHub CI
  remains the canonical full-suite verdict once pushed.
- `hosted-markets` alone: **84/85 pass**. Test 52 ("a chart chosen right
  after a pause…") fails alone on this branch **and** on clean HEAD `2cdcee8`
  (bisected in a detached worktree; 16 s vs 36 s) — pre-existing
  sandbox-timing flake, not a regression.
- `proscalper-board` alone: **6/7 pass**; test 5 is the documented
  pre-existing sandbox flake (proven on clean HEAD in the prior session;
  unchanged here).
- Rollback audit: 3/3 after manifest amendments.

## Deployment notes (not performed — no evidence, no claims)

- Local (`127.0.0.1:8788`): service code only; start with the existing npm
  start; DBs in `server/data/` untouched (WAL preserved).
- Cloudflare staging: `wrangler.jsonc` unchanged; the new 503 branch ships
  with the next Worker deploy by the owner. Until then staging still returns
  the old fallthrough — not claimed as deployed.
- Render: `render.yaml` unchanged (`npm ci && npm run build`, `npm start`,
  health `/healthz`, ephemeral disk, `autoDeploy: false`).

## Remaining issues / honest gaps

1. Phase 6 weighting: the prompt's 20/20/20/15/15/10 split is **not** imposed
   on the existing tuned engines (intel `WEIGHTS` 20/20/15/10/10/10 +
   volatility/data-quality; trend strength formula). Changing production
   weights without backtest evidence would be fabrication; documented in
   `docs/SIGNAL_API.md` as-is. Recommended follow-up: offline backtest study.
2. Phase 8 frontend sweep: only the durable-signal panel was in the blast
   radius of these changes; the other modules already consume canonical
   contract data (audited in Phase 1) and showed no regression in the
   affected suites. A full visual sweep per module was not performed in
   this sandbox (no browser-driven evidence).
3. Hosted data quality on the Worker analyze path still relies on the
   Worker's own upstream reads; unchanged behaviour, out of blast radius.
