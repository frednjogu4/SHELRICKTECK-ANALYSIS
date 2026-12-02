# System-wide repair and verification — work log

> **Follow-up status:** The CI dependency-audit and local async-teardown blockers recorded below are historical findings. They were subsequently resolved in PR #82 by patching ws and guarding both Gold-chart and Market-State asynchronous view ownership. Final local Node 22/24 runs each passed 1145 tests with 1 existing skip and no failures; CI on `70fc388` passed both Node and both Python jobs. See [STARTUP_CI_FOLLOWUP.md](STARTUP_CI_FOLLOWUP.md) for root causes, failed/passing regressions, current candidate `babfd7a674eeb`, hashes and exact acceptance limits. Staging was freshly observed at `b09042b684273` (PR #80 startup fix); PR #82 remains unmerged/undeployed by this session. The original record below is retained rather than rewriting earlier failed outcomes.

## Scope and baseline

This is a bounded repair and audit, not a claim that every integration or Windows installation has passed acceptance. No deployment, merge, live broker test or destructive database operation is authorized. Execution must remain unavailable in this release, including DEMO entries, pending-order mutations and position closures. Existing protected execution engines are retained for isolated mocked regression coverage, not enabled for users.

Baseline checkout: `d21f83ce91b2507f60d61bb6e0521c41acf40288`, fixed session branch `arena/a3c9e72d-shelrickteck-analysis`. Main observed at `abd992457bc4c17f6b6882b0b2c206d1c9cacea8` after PR #78 merged. PR #79 is open against this session branch at `cd4db2dd63f8d4e65e630c9788bd65d219c6fe19`; it contains documentation and permission regression coverage, not the token/correlation repair. All remote branch heads and open PRs were enumerated read-only; unrelated branches were not merged. Pre-existing untracked `docs/screenshots/verification/` is owner/session material and is left untouched.

Baseline Python: 172 tests, 170 passed, 2 owner-Windows integration skips. Baseline Node: 1120 tests, 1117 passed, 2 failed, 1 skipped. Baseline packaged build: `b7a18e48d6bbc`, source `546d5e03c0a8`. A Linux workspace cannot inspect the owner's Windows localhost. Direct provider access is restricted; the read-only staging build manifest was fetched separately below. No live-provider acceptance is inferred from that manifest.

## Initial proven defects

1. WebSocket permission diagnostics omit the required bridge token. Port 8788 rejects that request without its correlation ID, causing timeout and unavailable permission evidence even after successful login. HTTP and WebSocket behavior diverge.
2. Execution capabilities from the previous DEMO release conflict with the newly requested analysis-only release. This is a release-policy change, not an emergency STOP and not an account disconnect.
3. Protected net reward/risk threshold is 1.5, below the previously specified 2.0 floor.
4. Startup force-kills arbitrary port listeners without verified installation/process ownership.
5. TradingView notices assert other feeds remain active without checking them; iframe load cannot prove the external chart/data is healthy. Pane headings interpolate input as HTML.
6. Persisted watchlist is consumed without validating its container/entries; malformed storage can break page initialization. Public candle ingestion silently drops malformed rows instead of rejecting corrupt history.

## Architecture inventory and acceptance boundaries

