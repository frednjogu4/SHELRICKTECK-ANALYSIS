# Market Data & Refresh Optimization — Engineering Report (2026-12-29)

Master task: audit and optimize the complete market-data infrastructure so every
supported instrument receives reliable, timely, validated data across the local
Node server, Render, and the Cloudflare Worker — without fabricating prices,
exposing keys, or enabling any execution path. All changes remain **analysis-only**
(`ANALYSIS_ONLY`, execution flags false everywhere).

## 1. Audit findings (Phase 1) — root causes

The codebase already had a strong centre — `server/lib/marketdata/service.js`
(routing, identity-validated fallback, cross-checks, validation, de-duplication),
five provider adapters, a pooled keyless Deriv socket (`derivsocket.js` /
`derivfeed.js`), and health endpoints — wired into both `server/app.js` and
`cloudflare/worker.js`. The defects were at the seams:

1. **Worker Deriv feed unwired.** The Worker's market-data service was created
   with `feed: {}`, so its Deriv adapter reported `NOT_CONFIGURED` despite the
   same Worker successfully serving Deriv candles/ticks on the legacy
   `/api/markets/deriv/*` routes. `/api/market/*` Deriv candidates were dead in
   the cloud for no reason — the Deriv public feed is keyless, so the
   no-secrets release policy was never a blocker.
2. **M30 missing from the canonical pipeline.** `marketdata/timeframes.js`
   refused M30 outright, so no `/api/market/*` consumer could request the
   30-minute timeframe even where Deriv/Twelve Data/Finnhub publish it (the
   trend engine and chart desk already supported M30 elsewhere — an
   inconsistency between surfaces).
3. **Three different freshness regimes.** Service cache TTL used an ad-hoc
   formula (`min(5 min, max(15 s, tf/4))` → M5 75 s, H1+ 300 s cap);
   `derivfeed.ttlFor` used buckets (20 s/60 s/300 s); the Worker inlined a
   fourth copy. The same series could be 15 s old in one surface and 5 min
   old in another.
4. **No quote cache.** Every `/api/market/quote` call went upstream, however
   many dashboard surfaces polled it. Candle caches existed; quote caches did
   not (spec: separate quote and candle caches).
5. **System Health panel blind to market-data providers.** The Command
   Centre health page showed component rows (API, WS, signals…) but never
   consumed `/api/market/providers` or `/api/market/instruments`, so provider
   state, per-timeframe availability, fallbacks and stale series were
   invisible in the UI even though the endpoints served them.
6. **Chart-desk cache floor flat 15 s** for every timeframe, unrelated to the
   server cadence.
