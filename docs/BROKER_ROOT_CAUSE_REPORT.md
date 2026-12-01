# Broker authentication / supervisor / Sniper root-cause investigation

> Historical audit for runtime `a81cafdfe04b`. A later user-approved follow-up adds DEMO-only session arming and non-executing REAL setup review; see [SNIPER_SESSION_MODES.md](SNIPER_SESSION_MODES.md). REAL backend execution and automatic closes remain blocked. The checks and package hashes below describe that earlier audit release, not the newer package.

## 1. Acceptance status and safety

**Implemented backend repairs; full external acceptance is NOT COMPLETE.** In particular, the owner's repeated Exness WebTerminal logout, Windows MT5 installation/authentication, real provider credentials, Render runtime configuration and staging deployment cannot be verified from this environment. These are not labelled PASS.

Runtime source commit: **`a81cafdfe04b`** on existing branch `arena/a3c9e72d-shelrickteck-analysis`, PR **#78**. Local frontend build: **`bc7525113aefa`**. Generated assets, packages and this report are delivered in a follow-up commit so the build identifies its committed runtime source.

- **SNIPER EXECUTION OFF. Automatic position management / net-target closes OFF.** Existing code-level automatic-entry and automatic-close repair locks remain in place.
- REAL-account execution is additionally disabled at the Python account/execution gate, browser bridge execution gate, PAT buy/close methods and environment-token proxy configuration. REAL authentication/read-only inspection is separate from permission to execute.
- No real broker credentials were supplied; no broker order, close, cancellation, account switch or terminal permission change was performed. Test acknowledgement objects and position values are mocked, never production fallback data.
- No database migration, record deletion, production environment update, main merge or production deployment occurred. Existing user data and the pre-existing untracked screenshot directory were preserved.

## 2. Audit scope, baseline and architecture

Started from delivered head **`34da2f7291c5ae724cb08cc6b93f932f278c0062`**. PR #78 was OPEN. Its Node 22/24, Python 3.11/3.13 and Workers branch-preview checks were SUCCESS; those earlier green checks are not evidence for the new commit. No unresolved Git conflicts were present.

Reviewed the frontend entry, bridge and Deriv clients, supervisor/evidence/readiness and Sniper engines; Express middleware and broker/risk routes; server PAT and Classic managers; Python handlers, binding, permission, HTTP/WebSocket and order gates; Worker boundaries; environment template; Render/Railway/Cloudflare configuration; local session cookie logic; file-backed persistence and Supabase migrations; tests and deployment workflows. JavaScript syntax checking additionally covers all 139 JavaScript modules under `src`, `server`, and `cloudflare`. This is a cross-stack audit, not a claim that every repository line or every deployed environment was executed.

### Authentication and execution flow

| Layer | Actual path and authority |
| --- | --- |
| Local app session | `src/localfetch.js` → same-origin API; `server/lib/localsecurity.js` requires trusted origin and local token/HttpOnly cookie. Cookie is `aurum_local`, SameSite Strict, `/api`, Secure only for TLS. This is a single-operator local boundary, not a multi-user JWT broker service. |
| PAT | Explicit local token input → `POST /api/deriv/pat/session` → `createPatModule.createSession` → fixed Deriv REST account endpoint. Browser receives opaque SID/account evidence, not a stored PAT. OTP is obtained server-side for the bound account before authenticated option-socket operations. |
| Classic | Environment-configured `server/lib/derivconn.js` authorizes before authenticated requests, correlates responses, and maintains heartbeat/reconnect. `GET /api/deriv/health` now verifies account balance/identity before reporting current evidence. Legacy direct-browser Classic is a separate path, not backend verification. |
| MT5 | Explicit local login → health preflight (transport only) → protected local `/bridge` or WebSocket `login` → Python terminal initialization/login/server/mode/binding checks → authenticated `account`, `positions`, `pending_orders`, diagnostics and quotes. No MT5 credential is forwarded to Cloudflare. |
| Supervisor and Sniper | Fresh account evidence is projected by `brokerAccountEvidence`; `getActiveBrokerIdentity` no longer fabricates Deriv freshness. `sniperEntryReadiness` separately checks source, timestamp, permissions, exposure and missing news/margin/risk evidence. A verified account is not an approved trade. |
| Manual demo execution | Preview/confirmation → server/bridge policy, identity and account checks → broker request → matched acknowledgement. A click/local order record is not an acknowledgement. Existing risk limits/news gates remain. No such request was sent to a real broker here. |
| Position monitoring | Existing read-only account/position/pending/contract APIs; backend binding remains mandatory. Failed/stale responses cannot authorize readiness. Net-target arithmetic is distinct from realized history and cannot enable closes. |
| Hosted staging | `cloudflare/worker.js` is public/read-only analysis. Account/order routes and Exness forwarding are deliberately unavailable. It cannot reproduce the Windows terminal authentication feature by design. |

