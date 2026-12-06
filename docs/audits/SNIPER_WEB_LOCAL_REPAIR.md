# Sniper web/local consistency investigation and safe repair

## 1. Scope and safety

This is a follow-up to `COMPLETE_TECHNICAL_AUDIT.md`, not a replacement for its unresolved findings. The source/config/test inventory and route/env-reference index are in `SNIPER_REPAIR_INVENTORY.json`. An inventory is not a claim that every line was manually reviewed. Canonical analysis, HTTP routing, provider parsing, source selection, caching, UI delivery, auth boundaries and relevant regressions were traced.

**No broker orders, terminal/account authorization changes, emergency-stop actions, account logins, bridge restart, production deploy or data-store migration were performed.** API POST tests run only against injected fake feeds, a nonpersistent test store and ephemeral loopback servers. Existing execution policy remains `ANALYSIS_ONLY`, all execution flags false. No broker credentials were requested/read into this report.

Arena requires the existing branch `arena/a3c9e72d-shelrickteck-analysis`; a separate branch cannot be created in this session. Initial HEAD is `33aebd17cb8ed4df13840f175c5228c2915dee82`, latest fetched main is merge commit `3462d454d3cdaac41e9990007549d48dbc99ba0d`. The prior dirty bridge/supervisor/STOP/UI work was preserved. New repairs must not be confused with that pre-existing work. No new push/merge/deployment is authorized by this investigation.

## 2. Root causes and repair status

