# Sniper Entry integration audit and safe repair

## Outcome and evidence boundary

**Implemented: public/read-only data separation and an opt-in, durable local SIMULATION runtime. Not a live-trading release.** No deployment, push, native terminal change, account reset, order, STOP reset, database deletion or owner-PC installation was performed.

- `executionAvailable`, `automaticEntries`, `automaticClosures` and `realExecution` in the broker release policy remain **false**. `MT5_MANUAL_ORDER_EXECUTION_ENABLED` and the private native manual foundation were not activated.
- Public market connectivity is **not** account authentication. SIMULATION always reports broker **UNVERIFIED**, account **UNKNOWN**, live execution **false**, and transactions `brokerFill:false`.
- There is **no provider-verified integration result** from this task. The sandbox's network allowlist excludes Deriv, Exness and the owner's terminal. Tests use controlled inputs and network guards. They do not establish live prices, an authenticated account, Windows compatibility or successful deployment.
- The working tree already contained substantial unrelated, uncommitted repairs. A before-state manifest was captured before editing. The commit selectively contains this task's changes; unrelated feature work and generated owner packages are not swept into it. A separate clean archive plus the staged task-only blobs was built and tested successfully.

## 1. Source, branch and deployment audit

Current session branch: `arena/a3c9e72d-shelrickteck-analysis`. Audit starting HEAD: `91ce012e921c64ad4a025771f1ccc9c0058cf017`. No branch was created, switched, renamed or rewritten. The session's PR status remains authoritative; a historical CLI PR lookup is not current deployment evidence.

Local `origin/main` and the read-only remote-head query identify `b87ad655630206e192936b67fe8c07ca5d5e4cc9` for main. Local `main` is older. The remote branch list also contains historical rebuild/fix/safety branches: their existence does not select them for this task or prove which source is running. GitHub deployment metadata was inspected and saved separately; it includes main-associated production/staging records, not a health, connectivity or account verification. No provider dashboard or running production instance was accessed.

Reviewed delivery paths:

| Path | Actual role / finding | Action |
|---|---|---|
| `server/server.js`, `server/app.js` | Local Node API and server-owned scanner/replay lifecycle. No `sniperLoopOptions` were passed to the broker coordinator. | Register a separate, explicitly simulation-typed adapter/runtime; keep the broker coordinator closed. |
| `scripts/start.mjs`, `scripts/start-hybrid.mjs`, `server/hybrid/*` | Existing working-tree hosted launcher, authenticated cloud monitor and cloud scanner; not the owner's Windows bridge. | Preserve. New local simulation factory rejects Render/cloud runtime markers, including `RENDER_SERVICE_ID`. |
| `render.yaml` | Paid staging preparation; `autoDeploy:false`; Node 22.16; `/healthz`; current Blueprint build/start are `npm ci --no-fund && npm run build` / `npm run start`. | Not deployed or changed. Actual Render dependency omission/settings are unverified, not an attributed Vite failure. |
| `package.json`, lockfile, Vite config | Local Vite dependency exists. `build:shell` and `start:shell` exist in the working tree. No lint/typecheck scripts exist. | No dependency/lockfile change, global install or move of dev tools to runtime dependencies. Reviewed admin-shell settings remain separate from this task. |
| `.github/workflows/ci.yml`, staging deployment workflow | Verification, branch/environment gates, staging-only publication path. | Inspect only; no dispatch, push, promotion or deployment. |
| `wrangler.jsonc`, `cloudflare/worker.js` | Read-only Worker and asset delivery, public-data methods, rate/origin protections. Previously the broad scope blocked public `/api/markets/deriv` too. | Narrow the working-tree namespace block to account `/api/deriv`; apply the public request allowlist even to injected request adapters. No simulation service on Worker. |
| `server/v2/*`, `public/v2/*` | Independent research runtime/config/identity; already has its own simulation, not an authenticated broker. | Change only the public feed's scope gate. Keep REAL lock, missing bid/ask and broker acceptance requirements. |
| `bridge/app.html`, `bridge/pwa`, standalone HTML and ZIP installers | Generated and historically duplicated deliveries. An old packaged page is not the current source or installed-version proof. | Preserve original bytes. Build only in disposable copies. No owner package update. |