Supabase SQL migrations define owner-scoped cloud-sync records; the running local analysis API uses `server/lib/store.js` and local file data. No evidence shows Supabase JWT rotation controls broker login. Render's blueprint starts the Node service; optional broker secrets are not populated by its checked-in template. Their actual production values/expiry cannot be inspected here. `trust proxy` stays false; no CORS, cookie, origin or TLS restriction was weakened to get a connection.

## 3. Confirmed defects and precise repairs

`docs/verification/root-cause/before.txt` and `after.txt` preserve direct mocked reproductions. Existing earlier UI repairs were not assumed to resolve these backend faults.

| Defect / exact location | Evidence and repair |
| --- | --- |
| **Disconnected terminal can look freshly authenticated** — `bridge/mt5_bridge.py::_locked_identity_error`, `handle_account` | Before: terminal `connected=False` plus cached `account_info()` returned `type:account` with a new timestamp. Repair requires a currently connected terminal before bound account reads; disconnected/unavailable reads fail closed. Fresh account reply includes identity/terminal verification, masked account, server and verification timestamp. Read-only positions carry currency and opaque account binding. |
| **PAT sessions never expire** — `server/lib/derivpat.js::createSession`, `has`, `patRest` | Before: `has(sid)` stayed true after advancing 24 hours. Repair: 30-minute absolute lifetime, backend-controlled time, expiry checked on protected operations, encrypted AES-256-GCM ephemeral token storage. Process restart destroys the encryption key and sessions. 401/403 invalidates the session/socket; no credential refresh/replay. |
| **Cross-account PAT request accepted by local module** — `otpUrl`, quote/portfolio/contract paths | The old module accepted arbitrary `accountId` under a SID. Repair binds SID to a backend-verified account/currency/mode; mismatch is rejected before requesting OTP. Missing account mode/currency is not defaulted to REAL/USD. Explicit backend reconnection can choose an owned account; UI instant switching/fallback to `accounts[0]` is removed. |
| **PAT request/response cross-talk** — `server/lib/derivpat.js::wsCall` | Old per-call listeners accepted any response containing the requested key and any provider error. Repair adds unique `req_id`, requires a matching reply and rejects socket close/error without replay. Existing provider mocks were updated to echo request IDs rather than relaxing matching. Heartbeat send no longer renews socket liveness; received data does. |
| **Silent credential restoration and action replay** — `src/main.js::patHeal`, `patCall`, activity listener and boot restore | Old `patCall` reauthenticated and reran the failed action; restore could choose a different primary account. Removed healing/activity/boot credential replay. Browser PAT/Classic persistence is removed and legacy token keys purged; Classic direct-readonly credentials are transient tab memory only. Session loss invalidates evidence and requires explicit authentication. New local disconnect endpoint destroys the server PAT session. |
| **Classic authorize rejection may transiently become authorized** — `server/lib/derivconn.js::handleMessage` | Old code rejected an error response, then unconditionally marked any `msg_type:authorize` as authorized. Repair requires non-error verified account identity/currency/mode/scopes; rejected responses never emit authorized state. Logs no longer include raw login ID from authorize. Heartbeat expiry disconnects; reconnect invalidates pending calls without replay. |
| **Supervisor invents fresh Deriv evidence** — `src/main.js::getActiveBrokerIdentity` | Old code returned `connected:true` and `Date.now()` on every read of cached browser Deriv state. New `src/moduleevidence.js::brokerAccountEvidence` requires backend observation time, mode, currency and identity, rejects failed/expired evidence and is used by local PAT/MT5 card and supervisor projections. MT5 transport alone no longer passes identity verification. |
| **Emergency reset allowed without a configured key** — `server/lib/killswitch.js::setTradingKilled` | Before: halt followed by `setTradingKilled(false)` succeeded when no diagnostics key existed. Now re-enable requires a configured matching backend key. MT5 adds authenticated `emergency_stop` command with a process-latched halt; no reset payload exists. Frontend STOP requests backend acknowledgement and explicitly warns if unacknowledged. No emergency action closes positions. |
| **Non-USD money treated as dollars / unknown fees treated as verified** — `src/sniperengine.js::evaluatePositionProfitTarget` | Before: KES profit 10 met a USD target 3. New arithmetic requires USD (or rejects absent verified conversion) and `costs_verified===true`; unknown costs/currency cannot trigger target eligibility. Open-position table displays actual account currency, not an assumed dollar sign. |
| **REAL execution still available through manual backend paths during investigation** | Read-only REAL authentication is retained, but execution is blocked independently at backend PAT confirm/close, proxy config and Python manual-account gate. Frontend bridge also rejects REAL execution. This is stricter than the previous manual-REAL release. Tests formerly expecting REAL-mode fills now assert no-send or use DEMO fixtures for algorithm tests. |

