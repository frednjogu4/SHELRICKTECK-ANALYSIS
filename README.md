# Shelricktech — supported READ-ONLY market analysis application

**Purpose:** educational public-market charts, indicators and analytical reference signals. No broker execution, live trading, order placement, account trading or profitability guarantees are supported by the generic read-only release. The release policy is `server/lib/release_policy.json`: `ANALYSIS_ONLY`, `executionAvailable: false`. Separate PC-local bridge paths are documented below; existing legacy code is not permission to use it.

**Acceptance status: not production-verified.** `docs/verification/pr-preparation/RESULTS.md` records a historical 59-failure Node run and its failure index; it is not a statement about the latest checks on this branch. Run `npm run verify` and the Python bridge tests for current evidence. Passing automated checks do not certify live broker or owner-PC acceptance. See `docs/archive/AUDIT_REPORT.md` for the historical phase ledger and evidence.

## Current owner-selected restoration

The owner requested the **30 November 2026 application baseline with current safety locks retained**, superseding the unfinished eight-phase remediation as the active task. The dashboard and main application logic now derive from commit `26f40a6b29dd5c7dd2c8f3f49a9120b9b352e57e`, with declared read-only/startup/diagnostic adaptations. Current backend, bridge, Worker, broker transports, data/security validation and safe update machinery remain; this is **not** a byte-identical full-system rollback. Newer scanner/research modules are retained but their later dashboard panels are not part of the historical UI. Capability rows below describe retained backend boundaries, not a promise that every later control exists in this restored dashboard.

See [docs/ROLLBACK_NOVEMBER_30.md](docs/ROLLBACK_NOVEMBER_30.md) and its source manifest for exact restored/retained files, backup location, limitations and actual verification. No installed owner application or hosted deployment was changed. The restoration is **not production-verified**.

## Execution scope and boundaries

The generic release remains `ANALYSIS_ONLY`. The bridge retains legacy PC-local manual-execution code (`bridge/manual_execution_policy.json`) and automation code (`bridge/autotrade_policy.json`, committed default `enabled: false`). Neither is a supported capability of this generic read-only release: the manual path is **not** end-to-end verified and must not be treated as permission to place REAL or DEMO orders, and automation execution is refused under the canonical release policy (`server/lib/release_policy.json`) unless a separate authorized release policy is deployed. These are not hosted or Deriv capabilities, and their presence does not certify live broker or owner-PC acceptance. The separate `manual_*` coordinator remains disabled pending native adapter/step-up and durable recovery; see [docs/MT5_MANUAL_EXECUTION_READINESS.md](docs/MT5_MANUAL_EXECUTION_READINESS.md).

## One application and entry point

- **Canonical dashboard:** root `index.html` + `src/main.js`, built to `dist/index.html`. Open `/app`; `/` serves the same dashboard. Sniper Entry is a view within this dashboard, not another application.
- **Canonical local server:** `server/server.js` (Express, default `127.0.0.1:4100`) serves **both** built dashboard and `/api` on one origin. Do not expose this single-operator local API as a public multi-user service.
- **Supported hosted adapter:** `cloudflare/worker.js` with `wrangler.jsonc` serves the **same dashboard build** and an explicitly smaller analysis-only API. It is not a hosted copy of the full Express backend or local database.
- **Release branch:** `main`, but only after acceptance and explicit merge approval. Work on the assigned branch; do not switch branches or treat a passing build as permission to activate trading.

## Component status

| Component | Status | Supported role / boundary |
| --- | --- | --- |
| Main dashboard + Express `server/server.js` | supported development baseline | One local read-only application, UI and API together; production/security acceptance remains incomplete |
| Separate Worker `cloudflare/worker.js` | supported hosted subset | Same UI, public-data analysis only; no private continuous backend |
| Static website proxy `server/websiteserver.js` | deprecated | Legacy two-process compatibility host, not the canonical startup path; retained for routing/process regression remediation |
| V2 server `server/v2/server.js` and `public/v2/` | under-evaluation | Separate synthetic/research prototype, not the supported dashboard; preserve its event journals; no broker capability may be introduced |
| Local bridge `bridge/mt5_bridge.py` and broker launchers | separate PC-local capability; not part of hosted analysis | Broker-capable code is retained with independent local manual/automation policies; do not start the bridge, connect a terminal or run trading launchers during remediation |
| `bridge/app.html` / `bridge/pwa/` | compatibility build copies | Still synchronized by postbuild for existing-package parity; synchronization is not installation, activation or broker authorization |
| Double-click HTML, arbitrary static hosting, public Express hosting | under-evaluation | Not supported substitutes for the two documented environments; missing APIs must not be represented as available |

