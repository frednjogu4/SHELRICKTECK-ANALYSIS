# MT5 Sniper Hub — read-only forensic audit

## BLOCK POINT

**G — stacked blockers, principally A (code-owned configuration) and E (execution intentionally unreachable from public routing).**

- Browser: `src/releasepolicy.js:12`, `assertExecutionAvailable()`, called by `src/bridge.js:233`, `frame()`. The immutable release has `executionAvailable: false`.
- Bridge: `bridge/mt5_bridge.py:2259–2273`, `_release_guard()` / `guarded()`. All public mutation handlers are wrapped; the guard returns `RELEASE_EXECUTION_UNAVAILABLE` at line 2261 before calling an engine.
- Additional independent bridge policy: `bridge/mt5_bridge.py:80–82`, `AUTOMATION_REPAIR_LOCK=True`, `MT5_MANUAL_ORDER_EXECUTION_ENABLED=False`, `MT5_MANUAL_CLOSE_ENABLED=False`; `REAL_EXECUTION_DISABLED=True` at line 858.

These values are **intentional restrictions, not evidence of a stale flag**. None was enabled or weakened. On the available runtime, there is also **no Windows bridge/terminal to authenticate**. This does not establish what the owner's Windows installation is doing.

## ROOT CAUSE

The audited release intentionally denies execution before the order layer, independently of MT5 permission flags, and its successful-login reply also contained a contradictory `read_only` overwrite that could misleadingly imply the application was writable.

## RUNTIME EVIDENCE

Evidence file: [`MT5_READONLY_RUNTIME.json`](MT5_READONLY_RUNTIME.json). This is an actual **Arena Linux sandbox** inventory, not a remotely inspected Windows installation. No broker credentials were requested, used or output. No bridge initialize/login request was submitted. Only existing local HTTP GET health/build/STOP-status endpoints and TCP reachability were inspected; no POST/control/recovery requests were sent.

| Observation | Actual sandbox value | Limit |
|---|---|---|
| Platform | Linux; Python 3.11.2 | Not the owner's Windows PC. |
| Native MetaTrader5 Python package | Absent | Real bridge was not imported or started. |
| Existing MT5 bridge processes | 0 observed | Process-name inventory, not Windows process enumeration. |
| Existing terminal processes | 0 observed | Cannot rule out multiple installations on Windows. |
| `127.0.0.1:8787` / `:8788` | Unreachable | Refers to sandbox loopback only. |
| Existing Node API, port 4100 | Listening | Web app/API, **not** an MT5 bridge. |
| GET `/api/health` | HTTP 200; `ANALYSIS_ONLY`; `executionAvailable=false` | Confirms the running sandbox Node policy only. |
| GET `/api/ctl/killswitch` | HTTP **401** | API STOP **unverified**; authentication was not bypassed. |
| Initial GET `/build.json` | `b1db18d25d403` | Initial artifact, not the owner's installed build. |
| Current built/mirrored page | `bf6bd36b210aa` | Local build only; no deploy or Windows installation. |
| Native initialization result | **UNAVAILABLE / NOT PERFORMED** | Terminal availability would not prove an `initialize()` success result. |
| Current account authentication | **UNVERIFIED** | No account attachment inferred from HTTP/WebSocket reachability. |
| Account suffix / exact server | **UNAVAILABLE** | No mock suffix or guessed server substituted. |
| `account_info().trade_allowed` / `.trade_mode` | **UNAVAILABLE** | No real MT5 API available here. |
| `terminal_info().connected` / `.trade_allowed` | **UNAVAILABLE** | Unknown is not permission granted. |
| Terminal executable path | **UNAVAILABLE**; sandbox `terminal_path.txt` absent | Windows path, installations and process privilege/elevation remain unverified. |
| Journals / broker logs in checked runtime locations | None present | No historical owner-side transaction conclusion is possible. |

The environment-generated build/test clock is not broker freshness evidence. The audit does not assign an unsupported timestamp to a STOP transition or terminal event.

### STEP 1 — every `trade_allowed` source