### Failure codes and response distinctions

- Local middleware: `untrusted_origin`, `local_auth_required`, `local_session_forbidden` remain distinct from broker rejection.
- PAT: `no_session`, `bad_pat`, `insufficient_scope`, `account_mismatch`, `identity_unverified`, `socket_disconnected`, `real_execution_disabled`; refresh returns 401 on rejected authentication/identity and 502 on provider verification outage. The frontend also distinguishes `SESSION_EXPIRED` from `BROKER_EVIDENCE_EXPIRED`/verification failure where evidence supports it. Provider 401 alone cannot distinguish expired from revoked PAT; no unsupported claim is made.
- MT5: disconnected account read exposes `MT5_TERMINAL_DISCONNECTED`; unavailable account exposes `MT5_ACCOUNT_UNAVAILABLE`. Existing bound-account/server/mode/initialization/permission errors remain separate; frontend fresh-account projection uses `MT5_ACCOUNT_UNVERIFIED`, `BROKER_IDENTITY_INCOMPLETE`, `BROKER_EVIDENCE_EXPIRED`, etc.
- Existing bounded/redacted error presentation remains; provider payloads, cookies, tokens and passwords are not diagnostic log data.

### Final compatibility-path safety findings

- `server/lib/derivpat.js::confirm/confirmSmart` still contained parameters-form retries and up to three quote/reconnect/buy attempts after a rejection. Removed all broker-action retry/escalation: one selected request form, one attempted buy, rejected/unknown outcome returned, consumed ticket never replayed. A new explicit manual confirmation is required. Initial fresh quoting for a manually confirmed DEMO ticket is retained; it is not recovery of a failed action.
- `otpUrl` previously accepted any recursively discovered `wss` string. It now requires the exact official `api.derivws.com` WSS host, default port, bound demo/real path, nonempty OTP and no userinfo/fragment. This is intentionally fail-closed if the provider changes the documented endpoint; real-provider compatibility is unverified.
- `src/derivws.js::specCall` legacy Classic buy/sell now independently rejects REAL, missing/unknown mode and missing trade scope before sending an action; authorize errors reject even without `echo_req`. Read-only REAL identity inspection remains separate. Legacy smoke fixtures now model DEMO with explicit scope, not REAL execution.
- Dedicated mocked/no-network safety regressions: **22 PASS**; additional PAT/duration/portfolio compatibility **12 PASS**; revised DEMO smoke **402 PASS**. One overlapping, timer-sensitive smoke attempt reported 401 PASS/1 FAIL at a streamed-position observation; the independent repeat passed without changing the assertion or weakening production gates.