### Restriction inventory and disposition

`verification/sniper-integration-repair/all-restriction-locations.json` lists **508 text occurrences** of the requested names across inventoried source, tests, documentation and generated copies (path/line only). A second working evidence inventory records 267 focused source/config/test occurrences. The inventories are snapshots, so later line offsets may differ. Binary ZIPs are catalogued as duplicate delivery surfaces, not searched as text. No environment secrets were read into the report.

| Restriction / files and functions | Purpose and dependencies | Correction / decision |
|---|---|---|
| `ANALYSIS_ONLY`, `RELEASE_EXECUTION_UNAVAILABLE`: `server/lib/release_policy.json`, `releasepolicy.js`, `src/releasepolicy.js::assertExecutionAvailable/installReadOnlyControls`, native release wrapper, Worker and release tests | Code-owned broker-execution boundary. Independent of account connection and STOP. | **Retained.** Simulation gets a distinct contract and routes; no pretend execution-enabled policy is supplied. |
| `executionAvailable`, `automaticEntries`, `automaticClosures`, `realExecution`: `server/lib/sniperloop.js::releaseAllowed`, app start route, SDK/native and UI gates | Actual broker entry/close lifecycle requires release, exact account binding, durable journal and independent authorization. | **Retained.** Passing fake account context or opening these flags would not be integration. |
| `REAL_EXECUTION_DISABLED`, `MT5_MANUAL_ORDER_EXECUTION_ENABLED`: native bridge/manual preparation and management handlers, shared permission diagnostics/tests | Protect native REAL/manual execution; terminal Algo Trading flags are not application authority. | **Retained and unactivated.** No native execution registry or owner-terminal setting was changed. |
| `server/lib/brokerscope.js::assertDerivConnectivity`, `BROKER_SCOPE.derivConnectivity:false` | Intended Exness-only account restriction was also reused by public data. | Original file and account/financial flags **unchanged**. Public call sites now use new `publicdatascope.js`, never the account assertion. |
| `server/lib/derivfeed.js::derivRequest` | Shared guard blocked keyless ticks/candles/catalogue; helper also historically accepted account payloads/spec URLs. | Public payload allowlist, exact public endpoint, no account/transaction responses, close/error/timeout handling and ping support. Account requests are explicitly denied rather than silently allowed. |
| `src/marketdata.js::startFeed/fetchPublicCandles`, `src/derivhistory.js::enqueue`, `src/patterns.js::browserCandles`, `server/v2/data.js::PublicFeed.connect` | Public price/history consumers inherited account scope. | Dedicated public scope. Browser rejects stale, missing and future tick times; cached quote accessor withholds expired prices. Existing watchdog/backoff remain. |
| `cloudflare/worker.js::makeDerivRequest/createReadOnlyWorker`, `server/app.js` namespace middleware | Public data routes and account routes were conflated in the dirty working tree. | Public requests are allowlisted independently; account namespace remains restricted locally/in the working-tree Worker. Origin/auth/rate controls remain. |
| `index.html` CSP `connect-src` | Working-tree CSP blocked the public socket. | Allow only `wss://api.derivws.com` for public feed access; do not add the authenticated legacy Deriv host. |
| `sniperLoopOptions`, `createSniperLoop`: `server/app.js`, `server/server.js`, tests | Coordinator exists, but startup has no live broker adapter, durable broker journal or independent trading authority. Default live start is correctly denied. | Do **not** wire a simulation as a broker fill. Register `createSimulationLoop` and its eight-method adapter through the existing local service lifecycle and authenticated app factory. |
| `executionEligible:false` / `SIGNALS_ONLY`: signal worker/strategy/store/UI | Analytical signal is not a broker order, approval or measured win probability. | **Retained.** Simulation validates source, direction, expiry, risk and new quote separately. |
| Native STOP, session leases/identity, supervisor/news/risk and browser anti-spoofing | Independent safeguards; disconnect/expiry/identity drift must withdraw authority. | **Retained.** Simulation uses existing operator middleware and checks its independent STOP authorization before processing and immediately before durable mutations. |

### Duplicate and disconnected implementations

