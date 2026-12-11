# Sniper Command Centre V2 — audit before implementation

## Scope, provenance and verdict

Starting commit: `d8fefd5`, current fixed Arena branch `arena/a3c9e72d-shelrickteck-analysis`. User now requests a forward rebuild, not deployment of the historical execution-capable ZIP. DEMO only is the requested execution boundary; REAL submission, modification and cancellation must remain impossible. No owner-PC installation is being changed. The requested separate branch cannot be created in this session; main is untouched. Draft PR #88 already exists and remains blocked.

This is a repository/static architecture audit plus measured local dependency/V2 checks, **not live broker, database integrity, Windows or staging acceptance**. The complete tracked code/config asset inventory (500 files with hashes) is in `verification/sniper-rebuild/source-inventory.json`. Existing personal data was inventoried by hash only in ignored `.arena/sniper-rebuild-before/private-hashes.json`; four private/runtime files were found. No contents are included here. The starting tracked tree is recoverable from the local `tracked-source.tar` and Git; this source archive is not a backup of owner Windows data. Owner screenshots prove a renamed installation and two folders, not a verified restore.

## 1. Architecture and duplicated paths

| Surface | Actual implementation | Audit finding |
| --- | --- | --- |
| Current single-file dashboard | `index.html`, `src/main.js` and `src/sniper*.js`, `src/demosniperui.js` | Historical UI restored with safety adaptations; later Sniper services/modules remain but are not all mounted. Labels and routes do not prove broker authority. |
| Local API | `server/server.js`, `server/app.js`, `server/snipersignalapi.js`, `server/snipersignalruntime.js` | Express, local session boundary, durable signal worker, JSON store and separate paper replay. Not the V2 runtime. |
| Existing independent V2 | `server/v2/{server,runtime,data,signals,risk,execution,journal,history,backtest,gates}.js`, `public/v2/*` | Runnable SIMULATION-only foundation, not a completed broker rebuild. Reuse its isolated namespace and journal, do not introduce another dashboard/backend generation. |
| Legacy coordinators | `src/sniperengine.js`, `src/sniperautoscan.js`, `src/snipercommand.js`; `server/lib/sniperloop.js`, `snipersignalworker.js`; `bridge/demosniper.py` | Different schedulers, contracts and owners. Never connect them simultaneously to execution. Retain as recovery material until default migration is accepted. |
| Windows bridge | `bridge/mt5_bridge.py`, `demosniper.py`, `ordermanagement.py`, `supervisorgate.py` | Account-bound local broker reader and latent execution implementation; active release guard denies mutations. Global flag flipping is not an implementation strategy. |
| Cloud | `cloudflare/worker.js`, `platform.js`, `news.js`, `wrangler.jsonc` | Public read-only analysis routes; no authenticated V2 broker relay or durable session/RBAC store. MT5 credentials must stay off cloud. |
| Build | `vite.config.js`, `scripts/{postbuild,pc-page,build-all,build-sniper-v2}.mjs` | Main and V2 identities isolated. Main output intentionally excludes unaccepted V2. A green V2 static build is not a main deployment. |

Local branches inspected: the fixed working branch and `main`; remote tracking refs inspected without switching branches. Branches are not a license to reset shared history. Third-party runtime dependencies: Express, ws, Anthropic SDK; developer tools Vite/esbuild/jsdom/Wrangler. Node >=22.13 is needed for V2 SQLite. Python bridge dependencies are `websockets>=12.0` and `MetaTrader5>=5.0.6231`, not pinned native Windows acceptance evidence. `npm audit --audit-level=high` reports zero vulnerabilities for the current lock (receipt retained); this does not establish application security.

## 2. Data audit and provider limitations