- Final send-boundary audit additionally found that the environment-token WebSocket relay forwarded arbitrary authenticated messages without HTTP risk gates, and a PAT buy could outlive an HTTP-time STOP check while awaiting its fresh quote. The relay now accepts only an explicit read-only method/field allowlist, rejects mixed/unknown/action payloads, and correctly matches original `req_id` types. Manual actions must use guarded HTTP. PAT and Classic buy senders independently recheck the emergency latch; Classic actions require verified DEMO/trade policy. Obsolete, unused stateless buy/sell helpers are disabled and their retry removed. Focused boundary/relay/auth tests: **30 PASS**. Manual risk-reducing DEMO closes remain separate from the entry kill switch; automatic closes remain hard OFF.

## 4. API contracts changed

| Endpoint / command | Change |
| --- | --- |
| `POST /api/deriv/pat/session` | Backend verified `verifiedAt` / `expiresAt`; optional requested owned account; unknown identity rejected. |
| `POST /api/deriv/pat/refresh` | Fresh bound account/currency/mode validation, current backend verification timestamp, no-store response; revocation/mismatch invalidates session. |
| `POST /api/deriv/pat/disconnect` | Added explicit destruction of encrypted session/socket/tickets. Protected by existing local middleware. |
| `GET /api/deriv/health` | Configured Classic manager obtains a fresh read-only balance/identity response before returning current account verification. No token is returned. |
| PAT OTP/quote/portfolio/contract internals | Bound account enforcement and correlated socket replies; unknown socket outcome does not replay the request. |
| `POST /api/ctl/killswitch` | Halt always allowed through authenticated local API; reset denied without configured backend key. |
| Local `/bridge` / WebSocket `account` | Reject cached account while terminal disconnected; emit verified account metadata only on successful current read. |
| Local `/bridge` / WebSocket `emergency_stop` | Added authenticated backend latch. Protected by the existing token/login/origin gates. Reset requires owner-controlled restart, not a frontend request. |