## Run the supported dashboard

Use Node.js **22.13 or newer** and Python **3.11 or newer** for the verification checklist. Node 22 and 24 are CI targets. Work in a development checkout, **not the owner's running installation**. Preserve all existing stores, journals, configuration and secrets. Starting the server can create/append local stores: do not use production data for acceptance tests.

```sh
npm ci
npm run build
npm run api
# Open http://127.0.0.1:4100/app
# Health: http://127.0.0.1:4100/api/health
# UI manifest: http://127.0.0.1:4100/build.json
```

No broker credentials or AI keys are required for deterministic public-data analysis. Provider/network failure must remain visibly unavailable; a successful process start is not proof of live data. Do not configure broker credentials, enable trading, reset STOP or replace an existing installation as part of this work. Optional AI/news integrations are not required for the supported deterministic analysis path.

For local hosted-subset testing, use `npm run cf:dev` (Worker at `http://localhost:8790`). `npm run dev` is a Vite development convenience, not the release server. Set a non-conflicting port before starting a development server beside an existing installation; never terminate another installation to run tests.

The eight SMC/ICT chart playbooks (structure-anchored SL/TP, ICT→OTE reversal, 9/21 EMA crossover + SMC, cup & handle with Option A/B, and the Daily/4H→5M ladder) are served analysis-only by `POST /api/orb/playbooks` from `server/lib/smc/playbooks.js` and shown under the chart SMC checklist; see [docs/SMC_PLAYBOOKS.md](docs/SMC_PLAYBOOKS.md). The hosted Worker subset does not serve this endpoint.

## Environment feature matrix

| Capability | Local Express dashboard | Cloudflare Worker dashboard |
| --- | --- | --- |
| Public prices/candles, source labels and timestamps | Available only when providers actually respond | Available only when providers actually respond; browser or read-only Worker analysis paths |
| Deterministic candle analysis, market overview and chart controls | Supported; missing/stale evidence is withheld | Supported subset; daily index context must not masquerade as intraday evidence |
| Browser automatic scan / signal-driven overview | While visible in Sniper Entry; manual restart after stop | Browser-only: stops on tab hide/close or leaving Sniper Entry; no background cloud claim |
| Continuous scanner + durable analytical history | Local Node + private SQLite while service runs/enabled | **UNAVAILABLE** for the existing scanner/history — no shared signal database or access to the PC's history; the separate Phase 14–16 public monitor uses a scheduled Durable Object snapshot only |
| AI/six-role analysis and local synthetic replay | Optional/local, explicitly labelled and independently gated; not part of deterministic acceptance | Phase 14–16 deterministic agents and caller-supplied historical replay only; external model review, approval and execution remain **UNAVAILABLE** |
| MT5 bridge, broker connect, account trading, order placement/modification/closure | **UNAVAILABLE / unsupported** in the generic read-only release; separate PC-local bridge policies are described above | **UNAVAILABLE**; blocked routes and no local-terminal access |
| Authenticated account session / password management | No supported multi-user account service; existing local operator boundary needs Phase 5 audit | **UNAVAILABLE**; public analysis is not account authentication |
| Broker credentials / private local history synchronization | Not needed for supported analysis; never upload private stores | **UNAVAILABLE**; no broker secrets or private history sent to this Worker |
| Signal profitability / fills / guaranteed outcomes | **UNAVAILABLE**; reference levels are not orders or fills | **UNAVAILABLE**; no profitability guarantees |

