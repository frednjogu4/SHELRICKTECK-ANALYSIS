# SHELRICKTECK-ANALYSIS — Master Rebuild Audit and Repair Report

Date: 2026-12-31 · Base: `main` @ `c800aae` (PR #225 merged) · Method: line-by-line re-verification
of the Master Specification against running code, with numeric parity probes and test-suite runs.
Governing constraints honoured throughout: no destructive rewrite (spec §1/§12), `ANALYSIS_ONLY`
execution boundary (spec §11), November-30 rollback governance for restored files, and owner
decisions already recorded in the repository (nav design Dec 2026, manual deploys).

## Executive verdict

The specification describes a system that largely **already exists**: a unified provider layer
with circuit breakers (#224), the full indicator catalogue (§4) in the Intel suite, structure
tools, a gated deterministic signal engine, three bounded scanners, and the complete freshness
vocabulary. A wholesale rebuild would destroy tested, working systems for no user benefit.
This audit therefore (a) verifies each requirement with evidence, (b) fixes the two proven
defects found — a release-blocking dependency advisory and the missing buyer/seller evidence
split (§5) — and (c) records the remaining gaps as a prioritized backlog for owner decisions,
rather than churning pinned interfaces unilaterally.

## Defects found and fixed in this change

| # | Defect | Evidence | Fix |
|---|--------|----------|-----|
| D1 | `npm audit --audit-level=high` **fails** (exit 1): `ws` 8.23.1 carries 4 high advisories (GHSA-rx28-c24h-x234, GHSA-w7p6-25gg-jppr, GHSA-8862-65x6-997w, GHSA-25qv-j4h4-x525) via wrangler→miniflare. CI treats high advisories as release blockers, so the next CI run would go red | `npm audit` output; locked `ws` 8.23.1 | `npm update ws` → 8.23.4 (3-line lockfile change, in-range patch). Audit gate exit 0; Worker tests 15/15, staging validate + wrangler dry-run pass. Dev-tooling only; no runtime dependency changed |
| D2 | §5 buyer/seller evidence split missing: the engine computed net family scores but never separated bullish vs bearish evidence for display | `familyVotes()` returns net scores only; no `buyer*`/`seller*` field anywhere in `src/` or `server/` | Additive `strength {buyerEvidence, sellerEvidence, directionalDifference, basis}` on the Intel analysis result (weighted shares of present directional families; neutral/missing dilutes both sides), displayed in the Intelligence detail view with its honesty basis. Regression test added (fails pre-fix) |

## Requirement matrix

### §1 Full audit — duplicates, dead code, mappings
- **Duplicate indicator implementations exist physically** (`server/lib/indicators.js`,
  `indicatorseries.js`, `intel/indicatorsuite.js` + `indicators.ext.js`, `server/v2/technical.js`,
  plus TS copies in chartdesk/calclab/proscalper) **but are numerically consolidated**: RSI-14,
  MACD line, ATR-14 and Bollinger mid are bit-identical across the three server paths on a probe
  series (Bollinger ≤1e-13 float dust); ADX/+DI/−DI from `indicators.ext.js` and the Signal
  Analyzer's local `adxValues` agree exactly. Physical single-sourcing is a safe-refactor backlog
  item, not a correctness defect.
- **Broken imports:** none — `tsc` clean, all suites green.
- **Dead navigation:** none. 26 `view-*` sections ↔ 27 nav labels, empty set differences both
  ways; every view renders via the `render()` switch, `goto()` lifecycle mounts, or the React
  PortfolioApp (risk/analytics/accounts confirmed implemented there).
- **Incorrect market mappings:** unknown symbols are refused explicitly (422 `unknown_symbol` /
  `intraday_unavailable`), never silently substituted; provider symbol identity is checked before
  use (e.g. MT5 history symbol verification in `analyzerHistory`).
- **Unsupported timeframes / missing providers:** explicit `TIMEFRAME_NOT_SUPPORTED` /
  `PROVIDER_NOT_CONFIGURED` states; unconfigured providers never fabricate data.
- **Failed background processes:** the Intel scanner is wired (`mountMarketIntelligence` →
  `createIntelService` → `createIntelScanner`), config-gated with honest status, and bounded by
  the whole-scan deadline added in #225.
- **Security:** secrets only via dashboard-set env (`sync: false` in `render.yaml`), CI audit
  gate (see D1), local-security + hosted-guard middleware, `ANALYSIS_ONLY` flags pinned false by
  the rollback test.

### §2 Unified market data — implemented (#224)
`server/lib/marketdata/` (`service.js`, `http.js`, `api.js`, `routes.js`) with adapters
`deriv`, `yahoo`, `twelvedata`, `finnhub`, `alphavantage`; per-timeframe provider preference with
fallthrough (`intel/frames.js`), circuit breakers, `PROVIDER_ERROR`/`UNSUPPORTED` states,
read-only `/api/market/diagnostics`, timeouts/retries, in-flight dedupe, candle-boundary cache,
whole-series validation (never fabricate; <30 closed candles is an explicit error, not padding).
Categories: forex, metals, indices, commodities, stocks, etfs, crypto, synthetics
(`intel/registry.js` CATEGORIES). Instrument verification is a registry property
(verified vs configured-unverified), so nothing is claimed working without a verified adapter.

### §3 Market freshness — implemented, one minor gap
LIVE/DELAYED quote freshness (`quoteFreshness`), STALE labels with signal withdrawal
(`paintClock`, scanner `STALE_DATA` conversions), MARKET_CLOSED reasons (Intel engine + UI
"Market closed or feed paused"), UNAVAILABLE explicit everywhere. Source, last scan/update,
latest completed candle, session (`marketOpen`/`marketStateFor`) and analysis time are shown.
**Gap:** numeric feed latency is not displayed (quote age is shown instead) — backlog B3.

### §4 Advanced indicators — implemented in the Intel suite
`indicatorSnapshot()` (`server/lib/intel/indicatorsuite.js`) covers every listed indicator:
EMA 9/20/50/200 + SMA 20/50/100/200 (`movingAverages`), RSI-14 Wilder, MACD 12/26/9, Bollinger,
ATR-14 Wilder, ADX+DI/−DI (`indicators.ext.js`), Parabolic SAR, Supertrend, Ichimoku,
Stochastic, Stochastic RSI, Williams %R, CCI, ROC, Keltner, Donchian — consumed by the Intel
engine's family votes and the Charting Centre overlays. Volume-family studies (OBV, MFI, CMF,
session VWAP) are gated on a real published volume kind and return `unavailable` otherwise —
Deriv tick volume is labelled `estimated`, never exchange flow. Price action: liquidity sweeps,
BOS/CHOCH (`structureBreaks`), FVG (two implementations, kind-gated), displacement sequences,
order blocks (`intel/pricestructure.js`), volume imbalance/profile (`volumeengine.js`).
**Partial:** named premium/discount zones — fib levels and S/R distances exist, a dedicated
premium/discount construct does not (backlog B4).

### §5 Market strength — implemented by D2 (this change)
`strength {buyerEvidence, sellerEvidence, directionalDifference, basis}` derived from the
existing validated family votes, displayed in the Intelligence view beside evidence score,
coverage, conflict, momentum/trend/volatility families, supporting components and the missing-
evidence list. Basis text states plainly: evidence agreement only, not exchange order flow.

### §6 Signal intelligence — implemented
One deterministic gated engine (`analyzer.js` + `signalgates.js` fail-closed gates) plus the
Intel classification engine; explicit states BUY/SELL/WAIT (+`INSUFFICIENT DATA`/`STALE`/`DATA
UNAVAILABLE`/`ERROR` — the spec's NO SIGNAL/UNAVAILABLE map onto WAIT-with-reason and the
unavailable family). M1–D1 evaluated independently per timeframe where the provider genuinely
publishes them (Signal Analyzer: seven independent fetches, `resample:false`, mixed-provider
aggregate withheld #225; Intel: per-timeframe provider selection, never substituted). Explanation,
evidence breakdown, indicator agreement (matrix), source, timestamps, invalidation (ATR risk
plan + validity windows), historical tracking (records view + Intel outcome research) all present.
Confidence is evidence agreement × coverage × (1−conflict), pinned `scoreIsProbability:false`.

### §7 Automatic scanning — implemented
Three bounded scanners, none freezable by one provider: Intel background scanner (scheduled,
sqlite-persisted records + slot checkpoints in `intel/store.js`, concurrency 2, provider rate
limiters + circuit breakers, whole-scan deadline, failures recorded with reasons, results served
to dashboards via overview/analyze), PC request scan (concurrency 4 server-side, chunk isolation,
35 s whole-scan deadline #225), hosted browser/cloud scan (Deriv queue 6/180-min, cloud deadline
#225). Duplicate requests are deduped at every layer; completed candles only; readings expire to
explicit STALE states; recovery is automatic with backoff.

### §8 Dashboard — substance present; naming is an owner decision (backlog B1/B2)
Current single-source nav (`src/navmodel.js`, Dec-2026 owner design): Market Command Centre,
Markets (Market Overview + Market Scanner), Signals (Signal Analyzer, Sniper Command Centre,
Sniper Alerts, Pro Scalper), Research (Watchlist, Market Intelligence, Strategy Research,
Charting Centre, Economic Calendar), History & System (Analysis History, System Health,
Settings), plus PC-account group. Against the spec's eleven items: Command Centre ✓, Global
Markets ✓, Market Scanner ✓, Signal Intelligence ✓, Advanced Charts ✓ (Charting Centre),
News ✓, Performance/History ✓, System Administration ✓. Differences: (a) **Sniper Command Centre
is a view inside the Signals group, not a standalone top-level section**; (b) **no dedicated
"Indicator Laboratory" view** (Intelligence + Charting Centre cover the ground); (c) labels
differ from the spec's wording. Renaming/restructuring touches restored files (`index.html`,
`src/main.js`) under rollback governance and many pinned UI tests (the hosted-markets boot
tests assert labels, scan reports and diagnostics counts). A relabel-only pass (view ids and
deep links preserved) is feasible but is a product decision — queued as B1/B2, not done
unilaterally. Dark navy/gold identity, responsive layouts and accessible controls are the
existing theme; no dead buttons found.

### §9 Deployment — configured correctly in-repo; operates owner-side by design
GitHub Actions: `npm ci`, audit gate (D1), staging-safety validate, typecheck, build + full
suites + wrangler dry-run, dist-parity check; Python bridge matrix. Worker: `SniperMonitor`
Durable Object implemented (`cloudflare/sniper-monitor.js`), bound in `wrangler.jsonc` with
sqlite migration, cron trigger, separate preview/prod rate-limit namespaces; staging is a
separate Worker (`cloudflare-staging`). Render blueprint: `/healthz` health check, secrets
`sync:false` (dashboard-only), `autoDeploy:false` by recorded owner decision ("deploy reviewed
CI-approved code explicitly"). PostgreSQL: `pg` driver + hybrid-db tooling present; connectivity
is owner-environment. **No in-repo deployment defects found**; the remaining steps (Render
deploy, Worker publish with rotated token, live probes) are the documented owner actions.

### §10 Testing — comprehensive; live-probe honesty preserved
Suites cover the catalogue and visibility rules (hosted-markets boot tests over the original 12 scanner
markets), timeframes (signalcontract/Intel/MTF), indicator values + cross-implementation parity
(above), candle validation (`analysiscontract`), classification (gates/Intel/setup-score),
stale-data behaviour, provider failover (#224 marketdata + frames), scanner recovery/deadlines,
dashboard navigation (bootApp flow tests), API contracts (intel-api, marketdata, snipersignal),
persistence (Intel sqlite store, durable-signal API honest-503), deployment health
(staging-safety, wrangler dry-run, dist parity), responsiveness (existing UI suites).
Markets are claimed only as verified as their registry/provider state; live-provider truth
remains owner-probed (sandbox egress cannot prove it) — as before.

### §11 Safety boundary — intact
`ANALYSIS_ONLY` pinned by test (rollback suite asserts all execution flags false; repaired-module
scan asserts no order/close/modify paths). Paper/simulation modules (`src/paper`) are separate
research surfaces; account diagnostics are read-only. No automatic placement anywhere.

## Prioritized backlog (owner decisions, not silent churn)

- **B1 — Nav alignment (owner decision).** Option A (recommended): relabel-only pass mapping
  spec names onto existing views (ids/deep links unchanged), plus promoting Sniper Command
  Centre to its own group. Option B: spec's eleven top-level items verbatim. Either touches
  restored files → manifest adaptations + pinned-test updates; sizeable but mechanical.
- **B2 — Indicator Laboratory view.** A dedicated page rendering the full `indicatorSnapshot`
  families per instrument/timeframe (data already computed server-side; UI is the missing part).
- **B3 — Feed latency display.** Show ms age/latency where quote timestamps exist (data present,
  display absent).
- **B4 — Premium/discount zones** as a named structure construct alongside fib/S-R.
- **B5 — Physical indicator consolidation.** Single canonical server module behind the existing
  facades, guarded by the parity probes' test equivalents. Cosmetic; do opportunistically.
- **B6 — Wrangler currency.** Locked 4.156.2; latest 4.177.0. Dev-tooling only; update
  deliberately with a full dry-run, not silently.

## Verification for this change

- `npm audit --audit-level=high` → exit 0 (was 1). `npm run test:worker` 15/15;
  `staging-safety validate` + `wrangler deploy --dry-run` pass.
- New §5 test fails pre-fix, passes after; `intel-engine` 13/13; Intel neighbourhood
  (api/dataquality/indicators/registry-scanner/research + workspace + sniper-intelligence) 51/51.
- Server suite 1066 pass / 0 fail / 1 skipped. Rollback 3/3. Typecheck clean.
  Build/dist/ZIPs regenerated in sync; `verify:local` clean.
- Full platform suite not re-run locally this turn (unchanged surfaces; CI on the PR is
  authoritative there, as with the load-sensitive boot tests in this sandbox).