| Module | Entry / dependencies | Existing verification and remaining boundary |
|---|---|---|
| Navigation / responsive shell | index.html, src/main.js goto/render | DOM route tests and browser smoke; external content/network not implied |
| Scanner | main.js, hostedscan.js, marketdata.js; /api/signals/scan; Deriv/Yahoo/optional local MT5 | Public fallback is broker-independent; genuine upstream availability remains provider/network dependent |
| Signal Analyzer | server/lib/analyzer.js, indicators.js, indicators.ext.js, closedcandles.js | Numerical reference and closed/stale-candle tests; no predictive accuracy claim |
| Sniper | demosniperui.js, bridge.js, demosniper.py, permissionstatus.py | Release lock independent of STOP, transport, identity and permissions; no order acceptance |
| TradingView | tradingview.js; external cross-origin iframe | Symbol/layout DOM verification only; cross-origin load is not chart authentication/data verification |
| Watchlist | main.js, symbols.js, browser local storage | Safe normalization/persistence coverage; no private data replacement |
| Manual trading / positions / pending / portfolio / history | main.js, bridge account/positions/pending/deals; Deriv session routes | Read-only retrieval preserved, mutations unavailable; real account reconciliation requires owner Windows evidence |
| AI intelligence | decision.js, aibudget.js, provider keys | Missing entitlement/keys must remain unavailable; no live AI provider acceptance |
| News / calendar | news.js, trustednews.js, cloudflare/news.js | Fixture freshness/source/time tests; entitlement and feed completeness not established |
| Strategy builder | setups.js, setupsBacktest.js; opt-in API routes | Feature disabled unless configured; deterministic preview/replay tests, not live strategy validation |
| Risk | sizer.js, mt5Risk.js, riskgate.js, riskintelligence.js | Boundary tests; missing snapshots must not become zero balances |
| Backtesting | backtest.js, setupsBacktest.js, proscalper.js | Fixture/replay reproducibility, costs and separation tests; historical provider access unverified |
| Alerts | notify.js, notificationsignals.js, schedulednews.js | Dedup/status tests; device/browser delivery permission not established |
| Pro Scalper | proscalper.js, indicators.ext.js | EMA/MACD/PSAR numerical suites; WAIT and unavailable states, no guaranteed forecast |
| Settings / security | vault.js, cloud.js, localsecurity.js, logs | Mocked auth/redaction/storage tests; no secret collection; Supabase migrations inspected, not applied |
| Cloudflare | cloudflare/worker.js, platform.js, wrangler.jsonc | Read-only route policy and real workerd tests; no deployment performed |
| Packaging | postbuild.mjs, pc-page.mjs, refresh_local_update_packages.py | Rebuild both archives after bridge changes; verify exact parity and exclusion of private files |

No module is declared live-verified merely because its route or mocked tests pass. Further findings, repairs, exact counts and owner acceptance steps follow below as work completes.

## Repairs implemented

