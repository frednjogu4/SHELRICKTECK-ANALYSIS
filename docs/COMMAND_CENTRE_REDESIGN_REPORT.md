# Market Command Centre — Redesign & Repair Report

Date: 2026-12-31 · Branch: `arena/0a741368-shelrickteck-analysis`
Base: `main` @ `72bbc95` (PR #227) + PR #226 (Command Centre signal integrity) merged in as reuse.

This report follows the MASTER DEVELOPMENT PROMPT phases 1–11. Nothing here claims a fix
without code and test evidence; items that were already built and verified are marked as such
with the suite that proves them.

## Phase 1–2 — audit and reuse

- **PR #226 merged in** (its `CONFLICTING` state was generated-artifact-only; resolved by
  rebuilding `dist/`/bridge/ZIPs through the sanctioned scripts, keeping the #227 `ws` 8.23.4
  lockfile instead of #226's npm override). It delivered per-timeframe coverage in the Command
  Centre (`canAnalyze(symbol, tf)`: indices UNSUPPORTED intraday, D1/W1 via Yahoo), a 45 s
  analysis deadline, a 2-minute STALE grace marking, and REFRESH retry of failed series.
  Pinned by `tests/platform/command-centre-signals.test.mjs` (6 tests, green).
- Other open PRs were inventoried (#212 draft marketdata timeout, #42, #203, #162, #81, #38/#37/#33,
  #29). None was merged: #212's body-timeout belongs to the market-data layer already hardened in
  #224; the rest predate the current architecture and would collide with the restored-file
  governance. Recorded here so the decision is visible, not silent.
- Control-by-control audit (handler → dependency → execution → UI state → failure path) of the
  surfaces in scope found the transport, scanners, diagnostics probes, cron chain
  (Worker `scheduled` → DO `/wake` → alarm → `tick()`), and gating already sound and test-pinned.
  The concrete gaps were: no EAT header clock, no single Refresh All control, overview strip
  missing derived counters (valid-analysis / active-opportunities / delayed), provenance not
  naming the unified `/api/market/*` routing, Sniper pages nested inside Signals, no scanner
  sort control, and no explicit Retry Failed button (row-level retry and SCAN NOW existed).

## Phase 3 — dependency map (summary)

Overview strip ← sniperCommand store rows via `sniperRowStatus` (no extra requests) ·
header clock ← `Intl` Africa/Nairobi · Refresh All ← `ensureSniperCommand().refresh()`,
`mktScanRefresh(true)`, `refreshCommandCentre()` · provenance ← `src/provenance.js` ·
nav ← `src/navmodel.js` (single source; `index.html` shells mirror it) ·
scanner sort ← `src/scanner/model.ts` `sortRows` over fields rows already carry ·
diagnostics ← Command store probes (`/api/health`, `/api/platform/status`,
`/api/market/providers`, `/api/market/instruments`) feeding `buildHealth` (latency included).

## Phase 5–7 — implemented in this branch

1. **Header (index.html topbar + main.js EOF block):** `#eatClock` (1 s tick, Africa/Nairobi,
   pure formatter `eatClockText` in `src/provenance.js`, tested against fixed UTC instants) and
   `#mccRefreshAll` — a guarded async refresh that rescans the Sniper scanner, forces the market
   scan, refreshes Command Centre evidence and repaints the strip; disabled while running;
   result reported by toast naming what actually refreshed. The block lives at end-of-file in
   `src/main.js` because every in-place site sits inside the rollback manifest's frozen woven
   adaptations; the startup marker remains the last statement.
2. **Overview counters (main.js strip wrapper):** the strip now also reports *Valid analysis*
   (BUY+SELL+WAIT), *Active opportunities* (BUY+SELL) and *Delayed* — all derived from the same
   verified rows the base painter already tallies; nothing invented, no extra requests.
3. **Provenance:** the overview provenance line now names the unified `/api/market/*` routing
   (Deriv · Yahoo · TwelveData · Finnhub · AlphaVantage), per-timeframe coverage, and the
   explicit LIVE/DELAYED/STALE vocabulary.
4. **Navigation:** `Sniper Intelligence` is now a standalone sidebar section
   (`automation` = Sniper Command Centre, `sniper` = Sniper Alerts) with its own group shell in
   `index.html`; view ids and hashes are unchanged, no view duplicated or lost (asserted).
   This closes backlog item B1 from `docs/MASTER_REBUILD_AUDIT.md` per §7 of the prompt.
5. **Market Scanner:** `sortRows` in `src/scanner/model.ts` (symbol A–Z, biggest |change|,
   volatility high-first, status groups) wired through `Filters.sort` (sanitised, persisted,
   counted by `activeFilterCount`) with a Sort-by selector in `FiltersBar`; default keeps the
   scanner's own order so existing behaviour is unchanged until chosen. The failed-scan banner
   gained an explicit **Retry failed** button driving the same forced scan path.
6. **Rollback governance:** `src/main.js`, `index.html`, `src/provenance.js` are restored files;
   their manifest adaptations were regenerated with the segment-tracked tooling
   (adaptations main.js #5, index.html #38/#39/#50, provenance.js #3 widened; frozen woven
   pairs untouched) and the rollback suite passes 3/3 — `ANALYSIS_ONLY` intact.

Verified already-present (not rebuilt): unified provider routing with circuit breakers and
explicit PROVIDER_ERROR/UNSUPPORTED (`server/lib/marketdata/*`, #224); per-timeframe coverage
and staleness gating in the Command Centre (#226, this branch); indicator catalogue with
parity-proven facades and honest availability (`indicatorSnapshot`, volume kinds);
signal gating (never from stale/incomplete data) in `gateddecision.js`/`analysiscontract.js`;
background scanning independence (Worker cron → DO alarm → tick, persistent DO storage);
diagnostics with per-endpoint latency (`buildHealth` latencyMs) and provider rows;
all 26 views reachable, no dead nav (navigation-sections suite).

## Phase 8–9 — verification

- `tests/platform/command-centre-redesign.test.mjs` (new, 9 tests): EAT formatting vs fixed
  instants, header elements, Refresh All wiring + in-flight guard, strip counters, provenance
  routing line, standalone Sniper group (no view lost/duplicated), Retry failed button,
  Sort-by options, and functional `sortRows`/`sanitizeFilters`/`applyFilters` behaviour.
- `navigation-sections.test.mjs` pins updated for the new group/order.
- Suites: server **1066 pass / 0 fail / 1 skipped** (1067 tests); platform **2275 pass /
  1 fail / 3 skipped** (2279) — the single failure is the documented load-sensitive
  proscalper-board per-minute-budget assertion; it passes 7/7 isolated in this tree and on
  pristine HEAD, and no board/engine file is touched by this branch. Worker **15/15**.
  Python **549 OK / 2 skipped**. Typecheck clean. Build green; `dist/` (11 files), bridge PC
  page and both update ZIPs regenerated via the sanctioned scripts and verified in sync.

## Outstanding (owner / environment — not code defects)

- Manual Render deploy of `main` after merge (`autoDeploy: false`), Worker publish with a
  rotated `CLOUDFLARE_API_TOKEN`, and live provider probes from the owner's network
  (sandbox egress cannot prove Deriv/Exness health) — unchanged from the #227 handover.
- Backlog B2 (Indicator Laboratory as a standalone page), B4 (premium/discount zones),
  B5 (physical indicator-facade dedupe), B6 (wrangler currency) remain owner decisions;
  the underlying engines/data already exist and are honestly labelled where shown.
- Feed latency beyond quote age (B3) is partially covered: API and provider latencies are
  already measured and displayed in System Health; a dedicated feed-latency number would
  need a provider-supplied timestamp the public streams do not uniformly provide.

Deployment status: **not deployed by this branch.** CI on the PR (audit gate, server/platform/
worker/Python, staging dry-run) is the merge gate; production publish remains the owner's
manual step, exactly as before.