PAT vs Classic are not interchangeable. Current Deriv documentation describes Bearer + Deriv-App-ID for PAT REST and a returned authenticated OTP socket URL; the OTP endpoint requires trade scope. This confirms the repository's separation of flows, not success of this owner's credentials. [1](https://developers.deriv.com/docs/workflows/) [2](https://developers.deriv.com/docs/options/) [3](https://developers.deriv.com/docs/options/websocket/)

## 5. Exness WebTerminal logout investigation

Unauthenticated fetch of `https://my.exness.ke/webtrading/` redirected to **`https://my.exness.ke/accounts/sign-in?redirect=%2Fwebtrading%2F`**, displaying Exness's sign-in form. This demonstrates an Exness-owned authentication boundary only. It does **not** reproduce the repeated logout of an authenticated owner session.

Repository broker code talks to a local MT5 terminal; it does not implement Exness Personal Area browser cookies, refresh tokens, login redirects or MFA. No repository path was found that clears the Exness site's cookies or calls its logout endpoint. The local app's `aurum_local` cookie cannot be treated as the Exness browser session. A causal claim that the bridge logs out WebTerminal is unsupported.

**Outcome: exact logout cause UNDETERMINED, not repaired/verified.** Browser version/settings/extensions, account security-session actions, network/WS close history, Exness server responses and device-clock offset were not available. No browser profile, session cookie, password, MFA or expiration control was accessed or bypassed.

For owner-side diagnosis without sharing secrets, record the time, browser/version, whether the sign-in redirect is top-level, the failed request's host/path and HTTP status (no query/body/headers), and a WS close code if shown. Check device time synchronization and whether the issue reproduces in a supported clean browser profile without changing protections. Review account security-session actions privately. Do not send a raw HAR or console dump containing tokens/cookies. Exness support is required if its own authenticated session is being revoked; no exact inactivity period is asserted here.

## 6. Supervisor, Sniper and dashboard verification

New read-only workflow projection `src/sniperstate.js` enumerates all requested states: DISCONNECTED, AUTHENTICATING, CONNECTED_DEMO, SCANNING, SETUP_DETECTED, AWAITING_CONFIRMATION, VALIDATING, READY_FOR_MANUAL_REVIEW, EXECUTION_DISABLED, REJECTED, EXPIRED, EMERGENCY_STOP. Every projection has `entryAuthorized:false`, `autoCloseAuthorized:false`, execution disabled; emergency dominates every input. The dashboard displays the workflow/evidence state. Pure transition coverage is not a claim that every provider-backed transition was exercised live.

The broker panel displays broker, masked account, verified mode/currency/server, authentication code, terminal verification status, last account verification and last bridge response separately. It explicitly labels a transport response as **not account authentication**. Broker evidence refresh handles local PAT as well as MT5; failure is shown rather than swallowed. Disconnected/stale evidence no longer appears as authenticated merely because a UI object exists.

Chromium source-bundle tests use the actual app plus a test-only mock socket. Canonical built-dist audit checks navigation/readiness at 1440/768/390/320 px, disabled automatic controls, and zero JS exceptions. These are UI/API-mock checks, not a broker acceptance test. Evidence is under `docs/verification/root-cause/`.

**Intentionally still rejected:** Arm Sniper Execution and automatic monetary closes. They are disabled by policy and missing trusted news/order-specific risk evidence, not repaired by relabelling READY. A fresh authenticated account may recover the account-authentication check without passing those independent conditions.

Legacy local direct-browser Classic authentication is not promoted to backend verification. For backend-verified Classic use the existing environment-token proxy with server-managed secrets. Direct read-only hosted Classic remains independent and does not enable orders. Complete UI unification and live compatibility of every legacy/proxy path have not been established by the mocked local PAT/MT5 tests; this remains an acceptance limitation rather than a fake success.

## 7. Monetary target accounting

- Tested USD presets **2 / 3 / 4 / 5 / 10**, custom **4.25**, commission, swap and fees, target crossing, invalid numbers and unknown costs.
- Formula when verified broker net is absent: **open-position floating profit + signed accrued commission + signed swap + signed fees**. A supplied finite broker `net_profit` remains the broker value; it is not realized P&L. Positive/negative cost conventions are not silently changed.
- Realized history is not added to each open position; position-specific keys/targets remain independent. Backend account binding protects the account, and ticket/contract identifiers remain broker-sourced.
- Non-USD conversion is **not implemented**. No FX rate is invented; comparison/closure eligibility is blocked. Position amounts are shown in the account currency. Estimated future exit slippage/fees are not guaranteed by floating net.
- Existing simulated closure tests use fake acknowledgements and no broker network. Production auto-close remains hard OFF; REAL close attempts are backend-rejected.

## 8. Security, persistence and deployment audit

PAT ciphertext is held only in the local process with a random AES-GCM key; there is no new durable secret database or provider-backed secret-manager integration. Encryption at rest across restarts is not claimed. Browser token persistence and silent replay were removed. No secret is committed, printed or requested in this investigation. Local session/SID values remain sensitive capabilities protected by the existing single-operator local boundary; this is not claimed to be multi-tenant authorization.

No schema or stored record was altered, so no migration/data-backup operation was necessary. Deployment/environment files were inspected without printing private values. No production variable was changed. `npm audit` reports zero known vulnerabilities for the checked lockfile; this is not a penetration-test guarantee. There is no repository lint or TypeScript script/config; syntax checks, build and test suites are reported instead of inventing lint/typecheck success.

## 9. Regression results

**Local Node 22 and Node 24 corrected-fixture full runs each completed: 1135 PASS / 0 FAIL / 1 SKIP of 1136, plus smoke 402 PASS.** Those full runs began before the final compatibility/send-boundary safety follow-ups; the changed paths were separately retested, and the full CI matrix on packaged runtime head `28ff3bbe410e` is SUCCESS (see below). Completed checks:

| Check | Result |
| --- | --- |
| Focused account/supervisor/mock app/security regression | 29 PASS in combined run; dedicated Classic/PAT security 12 PASS; account evidence/workflow/net/no-replay suite 5 PASS |
| Final Node 22 / Node 24 backend + app suites | Each **417 PASS / 0 FAIL / 1 SKIP** of 418, latest send-boundary runtime |
| Final Node 22 / Node 24 smoke | Each **402 PASS**, mocked DEMO, outbound network blocked |
| Python 3.11 bridge + security + package suite | **145 PASS**, refreshed packages |
| Worker runtime | **14 PASS**, provider mocks |
| Production build | PASS; 62 modules; single-file build **bc7525113aefa**, source **a81cafdfe04b** |
| Source Chromium | PASS; actual app, mock broker; authenticated metadata, expiry/disconnect regressions; JS errors **[]** |
| Built-dist responsive Chromium | PASS at 1440 / 768 / 390 / 320, automatic controls locked, errors **[]** |
| JavaScript syntax | **139 PASS**; Python bridge `py_compile` PASS |
| Dependency audit | **0** known vulnerabilities |
| Canonical local/dist/ZIP parity | PASS; 9 local page files, 11 dist files; both ZIPs in sync |
| Worker deployment dry-run | PASS, no upload |
| Actual staging deploy | **BLOCKED / FAILED before upload** — missing Cloudflare authentication |
| Python 3.13 | CI **PASS** on packaged runtime head `28ff3bbe410e`; not installed locally |

### Full final-runtime CI evidence

All **five** checks are SUCCESS for package head **`28ff3bbe410eb66f8b07c69150155053339d4ddf`**, runtime **`a81cafdfe04b`**. [CI run 46652689585](https://github.com/frednjogu4/SHELRICKTECK-ANALYSIS/actions/runs/46652689585); raw check metadata: `docs/verification/root-cause/ci.json`.

| CI check | Result |
| --- | --- |
| Build, test, dry-run — Node 22 | SUCCESS, 4m46s |
| Build, test, dry-run — Node 24 | SUCCESS, 4m40s |
| PC bridge — Python 3.11 | SUCCESS, 17s |
| PC bridge — Python 3.13 | SUCCESS, 10s |
| Workers Builds: cloudflare-staging | SUCCESS, branch preview build only |

The Node jobs run the full `npm run verify` pipeline: production build, smoke, complete Node suites with outbound network blocked, Worker runtime tests, deploy dry-run and committed-dist comparison. A following report/evidence-only commit does not change this tested runtime. The single local skip is the existing Exness risk-reservation API scenario: the protected order gate disallows the prerequisite order, so no reservation is created. It is not treated as a passed order test.

The initial full Node 22 run finished with 1129 PASS / 6 FAIL / 1 SKIP of 1136: five legacy Exness fixtures lacked the new terminal/identity flags, and one VM sizing test sliced across a newly added function boundary. Those fixture/test-extraction errors were repaired; focused reruns passed. An overlapping Node 24 run was stopped before completion to rerun the corrected fixtures. Initial targeted tests also correctly rejected old incomplete account mocks, old REAL-fill expectations, mismatched mock account IDs, missing request IDs and stale ZIPs. Test fixtures were updated to complete backend evidence, DEMO execution or explicit REAL no-send assertions. No production check was loosened to satisfy them. A test teardown needed pending read-only UI work to settle before destroying jsdom; the final regression includes that wait.

## 10. Build, packages, staging and deployment evidence

Local build: **bc7525113aefa**, runtime source **a81cafdfe04b**. `dist/index.html`, single-file JS, `bridge/app.html`, local PWA metadata and both refreshed ZIPs are canonical copies. Installation notes identify this release and override historical live/arming guidance.

- LOCAL ZIP SHA-256: `a0a744923b3b41d9a3a339378cd0cab8c552334c326f5349f4eb26770a7240d9`.
- DEMO ZIP SHA-256: `50534add9d4900beccd62b0a1ce970f08b4c95c2ae3a20b67c5d374574c47b30`.
- Stable staging URL: <https://cloudflare-staging.frednjogu4.workers.dev/>.
- Re-fetched `/build.json`: still **b13714746d9fd / a5ece9d56d8f**, NOT the repaired build.
- `wrangler whoami`: not authenticated. Explicit non-interactive `wrangler deploy --config wrangler.jsonc` failed because `CLOUDFLARE_API_TOKEN` is not available. No temporary account, secret prompt or production target was used.
- `gh secret list --env cloudflare-staging` and repository secret-name listing returned HTTP 403, resource not accessible by integration. This is a permissions limitation, not evidence that GitHub environment secrets do not exist.
- Cloudflare integration check `e84e632f-ba52-4040-837e-c12e7aeb4cf2` reports branch-preview build SUCCESS; its output supplies a dashboard build link, not verification that the stable host was updated.
- Existing manual staging workflow checks out main and requires dispatch from main. Current work is an unmerged PR branch; it was not merged or the deployment policy weakened to force a release.

**Local/staging parity is NOT achieved.** Staging deployment requires the existing approved Cloudflare/GitHub environment connection with permission to deploy this branch's reviewed artifact. Do not send a token in chat. Even after deployment, hosted mode must remain read-only; hosted and local must match frontend/API contracts and honest statuses, not pretend Cloudflare can run Windows MT5.

## 11. Remaining acceptance blockers and exact next evidence

1. **Exness WebTerminal logout:** no authenticated browser/session trace; exact cause still unknown. Needs redacted owner-side HTTP/redirect/WS/time evidence, potentially Exness support.
2. **Owner MT5 installation/path/server/account:** sandbox is Linux with mocked MT5. Start one execution-disabled `bridge\START_MT5_AUTH_TEST.bat` on Windows after preserving local secrets/config/data and inspecting open positions. Compare build/source via direct `/build.json`. Keep only the first redacted startup/diagnostic failure; no permission/security bypass.
3. **Actual PAT/Classic validity and permissions:** no real token or provider call; no live account identity/heartbeat demonstrated. PAT account-list access does not independently prove OTP trade scope. A real read-only/DEMO verification must be performed privately by the owner. Provider expiry versus revocation may share an error response.
4. **Hosted service secrets/logs:** no Render runtime/admin access; cannot verify deployed env names/values/cookie headers/proxy configuration. No production config was overwritten.
5. **Staging:** explicit deployment attempt failed before upload for absent Cloudflare auth; stable host is still old. Needs approved deployment access, then manifest/API/browser verification on that host.
6. **State workflow breadth:** the requested non-executing states and emergency dominance are tested. Trusted server-side news, order-specific margin/risk, live legacy/proxy UI unification, and full provider-backed state transitions remain unverified; READY must not be asserted for missing evidence.
7. **Currency and fee completeness:** no verified non-USD conversion or prediction of all final exit costs. Unknown evidence is blocked, not guessed. No automatic position management is enabled.

PR #78 remains the delivery vehicle. No successful broker connection, successful staging release or end-to-end live trading acceptance is claimed by this report.

## 12. Environment, database and configuration disposition

- `.env.example` documents the repaired session/risk boundary. Existing private `.env`, bridge token, terminal-path and account files were not replaced; no secret values are included in evidence.
- Cloudflare and Render deploy configurations were reviewed statically. The Worker is not a Windows MT5 host; Render runtime credentials/headers/logs were not accessible. No inference about their production configuration is labelled verified.
- Existing Supabase migrations were inspected as source only. No remote database operation, SQL migration, schema change, backup deletion or record overwrite occurred. A future migration requires its own verified backup/approval; it is not necessary for this repair.

## 13. End-to-end evidence boundary

| Stage | Evidence established here | Not established |
| --- | --- | --- |
| Authentication → account identity | Mocked REST/Classic and Python terminal tests reject expiry/revocation, missing identity/mode, account/server mismatch and disconnected cached MT5 identity. | Owner credentials/provider authentication and Windows terminal attachment. |
| Account → signal → eligibility | Actual frontend with mock backend, shared fresh evidence and independent signal/news/risk checks; stale/disconnected account cannot become ready. | Live provider/news/margin/order-risk completeness. |
| Eligibility → manual confirmation | Nonexecuting workflow includes confirmation/review; REAL and automatic execution stay disabled; emergency dominates. | Authorization to trade or permission to alter terminal settings. |
| Confirmation → acknowledgement | Mock-only explicit DEMO contract tests: request correlation, one attempted buy, consumed ticket, rejection without replay. | Any actual broker fill, close, cancellation, retry or order queue. |
| Acknowledgement → positions → monetary target | Mock account-bound positions and verified-cost USD arithmetic; independent realized history; automatic closes OFF. | Live broker reconciliation, non-USD FX and all final exit costs. |

## 14. Release verification and owner-safe next steps

1. Use the commit-pinned LOCAL ZIP from PR #78, not a main-branch updater. Verify its SHA-256 in section 10; extract rather than opening from inside the ZIP. DEMO ZIP does not authorize real orders either.
2. Back up the existing installation; preserve private environment/token/account/data files. Inspect existing positions in the broker terminal. Do not start competing bridges.
3. On the owner Windows PC use the execution-disabled auth-test launcher. Open `http://127.0.0.1:8788/build.json` directly, then `/app`; verify build **bc7525113aefa** and runtime **a81cafdfe04b**. A successful HTTP response or loaded page is transport evidence only.
4. Authenticate explicitly and privately. Compare the dashboard masked ID, server, currency and DEMO/REAL mode against the intended terminal before further diagnostics; do not implicitly switch accounts. No password/PAT/cookie/HAR should be posted to this PR.
5. Staging cannot claim parity until an approved deploy updates its manifest and hosted API/browser checks are repeated. The stable host currently remains on the older build. A branch-preview build check is not this evidence.
6. Keep SNIPER EXECUTION, automatic closes and REAL execution OFF. The next authorized exercise is read-only account/session evidence, not a live order.

## 15. Final disposition and delivery

Delivery is confined to existing PR [#78](https://github.com/frednjogu4/SHELRICKTECK-ANALYSIS/pull/78). Runtime fixes are commits `c14ce56`, `aa65311` and `a81cafd`; follow-up packaging commits preserve the latest runtime build stamp. Supporting evidence/report follow-up may add a documentation-only commit, not a different runtime.

The software defects described above are repaired and tested under explicit mocked/no-network conditions. External broker authentication, Exness browser logout and stable staging release remain **NOT ACCEPTED / UNVERIFIED**, not silently converted to PASS. No production merge or production deploy is requested or performed.

### Commit-pinned downloads (tested package head)

- [LOCAL ZIP](https://github.com/frednjogu4/SHELRICKTECK-ANALYSIS/raw/28ff3bbe410eb66f8b07c69150155053339d4ddf/FREDRICK_AURUM_LOCAL_UPDATE.zip)
- [DEMO ZIP](https://github.com/frednjogu4/SHELRICKTECK-ANALYSIS/raw/28ff3bbe410eb66f8b07c69150155053339d4ddf/FREDRICK_AURUM_DEMO_UPDATE.zip)

If the download does not open inline, use the GitHub file page at the same pinned commit and select **Download raw file**. Preserve private configuration; these are verification packages, not permission to execute broker actions.