The live broker coordinator (`sniperloop.js`), synthetic scenario replay (`paperreplay*.js`), V2 research runtime, legacy browser automation settings and native DEMO engines are **not interchangeable**. Their success/status labels cannot verify another runtime. The old `sniperlooppanel.js` has no main-module mount and is broker telemetry, not a registered service. Browser legacy execution controls remain locked. This repair adds a small local Sniper card and simulation service without replacing the app, rewriting broker coordinator semantics, or renaming synthetic replay into market-connected trading.

## 2. Deriv diagnosis and repairs

Root cause: code-owned account connectivity false was shared with every public-data client. The uncached durable scanner depends on those public candles, so its registered runtime could not generate fresh signals. An open socket alone was also insufficient price-freshness evidence.

Repairs:

- New `server/lib/publicdatascope.js` separates keyless analysis from account authority. It rejects `authorize`, `proposal`, `buy`, `sell`, `balance`, mixed financial/public payloads and unknown fields.
- Node helper restricts the URL to the public endpoint; early close fails immediately instead of waiting for timeout. A new request creates a fresh socket. Ping/pong has a bounded response path. Browser subscription watchdog/reconnect and V2 disconnect invalidation remain intact.
- Tick reader rejects nonpositive/invalid prices, absent/stale/future timestamps and symbol mismatch. Browser public tick delivery checks provider time, not merely receipt time.
- Catalogue normalization supports both current `underlying_symbol`/name and legacy `symbol`/`display_name` fields. Simulation force-reads the catalogue, intersects configured, mapped, open, nonsuspended instruments, and never guesses MT5 symbol suffixes.
- Existing scanner uses uncached validated OHLC, closed-bar directional strategy, durable fencing and expiry. No manufactured BUY/SELL is added when the strategy returns WAIT/unavailable.
- Public credentials are neither required nor accepted. Existing account connections, session consent, mode detection, authentication errors and transaction restrictions remain separate. **No Deriv account or transaction success is claimed.**

## 3. MT5/Exness read-only audit

Inspected `bridge/mt5_bridge.py`, `entry_policy.json`, `demosniper.py`, `ordermanagement.py`, `supervisorgate.py`, session/permission projections and related tests.

- Native dependency import is Windows-specific; a missing `MetaTrader5` package prevents native bridge startup. The sandbox has Linux/64-bit Python and no MetaTrader5 package.
- Existing `handle_diagnostics` uses nonblocking auth/attach locks, reads terminal/account information, records fresh permission evidence and redacts raw connector failures. It does **not** initialize, log in, change terminal settings or replay orders. Exact backend trade-mode detection, masked identity, selected server, session expiry and identity invalidation remain authoritative; no default REAL/DEMO inference is added.
- `attach_terminal` preserves initialization error evidence before shutdown overwrites `last_error`; startup attach/login/retry behavior, heartbeat/session leases and shutdown need actual owner-PC verification. A local-looking URL in this sandbox is not the owner's terminal.
- `entry_policy.json` retains protected exposure/spread/age/RR/risk limits. The DEMO engine and order-management mutations retain account/session, release, STOP, audit/idempotency and confirmation gates. Supervisor review is advisory, not execution authority.
- Added `readonly_runtime_preflight` in `diagnosticstate.py` and `python scripts/mt5-readonly-preflight.py`. This works **without importing MT5** or starting the bridge and reports platform, bitness and dependency availability only. It never returns credentials, account IDs or terminal paths. Even a Windows/installed-package fixture remains broker UNVERIFIED/account UNKNOWN.

**Blockers:** owner Windows PC unavailable, native terminal/login/server/catalogue/tick heartbeat and reconnect not observed, installed bridge version unknown, no real broker execution adapter/authorization qualification. No terminal or account setting was changed to remove these blockers.

## 4. Durable simulation architecture

New files: `server/lib/snipersimulation.js`, `server/snipersimulationruntime.js`, `src/snipersimulationpanel.js`; additive wiring in existing app/server/main.

Adapter methods: **context, catalogue, scan, prepare, enter, position, close, settlement**. Its contract is `sniper-simulation-v1`, not `sniper-loop-v1`; a broker adapter cannot be substituted.