Complete source/test/generated-copy line index: [`MT5_TRADE_ALLOWED_INDEX.json`](MT5_TRADE_ALLOWED_INDEX.json). It enumerates 105 references in 25 files, including generated duplicates and fixtures; compressed ZIP copies are checked against canonical files by package parity. Test occurrences mutate **fake** objects only. Runtime-private files were not dumped. No native permission value was changed.

| Layer | Location and observed/source value | Meaning / subsequent mutation |
|---|---|---|
| Configuration file | Neither canonical release JSON has a `trade_allowed` key. Both have `executionAvailable=false`, `automaticEntries=false`, `automaticClosures=false`, `realExecution=false`. Sandbox `.env` and `bridge/.env` are absent. | Native `trade_allowed` is broker/terminal-sourced, not the application release switch. |
| Environment | `TRADE_ALLOWED`, `trade_allowed`, `AURUM_TRADE_ALLOWED`, `AURUM_MT5_TRADE_ALLOWED` are unset in the audit shell **and existing Node API process**. No production source consumes a `trade_allowed` environment override. | No guessed variable was written. `AURUM_MT5_AUTH_TEST_MODE` and `AURUM_KILL_SWITCH` are also unset in these sandbox contexts, not verified for Windows. |
| Feature flags | Bridge boot constants above; canonical JSON false; `src/bridge.js:29` contains a legacy manual-engine capability `true` but `frame()` still applies the immutable false release guard. | Capability is not permission. No production flag mutation during this audit. |
| Boot-time memory defaults (source, **not observed Windows memory**) | `bridge/mt5_bridge.py:97–104`: binding None, auth status `not_authenticated`, terminal/account None, permission snapshot `{}`, freshness UNKNOWN. | A new bridge has no known `trade_allowed`. The native bridge is not running here, so its current in-memory values are unavailable. |
| Native connector snapshot | `bridge/permissionstatus.py:16–26`, `permission_snapshot()` copies bool-or-None `account_trade_allowed` and `terminal_trade_allowed`. | Fields come separately from `account_info()` and `terminal_info()`. Missing/non-boolean fields remain UNKNOWN. |
| Refresh mutation | `bridge/mt5_bridge.py:418–424`, `_record_permission_snapshot()`; called on successful login at 490 and read-only diagnostics at 441. | Replaces cached **observations**, not terminal/account settings. Exceptions set `REFRESH_FAILED` at 444. Busy locks and >45-second observations cannot authorize. |
| Raw successful-login field | `_handle_login()` returns the account-only native boolean at line 613. | Compatibility intermediate object only. Not an execution permission. |
| Final login aggregate | `handle_login():491–496` preserves `account_trade_allowed`, computes the legacy `trade_allowed` from all independently verified flags. | Aggregate may be true while the app remains read-only. New `trade_allowed_meaning` explicitly names that scope; no native value is changed. |
| Read-only verdict (defect repaired) | `handle_login():493` now retains `read_only=True`; previously used `not flags_on`. | The previous overwrite contradicted the release even for REAL accounts with flags on. Fixed reporting only; guards unchanged. |
| Consumers | `bridge/mt5_bridge.py:914–919`, manual account gate; `bridge/ordermanagement.py:129`; `bridge/supervisorgate.py:38–40`; `src/mt5permissions.js:3–9`; `src/systemstatus.js:24`; `src/demosniperui.js:22`. | Gate/review/presentation consumers; no native permission-setting operation. The full index records all occurrences and exact lines. |

The newer `runtime_state` is a **read-only projection**, never a grant. It separately records authentication evidence, identity, native flags, STOP and release reasons. Missing/malformed auth records, refresh exceptions and unknown identities do not become VERIFIED merely because a socket is open. `trade_mode=0` classifies an integer DEMO mode only; it is not application authorization. Boolean/float/string modes now remain unknown instead of equating `False == 0` with DEMO.

### STEP 2 — emergency STOP

No STOP/control/recovery function was invoked against an actual installation. Tests of existing STOP persistence/recovery use temporary files and isolated fake state only. No STOP file was deleted, replaced, cleared or created by the audit.