| ID | Severity / status | Exact file / function | Reproduction, root cause and correction |
|---|---|---|---|
| P01 | High / repaired in source, mocked tests | `src/derivhistory.js`, candle reply handler; `server/lib/derivfeed.js`, `createCandleFetcher()`; `cloudflare/worker.js`, `fetchCandlesByCode()` / `fetchCandlesForSymbol()` | A history containing 119 good bars and one malformed/boolean bar was mapped/coerced/filtered differently by each runtime. Worker/browser could silently delete the bad row; Node could turn `true` into 1 or keep contradictory OHLC. All **signal-evidence** paths now use `server/lib/candlevalidation.js:validatePublicCandles()` to reject the entire corrupt/unordered/duplicate series before caching. Numeric provider strings remain supported. Invalid data cannot become a shortened, apparently complete series. |
| P02 | High / repaired in source, HTTP regression | `server/app.js`, `/api/signals/analyze` cache lookup | Make a public analysis, then submit invalid `candleSets`/`dataSource` for the same symbol without force. The old symbol-only cache could return 200 with the prior payload before source validation. A newly supplied MT5/account history could similarly be ignored. Supplied candles now bypass both persistent-active and in-memory public-result cache reads/writes. Only correctly labelled public payloads can be reused; news mode is included in the in-memory key. The regression verifies actual 400 rejection after priming the public cache and distinct prices/sources for public versus supplied history. |
| P03 | High / repaired in source, HTTP regression | `server/app.js`, `cleanSuppliedCandleSets()` | `Number(true)`, `Number([1])`, or malformed volume could become evidence before the analyzer saw it; sorting silently concealed input disorder. Reject missing/boolean/object/blank OHLC/time and invalid volume before conversion; reject duplicate/unordered times rather than sorting. Retain current max-age and OHLC-envelope checks. |
| P04 | High / UI repair, final full regression passed | `src/hostedscan.js:currentFallbackReading()`; `src/main.js:fallbackSignalBatch()` | The hosted scanner checked the actual candle age, but the PC fallback UI only withheld `candle_current:false`. Closed-candle currency describes alignment to the feed, **not freshness versus now**. An old but internally aligned API reading could therefore appear current locally. PC fallback now withholds minute-based signals/levels when latest candle time is missing, older than 300 seconds, or implausibly ahead. Daily index context remains separate, not relabelled live minute data. |
| P05 | Medium / diagnosed, not an auth bypass | `src/localfetch.js`, `server/lib/localsecurity.js`; preview 4180 | Preview API proxy is functioning (health 200), but protected routes return `401 local_auth_required`. The Arena HTTPS preview is not owner loopback and does not get the special local-session bootstrap. This is an intentional boundary, not permission to mint/borrow a token or open private diagnostics to the Internet. |
| P06 | High / remaining limitation | `server/lib/analyzer.js:waitReason()`, `server/lib/localdecision.js`, raw `/api/signals/analyze` and `/scan` contracts | Pure technical confirmation can exist on old historical candles. `waitReason()` returns early for confirmed votes and routes lack a uniform absolute-age stand-down envelope. ASTER publication gates and the repaired scanner UI prevent treating this as authorized execution, but direct API consumers must still check candle time, `candle_current`, ASTER and publication state. This run does **not** claim every raw endpoint is a universal current-signal envelope. |
| P07 | Medium / compatibility debt retained | `src/derivhistory.js:normalizeCandles()`; Worker chart-history normalization | The exported legacy normalizer and general Worker chart-history routes still sanitize/drop invalid chart rows for existing clients. Signal analysis uses a strict, separately keyed provider cache so a prior sanitized chart request cannot contaminate later analysis. Converging every chart API to strict fail-closed behavior requires a versioned response/consumer migration, not silent breaking changes. |
| P08 | High / access blocker | Owner `http://127.0.0.1:8788/app`, deployed staging | Sandbox loopback is not the user's Windows machine. No local 8788/8787 listener exists here. Staging/provider domains are outside the sandbox egress allowlist. Actual owner/staging versions, logs, credentials, terminal identity, provider outage, and last successful market timestamp cannot be inferred from source or green mocked tests. |
| P09 | Medium / provenance blocker | `scripts/build-revision.mjs`; `dist/build.json`; health responses | Node `/api/health.build` is a random **boot ID**; Worker health uses an adapter identifier. Neither is the application content ID. Use `/build.json.id` plus page meta/service-worker stamp. A dirty working build's `git` field identifies the base commit, not an exact clean-source attestation. |
| P11 | Medium / remaining mapping inconsistency | `server/lib/indices.js:INDEX_MAP`; Worker `INDEX_YAHOO`; `server/lib/symbols.js` | Worker has daily context mappings for US30, NAS100, US100, SPX500, GER40 and UK100. Local Yahoo fallback maps only US30, NAS100 and SPX500; other index requests can instead fail in Deriv fallback. US500 is not a canonical SPX500 alias. These are real coverage differences, not evidence of equal CFD/cash-index prices. A unified context catalogue with exact broker-contract separation remains outstanding. |
| P12 | Medium / repaired after full-run evidence | `cloudflare/worker.js:scanOne()` and `/api/signals/analyze` strength calls | The Worker accepted an injected clock for requests/caches but strength evaluation fell back to global `Date.now()`. A full-run exact parity assertion observed 260s versus 261s age prose for the same candles under the same intended clock. Pass the Worker clock explicitly to both strength calculations. Existing exact parity assertions remain unchanged. |
| P10 | High / intentional capability difference | Worker route table, Node `server/app.js`, `src/sniperlooppanel.js` | Continuous Sniper broker-loop routes are local-only; the Worker provides public read-only scans, not a broker executor. A missing cloud loop/authorization route is not repaired by porting execution or returning fake availability. Release policy independently keeps the local loop unavailable too. |

No previous indicator math tests were relaxed. Earlier commit `8c74e4a`, already merged through PR #84, corrected period/type guards, Bollinger width and UTC VWAP/pivots. Those repairs were not attributed to this new patch.

## 3. Runtime diagnostics

Reproducible **GET-only**, credential-free probe: `node scripts/diagnose-analysis.mjs`. Exact per-route status and measured latency are in `SNIPER_REPAIR_RUNTIME.json`. Values are single local samples, not performance benchmarks.