1. Operator starts explicitly with `{consent:"SIMULATION_ONLY"}`. Extra account/binding/execution options are denied. Authentication/origin/rate protections are the existing local middleware, not a replacement identity system. Missing service/adapter/authorization fails closed.
2. Read the configured open public catalogue and existing server-owned analytical signals. Require supported symbol/timeframe, ACTIVE BUY/SELL, confirmed breakout evidence, public-candle source, nonfuture generation time <=5 minutes old, unexpired lifetime, valid positive price geometry and >=2R projection.
3. Obtain a new provider tick <=15 seconds old. Reject drift >0.25R, invalid geometry/RR or excessive **modelled** spread relative to stop. No inferred real executable spread is reported.
4. Fixed simulation limits: one open position, approximately $10 risk including modelled exit cost plus $0.02 fee, $10,000 reference notional cap, at most 100 lifetime settlements or -$100 cumulative settled reference P&L. No UI knob overrides these. Gaps can exceed stop/reference loss; these are not guarantees or broker contract multipliers.
5. Entry atomically records the used signal ID, position, timestamp and `SIMULATED_ENTRY` audit event. A duplicate signal cannot create another position. There is no external order send between reservation and acknowledgement.
6. Monitor a fresh quote each cycle. Stop/target references or signal expiry trigger a new close observation; a single atomic `SIMULATED_SETTLEMENT` records exit and modelled net P&L. Gaps settle at the next observed price, not a guaranteed SL/TP fill. No candle high/low touch ordering is invented.
7. Private `server/data/sniper-simulation.sqlite`, SQLite WAL/FULL synchronization, schema namespace/integrity check, append-only audit triggers and transactionally fenced 30-second ownership lease. Concurrent owners cannot write. Expired lease recovery is safe only here because no external broker side effects exist; the broker journal/owner markers are never stolen.
8. Restart always disables entries and preserves open ledger/used IDs. Explicit consent resumes monitoring and entry processing. Owner stop pauses processing and retains the simulated position; it does not silently settle it. Data failures clear market proof and retry **reads**, authorization denial stops processing, generation checks reject a late prepare/close after stop. No financial retry exists.

Cost model: **2bps total spread + 1bp slippage per side**, implemented as 2bps adverse price adjustment per side, plus $0.02 round trip. Quantity, prices after adjustment and USD-reference P&L are modelled, not broker lot size, bid/ask, commission, swaps or actual fills.

### API and UI contract

Protected local routes: GET `/api/sniper/simulation`, GET `/history`, POST `/start`, POST `/stop`. They set `Cache-Control:no-store`. Errors are allowlisted/redacted; unavailable service returns 503, denied input 409, STOP prevents start. Broker `/api/sniper/loop/start` and its release restrictions are unchanged.

The existing Sniper section gains a local-only card (including direct localhost API/dev pages and the authenticated bridge page) showing independent market CONNECTED/DISCONNECTED, engine/scanner ACTIVE/INACTIVE, EXECUTION MODE SIMULATION, broker UNVERIFIED, account UNKNOWN, last market/signal/simulated transaction and modelled results. It polls the backend, expires status after 10 seconds, rejects contradictory live/account evidence, clears consent after actions, does not automatically start from browser storage and never calls a broker order endpoint. Cached frontend success cannot verify an account.

Render/cloud markers reject local simulation creation. Hosted Worker/cloud monitoring remains read-only. No hosted simulation entitlement or shared multiuser account was invented.

## 5. Verification actually performed

All builds/tests ran locally with existing dependencies; provider verification is **not** part of these results. Tests/builds that can mutate generated assets ran in disposable source copies, not owner stores.

