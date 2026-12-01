# MT5 authentication audit and controlled verification

## Status and actual root cause

**BLOCKED — the owner's specific broker-side cause is not established.** The supplied error explicitly says `step: login`, code `-6`, `Terminal: Authorization failed`. This locates the rejection at the Python `MetaTrader5.login()` call after terminal attachment, not at bridge-token authentication or Cloudflare. It does **not** prove the password is incorrect. No owner credentials, terminal Journal, exact installed terminal path, installed connector version or broker session were available in this Linux environment.

Confirmed code defects (fixed below) are not asserted to be the cause of that particular Exness rejection:

- The client replayed failed authentication over HTTP, including broker rejections, rather than restricting fallback to transport setup.
- Browser 6-second connection / 8-second request limits did not cover a possible 5-second attach plus the connector's default login wait. Login had no explicit timeout.
- Successful login did not compare `account_info().login` with the requested account; REAL/DEMO was not verified against an explicit authentication selection.
- The browser saved MT5 passwords in plaintext session storage and replayed them after refresh. The connection doctor also trimmed passwords, changing valid leading/trailing spaces.
- Raw connector exceptions and login error text could expose supplied credentials.
- Attached-terminal reuse did not compare the terminal installation directory with the explicitly configured executable.

**NOT TESTED — real Windows/Exness authentication.** This environment has Python 3.11.2 and no installed `MetaTrader5` package or Windows terminal. A mock success is not a broker authentication success. This task remains pending owner verification.

## Files inspected / request trace

1. `index.html`: Exness authentication and connection settings forms.
2. `src/main.js`: `connectMt5`, credential lifecycle, status, identity, snapshots, account switching and local/hosted gates.
3. `src/bridge.js`: private destination validation, WS authentication, POST `/bridge` fallback, request timeouts and connection doctor.
4. `src/mt5identity.js`, `server/tests/mt5identity.test.mjs`: identity stores login/server only, not passwords.
5. `bridge/mt5_bridge.py`: token/origin gates on WS 8787, WS 8788 and HTTP; terminal initialization/attachment; `handle_login`; account binding; account/order permission checks.
6. `bridge/requirements.txt`: `MetaTrader5>=5.0.6231`, `websockets>=12.0`. These are requirements, **not the owner's installed versions**. Runtime version is now included in diagnostics.
7. `bridge/SETUP_AND_RUN.bat`, `AUTO_START.bat`, `README.md`: saved executable selection, local token, startup and restart behavior. `AURUM_MT5_PATH` is populated from local `bridge/terminal_path.txt`; the actual installation on the owner's PC is unavailable here.
8. `server/server.js`, `server/app.js`, `server/lib/derivconn.js`, `server/lib/log.js`: Express analysis/data and separate Deriv connection management. Express is not an MT5 credential proxy; the Python bridge owns MT5 authentication.
9. `cloudflare/worker.js`, `wrangler.jsonc`, `.github/workflows/deploy-cloudflare-staging.yml`: hosted read-only limitations and deployment policy.
10. Python bridge tests, Node bridge/UI/security tests, release-package verification and local updater/build scripts.

Flow: explicit form selection → `connectMt5` → private bridge health check → bridge-token preflight → WS or HTTP `login` → token/origin/session gate → validated login/server/password → initialize only if necessary → bounded `mt5.login` → verify returned login, exact server, Exness company, selected mode and terminal connectivity → authorize that connection → expose broker-sourced metrics.

A successful bridge ping/token check is never reported as successful MT5 authentication. A server/account combination cannot be validated against Exness before asking the terminal/broker: local format is validated first, then broker-returned identity is checked before authorization. No server is guessed or substituted.

## Implemented improvements

**PASS — automated verification**

