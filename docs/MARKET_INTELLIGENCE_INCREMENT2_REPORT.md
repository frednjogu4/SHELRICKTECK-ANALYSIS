# Market Intelligence — Increment 2 delivery report

**Date:** 2026-12-25 · **Base:** `main` at `5c30800` (after PR #166, #167, #168 and PR #165)
**Scope:** complete Intelligence Centre UI integration with the Increment 1 `/api/intel/*` engine and Cloudflare Worker compatibility.
**Mode:** `ANALYSIS_ONLY` · `executionAvailable: false` · `automaticEntries: false` · `automaticClosures: false` · `realExecution: false`.
No broker integration, execution gate, trading policy, production database or historical record was modified. No staging publish or production deployment was performed.

---

## 1. Files changed

**New UI/contract modules**

| File | Purpose |
| --- | --- |
| `src/intel/backend.ts` | Strict typed contracts, read-only flag verification, ISO source-timestamp parsing, freshness and explicit state mapping (`LOADING`, `AVAILABLE`, `UNAVAILABLE`, `STALE`, `PROVIDER_ERROR`, `UNSUPPORTED_MARKET`, `UNSUPPORTED_SERVICE`, `API_ERROR`), build-identity parser. |
| `src/intel/backendviews.tsx` | Verified backend panels: overview, backend analysis, eight-timeframe matrix, indicator-family evidence, market registry, server history, historical research, build identity and backend/service status. |
| `server/lib/intel/indicatorsuite.d.ts` | Type declarations so the browser TypeScript UI imports the server suite with full type safety. |
| `scripts/capture-intel-centre.mjs` | Renders the real component with real backend engine responses and writes self-contained HTML captures of six views. |

**Modified UI/backend**

| File | Change |
| --- | --- |
| `src/intel/technical.ts` | Replaced the browser's duplicate EMA/SMA/RSI/MACD/Stochastic/ATR/Bollinger/Momentum/ROC calculations with aligned series from the shared `server/lib/intel/indicatorsuite.js`; only the Chart-Desk-only average-range reading remains there. |
| `server/lib/intel/indicatorsuite.js` | Added aligned `macdSeries`, `bollingerSeries` and `atrSeries`, reusing the same definitions as the server snapshot. |
| `src/intel/store.ts` | Added single-flight, read-only-verified backend loading with automatic state transitions, runtime detection, timeframe/horizon/filter actions and refresh; no background polling loop added. |
| `src/intel/types.ts` | Added `registry` and `research` sections (16 total) with labels. |
| `src/intel/IntelCentre.tsx` | Extended the existing Intelligence Centre (no second dashboard): header backend status, visible data-source timestamp and deployed SHA; embedded backend panels in existing sections plus two new views; responsive CSS. |
| `cloudflare/worker.js` | Added bounded static-only `GET /api/intel/registry` and explicit `501 unsupported_service` for all other `/api/intel/*` routes; rate-limited, size-checked, method-checked, read-only flags on every response. |
| `docs/verification/rollback-november30/source-manifest.json` | Appended four reverse-patch adaptations (last, array order) for `cloudflare/worker.js` and updated `afterSha256`; all existing amendments remain byte-for-byte verifiable. |

**Tests, report and re-shipped artifacts**

| File | Change |
| --- | --- |
| `tests/platform/intel-indicator-parity.test.mjs` (new) | Seven tests: shared suite vs Chart Desk, Intelligence Centre vs server `indicatorSnapshot` on trending/falling/choppy fixtures, warm-up null behaviour. |
| `tests/platform/intel-backend-integration.test.mjs` (new) | Four tests using real engine output: all 16 sections with verified values/timestamps/SHA, missing/stale/provider-error/unsupported-market states, Worker unsupported-service + static registry, responsive CSS and read-only wiring. |
| `tests/platform/intel-ui.test.mjs` | Updated section count 14 → 16; all other assertions intact. |
| `tests/worker-runtime/worker-runtime.test.mjs` | Added real `workerd` route-security test for `/api/intel/*` (allow-list, validation, limits, unsupported-service responses, read-only flags). |
| `docs/verification/intel-centre-increment2/*.html` | Six rendered-interface DOM captures (see §6). |
| `docs/MARKET_INTELLIGENCE_INCREMENT2_REPORT.md` | This report. |
| `dist/`, `bridge/app.html`, `bridge/pwa/`, `FREDRICK_AURUM_LOCAL_UPDATE.zip`, `FREDRICK_AURUM_DEMO_UPDATE.zip` | Rebuilt and refreshed (`build:all` MAIN/V2 PASS; 19 ZIP members updated; `--check` in sync). |

---

## 2. Features implemented

1. **Connected the existing UI to the server engine.** On the PC/server runtime the Intelligence Centre reads `/api/intel/overview`, `/analyze`, `/history`, `/scanner`, `/registry` and `/research`, plus `/api/platform/status` for runtime and build identity. Every rendered number, classification, reason, weight and timestamp comes from a verified backend response whose `ANALYSIS_ONLY` flags are checked before anything is displayed. The browser Strategy Builder / Chart Desk engine remains for the legacy reasoning sections and is clearly distinguished from the server panels; no host/fallback claim is made when the backend is absent.
2. **Eliminated duplicated indicator calculations.** `src/intel/technical.ts` now imports `emaAligned`, `smaSeries`, `rsiSeries`, `macdSeries`, `stochastic`, `atrSeries`, `bollingerSeries`, `momentum` and `roc` from `server/lib/intel/indicatorsuite.js` — the same pure functions the server engine uses. Shared parity tests prove browser and server readings agree on three deterministic candle fixtures.
3. **Loading, unavailable, stale-data, provider-error, unsupported-market and unsupported-service states** are explicit, aria-labelled, and never substitute a value. Read-only flags are mandatory; a response failing the contract is shown as `API_ERROR`.
4. **Visible data-source timestamps.** Every backend panel displays the underlying data-source time in ISO UTC plus a `FRESH` / `STALE` / `UNKNOWN` badge and the response receipt time; the header shows the newest verified source time.
5. **Market registry view** (`Market registry` tab): provider status and errors, category counts, duplicate detection, category/availability filters, search, and per-instrument provider code, timeframes, volume kind, verified state and unavailability reason.
6. **Complete eight-timeframe analytical matrix** (`Multi-timeframe` tab): 1D, 4H, 2H, 1H, 30M, 15M, 5M, 1M rows with direction, momentum, condition (`Confirmed` / `Mixed` / `Conflicting` / `Unavailable`), structure, volatility, staleness, closed-bar count, last closed candle time, reason, and per-timeframe source/fetch times.
7. **Indicator-family evidence panels** (`Technical` tab): families A–E with values (null = unavailable, never padded), one normalised family vote each, weighted component scores/stances and calculation basis.
8. **Historical research and validation displays** (`Historical research` tab, plus server-side `History` panel): walk-forward 60/20/20 chronological split with horizon-length embargo, engine vs naive-persistence baseline accuracy/precision/recall/directional accuracy, calibration bins, regime and family breakdowns, inputs SHA-256 and disclaimer; server history shows previous classification, scores, reasons and later outcome.
9. **Build identity panel** (`System health` tab): deployed commit SHA (full), build ID, version, built time, runtime, release status and verified source endpoint. The SHA comes only from `/api/platform/status` or `/build.json`, never inferred from a local build.

All information is derived from verified backend responses; missing evidence lowers coverage and is never scored as negative; evidence strength is always labelled as not a probability.

---

## 3. Tests passed and failed

| Command | Result |
| --- | --- |
| `npm run typecheck` | **PASS** (0 errors) |
| `npm test` (inside `npm run verify`) | **3150 tests: 3143 pass, 0 fail, 7 skipped** (the same 7 pre-existing intentional skips) |
| `npm run test:worker` | **15 pass, 0 fail** (including the new `/api/intel/*` route-security test in real `workerd`) |
| `npm run build:all` | **MAIN: PASS, V2: PASS** |
| `npm run verify:dist` | **PASS** (11 files) |
| `npm run verify` (full) | **EXIT=0**, Node 22/24 CI-equivalent suites + `wrangler deploy --dry-run` PASS |
| `python3 -m unittest tests/test_release_packages.py -q` | **5 OK** |
| `python3 scripts/refresh_local_update_packages.py --check` | **both ZIPs in sync** |
| Rollback manifest (`node --test tests/platform/november30-rollback.test.mjs`) | **3/3 PASS** (32 pinned historical sources and 110 retained safety files byte-for-byte) |
| New suites | `intel-indicator-parity` **7/7**, `intel-backend-integration` **4/4**, `intel-ui` **2/2**, `worker-runtime` **15/15** |

**Failed:** none. No existing test was skipped, waived or weakened; the only edit to an existing test updated the intentional section count from 14 to 16.

---

## 4. Cloudflare compatibility assessment

The Worker is an ephemeral, read-only signal adapter with an allow-list, rate-limit bindings, a 50-subrequest budget per invocation, no SQLite and no scheduled/background jobs. The Express `server/lib/intel/routes.js` and `service.js` were **not** mounted into it.

| Endpoint | Worker decision | Reason |
| --- | --- | --- |
| `GET /api/intel/registry` | **Supported (bounded, static-unverified)** | Built from the built-in catalogue and static daily index sources with `buildRegistry({ activeSymbols: null })`. Zero provider calls, zero DB, zero timers; every instrument is explicitly `verified: false`, `workers.mode: 'static-unverified'`, `database: false`, `backgroundScan: false`. Rate-limited by `AURUM_MARKET_LIMITER`, validated `category`/`available` query params, `content-length` size limit, same-origin only, `cache-control: no-store`. |
| `GET/POST /api/intel/analyze`, `/overview`, `/history`, `/research`, `/scanner`, and any other `/api/intel/*` | **Explicit `501 unsupported_service`** | Requires 8 timeframes × 300–1000 provider candles per symbol (exceeds the Worker subrequest limit without a durable cache), the SQLite `intel.sqlite` store, or a background scan schedule. Body includes `supported: false`, `runtime: 'cloudflare-readonly'` and all read-only flags, with a pointer to the PC local server. Rate-limited before answering. |
| Existing allow-list (`/api/health`, `/api/platform/status`, `/api/release-policy`, `/api/signals/*`, `/api/markets/deriv`, `/api/news/*`, `/api/history/candles`) | **Unchanged** | Verified 200 (or existing behaviour) in `workerd`. Blocked namespaces (`/api/deriv`, `/api/risk`, `/api/ctl`) still return 403. |

No persistent background job was created in the Worker and no unavailable service is claimed as running. The UI detects `runtime: 'cloudflare-readonly'`, shows `WORKER · STATIC ONLY`, renders the static registry with `UNVERIFIED` labels and displays `Unsupported service` for analytical panels.

---

## 5. Remaining limitations

1. **Cloudflare Worker analysis:** only the static registry snapshot is available there; full analysis, research, history and scanner require the PC local server. A Worker-native bounded analysis would need a durable candle cache and a redesigned subrequest budget.
2. **Missing providers:** oil, natural gas, individual stocks and ETFs still have no configured price provider (needs the owner's Twelve Data or FMP key — Increment 3). The registry reports them as unavailable with the reason.
3. **Indices** publish 1D only, so intraday rows are `Unavailable`; **Deriv candles carry no volume**, so the volume family is missing for Deriv markets (coverage 90%).
4. **Unvalidated research weights:** `intel-rules-2026-12-25` weights are research defaults, not calibrated predictive weights. No real-market research run has been evaluated in this sandbox; the `Historical research` panel will show real walk-forward metrics once a run is completed on the PC (the test segment should be read once).
5. **Older engines remain separate:** Watchlist, Pro Scalper, Market State and v2 signal engines still use their own indicator implementations; converging them is a later increment requiring the owner's #147 gate decision. Chart Desk still uses `src/chartdesk/indicators.ts` for chart overlays (a parity test bounds its ATR warm-up difference to the documented convergence).
6. **Browser PNG screenshots:** this sandbox has no Chromium/Firefox binary, so raster screenshots could not be captured here. Self-contained rendered-DOM captures of the actual component (with its CSS) are provided instead (§6); take PNG screenshots on the PC browser as part of the owner's final visual check.

---

## 6. Screenshots / rendered-interface captures

Six captures generated by `node scripts/capture-intel-centre.mjs` from the **actual mounted React component with real backend engine responses and real `INTEL_CSS`** (not mockups):

| View | File |
| --- | --- |
| Global overview + server overview | `docs/verification/intel-centre-increment2/01-overview.html` |
| Intelligence & reasoning + verified backend analysis | `docs/verification/intel-centre-increment2/02-intelligence.html` |
| Complete eight-timeframe analytical matrix | `docs/verification/intel-centre-increment2/03-eight-timeframe-matrix.html` |
| Indicator-family evidence + weighted components | `docs/verification/intel-centre-increment2/04-indicator-families.html` |
| Market registry | `docs/verification/intel-centre-increment2/05-market-registry.html` |
| Historical research & validation + health/build identity | `docs/verification/intel-centre-increment2/06-research-and-build.html` |

Open any file in a browser to see the rendered view exactly as produced by the component (static HTML + CSS, no scripts). The captures use deterministic fixture data with the same ISO timestamp (`2026-11-18 14:07 UTC`) and deployed commit SHA (`5ad19e41cff6b0aa607d1388e0f1d3b9c7a2e4f6`) for reproducibility. Browser PNG screenshots remain to be taken on the PC.

---

## 7. Deployment readiness report

| Target | Ready? | Notes |
| --- | --- | --- |
| PC local server | **Yes** | Restart the server after updating to serve the rebuilt `dist/` and mount `/api/intel/*` (already mounted in `server/app.js`). Background scanning is on by default on the PC (`INTEL_SCANNER_MINUTES=0` turns it off). |
| Render / hosted Node process | **Yes, analysis API** | Read-only GET routes only; background scanning stays off unless `INTEL_SCANNER_MINUTES` is explicitly set (sleeping plans cannot run continuous scans). |
| Cloudflare staging Worker | **Code ready, not published** | `wrangler deploy --dry-run` passes; only static `/api/intel/registry` is served, everything else returns `501 unsupported_service`. No staging deploy was performed (`CLOUDFLARE_ACCOUNT_ID` / owner approval required). |
| Release ZIPs | **Yes** | Both `FREDRICK_AURUM_LOCAL_UPDATE.zip` and `FREDRICK_AURUM_DEMO_UPDATE.zip` refreshed (19 members each), `--check` in sync, 5/5 release-package tests pass. |
| Production | **Not requested / not deployed** | No production deployment or broker/policy change was made. |

**Proof of read-only protection:** `ANALYSIS_ONLY`, `executionAvailable: false`, `automaticEntries: false`, `automaticClosures: false` and `realExecution: false` are verified on every backend response and on the Worker's unsupported-service responses; `ensureIntelCentre` in `src/main.js` contains no order, bridge or execution call; UI tests assert no order wording on any button across all 16 sections.
