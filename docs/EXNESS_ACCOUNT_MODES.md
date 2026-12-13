# Exness account-mode configuration — read-only source implementation

> **Status on `main` (owner decisions, batch 1–2):** the read-only Exness session consent described here is shipped. Two parts are **not**: Deriv connectivity was **kept enabled** (`BROKER_SCOPE.derivConnectivity: true`, Deriv login/PAT/status work as before), and `bridge/demoautoentry.py` / `src/exnessdemoauto.js` were **not committed** (the `sniper_auto_*` commands are absent from the bridge). Financial transactions remain disabled (`ANALYSIS_ONLY`).

## Current outcome

**EXNESS only. REAL and DEMO are read-only. ALL financial transactions and Deriv connectivity are DISABLED.** This supersedes the earlier DEMO-auto authorization and its historical report/tests. No automatic-entry exception remains available through the native registry or private DEMO coordinator.

Implemented and tested in the current working branch, without push, merge, deployment, database operations, Windows installation, terminal setting changes, or broker access. **This is not a deployment-ready or installed-PC certification.**

### Version / connection evidence

| Item | Evidence |
|---|---|
| Owner PC at `http://127.0.0.1:8788/app` | **Installed version UNVERIFIED** — the owner's Windows PC is not this sandbox |
| Actual Exness account/terminal connection | **UNVERIFIED** — only explicit mock fixtures were used |
| Native source marker | `22-exness-readonly` (not proof of installation) |
| Package source version | `1.0.0` (not proof of installation) |
| Isolated main build revision | `b54afe24a5039`; main and V2 builds passed |
| Current branch / HEAD | `arena/a3c9e72d-shelrickteck-analysis` / `91ce012e921c64ad4a025771f1ccc9c0058cf017`; unchanged |
| Existing repository built pages and installer ZIPs | Preserved; **not updated to contain this feature**. Do not distribute them as this update |

## Verification and session behavior

- Startup has no authenticated account authority. Each login form has its own REAL/DEMO selection and unchecked **read-only session consent**. Neither saved preferences nor a previously connected account grant consent.
- Native authentication verifies the requested account number, exact server, Exness company, terminal connectivity, and MT5 account mode. REAL/DEMO is determined by MT5's account-mode enum, **not** the server's name, account number prefix, frontend label, permission flags, or cached connection state. Unknown/contest/boolean modes are rejected.
- Session identity fingerprints include account login, normalized server, company, currency and mode. Currency must be an uppercase three-letter value. Investor/read-only permission flags are compatible with verification but never confer trading authority.
- A successful authenticated login grants an **in-memory, transport-bound 900-second absolute lease** with contract `exness-readonly-session-v1` and consent `EXNESS_READ_ONLY_SESSION`. Account reads do not renew the lease. The registry is bounded to 512 active sessions and stores no passwords.
- Authenticated reads check terminal/account identity before and after the operation. A detected identity, server, company, currency or mode change, disconnection, failed reauthentication or expiry revokes the relevant session. A denied or changed session cannot silently resume.
- The existing process-lifetime login/server binding is retained: a different account or server is rejected until an owner-controlled bridge restart followed by fresh authentication and consent. The UI never performs that restart or switches the terminal silently.
- WebSocket closure revokes native consent. HTTP uses a cryptographically random 192-bit client session ID; explicit disconnect sends best-effort native revocation and destroys the browser ID. Abrupt HTTP browser loss cannot be observed immediately by an HTTP server: the unretained ID and the absolute expiry bound the residual lease, and the backend still rechecks identity/connectivity on every read. A fresh browser connection authenticates and consents again; it never reuses the old ID.
- Browser snapshots require the current contract, verified identity, connected terminal, matching mode/enum/currency, consent and session metadata. Snapshots older than **45 seconds**, expired leases or changed account/session identity are rejected. Account refresh is normally every 15 seconds while visible; the status panel re-evaluates once per second. This is bounded freshness, **not instantaneous monitoring or independent broker attestation**.
- Both forms use their own submitted mode/consent. Mode changes disconnect rather than switching an authenticated session. Passwords and consent controls clear after attempted connection; disconnect clears current account authority.

### Visible account status