Capabilities are not identical just because build IDs match. Current known gaps include incomplete legacy-control gating, static routing mismatch, local session lifecycle review, and deployment/live-provider acceptance. These are remediation items, not certified features. Prior owner choices retain continuous scanning locally rather than building a shared cloud service; the separate public Sniper intelligence monitor does not change that boundary. See [docs/SNIPER_INTELLIGENCE.md](docs/SNIPER_INTELLIGENCE.md) for Phase 14–16 configuration, evidence and safety boundaries.

## Single canonical release checklist

Run these steps in order in an isolated development checkout. Keep the output and exact source commit with the acceptance record. A failure blocks release; do not delete, skip or weaken tests to obtain green.

```sh
npm ci
npm audit --audit-level=high
npm run verify
python3 -m unittest discover -s tests -p 'test_*.py'
npm run verify:local
python3 scripts/refresh_local_update_packages.py --check
git diff --check
```

`npm run verify` performs the independent main + V2 builds with labelled results, all default Node suites (including V2 research/denial regressions), smoke, local Worker runtime tests and Wrangler **dry-run**, not deployment. `npm run build` builds only the main dashboard and excludes V2 publication assets. `npm run build:v2` independently validates/stamps the under-evaluation prototype; `npm run build:all` attempts both and reports each result even if one fails. The remaining checklist steps cover Python and package/local synchronization. Packaging refresh (`python3 scripts/refresh_local_update_packages.py --refresh`) is a maintainer preparation step only after backup, not a silent CI repair. Phase 7 must wire any currently separate acceptance steps into CI and verify the exact proposed commit. A fresh build may update compatibility artifacts; it must not modify runtime history.

The default tests block external provider connections; bridge tests use fakes. Browser checks must clearly identify synthetic/intercepted data. Live provider connectivity, remote feature/routing verification and backup restore-drill evidence are separate release gates, **UNVERIFIED** until their actual outputs are recorded. Existing historical verification files are snapshots, not claims about the current working tree.

## Release identity

The main `/build.json` and local/Worker `/api/health` release object expose the content ID, version, source Git commit and release timestamp. The main UI footer identifies the loaded page, not a newer manifest. V2 has its own manifest and authenticated `/api/v2/status` release object and footer. Timestamps are labelled **source commit time** (reproducible release metadata), not measured wall-clock build duration or a deployment timestamp. An uncommitted development build records its baseline Git commit; exact proposed-commit/deployment attestation remains a Phase 7 gate. Missing or invalid metadata is explicitly unavailable.

## Staging authentication and deployment boundary

Do not paste credentials into chat, source, logs or browser storage. Deployment authentication must be repaired by the owner on their machine using **`npx wrangler login`**, or a scoped `CLOUDFLARE_API_TOKEN` configured through the local process environment / protected CI environment. This is deployment authentication, **not** a Worker secret: `wrangler secret put` does not authenticate Wrangler to deploy.

Root directory must be the **repository root**. Build command: `npm ci --no-fund && npm run build`. Preview command: **`npm run cf:preview`**. A branch-preview check does not prove that the public staging URL serves that branch.

Only after offline acceptance and valid owner-side authentication, explicitly approved staging deployment uses `npm run cf:deploy:staging`. Verify `/build.json`, `/api/health`, asset identity, routing and environment gating against the actual deployed URL, and record commit, Worker version and timestamp. The sandbox permits outbound access only to GitHub, npm and Python package hosts; Cloudflare/provider access is **UNVERIFIED/BLOCKED here**. No manual deployment or login is performed in Phase 1. Never merge or claim production verification on the strength of a dry-run.

## Preservation and historical documents

No database migration is authorized or required for the architecture decision. Existing JSON stores, SQLite services, V2 journals, credentials and logs must remain intact. Phase 5 must document/test backups and restoration before any migration is considered.

`docs/archive/README.before-remediation.md` preserves the previous README as **historical, superseded material**, including unsupported broker-execution claims. It is not a runbook. `CLOUDFLARE_WORKER_MIGRATION.md` is historical migration context, subordinate to this contract. Other older setup/bridge/V2 guides describe legacy components; they do not override the component statuses or authorize trading. No legacy module is deleted by this decision.

## Historical analysis reference — not current acceptance evidence