- Runtime: Linux sandbox, Node 22.22.3. Existing UI preview binds `0.0.0.0:4180`; existing Node API binds port 4100.
- Application content ID: **`b0922b99effc9`** at `/build.json`, same through 4180 and 4100 static delivery. Git stamp `5e722dadde47` describes the base of the dirty build.
- API boot ID: **`3af4f70ce9b2846f`**. This is not a release ID. Existing API process predates these source edits; it was not restarted or represented as running the new handlers.
- API health: 200 on both ports. `live_feed` is a configured provider **label**, and symbol count is a catalogue count, not proof of fresh prices.
- Sniper loop availability: HTTP401 without installation authorization. Source policy disables execution; actual private loop/authorization snapshot is not bypassed.
- Deriv authenticated health: HTTP401; identity/environment/auth error codes behind that boundary remain **unknown**, not a guessed invalid-token or disconnected verdict.
- Emergency stop: protected GET HTTP401. Actual STOP state **unknown and unchanged by this work**. Execution unavailable does not mean STOP is cleared.
- Provider connectivity: **not live-verified**. Last successful market-data timestamp: **unknown/null**. No fabricated last-success time from build time, request time, catalogue or WebSocket open.
- Owner app/bridge ports 8788 and 8787: unreachable in sandbox. Native Windows MT5/account health is not established by this result.
- Missing variable names in the **diagnostic shell only**, grouped in JSON: optional AI (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `PERPLEXITY_API_KEY`); optional Deriv authenticated session (`DERIV_APP_ID`, `DERIV_API_TOKEN`); local installation overrides (`AURUM_LOCAL_API_TOKEN`, `AURUM_BRIDGE_TOKEN`, `MT5_PATH`); optional cloud storage (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`). Absent overrides do not prove missing automatically generated local credentials. Public Deriv analysis needs no broker token or AI key. No owner/Cloudflare secret presence is inferred from this shell.

## 4. Sniper UI → service/data trace

1. Sniper view in `src/main.js`: watchlist/instrument selection → `scanSignalsPreferred()`.
2. Connected local MT5 path: `exnessSignalFor()` → read-only bridge history M1/M5/H1 and quote → closed-candle alignment → canonical analyzer. Quote and per-timeframe freshness gates precede the reading. A native connection is not execution authority.
3. PC fallback: `fallbackSignalBatch()` → `apiSignalScan()` → authenticated Express `POST /api/signals/scan`. New fallback presentation guard checks latest candle time as well as alignment.
4. Hosted path: `hostedSignalBatch()` → `createHostedScanner()` in `src/hostedscan.js` → browser `createCandleClient()` in `src/derivhistory.js` → public Deriv candles. Worker `/api/signals/scan` is the labelled fallback when browser transport cannot reach the feed. Yahoo daily index context is Worker/Node-side.
5. Detail panel: `azAnalyze()` first tries local MT5 evidence, otherwise a preferred scan and optional `/api/signals/analyze`. Local supplied MT5 history is forbidden at the public Worker; the cloud page computes it in-browser rather than transmitting private history.
6. The **continuous broker loop** `/api/sniper/loop` is a separate capability, not the read-only technical scanner. Connection, analysis and authorization status must not be conflated.

### Timeframes and indicators

- Main canonical technical scanner uses **M1/M5/H1**, not five invented votes. `closedCandleSets()` selects completed bars on one finished five-minute boundary, with a resumed-session hold.
- **M15/H4** are supplemental ASTER evidence requested locally, together with D1; the separate multi-timeframe-confluence view also requests them. `/api/history/candles` supports M15/H4 in Worker and Node. Their absence is UNKNOWN/missing confirmation, not an M1/M5/H1 substitute or a validated five-timeframe trade.
- The active-symbol `/api/markets/deriv/candles` route accepts only M1/M5/H1 today; broader history uses `/api/history/candles`. That endpoint distinction is deliberate and documented, not a claim of identical route schemas.
- EMA/SMA: seeded finite-number guards; 110 selected bars legitimately cannot yield 200-period moving averages. Wilder RSI handles flat/up/down degeneracy; Wilder ATR uses true range. MACD signal alignment and Bollinger population variance/configured width are regression-covered. Support/resistance/Fibonacci are deterministic heuristic levels, not institutional guarantees.
- Public Deriv OHLC does **not** supply traded volume. Canonical validator emits 0 for absent traded-volume evidence; volume-dependent indicators remain unavailable rather than estimated. Nonzero broker volume is separately type/finite/nonnegative validated.
- Scoring is technical confluence, not calibrated probability/profit. ASTER publication requires independent risk/news/account/broker evidence not supplied by public candles. Missing-data tests use WAIT/error states; no manufactured candles/signals are introduced.

## 5. Web/local parity and environment matrix

| Capability | Cloudflare | Local Node / owner bridge | Result |
|---|---|---|---|
| Public health/release policy | Worker runtime, read-only | Node health public; detailed policy protected | Distinct auth/health schemas, same immutable execution lock |
| `POST /api/signals/scan`, `/analyze` | Technical-only public provider evidence, binding-rate-limited | Authenticated; optional AI/news/ASTER and read-only supplied MT5 candles | Shared M1/M5/H1 math and closed-candle selection; source/metadata differ intentionally |
| Malformed signal evidence | Strict whole-series public validation | Same canonical validator before feed cache | Repaired; browser transport also strict |
| Invalid supplied MT5 candles | Rejected, no private data accepted | Validated locally before cache | Repaired isolation; no credential is market-data evidence |
| Daily indices | Yahoo daily context, WAIT/no trade levels | Yahoo daily context where mapped; MT5 native source separately | Cash-index daily prices are not identical to CFD bid/ask |
| M15/H4 public history | General history route | General history/MT5 exact symbol | Supported separately; not extra canonical scanner votes |
| Account identity, positions, STOP, private auth | Not exposed; broker/risk namespaces blocked | Local installation auth and bridge required | Local-only; never opened to resolve web errors |
| Broker loop/order execution | Not implemented | Release-disabled | No REAL or DEMO execution |
| Persistent signal/AI history | Stateless Worker history placeholder | Authenticated local file-backed history | Not interchangeable storage; nothing was deleted |
| Build identity | Deployed `/build.json` must be checked | Preview/static build checked here; owner install unverified | No live web/owner content parity claim |

Static route inventory reports 45 literal Express route/middleware declarations and Worker allowlist. Dynamic Deriv router/bridge commands are additional surfaces, not missing HTTP routes. Overlapping browser/Worker/Node implementations are intentional runtime adapters; the repaired canonical validator removes an actual evidence-policy divergence without collapsing privacy boundaries.

Environment review: Vite uses relative `/api` requests and proxies server-side to port 4100; browser code must never address sandbox localhost services directly. `localFetch()` deliberately bootstraps installation sessions only on trusted loopback, not arbitrary hosted domains. Cloudflare requires `ASSETS`, `AURUM_SIGNAL_LIMITER`, `AURUM_MARKET_LIMITER` bindings; missing required rate limits fail closed. Secrets are not bundled by the repair. Wrangler CI performs dry-run only; production/staging deployment is not invoked here.

## 6. Changed files and test evidence

New work (pre-existing dirty files outside these edits were not swept into a repair):

- `server/lib/candlevalidation.js` — canonical strict public OHLC validator.
- `src/candlevalidation.js` — browser re-export; keeps packaged Node server self-contained.
- `server/lib/derivfeed.js` — validate before cache; no corrupt-bar filtering as signal evidence.
- `src/derivhistory.js` — strict actual transport validation; retain legacy exported chart-normalizer compatibility.
- `cloudflare/worker.js` — separately keyed strict signal cache/path; retain legacy chart route contract.
- `server/app.js` — supplied history type/order checks and public/source cache isolation only; preceding unrelated edits preserved.
- `src/hostedscan.js`, `src/main.js` — PC fallback age/unknown-time withholding.
- `scripts/diagnose-analysis.mjs` — repeatable allowlisted GET-only diagnostics.
- `tests/platform/sniper-readonly-repair.test.mjs` — 11 new tests across canonical/Node/browser/Worker and authenticated fake HTTP paths.
- `tests/smoke.mjs`, `tests/platform/hosted-markets.test.mjs` — add actual provider-timestamp fields to fresh **mock responses**, without changing/deleting/relaxing assertions. Legacy no-close fixtures still omit close identity and retain their original every-minute/replay expectations. This does not give real API responses a fabricated timestamp. Explicit new tests assert unknown/zero/old timestamps are withheld.
- Generated `dist`/PC mirror and both ZIPs rebuilt for tested working source. They include the pre-existing dirty source, not just this focused patch. They are **not a claim that owner installation or staging was upgraded**.
- `docs/audits/SNIPER_REPAIR_{RUNTIME,INVENTORY,BROWSER}.json` and this report.

Verification status at report creation (final results to be appended):

| Command / check | Result |
|---|---|
| `npm ci --no-fund` | Passed |
| `npm run build` | Passed, `b0922b99effc9` |
| Existing focused API/feed/history/hosted/PC parity | **169 passed, 0 failed** |
| New read-only regressions | **11 passed, 0 failed** |
| `npm run test:worker` | **14 passed, 0 failed** |
| Python compile + unit tests | **221 run, 0 failed, 2 owner-Windows skips** |
| Offline browser navigation | **42 passed, 0 page errors**, desktop/mobile; execution controls disabled |
| Dist/PC mirrors and canonical ZIP parity | Passed, 11 dist files / 9 mirror files / both archives |
| Full `npm test` / `npm run verify` | **PASSED, exit 0** in `/tmp/sniper-repair-verify-clock-final.log`: **402 smoke checks; 1,243 Node tests: 1,242 passed, 0 failed, 1 skipped; 14/14 real Worker-runtime tests; Wrangler dry-run passed**. Earlier failed/interrupted runs are retained below, not silently erased. |

Logs live under `/tmp/sniper-repair-*.log` in this sandbox. Durable JSON evidence and final totals accompany the report. Browser checks intentionally block all provider/API/socket requests; they prove rendering and locked controls, not live TradingView, authentication or price correctness.

## 7. Remaining blockers and deployment/local status

**Not signed off as fully fixed or staging-ready.**

- Raw technical API contracts still need a uniform freshness/invalid/incomplete/current envelope across every consumer (P06), not merely corrected scan presentation.
- Legacy chart sanitization and type/response migration are distinct from strict signal evidence (P07).
- Live staging build/routes/bindings/provider reachability and owner 8788/MT5 identity remain inaccessible. Provider last-success timestamp is unknown.
- Sandbox HTTPS preview cannot use owner loopback auth by design. No token was exposed to solve this.
- Existing backend process was not restarted; source handlers are verified through ephemeral fake-feed servers, not falsely claimed hot-loaded in the long-running 4100 process.
- Final working-tree regression run passed. This is not a live-provider, owner-installation, security-certification or deployment acceptance. Re-run after any further source changes; earlier failures and their corrections remain documented.
- P11 and the earlier broad audit's market alias/coverage and unified result-state requirements remain outstanding. In particular, GER40/UK100/US100 daily fallback is not equivalent between Worker and local Node.

**Cloudflare deployment:** none performed. Source/unit/runtime Worker checks and Wrangler dry-run are not deployed parity. GitHub/external automatic build records, if any, must be distinguished from a manually approved production deployment.

**Local status:** sandbox UI preview 4180 serves the rebuilt working page and existing API health responds; owner-local 8788 not verified. Release remains analysis-only, STOP/authorization unmodified.

## 8. Rollback without losing data or prior work

1. Do not reset/clean the working tree, delete runtime folders, reinstall the owner app blindly or overwrite installation configuration.
2. Back up the current code patch plus both packages and any owner installation config/data/journal files **locally** using the existing backup mechanism. Never upload credential files into Git/chat.
3. If a focused repair commit is created, revert **only that commit** after preserving other edits; if repair edits remain uncommitted, reverse only their reviewed patch. Do not use `git reset --hard` or `git clean` against the broad dirty workspace. Reconcile conflicts manually rather than deleting prior supervisor/bridge/STOP work.
4. Rebuild the reviewed source with `npm run build`; run `python3 scripts/refresh_local_update_packages.py --refresh`, `npm run verify:dist`, `npm run verify:local`, package `--check`, and complete regressions. These rebuild commands touch code/artifacts, not authorization or broker execution.
5. Owner-machine replacement/restart, private authorization or staging publication requires a separate approved maintenance step. Verify the installed/deployed `/build.json`, page meta and health separately afterward; keep STOP and all execution gates closed.


### Focused commit and clean-source artifact distinction

Local-only focused repair commits: **`5e722da`** (main repair) and **`458ffee`** (preserve resumed-session diagnostic provenance), and **`948ee10`** (honor injected Worker clock). Only the new repair deltas were staged from the previously dirty `server/app.js` and `src/main.js`; preceding supervisor/STOP/bridge work was excluded. No push or new PR.

A clean export of the staged source (excluding all earlier uncommitted work) was independently built, with **24/24 new + quantitative/reference tests** and **4/4 package parity tests** passing. Its content id is **`b7c558c5cfd09`**. That clean build and its matching PC mirrors/ZIPs are the artifacts in the focused commit. The running preview continues to serve the broader working build **`b0922b99effc9`**, preserving the earlier local UI work. Neither content id is claimed deployed or installed on the owner's Windows machine. Both manifests retain base git metadata; exact clean release provenance remains a separate release concern.

Rollback of this patch is `git revert 948ee10 458ffee 5e722da` **only after preserving the dirty work and resolving conflicts deliberately**, followed by the build/parity/regression steps above. Never use a destructive reset to main.

### Measured GET-only API samples

| Port | Path | Status | Latency (ms) |
|---|---|---:|---:|
| 4180 | `/build.json` | 200 | 43.303 |
| 4180 | `/api/health` | 200 | 16.181 |
| 4180 | `/api/sniper/loop` | 401 | 10.036 |
| 4100 | `/build.json` | 200 | 9.888 |
| 4100 | `/api/health` | 200 | 12.253 |
| 4100 | `/api/sniper/loop` | 401 | 2.476 |
| 4100 | `/api/deriv/health` | 401 | 1.836 |
| 4100 | `/api/ctl/killswitch` | 401 | 1.364 |
| 8788 | `/build.json` | unreachable | 3.059 |
| 8788 | `/app` | unreachable | 1.195 |
| 8787 | `/health` | unreachable | 0.871 |


### Full-run failure retained and corrected

The first completed broad run after the fixture corrections ran **1,243 Node tests: 1,241 passed, 1 failed, 1 skipped**. Failure: `tests/platform/hosted-markets.test.mjs`, “PC app, its own server: a chart chosen right after a pause gets no reading and no levels; the first 5-minute close of the new session brings both”. Expected resumed-session provenance was overwritten by the generic PC fallback label because the new presentation helper returned an existing error object unchanged. `458ffee` preserves the hold before fallback relabelling. The existing scenario now passes in isolation without assertion edits, and a new assertion protects its provenance. The corrected full pipeline is the final acceptance run; the earlier failure is not erased by the isolated pass.


### Second full-run evidence: clock consistency

The subsequent completed run recorded **1,243 tests: 1,240 passed, 2 failed, 1 skipped**. The resumed-session assertion now passed. Remaining failures were:

- Existing `hosted-scan.test.mjs` USD/JPY exact strength parity: same injected instant, but Worker strength silently used actual wall clock (260s vs 261s). Fixed in `948ee10`; no existing assertion changed.
- New source-isolation HTTP test: its MT5 fixture was stamped once at module evaluation and rounded to five minutes; it could age beyond the production 180-second MT5 freshness limit before execution. The fixture now generates fresh timestamps at request creation (still synthetic, test-only), keeping the same rejection/identity/price assertions and unchanged production freshness checks.

Combined hosted-scan/new regressions **80/80 passed** after correction; final complete rerun is authoritative and passed as recorded below. Build-revision/build-info/PC-mirror/dist tests separately passed **25/25**. Clean focused export passed **24/24** quantitative/reference/new regressions; package parity passed **4/4**. None substitutes for the final full-run outcome.


## Final verified outcome

**Official `npm run verify` completed with exit code 0** after the clock and resumed-session corrections:

- Build: passed. **402/402** smoke checks.
- Node: **1,243 tests; 1,242 passed, 0 failed, 1 skipped**.
- Worker in real workerd runtime: **14/14 passed**.
- Wrangler deployment **dry-run passed**; no deployment/upload executed.
- Separate build identity/delivery regressions: **25/25 passed**.
- Python compilation passed; **221 tests run, 0 failures, 2 owner-Windows-only skips**.
- Chromium offline navigation: **42 checks, no failures/page errors**, desktop/mobile; execution controls locked.
- Final `verify:dist`, `verify:local`, both ZIP parity checks and `git diff --check`: passed.

The source and tests are frozen after `948ee10`; this report/evidence-only update does not change the tested application. Full verification exercised the preserved working tree. The separate clean-source build/package and 24-test result are narrower checks, not falsely labelled a second full suite.

**Release decision remains HOLD for complete web/local acceptance:** live staging and owner runtime unavailable; raw API freshness envelopes, market mapping differences and legacy chart sanitization remain open. No push, PR, merge, installation update or deployment was performed in this follow-up. All financial execution remains disabled.