- **Release policy:** `server/lib/release_policy.json` is canonical, imported by its self-contained server adapter and browser/Worker. `postbuild.mjs` emits the byte-identical `bridge/release_policy.json` for Python. Default is ANALYSIS_ONLY; no HTTP field, saved setting or environment toggle enables it. Default Express mutation endpoints and all MT5 transport registry mutations reject. Browser adapters independently block sends. Raw Deriv WebSocket requests now use a read-only key allowlist, closing a bypass of HTTP execution/risk checks. Dynamic execution buttons, bots and news actions are disabled. Diagnostic permission success is not authorization.
- **Diagnostic token/correlation:** `src/bridge.js` retains only the diagnostic bridge token in memory and clears it on disconnect/failure. Diagnostics uses that existing authenticated transport without resubmitting a broker login/password. The 8788 rejection echoes request ID and a typed token error; unauthorized socket commands also echo their request ID.
- **Read-only Sniper:** `sniper_analysis` verifies fresh locked identity and account binding but does not require trade permission or clear STOP. It computes candidate observations from the existing validated MT5 candle path, without creating an execution preview/intent or arming. Position refresh uses the read-only positions command, not the target-monitor command that can close tickets. REAL account data can be inspected read-only; REAL orders remain unavailable.
- **Durable STOP:** Python persists `bridge/emergency_stop.json` atomically; Node persists `server/data/emergency-stop.json`. Restart reads saved state; corrupt/unknown state fails closed. No automatic reset/recovery/retry was added. Python has no reset endpoint; Node retains its explicit diagnostics-key recovery rule. A write failure leaves the in-memory halt on and reports failure. Existing session/browser STOP is preserved independently.
- **Financial evidence:** active identity conversion no longer turns missing, blank or boolean money into zero. Initial position counts display unknown, not an invented zero.
- **Shared read model:** `src/systemstatus.js` projects build, active symbol/timeframe, public tick state, socket, verified broker snapshot, permission evidence, STOP and release availability into a status row visible on every page. A healthy socket does not establish an account; old snapshots suppress money. Heartbeat is explicitly UNKNOWN when no independent heartbeat observation exists. This is an initial shared read model, not a claim that all legacy page-specific state has been removed.
- **Saved-session startup:** real Chromium uncovered a temporal-dead-zone exception when a saved guest session called `init()` before `sniperExecConfig` initialized. Session restoration now runs in a microtask after synchronous initialization. Startup marker remains last. A saved-session whole-app regression checks no uncaught error and disabled production execution controls.
- **Public candles:** `candlevalidation.js` rejects missing/invalid OHLC and duplicate/unordered timestamps instead of silently dropping corrupt bars. It never fills gaps or fabricates volume; downstream closed-candle/freshness validation remains authoritative.
- **Watchlist:** `watchlist.js` validates a read view, preserves an empty selection, deduplicates and warns about malformed storage without overwriting the original. Changing the list later is an explicit user operation, not an automatic reset.
- **TradingView:** cross-origin frame load is UNKNOWN data health, not verified live data. Loading/error/unavailable notices no longer claim unrelated feeds are active. Pane headings use text nodes, not HTML interpolation; symbol/theme refresh retains interval.
- **Risk floor:** `minNetRR` is 2.0 after cost reserves; rejection text uses the actual policy threshold. Boundary tests distinguish gross from net RR. Existing isolated pending-order fixture was adjusted to a genuinely >2 net RR target so it continues testing reconciliation, not bypassing the new risk requirement.
- **Startup/update safety:** the bridge launcher refuses occupied ports and reports PIDs, rather than killing unidentified listeners. Both updaters preserve the durable Python STOP file and no longer automatically delete older backups. Runtime latches, journals, credentials and logs are excluded from release ZIPs.

### Test-scope changes are explicit

The new user requirement supersedes the earlier DEMO execution release. Smoke assertions that previously demanded successful mocked UI orders now demand disabled controls, no order/close requests, no fabricated positions/history and no broker-mutation messages, including after fake account authentication, target ticks and a one-click preference change. No test is skipped to obtain green. Lower-level historical execution-engine tests are retained: their isolated fixtures explicitly enable internal engine capabilities or a hypothetical release with mocked brokers, while new tests import the production default and prove it refuses every external mutation. PR #79's permission-revocation test was copied with attribution from its head without merging that PR.

The initial full Node run overlapped ongoing working-tree edits and consequently saw intermediate package-parity/import-boundary failures; it is **not** a valid clean baseline or final result. These findings were fixed (server stays self-contained; packages rebuilt), and clean full runs are required below.

## Explicit remaining blockers / non-claims

- **Unresolved local full-suite lifecycle failure:** on final code/test commit `7f17832`, Node 22 reports asynchronous activity after the Gold-monitor jsdom test closes its document (`TypeError: Cannot read properties of undefined (reading 'querySelector')`). Final local result is 1138 passed / 1 failed / 1 skipped, including the failed-file summary. Targeted tests and both CI runtimes pass, but the full local failure remains an acceptance blocker; its precise outstanding callback/source is not established. Do not suppress the rejection, skip the test or call the whole repair complete. Local Node 24 did not run in the final sequential chain because Node 22 failed.
- The staging build manifest was fetched read-only (see comparison below), but live API/provider parity, TradingView provider acceptance and external market/news/AI entitlements remain unverified. Worker fixtures and offline browser routes do not prove those services are available. No deployment was run.
- No owner Windows process inventory, terminal install/path selection, IPC compatibility, exact Exness account/server evidence, DPAPI access, live balance, journal reconciliation or Windows updater acceptance is available. None is inferred from Linux tests.
- Existing analysis/backtesting/indicator suites provide deterministic implementation evidence, not statistical profitability, full ASTER strategy validation, guaranteed next-candle predictions or live notification delivery.
- The shared status projection does not yet replace every legacy per-page state variable. Public-tick status is specifically Deriv tick status, not proof that every candle/symbol/TradingView integration is current. Independent bridge heartbeat remains UNKNOWN rather than synthesized from account replies. A complete state-architecture migration remains separate work.
- Scanner progress and public-source fallback, all strategy save/preview combinations, portfolio pagination/filter/reconciliation against actual accounts, device notification delivery, and every malformed-provider combination have not all been independently browser-accepted. Existing regression suites are useful evidence but are not a complete system acceptance certificate.
- No new branch can be created in this fixed-branch session. Work remains on `arena/a3c9e72d-shelrickteck-analysis`; a follow-up PR can be opened from it after the already-merged #78. Existing PR #79 is not merged.