- Digit-only account validation, bounded to positive signed 64-bit IDs; reject floats, booleans, exponent notation and separators. Frontend transport preserves IDs as strings and rejects unsafe JavaScript numeric values.
- Password bytes preserved exactly; never infer investor access from password contents. Broker `account_info().trade_allowed` determines read-only/broker-permission status. That flag does not prove investor credentials were the sole cause, so UI does not claim that.
- Explicit REAL/DEMO authentication controls; returned mode checked independently in bridge and client. Mode changes disconnect, clear credential inputs/current account data and disarm execution. The process retains its existing single-account/server lock: changing account identity requires a safe bridge restart, not simultaneous demo/real sessions. Legacy clients may omit the new expected-mode field; all order mode gates remain mandatory.
- Single in-flight backend authentication; account access/execution paused during authentication. Login timeout 10 seconds, normal attach budget 5 seconds, login-response budget 20 seconds and overall client deadline 25 seconds. Native connector timeout support is not a guarantee a broken native call can be forcibly interrupted; uncertain results are not automatically replayed.
- HTTP fallback is only permitted before credentials are submitted and never after a bridge/broker rejection. Generation checks prevent stale responses from authorizing newer connection attempts.
- No MT5 password browser persistence, refresh credential replay, application credential file or credential manager database. Legacy session snapshots are removed. Passwords are request/form-memory only and cleared after success/disconnect/mode change. Language/browser immutable strings cannot guarantee forensic memory zeroization. MT5's own independently configured password-saving behavior is outside this app's control.
- Private/local bridge destinations only, including the connection doctor; private-looking public domains are rejected. HTTP credential requests refuse redirects. No Exness password is sent to Express, Cloudflare, Deriv or another external app service.
- Allowlisted diagnostic service (bridge-token protected, available before broker login), plus diagnostics attached to login outcomes: connector version, configured terminal existence, initialized/connected state, account availability/mode, selected server, step/error code, last successful authentication and execution-test state. Full paths, account IDs, passwords, tokens and arbitrary connector objects are excluded.
- Terminal directory checked when an explicit executable is configured and MT5 exposes its directory. Existing terminal startup/attach diagnostics and captured initialize error are retained.
- Password show/hide controls, explicit disconnect, broker/mode/status, last-success and diagnostic display; misleading “PC token optional” hint corrected.
- `START_MT5_AUTH_TEST.bat` starts the bridge with all order entry, close and cancellation disabled. The owner tool refuses to authenticate unless that execution lock is verified.

### Recovery policy

Transient broker-network recovery is left to the local MT5 terminal. Existing 15-second read-only snapshot polling can resume for the same verified identity after the terminal reconnects. A lost bridge transport, failed/uncertain authentication, account change or page refresh requires explicit authentication; passwords are not retained to replay in a background reconnect. Automation is disarmed on disconnect and before authentication and is never re-armed by successful login.

## Modified files

Runtime: `bridge/mt5_bridge.py`, `src/bridge.js`, `src/main.js`, `index.html`.

Owner verification: `bridge/START_MT5_AUTH_TEST.bat`, `bridge/verify_mt5_auth.py`.

Tests: `tests/test_mt5_auth_service.py`, `tests/platform/mt5-auth-service.test.mjs`, `tests/test_mt5_bridge_attach.py`, `tests/test_mt5_bridge_readonly.py`, `tests/test_release_packages.py`, `tests/platform/pc-bridge-attach.test.mjs`, `tests/platform/hosted-markets.test.mjs`, `tests/smoke.mjs`.

Generated delivery artifacts: `bridge/app.html`, `bridge/pwa/{build.json,sw.js}`, `dist/{index.html,AURUM_Workspace.html,build.json,sw.js}`, both `FREDRICK_AURUM_*_UPDATE.zip` archives. This report is `docs/MT5_AUTHENTICATION_AUDIT.md`.

User data, local tokens, machine-specific executable paths and `server/data` were not modified. Existing untracked screenshots were preserved. A local recovery tag beginning `recovery-mt5-auth-audit-` points to pre-change commit `84f45a1` on branch `arena/a3c9e72d-shelrickteck-analysis`.

## QA results

- **PASS:** smoke suite 402 checks after updating obsolete source assertions. Initial run failed 7 old assertions (old persistence/wiring/format strings); no claim that initial run passed.
- **PASS:** final `npm test`: 402 smoke checks; 1,048 Node tests passed, 1 skipped, 0 failed (1,049 total). Earlier split server/app and platform suites also passed. Tests block outbound network; authentication is mocked.
- **PASS:** final Python suite: 112 passed, including validation, exact forwarding, incorrect password/server rejection, missing terminal, initialize/login timeout, investor/read-only permissions, mode/account separation, network interruption/reconnection, concurrency, redaction and unauthorized access.
- **PASS:** Worker runtime tests 14/14; existing Exness-hosted restrictions preserved.
- **PASS:** build, dist verification, local page/package parity and Cloudflare dry-run. Dry-run does not deploy.
- **PASS:** full npm dependency audit: 0 vulnerabilities; syntax/compile and whitespace checks.
- QA history: an initial all-Node runner exceeded the 180-second tool deadline, remained running, then was explicitly stopped after identifying missing mode fields in old UI fixtures. Fixtures were updated to select/return DEMO explicitly; full split suites subsequently passed. No credentials were used and no broker orders were sent.