The following definitions and previously published figures are preserved so documentation/code consistency regressions remain testable. **Historical performance/provenance is UNVERIFIED in this remediation.** The original datasets are not bundled, no replay was performed here, and these tables are neither current acceptance results nor forecasts. They do not establish profitability, execution suitability or broker performance. See the archived README for the original methodology, sources, time-normalization concerns and limitations; Phase 6 must independently validate the analysis before claiming verification.

### Historical signal-rule figures

| Market | Period | Alerts | Per weekday | Target 1 first | Alerts, look every minute | Per weekday | Target 1 first |
|---|---|---|---|---|---|---|---|
| Gold (XAU/USD) | Jan 2020 – Nov 2026 | 76,694 | 43 | **39.6%** | 177,715 | 100 | 39.8% |
| EUR/USD | Mar – Sep 2026 | 6,114 | 46 | **39.9%** | 13,990 | 106 | 39.9% |
| GBP/USD | Mar – Sep 2026 | 5,991 | 45 | **36.9%** | 13,876 | 105 | 36.8% |
| AUD/USD | Mar – Sep 2026 | 6,143 | 47 | **39.4%** | 13,968 | 106 | 39.4% |
| USD/JPY | Mar – Sep 2026 | 5,919 | 45 | **41.1%** | 13,703 | 104 | 40.1% |
| USD/CHF | Mar – Sep 2026 | 5,807 | 44 | **38.9%** | 13,523 | 102 | 38.7% |
| USD/CAD | Mar – Sep 2026 | 5,996 | 45 | **40.4%** | 13,887 | 105 | 41.2% |
| US30 | Mar – Sep 2026 | 5,723 | 43 | **41.2%** | 13,055 | 99 | 39.9% |
| NAS100 | Mar – Sep 2026 | 5,369 | 41 | **41%** | 12,536 | 95 | 41.4% |
| SPX500 | Mar – Sep 2026 | 5,585 | 42 | **39.6%** | 12,923 | 98 | 40.3% |

These are archived target-before-stop observations, not actual fills or present-day results. The original model used OHLC, assumed costs and pessimistic same-bar ordering; empirical provenance and reproducibility are not re-certified here.

### Market state: trend, structure and volatility on four timeframes

Current descriptive definitions: an uptrend needs EMA 20 above EMA 50 above EMA 200, close above EMA 50, and ADX 14 at 25 or more; downtrend reverses price/EMA ordering. Range uses ADX below 20; other cases are unclear. A swing high is above the five candles before it and is not passed by the five after it. ATR 14 is compared against the 200 candles before it: quiet when fewer than 20 in 100 are smaller, high from 80, extreme from 95. The view asks for 600 candles per timeframe. Fewer than 400 finished candles gives no state, not an interpolated state.

**Directional bias, not a trade instruction.** Equal-timeframe votes are descriptions, not probabilities. Live/provisional candle context is separate from closed-candle signal assessment. The previously published replay comparison is retained below, but was not rerun or independently verified for this remediation.

| Alerts of the rule on gold | Alerts | Target 1 first | Needed after a $0.25 spread | Per alert after the spread |
|---|---|---|---|---|
| All alerts | 72,280 | 39.7% | 42.6% | −$0.241 |
| With the 4-hour trend | 11,631 | 41.2% | 42.9% | −$0.153 |
| Against the 4-hour trend | 10,963 | 39% | 42.2% | −$0.294 |
| 4-hour state: range | 21,563 | 39.2% | 43.5% | −$0.316 |
| 4-hour state: unclear | 28,123 | 39.8% | 42.2% | −$0.200 |
| With the 1-hour and the 4-hour trend | 5,616 | 41.4% | 42% | −$0.062 |
| With the trend on all four timeframes | 618 | 42.2% | 40.1% | +$0.275 |

### Historical news-window comparison

The earlier report described 379 with prices, and a release-minute range of 5.4 times the usual one. These figures are retained as historical assertions awaiting Phase 6 reproduction:

| Historical comparison | At a release | Control |
| --- | --- | --- |
| One stop distance within one minute | 54% | 5% |
| Both directions within fifteen minutes | 21% | 2% |

The earlier modeled rule remained open 30 minutes at the median. None of these observations predicts direction, guarantees safety or authorizes any trade. Other markets were not measured by that report. Historical data-clock conversion and broker/source differences remain limitations.