## Owner acceptance, backup and rollback

Use `START_HERE_LOCAL_PACKAGE.txt` for exact downloaded-ZIP override, dry-run, backup and no-restart update commands. Preserve browser watchlists/settings, bridge token/path/runtime files, all .env files, current-user DPAPI material, server data, logs, backups, the newest execution journal/lock and emergency latches. Do not delete a latch/journal to bypass a rejection. Do not prune backups without separate approval.

On Windows, first collect build IDs and port ownership without killing processes; compare the ZIP's `bridge/pwa/build.json` with served `/build.json`. Verify guest public analysis independently of broker login. Authenticate only the existing exact account/server locally, then inspect timestamped diagnostics, positions/pending/history read-only. All entry/close/cancel/bot actions must remain unavailable even with all permission flags ON. Do not place, cancel or close an order for acceptance. STOP remains latched through restart; independent owner recovery is a separate task.

Rollback application CODE only with API/bridge stopped. Preserve newer runtime journals/latches and private records over older backup copies. An older execution-capable application changes safety scope and must not be restarted for trading without separate approval. Never clear all site storage to solve a stale build.

## Verification results

This remains a **repair candidate with outstanding owner/provider acceptance**, not a completed system-wide acceptance certificate.

### Candidate identity and read-only staging comparison

- Source repair: `bbf4454f67bf`; scoped scanner diagnostic/test correction: `946678ab3920`.
- Built UI: **`b09042b684273`**, source provenance **`946678ab3920`**, build-reported timestamp `2026-12-01T17:13:39+00:00`. Both Node 22.22.3 and 24.22.3 produced identical content/build identity. This timestamp is generated workspace metadata, not evidence of provider freshness.
- Fresh read-only fetch of `https://cloudflare-staging.frednjogu4.workers.dev/build.json`: **`b7a18e48d6bbc`**, source `546d5e03c0a8`, build-reported timestamp `2026-12-01T15:32:50+00:00`, service `cloudflare-staging`, environment `staging`. **Staging is different and does not contain this repair.** No deployment or broker operation was performed to compare builds.
- Local generated `dist/` (11 files) and PC page (9 files under `bridge/`) passed parity checks. Both Windows ZIPs passed `python3 scripts/refresh_local_update_packages.py --check`; private runtime files remain excluded. These are packaging checks, not Windows installation acceptance.
- SHA256 LOCAL ZIP: `715f7e7ae6f69378e8346ec89a9458bbc28edee22b3d43fb88f2d5192711592e`.
- SHA256 DEMO ZIP: `31d5403de71bf0f66feab5b6eb8a37b7a32c9b77c96c8f234e8709ba3a6750b2`. Its legacy filename does **not** enable DEMO execution.

### Verification matrix