- Local MT5 code reads `symbol_info_tick` and broker rates. Independent bid/ask and OHLC are potentially available through the terminal, but no terminal or account was reached here. Broker-resolved symbol, exact account/server, timestamps, timezone/session alignment, contract/tick-value currency and completeness require owner acceptance.
- `server/lib/derivfeed.js` and Worker use Deriv public ticks/history. Last price is not an executable bid/ask pair. Index fallback is labelled Yahoo daily data and cannot establish intraday CFD execution.
- Existing V2 `PublicFeed` uses the classic Deriv history endpoint with a public app ID, four mapped symbols and six timeframes (M30 missing). It explicitly leaves bid/ask and volume null. Thus no execution-grade live signal is available. Invalid histories currently leave old frames cached; later validators must withdraw stale evidence and never rely on CONNECTED alone.
- Existing V2 signal code has EMA50/200, rolling RSI/ATR, breakout and H1/H4 confirmation; it lacks the requested complete indicator set and all-seven-timeframe evidence. Its synthetic cost units cannot be reused as broker lots or monetary cost conversion.
- External provider hosts are not reachable under this environment's outbound allowlist. Live market, economic calendar, MT5, Deriv and staging connectivity are **UNVERIFIED**. Test fixtures will be marked TEST/SIMULATED, never LIVE evidence.

## 3. API, sessions and deployment

Local route owners: `server/app.js` mounts health, release policy, signal/market/news, risk/control and legacy Deriv namespaces plus separate durable signal/replay APIs. Local security (`server/lib/localsecurity.js`) uses explicit Origin checks, loopback session minting, HttpOnly cookies and bounded requests. Bridge checks Origin/session/token and account identity. The reported `untrusted_origin` can be generated by either guard; bypassing CORS or disabling browser protection is prohibited.

V2 `/api/v2/status`, simulation, halt, close-all and mode commands live in `server/v2/server.js`. Its process-wide bootstrap capability is not production owner identity/RBAC; input/body/CSRF checks do not make it an internet broker service. Per-user authenticated sessions, revocation, rate limits, encrypted owner-approved outbound relay and broker-specific authorization are outstanding.

Worker routes are an explicit read-only allowlist with rate-limit bindings. There is no current V2 account/order API. `wrangler.jsonc` targets `cloudflare-staging`; no production overwrite is authorized. GitHub workflow deploys after main push CI or manual confirmed main dispatch. **An external Workers Builds check also ran successfully on draft PR #88 even though Node CI failed.** Therefore pushing a branch may trigger provider-managed preview builds independent of the workflow gate. Do not equate those previews with approved staging parity. This session will not trigger a deployment or push this rebuild until gate control is resolved.

PR #88 observed checks: Node22/24 FAILURE; Python3.11/3.13 SUCCESS. Prior complete local verify receipt: 1579 Node cases / 1519 pass / 59 fail / 1 skip. These failures include disposed-view completions, provider fallback/freshness and absent later UI contracts; they are release blockers, not tests to remove. Baseline isolated V2: **94 pass, zero failures** (`v2-before.txt`).

## 4. Broker authority, STOP, persistence and risk

Current canonical policy: ANALYSIS_ONLY, executionAvailable/automaticEntries/automaticClosures/realExecution false. Bridge REAL code lock is true. Manual preview binding now includes opaque account/mode/STOP generation, and direct/daily overrides are denied. Those safeguards stay intact. `bridge/demosniper.py` owns separate durable intents, OS journal leases and demo coordination, but is not a verified V2 DEMO adapter. Deriv products may be options rather than MT5-like CFDs: unsupported server-side SL/TP, lot sizes or partial exits must be rejected, not emulated as broker protections.

V2 uses a private SQLite event journal (`server/data/sniper-v2/events.sqlite`), WAL/FULL, schema/application ID and exclusive owner file. Existing intents and any unknown outcome must survive restart and block replay. Other stores include `server/data/store.json`, signal/replay SQLite, bridge execution/management journals and persistent STOP files. No schema migration is currently needed for pure analysis modules. Do not inspect private contents, steal owner locks, reset STOP, recreate a corrupt database, downgrade schema, overwrite newer logs, or run historical code against new stores.

Protected defaults remain <=0.25% planned entry risk, <=1% daily loss, max1 exposure, three-loss halt, net RR>=2. Broker minimum lot cannot override monetary risk. Unknown contract/margin/cost/news/account/STOP data blocks DEMO eligibility. The bridge's latent historical `MT5_MIN_REWARD_RISK=1.2` is not acceptable as V2 policy; current release denial must remain until every reachable path uses the stronger risk contract.