## Local and staging verification

**PASS — simulated local behavior:** mocked Python terminal and browser integration tests verify the `/app` artifact and authentication flow. Both Windows ZIPs are regenerated from canonical source and parity checked.

**NOT TESTED — owner's actual `http://127.0.0.1:8788/app`:** sandbox loopback is not the owner's PC. Windows launcher/terminal behavior and real login must be checked locally.

**PASS — staging code/runtime checks:** Worker tests and deployment dry-run use the newly built assets. Worker remains read-only and cannot run a Windows MT5 terminal or accept Exness broker credentials/candles.

**BLOCKED — live staging publication/verification:** deployment workflow explicitly requires `main`, while this work must remain on the feature branch and is not authorized for production merge. Outbound sandbox network also does not permit the live `workers.dev` host. No live staging deployment, build-ID match or broker login on staging is claimed. A separately approved staging deployment path is required; do not merge just to bypass that restriction.

## Owner-authorized, no-orders manual verification

1. Keep existing positions under owner supervision in MT5. Turn automation off. Stop duplicate old bridge windows. Do not delete `bridge_token.txt`, `terminal_path.txt` or account data.
2. Install this branch's update in the actual installation folder. Do not use an old extracted folder or assume a production updater includes this unmerged change. Verify `/build.json` matches the delivery build ID.
3. Verify the exact MT5 trading-account number, REAL/DEMO mode and server in Exness Personal Area. In the Exness MT5 desktop terminal, try **File → Login to Trade Account** using those details. Do not share or record the password. Record only success/failure and any non-sensitive terminal error code.
4. Confirm `bridge/terminal_path.txt` points to that installation's actual `terminal64.exe`. Run terminal and Python at compatible privilege levels; select the intended terminal rather than another broker installation. Do not silently replace the configured terminal/server.
5. Run **`bridge\START_MT5_AUTH_TEST.bat`**. This disables order sends, closes, pending placements and cancellations **in the bridge**, independent of UI toggles. Do not run the normal launcher concurrently. Confirm the bridge is running.
6. In an interactive local Command Prompt from the installation folder, run **`py -3 bridge\verify_mt5_auth.py`** (or the same supported Python executable used by setup). The script reads the local token, refuses redirects/proxies/external URLs, verifies auth-test mode, requests explicit `YES` authorization and asks for a hidden password. It calls only diagnostics/login over loopback, never any execution method.
7. Expected: **`PASS: owner-local authentication verified`**, `status: authenticated`, correct `environment`, `terminal_initialized: true`, `terminal_connected: true`, `auth_test_mode: true`, `execution_enabled: false`. The output intentionally omits account number, exact server and secrets. Investor/broker-restricted access reports `read_only: true` and remains execution-disabled.
8. Open **`http://127.0.0.1:8788/app`**, choose the matching mode **before entering credentials**, and authenticate. It must show the verified mode and **AUTH TEST — execution OFF**. It must not show data from a different account/mode. Check wrong mode/server/account inputs fail without authorizing the session. Do not repeatedly guess passwords or risk broker lockout.
9. Test a short network interruption only if safe for existing positions: no orders should be sent; terminal reconnect/same-account snapshots may recover. Bridge loss/page refresh must require explicit reconnect. Mode change must disconnect/disarm and clear current account display.
10. Stop the test bridge when finished. Enabling normal trading later is a separate explicit owner decision; do not do it merely to complete authentication QA.

Interpretation: desktop and bridge both fail → investigate broker/account/server/status and terminal Journal locally; desktop works but configured terminal mismatch → correct the local terminal path; desktop works and correct terminal is selected but bridge still fails → inspect installed connector version/IPC/privilege/connectivity with the captured stage/code; tool passes but UI fails → compare UI mode/server/destination and redacted diagnostics. Do not conclude any of these in advance.

**Completion evidence still required:** owner-run PASS output and correct REAL-mode visibility with execution disabled. Share only the allowlisted tool output, not passwords, tokens, raw terminal logs or account screenshots. Until then the original failure is **not proven resolved**.

## Commit / deployment status

Implementation is committed on the existing feature branch; the exact commit hash and PR URL are supplied in the delivery response. No production merge or deployment is authorized or performed by this repair. Generated packages are ready for owner-local testing, not a claim that the owner's installed runtime has already updated.