| State/function | Location | Behavior / evidence |
|---|---|---|
| Bridge default/boot restoration | `bridge/mt5_bridge.py:861–865`, `_EMERGENCY_STOP=read_stop(_STOP_FILE)` | Reads `bridge/emergency_stop.json`. No file in sandbox; **no bridge instance**, so no live bridge latch value claimed. |
| File interpretation | `bridge/stopstate.py:8–17`, `read_stop()` | Missing file => false on a new boot; valid `latched:false` => false; saved true, malformed/unknown/unreadable state => true. An old stopped state is intentionally restored. |
| Set | `bridge/mt5_bridge.py:871–881`, `handle_emergency_stop()` | Latches true, increments generation, clears recovery proofs, persists, revokes arms/reviews. No automatic reset. |
| Persist | `bridge/stopstate.py:20–21,29–42` | Temp file + fsync + atomic replace. No audit-time invocation. |
| Clear (existing code only, not exercised on owner runtime) | `bridge/mt5_bridge.py:2184–2224`, `handle_supervisor()` STOP-release branch | Session-bound explicit 30-second confirmed review, verified flat account, no unknown outcomes, unchanged context/generation, order lock and durable audit before clear. `_EMERGENCY_STOP=False` at 2224. |
| Low-level clear writer | `bridge/stopstate.py:24–26`, `release_stop()` | Not a boot action; called only by the recovery branch above in production source. |
| API boot default/persistence | `server/lib/killswitch.js:9–18,57` | `AURUM_KILL_SWITCH=1` or persisted `server/data/emergency-stop.json`; malformed/unreadable => halted. Actual API query was 401, so current latch is unknown. |
| API set/clear functions | `server/lib/killswitch.js:29–49`, `releaseStopRecovery()` / `setTradingKilled()` | Explicit recovery proof and diagnostic-key policy; legacy set endpoint remains. `server/app.js:968–978` routes these controls. Not called by the audit. |
| Browser pause (different state) | `src/main.js`, `sniperExecConfig.emergencyHalted`; current source set/clear locations listed below | localStorage user pause, not proof of backend STOP. User browser storage was not inspected or changed. |
| Last STOP transition time/source | **Not available** | Neither STOP file stores a transition timestamp/source (`stopstate.py:36`, `killswitch.js:45`). No existing sandbox journal/log supplies it. File mtime, when present, is not a proven transition event. |

Browser pause mutations: existing restart-ack UI at `src/main.js:8353`, immediate pause at 8428, deliberate supervisor recovery callback at 9264; these do not establish an observed backend transition. Earlier task changes remain in the working tree; none of these controls was operated in this audit.

### STEP 3 — MT5 read-only diagnostics

The real Windows check could **not** be performed. Only a secured, already-attached owner bridge could supply current `terminal_info()` / `account_info()` observations without reconnecting. This audit did not initialize, authenticate, rebind, restart or change any terminal. No password is needed in the report and none should be sent in chat.

The repaired diagnostic handler (`bridge/mt5_bridge.py:427–449`) calls only the existing read-only terminal/account APIs. It does **not** call order checks, symbol selection, initialize, login, shutdown or transaction APIs. The new `initialization_evidence` distinguishes a recorded prior initialize result from the compatibility `terminal_initialized` field (which means observed terminal availability). Initial API evidence is None; new records update only when an existing attach operation actually runs, not during diagnostics.

### STEP 4 — order-layer forensics

**No historical `order_send()` attempt was found in the available sandbox runtime logs/journals because none of those evidence files is present. Retcode, broker comment and attempt timestamp are therefore unavailable.** Test logs containing simulated fill text are mocked regression output and are not broker history. The owner's terminal logs were not available; “never reached on the owner's machine” cannot be asserted.

The current audited configuration blocks requests **upstream of the order layer**. Source existence is not runtime reachability:

| Native call location | Enclosing function | Upstream restrictions, unchanged |
|---|---|---|
| `bridge/mt5_bridge.py:1421` | `handle_order()` | Public release wrapper, engine flag, auth/token/identity, environment, risk/quote/protection/confirmation, STOP and outcome checks. |
| `bridge/mt5_bridge.py:1575` | `handle_close()` | Public release wrapper, manual-close flag, authenticated owned-ticket/position checks and STOP. |
| `bridge/mt5_bridge.py:1808` | `handle_place_pending()` | Public release wrapper, manual-entry flag, fresh protected-entry/risk/expiry checks and STOP. |
| `bridge/mt5_bridge.py:1868` | `handle_cancel_pending()` | Public release wrapper, manual-close flag, identity/account gate and STOP. |
| `bridge/ordermanagement.py:322` | `DemoOrderManagement.run()` | Public release wrapper and internal false-release check, engine flag, DEMO binding/session/preview, durable intent, STOP-generation checks. |

No call above was invoked against a real MT5 connection. The existing mocked engine suites exercise fake methods only; the newly added forensic tests explicitly forbid even `order_check` and `symbol_select` calls.

### STEP 5 — authorization, routing and findings

| Category / finding | Exact file / function / line | Observed or source value | Expected under this mission / evidence |
|---|---|---|---|
| A/E: release block | `server/lib/release_policy.json:3–9`; `bridge/mt5_bridge.py:2259`, `_release_guard()` | ANALYSIS_ONLY, false execution/automation/REAL fields; health confirms false Node release | **Remain false**. Named rejection rather than a connection verdict. |
| A: engine blocks | `bridge/mt5_bridge.py:80–82,858` | repair lock true; entry/close false; REAL disabled true | **Remain unchanged**; no production override used. |
| C: no observed owner authentication | `bridge/mt5_bridge.py:100`, `_AUTH_LAST`; `_token_ok():167`; `_http_bridge_command():2876–2884` | Owner status unavailable; sandbox bridge absent. Token required even loopback; login-first guard is independent | Missing token/login remains denied. Mock regressions prove no data returned. |
| C: review is not authorization | `bridge/supervisorgate.py:89–103`, `signoff()` | Single-use session/context/time-bound diagnostic proof; result `execution_authorized=False`; no replay from audit file | Missing/malformed proofs fail. No diagnostic grant allowed. |
| C: verification incomplete | `bridge/mt5_bridge.py:2100`, `_supervisor_context()` | `capabilities_verified=False` in source; no live owner review evidence | Keep unverified; do not activate a release from an attestation. |
| B: persisted STOP possible but unproven here | STOP functions above | Files absent in sandbox; API status 401; owner file unavailable | Do not clear or infer owner latch. Prior saved true intentionally survives boot. |
| D: broker permissions | `bridge/permissionstatus.py:16,30`; `_mt5_manual_account_gate():884` | Actual Windows `trade_allowed` fields unknown | Exact boolean requirements; false/unknown remains denied. No AutoTrading changes. |
| F: process/terminal permission | `bridge/mt5_bridge.py:106–109` package check; `_handle_login():507`; configured-path comparison around 555 | Linux package absent; Windows elevation/path/process count unknown | No initialization, restart, terminal switch or rebind. No claim this explains owner authentication. |
| Reporting defect: writable-looking successful login | `bridge/mt5_bridge.py:488–497`, `handle_login()` | Previously `read_only = not flags_on`, despite ANALYSIS_ONLY | Now true; native flag observations preserved separately. Mocked all-flags-on REAL and selected-mode regressions. |
| Identity race in returned account | `bridge/mt5_bridge.py:797–809`, `handle_account()` | Guard validated one native account read; a second read was unconditionally labeled verified | Recheck the **actual returned snapshot** with `_account_matches_binding():762`; foreign/malformed identity returns no balance. |
| Misclassified malformed mode | `bridge/mt5_bridge.py:131–141`, `_account_environment()` | Python `False == 0` could classify a malformed boolean as DEMO | Require exact integer mode; unknown stays unknown. |
| Swallowed diagnostic connector exception | `bridge/mt5_bridge.py:442–444`, `handle_diagnostics()` | Raw details intentionally suppressed; freshness becomes REFRESH_FAILED | New runtime projection also invalidates VERIFIED/environment on failed/stale refresh; no secret exception leaked. |
| Transport errors/default deny | `bridge/mt5_bridge.py:2351–2354,3119–3121`; `src/bridge.js:274–290` | Generic safe error on exceptions; browser does not replay a submitted login through fallback | No exception grants auth. I/O-send cleanup `except:pass` can lead to timeout/unknown outcome, **not** a successful account verdict. |
| Frontend/backend contradiction | `src/bridge.js:304`; `src/mt5permissions.js:39–51`; `src/main.js:860–867,889–912` | Legacy backend `read_only:false` could propagate to browser even though release denied | Read-only scope retained; explicit authenticated/identity/flag/STOP evidence projects through a freshness-checked diagnostic schema. |