7. **Pre-existing, unrelated red on `main`:** the November-30 rollback tests
   failed on a clean checkout of `origin/main` @ `24a9b37` (manifest drift from
   the #210/#214/#215/#216 merges). This PR inherits `main`, so its repair
   (re-pin + regenerate 7 entries, previous PR #217) rides along; this PR
   additionally regenerates the `worker.js`/`derivfeed.js` safety amendments
   its own edits invalidate.

Verified healthy and left alone: provider validation (`candles.js` +
`candlevalidation.js`, strict series checks, no silent repair), instrument
identity routing with cross-check rejection of disagreeing fallbacks,
per-provider rate limiters/gates/daily budgets and exponential-backoff retries
(`marketdata/http.js`), the pooled Deriv socket with reconnect backoff
(`derivsocket.js`, client `src/marketdata.js` streaming watchdog), env
configuration (`validateMarketDataConfig`, secrets never reported), Render
blueprint and Wrangler bindings (rate-limit namespaces, cron → SniperMonitor
durable object wake), and the existing test estate.

## 2. Corrections implemented (Phases 2–6)

One canonical table now drives every layer — `MD_REFRESH_MS` in
`server/lib/marketdata/timeframes.js`: **M1 10 s, M5 15 s, M15 30 s, M30 45 s,
H1 90 s, H4 240 s, D1 600 s** (inside the task's target ranges; upstream is
contacted at most once per interval per series regardless of caller count).

| File | Change |
|---|---|
| `server/lib/marketdata/timeframes.js` | M30 added (1800 s + aliases); `MD_REFRESH_MS`, `refreshMsForSeconds()`; catalogue now advertises `refresh_ms` |
| `server/lib/marketdata/providers/twelvedata.js` | `M30: '30min'` interval |
| `server/lib/marketdata/providers/finnhub.js` | `M30: '30'` resolution |
| `server/lib/marketdata/providers/alphavantage.js` | `M30: '30min'` + intraday timeframe list |
| `server/lib/marketdata/service.js` | Cache TTL = canonical cadence (env override preserved); **separate quote cache** (5 s TTL, in-flight de-duplication, only `VALID`/`MARKET_CLOSED` cached) |
| `server/lib/derivfeed.js` | `ttlFor()` delegates to the canonical table |
| `cloudflare/worker.js` | Candle-cache TTL delegates to the canonical table; **Deriv adapter wired** to the Worker's own keyless fetchers (same socket path + diagnostics as the legacy routes) |
| `src/command/health.ts` | `marketProviderItems()` / `marketCoverageItems()` pure builders: per-provider state/latency/failures/retry, coverage counts, stale-series detection (validator flag or missed closes vs period + cadence) |
| `src/command/store.ts` | Probes `/api/market/providers` + `/api/market/instruments` with shape validators; feeds the builders (rows render in the existing System Health table — no new UI chrome needed) |
| `src/chartdesk/timeframes.ts` + `data.ts` | Per-timeframe refresh floors (`TF_REFRESH_MS` mirror) for cache expiry; expiry remains close-aligned (+8 s), visibility gating and tick-driven forming-candle updates unchanged |
| `.env.example` | `MARKET_DATA_CACHE_TTL_MS` comment updated to the canonical default |
| `docs/verification/rollback-november30/source-manifest.json` | Safety amendments regenerated for `cloudflare/worker.js` + `server/lib/derivfeed.js` (pins unchanged — the Nov-30 target blobs; previous patches retired intact) |
| `dist/`, `bridge/`, both release ZIPs | Rebuilt/refreshed; parity `--check` clean |

**Streaming / reconnection / cancellation (already present, verified in audit):**
browser quotes stream over the pooled Deriv WebSocket with watchdog + back-off
reconnect (`src/marketdata.js`, `src/derivhistory.js`); the server shares one
pooled socket for all Deriv reads; REST providers retry transient failures with
exponential backoff (`baseDelayMs · 2^i`, capped) and honour `Retry-After`
without retrying (`marketdata/http.js`); client async work is deadline- and
cancellation-guarded (`src/asyncguard.js`, instrument switching drops stale
results via generation checks). Visibility-aware behaviour: chart-desk cycles
skip while hidden and resume on visible; MT5 snapshot refresh does the same.

**Cloudflare / Render (Phase 5):** Worker now initializes its Deriv adapter for
real (keyless — no bindings or secrets added; keyed providers still report
`NOT_CONFIGURED` in the Worker by release policy and run only on the
Node/Render server where their keys live in dashboard env vars).
`wrangler.jsonc` bindings/cron/DO unchanged (reviewed, correct). Render:
`render.yaml` unchanged (env surface already documents the optional keys;
`autoDeploy: false` is deliberate — see Limitations).

## 3. Tests executed (Phase 7) — this session

| Suite | Result |
|---|---|
| `server/tests/marketdata.test.mjs` (+ M30/TTL/Worker-capability expectations updated) | pass |
| `server/tests/marketrefresh.test.mjs` (**new**: cadence table, TTL expiry, quote cache + dedupe, M30 routing) | 8/8 pass |
| `server/tests/candelfeed.test.mjs` (TTL values updated) | pass |
| Server market batch (marketproviders, marketcatalog, universalmarket, derivcatalog, derivsocket, historycandles) | 83/83 with the above |
| **Full server suite** (`npm run test:server`) | **1046 pass / 0 fail** (1047 tests) |
| Worker suites (cloudflare-worker, worker-http, worker-diagnostics, deriv-worker-diagnostics, hosted-scanner-availability, market-data-panels) | 62/62 |
| `tests/platform/chart-desk.test.mjs` + `deriv-history.test.mjs` | 64/64 |
| `tests/platform/hosted-markets.test.mjs` | 86/86 |
| `tests/platform/command-centre-terminal.test.mjs` (probe-set expectations updated for the two new market probes) | 18/18 |
| `tests/platform/market-health-panel.test.mjs` (**new**: provider rows, coverage counts, stale detection) | pass |
| `tests/platform/november30-rollback.test.mjs` | 3/3 |
| Python (`tests.test_release_packages`) | 8/8; ZIP `--check` in sync |
| `npm run typecheck`, `npm run build`, `verify:dist` | clean |

Live-provider connectivity was **not** re-verified from this sandbox: outbound
egress to data providers is blocked here (TLS resets — same result as the
2026-12-29 probe run). That is an environment limit, not a code claim. To
verify from a network that can reach the providers:

```bash
node scripts/probe-deriv.mjs          # per-endpoint handshake + live connect evidence
curl 'https://<worker>/api/market/providers/health?check=1'   # CONNECTED only after a real request
```

## 4. Refresh performance (measured where measurable)

- Upstream calls per series are bounded by the cadence table (cache + single
  in-flight) — asserted by counting stub-adapter calls across the TTL boundary
  in `marketrefresh.test.mjs` (1 call inside the interval, refetch after).
- Quote fan-out collapsed: concurrent identical quotes = 1 upstream call;
  repeats within 5 s = 0.
- Chart-desk polls remain a 5 s scheduler tick, but actual loads are
  `due()`-gated per timeframe, so network cadence now follows the table.
- No live latency numbers are claimed; adapter health records real latency
  per provider once deployed (`latencyMs` in `/api/market/providers`).

## 5. Remaining limitations (honest)

- **Live connectivity unverified in this environment** (see §3). The Deriv
  public endpoint, Yahoo daily, and keyed-provider paths are exercised through
  stubs/fakes here; first real evidence will be the deployed Worker's
  `provider_feed_failed` logs and `?check=1` health probes.
- **Keyed providers need owner-side keys** (Twelve Data / Finnhub / Alpha
  Vantage) set in the Render dashboard / local `.env`; without them those
  candidates report `NOT_CONFIGURED` and routing falls back by identity.
  No keys were added to the repo, and none are needed for Deriv/Yahoo.
- **Yahoo stays D1-only** by adapter design (session-aligned daily bars, no
  SLA); M30/H4 coverage comes from Deriv/Twelve Data/Finnhub where entitled.
- **Market Intelligence keeps its own frame fetcher** (`intel/frames.js` on
  `marketproviders.js` adapters) with per-timeframe fallback already in place;
  it shares the same pooled Deriv transport, but unifying it onto
  `marketdata/service.js` is a separate, riskier refactor — documented, not done.
- **Stale heuristic** flags management: a series is stale on the validator's
  own `STALE` flag or after missing ≥1 whole candle close beyond
  `2 periods + refresh + 60 s`; weekend closures can briefly flag until the
  next refresh after reopening.
- **Deployment:** merging this PR is the approved workflow. Workers Builds
  automatically builds a `cloudflare-staging` preview per PR (passing).
  Render has `autoDeploy: false` in `render.yaml` — deploy the merged commit
  explicitly from the Render dashboard; free-plan disk is ephemeral, so the
  SQLite stores under `server/data/` are not a durable store there (unchanged
  behaviour). The staging publish credential rotation flagged in
  `docs/SYSTEM_INSPECTION_2026-12-28.md` still stands for production Worker
  publishes.
- Deployed commit: the merge commit of this PR on `main` (this report is
  written pre-merge; the merge SHA is recorded in the PR).