| Check | Actual result / boundary |
|---|---|
| Python 3.11.2 compileall + unittest | 181 tests: **179 passed, 2 skipped**; skips require explicit owner Windows/MT5 integration authorization and are not broker acceptance |
| Python 3.13 | Local runtime unavailable (download network EOF); **GitHub CI syntax/unit-test steps passed**, including final code/test commit `7f17832`, run `46706283522`. Python 3.11 CI also passed. Detailed external log archives were inaccessible here; Checks API job/step conclusions were verified. This is Linux mocked evidence, not owner Windows acceptance |
| Node 22 / Node 24 production smoke | **402 passed on each**; production source unchanged since these smoke runs, updater packaging subsequently synchronized |
| Node 22 / Node 24 full GitHub CI | **Both passed** on final code/test commit `7f17832`, run [46706283522](https://github.com/frednjogu4/SHELRICKTECK-ANALYSIS/actions/runs/46706283522); includes build, full tests, workerd, dry-run and committed-dist parity |
| Final sequential local full suite | **NOT ACCEPTED**: Node 22 ran 1140 tests, **1138 passed / 1 failed / 1 skipped**, because of asynchronous activity after Gold-monitor jsdom teardown. Local Node 24 was not started by the `&&` chain. CI success and targeted passes do not override this failure |
| Build Node 22 / Node 24 | Both passed, identical `b09042b684273` |
| Real local workerd runtime Node 22 / Node 24 | **14/14 passed on each**, no provider access or deployment |
| Wrangler deploy --dry-run Node 22 / Node 24 | Both passed; upload/deployment was not performed |
| npm audit | **0 vulnerabilities** reported |
| Chromium desktop 1440 / tablet 820 / mobile 390 | **63 navigation/viewport checks; 0 uncaught page errors, 0 failed checks, 12 external requests blocked**; APIs intentionally unavailable, no successful broker/provider response simulated |
| Whitespace | `git -c core.whitespace=cr-at-eol diff --check` passed, preserving Windows launcher CRLF |

Evidence: `docs/screenshots/master-repair/browser-verification.json` plus `desktop-analysis-only.png`, `tablet-analysis-only.png`, `mobile-analysis-only.png`. Mobile screenshot was visually inspected. Offline navigation evidence must not be represented as live charts, live candles or broker-account acceptance.

The first clean Node attempts found a cadence-test scope defect: total scan diagnostics also counted a delayed independent best-market-panel scan. They were stopped after that known failure, not reported as passing. Diagnostics now expose a separate Markets started/busy/completed view. The regression retains the no-rescan-before-90-seconds assertion, adds exactly one Markets scan after 91 seconds, and still verifies withdrawn stale levels and visibility-change recovery. The targeted regression passed. No skip or relaxed timing threshold was added.

### Rollback reference and delivery

The user-selected code rollback reference remains **`c35c8ba6dc2f3dbcb040282bbd74b80f9342ef76`**; do not substitute a relative date or another layout. Preserve the REAL safety lock and the independent analysis-only release requirement. Do not run an older execution-capable build as a shortcut: rollback is a separately reviewed code operation, preserving all newer journals, STOP latches and private runtime records.

Draft follow-up **[PR #80](https://github.com/frednjogu4/SHELRICKTECK-ANALYSIS/pull/80)** targets `main` from the fixed session branch. PR #78 is already merged; PR #79 is not merged by this repair. The candidate must not be merged or deployed without approval. The repository's external Workers Builds integration automatically reported branch-preview build checks after push; these are not a manually requested production deployment or proof of staging parity.

### Verification failures found and corrected before final acceptance

The next full local run completed with Node 22: 1140 tests, 1137 passed / 2 failed / 1 skipped; Node 24: 1139 tests, 1137 passed / 1 failed / 1 skipped. These were **failed runs**, not acceptance:

- Both found the embedded PowerShell payload in root `UPDATE_LOCAL_APP.bat` had not been synchronized with `bridge/UPDATE_LOCAL_APP.ps1`. The fallback batch payload therefore lacked durable STOP preservation and retained backup pruning. The existing exact-payload assertion correctly caught a real release defect. Root payload is now byte-identical to the standalone script, ASCII/CRLF intact; updater regression **6/6** passed, both ZIPs refreshed and rechecked. Commit `6b3da33` contains this repair; current hashes above supersede the earlier archives.
- Node 22 additionally caught asynchronous activity after a chart test closed jsdom. Mock WebSocket timers could still answer during teardown even though mock HTTP responses were already withheld. The mock now refuses both open and reply callbacks once teardown starts. The affected chart regression passed without extending its timeout, swallowing the rejection or skipping assertions. Clean full Node reruns are required.
- Initial PR #80 Node CI jobs also failed. External log archives could not be fetched from this workspace, so the workflow now emits bounded failure annotations into GitHub Checks while preserving `npm run verify`, `pipefail` and its exit code. No check is relaxed, bypassed or marked continue-on-error. CI run `46703508433` subsequently passed both full Node build/test/runtime/dry-run/parity jobs and both Python jobs on `6b3da33`.
- Concurrent local stress reruns on that commit still failed: Node 22 had an 8-second Markets wait timeout (1137 passed / 1 failed / 1 skipped); Node 24 had late native Response body parsing after jsdom disposal and a parity comparison whose stale-age prose crossed a wall-clock second (1137 passed / 2 failed / 1 skipped, including the failed-file summary). Commit `7f17832` uses the same injected observation clock/candles across browser, scan and analyze in that comparison, retaining full strength-object equality. Mock HTTP body consumers were also given the teardown boundary used by HTTP requests and socket replies; in-test errors continue to reject. This is a **partial mitigation, not a proven complete lifecycle fix**. Focused suites passed on both runtimes: hosted scan **69/69**, the two affected PC chart/card tests **2/2**. No timeout was increased. Final full local verification ran Node 22 without a concurrent Node 24 suite, but still failed after the Gold-monitor test ended; see the remaining blocker above. A standalone trace-enabled run of that Gold test passed and did not reproduce a stack trace. No additional test suppression or timeout change was made.

The one pre-existing Node skip is `Exness risk reservations release on failed entries and commit/close exactly once`: the production API has no authorized order path through which to create that reservation. Isolated internal reservation/engine fixtures and production rejection tests still run. It is not represented as real account/reservation acceptance.


## Follow-up: reported Cloudflare staging startup warning

The user identified Cloudflare staging as the page showing the startup guard warning. A fresh read-only `/build.json` fetch still returned `b7a18e48d6bbc`, source `546d5e03c0a8`; the candidate `b09042b684273` is not that release.

Chromium executed the unmodified packaged HTML from `d21f83c:dist/index.html` (its embedded build ID exactly matches staging), and the candidate packaged HTML, under the staging origin with all APIs offline and WebSocket unavailable:

| Packaged UI | Saved guest session | Module completed | Startup warning | Page error |
|---|---|---|---|---|
| Staging `b7a18e48d6bbc` | None | Yes | No | None |
| Staging `b7a18e48d6bbc` | Present | **No** | **Yes** | `Cannot access 'V' before initialization` (minified binding) |
| Candidate `b09042b684273` | None | Yes | No | None |
| Candidate `b09042b684273` | Present | Yes | No | None |

This reproduces the reported symptom for saved guest sessions; the user's private browser storage/console was not inspected, so other causes in that browser are not ruled out. The source defect and fix are already in `bbf4454`: synchronous session restoration invoked `showApp`/initialization before later Sniper bindings initialized. Restoration is queued after synchronous module evaluation. The saved-session regression in `tests/platform/app-shell.test.mjs` passed again (1/1 targeted, no skips). No browser data was cleared; the saved session remained present in the reproduction.

Evidence: `docs/screenshots/master-repair/staging-startup-reproduction.json`. This is real-browser offline reproduction of the packaged release, **not** a claim of successful live staging API/broker access. No deployment, merge, execution or permission change was performed. PR #80 remains draft and the separate unresolved full local jsdom-teardown blocker above remains open.

Owner guidance: do **not** clear all site data or assume a browser upgrade fixes this known release initialization defect. A private/incognito window without the saved guest session can avoid this particular automatic-restore path temporarily; it does not patch staging or establish provider/execution health. Do not copy broker credentials into it. A verified release must be explicitly approved before updating staging.