Routing: app `/app` is served from the built bridge page on owner port 8788, with browser health `ping`/`pong` proving transport only; `connectBridge()` sends a separate token/auth + explicit login; only `type:logged` and matching selected mode marks the browser account connected. The bridge validates account id, exact server, company, terminal connection and selected mode. Both WS servers use the shared authenticated handler registry. HTTP fallback has separate token/login checks and refuses Sniper/supervisor/management workflows that require a persistent socket. The bridge's local API proxy forwards API requests to the Node backend; that does not establish MT5 account authority.

Risk validation remains independent: `_protected_entry():949`, `_mt5_order_plan():1003`, `_mt5_direct_order_plan():1169`, `bridge/execution_quality.py` and `bridge/risklimits.py`. No RR, max-volume, loss, margin, quote, ownership, trusted-news or max-position check was relaxed. Read-only public analysis may remain available even when native trading flags are false; analysis availability does not grant an order path.

## STATE TRANSITION

Actual available evidence:

```text
BOOT (existing Linux Node API, analysis-only policy)
  → DIAGNOSTICS (health 200; no native MT5 package/process/8788 listener)
  → AUTH CHECK (Windows account unavailable; API STOP request 401)
  → MT5 CONNECT (NOT OBSERVED / NOT PERFORMED)
  → READ-ONLY STATE (RELEASE_EXECUTION_UNAVAILABLE; execution disabled)
```

Mocked verified-account regression, **not a real terminal event**:

```text
BOOT (unknown native permissions, no verified identity)
  → DIAGNOSTICS (separate fresh bool-or-unknown native snapshots)
  → AUTH CHECK (matching bound identity and explicit successful auth record)
  → MT5 CONNECT (mock terminal connected; not permission to execute)
  → READ-ONLY STATE (release/engine/REAL restrictions retained)
```

## FIX APPLIED

This audit changed **diagnostics, read-only identity validation and presentation only**:

1. `bridge/diagnosticstate.py` — pure, connector-free READ_ONLY/EMERGENCY_STOP projection. Native flags and authentication are different evidence; no input can produce an execution grant.
2. `bridge/mt5_bridge.py` — keep successful login read-only; label legacy aggregate permission meaning; surface runtime/initialization evidence; withhold stale/unverified environment; strict read-only snapshot identity validation; reject malformed mode classification. Existing attach operation only records its diagnostic outcome; no attach operation was run by this audit.
3. `src/bridge.js` — a legacy writable-looking backend reply cannot override current release or REAL read-only presentation.
4. `src/mt5permissions.js` — render the backend's actual diagnostic state with freshness, missing-record and exception handling; never render a forged execution grant.
5. `src/main.js` — retain/render the current diagnostic evidence and stop falsely describing an application release restriction as necessarily an MT5 account permission restriction.
6. `tests/test_forensic_diagnostics.py`, `tests/platform/mt5-forensic-parity.test.mjs`, `tests/platform/mt5-auth-service.test.mjs` — mocked-only safety and cross-language state-parity regressions.
7. Build/mirror outputs and both canonical update ZIPs refreshed; diagnostic module included; private runtime files excluded/preserved by existing package policy.

No policy JSON, execution engine switch, risk limit, financial send implementation, STOP persistence implementation, terminal setting or owner runtime record was changed **by this audit**. Earlier unfinished changes were already present and have not been represented as new safe execution authority. No commit/push/merge or deployment was performed.