A persistent prominent panel displays **EXNESS**, backend-verified **REAL / DEMO** (otherwise UNVERIFIED), masked account ID, exact server, currency, verification/connection state, consent expiry, last successful verification, **Deriv DISABLED**, and **financial transactions DISABLED**. Stale or disconnected snapshots lose verified presentation. DOM status values use `textContent`.

### Backend restrictions and credential handling

- Code-owned `ACCOUNT_MODE_ONLY` and the frozen broker scope cannot be enabled by a request, saved setting, query or environment toggle.
- All native financial registry commands are denied before execution, including previews/arming, manual and pending order paths, closures/modification coordination, and the formerly separate `sniper_auto_arm` / `sniper_auto_cycle` paths. The private DEMO execution scope is independently closed and the DEMO coordinator denies arm/cycle directly. Emergency stop/disarm controls remain available; no STOP reset was performed.
- General native and Node release policies remain unchanged and closed. No order, closure, deposit, withdrawal or transfer was performed or enabled.
- Deriv public/account socket and REST boundaries are closed in browser, Node, V2 and Worker code. Node/Worker Deriv namespaces return disabled errors; socket relay upgrades are refused. Deriv UI and the obsolete DEMO-auto card are disabled/hidden. Saved Deriv data is preserved but cannot restore a connection.
- Passwords are submitted only during explicit authentication to the allowed local/private bridge. They are not added to source, persisted browser settings, reports or logs. Native free-text error descriptions and connector exceptions are suppressed because they can repeat unknown tokens. Safe codes, authentication steps and static guidance remain. Existing installation-token/origin gates remain in place; token comparison is constant-time.
- The trust boundary is the owner-controlled local bridge and MT5 terminal. These checks do not defend against a compromised PC or maliciously patched native connector. No claim of live Exness authentication is made from mocks.

## Test evidence

Evidence directory: [`verification/exness-account-modes/`](verification/exness-account-modes/).

| Check | Result / evidence |
|---|---|
| New mocked native registry and HTTP checks | **15 passed** — `python-targeted.txt` |
| New JavaScript, DOM, browser transport and Deriv-boundary checks | **24 passed** — `node-targeted.txt` |
| Existing native authentication/read-only/risk/DEMO-pipeline regression subset | **104 passed** — `python-regression.txt` |
| Existing Node shell / MT5 execution-model / risk subset | **25 passed** — `node-regression.txt` |
| Main and V2 independent builds | **PASS** — `build.txt`; generated files stayed in isolated copy |
| Worker bundle and asset validation, deploy **dry-run only** | **PASS** — `worker-bundle.txt`; nothing deployed |
| Real Chromium against built main app, mocked MT5 | **PASS** for REAL and DEMO — `browser.json`, `browser.txt`, `browser-check.mjs`, `real-mock-verified.png`, `demo-mock-verified.png` |
| Full Python discovery | **NOT GREEN** — 294 tests, **72 reported failure events, 1 error, 2 skipped** — `python-full.txt` |
| Diff/syntax and preservation | `git diff --check` and selected JS syntax checks passed; `preservation.json` records unchanged owner stores, history/branch/index, original archives and general release policies |

Native tests cover backend-derived REAL and DEMO with misleading server naming, mismatch/spoof rejection, missing consent, bad enum/constants/currency/broker/server/identity, investor permissions, absolute expiry, disconnect, wrong session, failed reauthentication, error/log redaction, all financial registry paths, closed private DEMO scope, and HTTP revocation.

JavaScript tests additionally cover stale/future/expired snapshots, contradictory enums, changed session references, DOM controls, no login replay after HTTP identity drift or WebSocket closure, disabled DEMO auto-entry, and **zero Deriv sockets/REST attempts at the tested browser/server/V2 boundaries**. The Chromium fixture exercises the real login form and disconnect handler: each mode required one login, cleared password and consent, displayed the correct verified mode and then UNVERIFIED after disconnect, with **zero uncaught page errors, zero Deriv sockets, zero financial commands and zero external network requests**. These are mock results, not proof of owner-PC operation.

### Full-suite failures and remaining work

The full suite was run and its nonzero result is retained, not hidden:

- Legacy DEMO-auto tests still expect authorization, leases and execution that the latest scope explicitly prohibits; one legacy test also expects the former response shape (`ok`) instead of a financial-disabled error.
- Legacy registry tests expect earlier rejection precedence/codes rather than `FINANCIAL_TRANSACTIONS_DISABLED`.
- Older attach/message tests assert previous credential/enum assumptions and raw or detailed provider-message wording. The new static/redacted responses do not satisfy those assertions. These require review and migration without restoring secret-bearing errors; the broad suite is not certified as passing.
- Original installer parity tests still fail because ZIPs are stale/missing newer source and built-page changes. Existing installers were deliberately not regenerated.
- Earlier unrelated recovery, smoke, branding and platform/release blockers remain unresolved. A complete fresh Node/platform/workerd regression run was **not** performed for this change. Passing a Worker dry-run is not a runtime/deployment certificate.
- Actual Windows MT5 package availability, exact Exness server/account evidence, native socket lifecycle on that PC, password-manager behavior and installed frontend/bridge versions still need owner-side read-only verification. No real credentials should be shared in chat.

**Do not install or publish a mismatched page/native bridge or treat old ZIPs as this release.** A separate reviewed packaging/install step and a read-only owner-PC acceptance check are still required. This work does not authorize trading, terminal permission changes, STOP resets, push, deployment or production DB changes.

## Changed files for this task

Existing files modified (not the branch's unrelated earlier dirty work):

- `bridge/mt5_bridge.py`, `bridge/demoautoentry.py` — native session enforcement, masked identity, authentication redaction, transaction/private-scope hard blocks and transport revocation.
- `src/bridge.js`, `src/main.js`, `index.html` — explicit per-form consent/mode, verified snapshots, restricted lifecycle/status UI, password clearing and disabled legacy broker/execution controls.
- `src/exnessdemoauto.js` — prior automatic-entry control cannot arm or cycle.
- `src/derivws.js`, `src/derivhistory.js`, `src/derivproxy.js`, `src/marketdata.js`, `src/patterns.js` — browser Deriv network guards.
- `server/app.js`, `server/derivproxy.js`, `server/lib/derivfeed.js`, `server/lib/derivconn.js`, `server/lib/derivpat.js`, `server/v2/data.js` — disabled API/relay/native network boundaries.
- `cloudflare/worker.js` — Deriv boundary and namespace restrictions, including injected request adapters.
- `docs/EXNESS_DEMO_AUTO_ENTRY.md` — explicit superseded/historical warning; historical body/evidence preserved.

New source/tests:

- `bridge/accountsession.py`
- `server/lib/brokerscope.js`
- `src/exnessaccount.js`
- `tests/test_exness_account_modes.py`
- `tests/exness-account-modes.test.mjs`

New report/evidence: this document and `docs/verification/exness-account-modes/`. A source-only pre-edit backup is retained at `downloads/exness-account-modes-before.tar` with private file permissions. `preservation.json` contains per-file hashes and the original-file comparison. No production store, old installer, lockfile, dependency declaration, generated repository page, Git index or Git history was changed by this task.

## Reproduce targeted checks safely

Use an isolated source copy with Node 22 and Python 3, install project development dependencies there, and do not attach a live MT5 terminal:

```sh
python3 -m unittest discover -s tests -p 'test_exness_account_modes.py' -v
node --import ./scripts/test-network-guard.mjs --test tests/exness-account-modes.test.mjs
PYTHONPATH=tests python3 -m unittest test_mt5_auth_service test_mt5_bridge_readonly test_mt5_risklimits test_demo_sniper_pipeline
npm run build:all
WRANGLER_SEND_METRICS=false node node_modules/wrangler/bin/wrangler.js deploy --dry-run --config wrangler.jsonc
```

`npm run build:all` refreshes generated pages in its working copy, so it was not run in the owner's original workspace. The Chromium script accepts `TEST_WORKTREE`, `TEST_EVIDENCE`, `PUPPETEER_MODULE` and `CHROMIUM_MODULE` paths; it creates only a temporary local fixture server and closes it before exiting. Browser packages were test-harness dependencies, not added to the application.