## 5. Root causes of reported failures

1. Repository builds/download delivery were mistaken for owner-PC installation; screenshot build `b37fd4ede088c` continued to be served. Refreshing or broker login cannot replace its on-disk app.
2. Uploads mixed source HTML, older execution documentation and later analysis-only start instructions. Source HTML references `/src/main.js`; it is not the bundled `bridge/app.html`.
3. Original folder appears renamed rather than initially copied. The two current copies are not yet hash-verified. Ports became occupied again; check correctly aborted instead of declaring backup success.
4. Parallel UI/runtime generations have incompatible assumptions. Restoring a historical shell without mounting later view-disposal/provider logic caused 59 genuine integration failures.
5. No production V2 DEMO adapter/relay exists. Synthetic orders and target tape were never broker fills. Public last prices lack verified bid/ask; several requested symbols/timeframes have no V2 mapping.
6. Authentication, permission flags and endpoint reachability were conflated with release authorization. Current refusal is deliberate; bypassing it would expose incomplete execution paths.

## 6. Ordered implementation and acceptance plan

1. **Audit/preservation (this checkpoint):** record inventory, receipts, constraints, data map and non-destructive migration plan before runtime edits.
2. **Analysis core (first implementation increment):** add explicit seven-timeframe/instrument evidence contract; seeded EMA9/20/50/200, Wilder RSI/ATR, MACD, BB, SAR, confirmed levels/structure, Fibonacci, breakout/retest, momentum/spread. Return fully evidenced BUY/SELL/WAIT research plans, never execution authority. Reject stale/incomplete/unknown data. Retain fixture provenance.
3. **Broker monetary planning:** pure verified-spec risk/margin/cost planner, all protected limits and currency conversion. Keep analysis readiness distinct from broker DEMO eligibility. No sample broker lot values or invented spread.
4. **Runtime/dashboard integration:** expose new read model in existing isolated V2 API/dashboard; missing live provider evidence visibly WAIT. Retain legacy until regression suite and default replacement acceptance pass. No silent cloud publication.
5. **DEMO adapter increment:** local-only exact broker/server/login/mode binding; server-owned plan/intents; durable idempotency before send; unknown outcome requires reconciliation, no blind retry. Explicitly reject REAL everywhere including management/STOP ALL commands. Deriv product capability discovery must precede any SL/TP promise.
6. **Management:** broker-confirmed deal/position reconciliation, partials, target monitoring (not target-triggered assumed fills), costed P/L, tested inactive trailing/break-even; independent DEMO STOP latch before any close requests.
7. **Cloud/session increment:** owner-authenticated encrypted relay, authorization and scoped secrets; no browser direct insecure loopback from hosted HTTPS. Threat-model and test before enabling broker relay.
8. **Regression/acceptance:** full existing and new Node/Python/Worker suites, actual owner Windows tests, independent out-of-sample data/costed backtest, owner-authorized DEMO fill+broker SL/TP+reconciliation+STOP evidence. REAL negative tests unconditional. Only then switch default UI and deploy staging-only parity with recorded release IDs.

## Backup / migration / restore acceptance

No migration of existing stores in the first increment. New modules are pure/read-only and use no private store. Before a later schema change: stop verified writers, make private timestamped backup of DB+WAL/SHM/JSON/journals/STOP/config and user DPAPI/browser stores, hash and perform restoration into a separate private directory, run integrity/schema/count checks, then explicit owner acceptance. Migration must be additive, transactional, versioned, with dry-run and no downgrade of private state. A code rollback retains the latest STOP/intents/history; never replay orders. Owner-PC data backup and restoration remain **UNVERIFIED**.

## Current overall verdict

**NOT PRODUCTION-READY.** Audit complete for the inventoried repository surfaces; external systems and owner data are not certified. No broker DEMO or REAL order, terminal setting, STOP state, owner installation, database migration, default UI replacement or deployment was performed. Subsequent implementation/test outcomes belong in the increment receipt, not retroactively in this starting audit.