## TEST RESULTS

- `python3 -m compileall -q bridge tests` — passed.
- `python3 -m unittest discover -s tests -p 'test_forensic_diagnostics.py'` — **11 passed**. No native order/order-check/subscription/initialize/login calls in diagnostic-only test cases; separate login-status case uses injected fake authentication only.
- `python3 -m unittest discover -s tests -p 'test_*.py' -v` — **221 run, no failures, 2 existing owner-Windows skips**. Evidence: `/tmp/forensic-python-full.log`.
- Node 22 (`v22.22.3`) `npm run build` — passed; Node 24 (`v24.22.3`) build — passed; **identical `bf6bd36b210aa` build revision**. Evidence: `/tmp/forensic-build-node22.log`, `/tmp/forensic-build-node24.log`.
- Node 24 focused auth/permissions/parity/supervisor suites — **31 passed, 0 failed**, `/tmp/forensic-node24-focused.log`.
- `npm run test:worker` — **14 passed, 0 failed**, `/tmp/forensic-worker-tests.log`.
- `npx wrangler deploy --dry-run --config wrangler.jsonc` — passed; no deployment, `/tmp/forensic-worker-dry-run.log`.
- Offline Chromium current-built-page checks — **3 scenarios passed, no page errors**, `/tmp/forensic-browser-check.log`.
- Official full `npm test` — **1,223 tests: 1,222 passed, 0 failed, 1 skipped**, plus **402 smoke checks**, exit 0 (~697 seconds for Node tests), `/tmp/forensic-full-project-tests.log`. This includes smoke and every configured server/app/platform test, including the previously timing-sensitive hosted suite. No failed assertion is removed or waived.
- `npm run verify:dist`, `npm run verify:local`, `python3 scripts/refresh_local_update_packages.py --check`, `git diff --check` — passed (11 dist files, 9 PC mirrors, both ZIPs synchronized). Protected runtime inventory remained identical before/after (0 private files present in the selected sandbox locations); this does not certify preservation of an inaccessible Windows filesystem.

New regression coverage: missing transport authentication, missing/unknown identity, persistent STOP observation without recovery, false account/terminal flags, REAL read-only, missing/malformed auth/review records, exception/stale state invalidation, account-read identity race, strict native mode typing, old contradictory login replies, and frontend/backend parity across 12 backend scenarios. Pure parity tests import only `diagnosticstate`, not MetaTrader5. Existing native integration tests skip on Linux; simulated order-engine tests cannot be represented as real transactions.

## REMAINING RISKS

- Owner Windows runtime not inspected: actual account/server, broker authentication, native permissions, executable path, privilege level, duplicate terminals/processes, STOP and private authorization/history remain **unverified**.
- No log evidence establishes whether the owner's execution layer has ever been reached. No broker retcode/comment/time can honestly be supplied from this workspace.
- The API STOP status was 401; lack of an observed STOP file here is not evidence the owner's STOP is clear. Existing STOP records lack transition timestamp/source metadata.
- Continuous execution adapters, verified all-path account-wide trades/hour integration and broker lifecycle acceptance remain outside this read-only authorization. No order-placement acceptance was attempted or authorized.
- The previously failing hosted timing case and the Worker suite both passed in this audit's full runs. Earlier intermittent timing/Worker failures remain historical reliability risks; this diagnostic change does not establish their root cause or claim to fix them.
- A local build/package refresh is not a Windows installation, production deployment or proof that the owner is running the same artifact.

## FINAL STATUS

**READ-ONLY — EXECUTION DISABLED.**

## Package evidence

- `FREDRICK_AURUM_LOCAL_UPDATE.zip` SHA-256: `092f637ea13cd42c7117fac2c85e698f69848774776f7286e5bb7c4e42f2e04e`.
- `FREDRICK_AURUM_DEMO_UPDATE.zip` SHA-256: `c1ba2c979f2482ef3f1aeb2e516645edf42d757727a9c6937642fa5a4bc454d3`.