| Check | Observed result |
|---|---|
| Task-only staged snapshot: new simulation/API/UI + public-catalogue tests | **43/43 PASS** in the final task-only snapshot: simulation/API/UI tests plus the existing public-catalogue suite, now including timestamp/cache expiry. |
| Final focused simulation + existing coordinator/scanner/manual-boundary rerun | **119/119 PASS**. Includes the final supplemental tests; the known legacy relay-status mismatch was separately reported, not silently counted as passing. |
| New Python preflight tests | **4/4 PASS** in task-only snapshot. |
| Task-only snapshot independent MAIN and V2 builds | **PASS / PASS**. This checks the commit without relying on unrelated dirty feature code. |
| Working-tree independent MAIN and V2 builds | **PASS / PASS** in isolated copy. |
| Full Node audit, all five groups including workerd, bounded individual files | Baseline **192 files:146 passed /46 failed**; repaired **194 files:158 passed /36 failed**. TAP totals baseline **1994 tests,1751 pass,235 fail,7 cancelled,1 skipped**; repaired **2031 tests,1908 pass,115 fail,7 cancelled,1 skipped**. These totals precede three final supplemental regressions (browser stale-cache rejection, expiry settlement and concurrent-tick idempotency). See comparison/evidence rather than interpreting file totals as a green suite. |
| New failure comparison | Only three prior Exness-only tests assert that **all public data must be disabled**. They intentionally conflict with the newly authorized public-data scope; account-only restrictions still pass. They are in a pre-existing untracked regression suite, which was preserved rather than silently rewritten or bundled with unrelated prerequisites. |
| Full Python | Baseline **332 tests:72 failures,1 error,2 skipped**. Repaired **336 tests:72 failures,1 error,2 skipped**. Same normalized failure/error events; only an attach-test wall-clock `since` field was normalized. Four additional tests pass. |
| Standard `npm test` baseline | Nonzero: smoke suite stops at existing legacy content/source assertions before the complete Node suites. The separate full runner executes all files with the network guard. The first unbounded legacy runner was stopped after timeout; bounded results supersede that incomplete attempt. |
| Earlier focused coordinator/scanner/local-security/manual-boundary rerun | **124/125 PASS**. The one failure is the existing relay expectation 401 versus Exness account-scope refusal 403, also present in baseline; it is not a simulation authorization failure. |
| Syntax / whitespace | Changed JavaScript parsed with Node; Python preflight syntax checked; staged diff whitespace checked. No npm lint/typecheck scripts exist, so those commands are **unavailable**, not passed. |
| Provider/Windows/browser-production/deployment acceptance | **NOT VERIFIED**. UI tests are jsdom, API tests local HTTP, feeds injected. No actual browser/provider/broker/deployment success is inferred. |

Failure logs include legacy expectations for formerly enabled account routes, stale packages/source assertions and baseline native tests. No release gate was opened to satisfy them. `node-comparison.json` and `python-comparison.json` distinguish changes. A full first-pass Python run overlapped a disposable build and encountered missing generated files; the uncontended final rerun above is authoritative.

## 6. Preservation, commit and remaining work

Before-state inventory: **2,097 files**. Exactly **12 existing files** intentionally changed in this task; **2,085 remained byte-identical**, none deleted. The original account scope, broker release/native entry policies, owner SQLite data/sidecars, STOP stores, private manual foundation and installer ZIPs were preserved. No production database was opened for modification. New simulation tests use temporary databases; the operational simulation service was not started against owner stores.

For mixed dirty files, the commit index was constructed from HEAD plus reviewed task-only changes, not `git add .`. A clean archive with those index images passed the dedicated tests and both builds. Unrelated dirty working-tree repairs remain outside the commit. Some obsolete public-block assertions remain in the owner's pre-existing untracked regression suite; they are explicitly documented, not suppressed in the full result.

Outstanding acceptance gates:

1. Resolve remaining baseline suites and update the three obsolete public-block expectations as part of the uncommitted Exness-only feature's own review. Full repository verification is not green.
2. In an authorized network environment, independently verify Deriv public catalogue/ticks/candles, real subscription/reconnect/heartbeat/freshness and scanner signal production. No network exception or fabricated fallback was used here.
3. On the owner's Windows PC, run the preflight then authenticated read-only terminal diagnostics; confirm exact server, account mode, freshness, symbol catalogue, session revocation and installed page/bridge revision. Package availability alone is not connectivity.
4. Observe a long-running, market-fed simulation and inspect its durable entry/settlement/restart history. Current acceptance proves behavior with controlled data only.
5. Review any deployment configuration and artifact/package synchronization separately. Render remains non-trading/admin-only. No publication occurred, and saved deployment metadata is not proof of running code.
6. Any future broker execution release requires separately qualified adapters, genuine account evidence, independent authorization/security review and explicit live-money consent. **Nothing in this repair authorizes that release.**
