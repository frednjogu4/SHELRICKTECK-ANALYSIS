# Application recovery — verified findings and remaining blockers

**Assessment date:** 2026-11-23 (user-local date)  
**Decision: NOT DEPLOYMENT READY / recovery is not complete.**  
**Scope delivered:** isolated architecture/runtime audit, one narrow diagnostic repair, regression tests, and reproducible evidence. No deployment or native broker activation.

## 1. Executive findings

- A clean, explicit dev-dependency installation succeeds. Main/V2 and the separate non-trading shell build successfully on Node **22.22.3**. No package/lock changes, global Vite installation, or movement of build tools to runtime dependencies was needed.
- The final server/application/V2 test run is **982 passed, 0 failed, 1 skipped**. This includes the new diagnostics tests and the existing shell authentication, permissions, persistence, readiness and isolation tests. It does **not** mean the whole repository is green.
- The broad UI/release checks remain red: smoke **393 passed / 9 failed**; Python **259 passed / 1 failed / 2 skipped**. Platform tests include confirmed contract mismatches and incomplete hosted-market coverage. See the separate results below; overlapping runs must not be added together.
- Fixed an evidenced startup-observability defect: the shell previously discarded actionable failure causes. It now logs **allowlisted reason codes and missing environment variable names only**, never native provider messages, connection URLs, SQL, credentials or stack traces.
- Both existing installer archives are stale against current source. They were inspected but **not overwritten or republished**.
- The owner's Windows application, actual managed database/auth configuration, deployed Render revision/logs and live Cloudflare deployment were not accessible for certification. Direct Render HTTP access failed from this restricted sandbox; that is not evidence that Render itself is down.
- **All real and demo broker transactions and automated Sniper remain disabled.** Cloudflare source remains read-only. No emergency STOP was reset; no production record, schema, credential, terminal configuration or deployment setting was changed.

## 2. Architecture and startup audit

| Boundary | Observed implementation | Recovery implication |
|---|---|---|
| Main browser application | `index.html`, `src/main.js`, Vite single-file build and postbuild delivery | Build success is separate from owner Windows installation freshness and runtime/provider access. |
| Local analysis API | `server/server.js`, `server/app.js`, local token/session/origin middleware | Same-origin bootstrap or installation-token authentication is required. Local single-operator identity is not hosted multi-user auth. |
| Owner local bridge | `bridge/mt5_bridge.py`, local HTTP `/app`/API proxy and WebSocket boundaries | Owner `127.0.0.1:8788` is on the owner's PC, not this sandbox. Bridge/native terminal acceptance cannot be inferred from fixtures. |
| Standard hosted entry | `scripts/start.mjs` chooses the read-only hybrid startup on Render | `npm start` and `npm run start:shell` are different architectures. Do not change hosted commands without reviewing the intended artifact. |
| Isolated non-trading shell | `server/shell/*`, `src/shell/*`, isolated `artifacts/nontrading` | Strict route/assets allowlist, managed PostgreSQL, opaque encrypted sessions, provider identity verification and restricted database role. No broker routes or WebSockets. |
| Shell build/start | `build:shell` and `start:shell` **both exist** | Build tested successfully; bundled server missing-config startup and graceful failure paths tested. |
| Cloudflare | Read-only Worker plus staging validation | Configuration and workerd behavior tested offline; no account publication or live staging change. |
| V2 | Separate source/build/test boundary | Passing V2 tests do not certify main UI, owner terminal or hosted auth. |

### Vite and Render

The prior isolated omission investigation reproduced missing Vite when build-time devDependencies were omitted. The current clean `npm ci --include=dev --no-fund` and builds pass. This establishes a working local installation/build path, **not the exact cause of the current Render service's failure**. Actual Render install flags, environment, service logs and deployed commit remain unverified. See `docs/RENDER_VITE_FAILURE_RECHECK.md` for the earlier omission evidence.

The existing reviewed **proposal only** remains:

```text
Node:   22.22.3
Build:  npm ci --include=dev --no-fund && npm run build:shell
Start:  npm run start:shell
Health: /healthz
```

`render.shell.yaml` remains a review template, not an applied deployment. Do not substitute it blindly for the existing hybrid service or relabel production as staging. There was no Render command/configuration edit during this recovery.

## 3. Problems and root causes

### A. Shell startup and DB diagnostics — repaired and tested

**Before:** `entry.js` logged one generic startup rejection; `server.js` replaced database/listener/asset errors with `APP_STARTUP_UNAVAILABLE`; `check-shell-db.mjs` suppressed all distinctions. Operators could not distinguish missing configuration, rejected DB authentication, absent schema, insufficient permissions, connection/TLS failures or occupied port from those messages.

**Repair:** `server/shell/diagnostics.js` classifies only known static application codes and selected native error codes. Missing environment output contains names, not values. Unknown exceptions remain generic. `server.js` cleans up then preserves only the sanitized reason. Entry and DB checker emit structured JSON to the server console. Browser API error behavior and security gates are unchanged.

Examples of safe codes: `APP_DATABASE_AUTH_REJECTED`, `APP_DATABASE_SCHEMA_MISSING`, `APP_DATABASE_ACCESS_DENIED`, `APP_DATABASE_UNREACHABLE`, `APP_DATABASE_TLS_REJECTED`, `APP_PORT_IN_USE`. These classify failures; they do not repair credentials or provision schema.

**Evidence:** 15 new regression tests pass. They include provider-secret sentinels, arbitrary/unknown errors, missing-variable names, executable DB-check rejection without config, startup listener/pool cleanup and successful rebinding after failure. Full final core suite passes. Successful managed-DB connectivity was **not** tested.

### B. Installer/source release drift — confirmed, unresolved

`tests/test_release_packages.py` fails because both root installer ZIPs have stale `package.json` and omit shell/offline implementation files. The failure enumerates members, including `scripts/build-shell.mjs`, `scripts/check-shell-db.mjs`, `server/shell/*`, `src/shell/*` and the earlier offline modules/test. The new diagnostic module is also absent from the unchanged archives.

**Cause:** checked-in archive contents have not been refreshed alongside source. Build/test success from source is not installer acceptance. The Python wrapper in `tests/platform/pc-bridge-attach.test.mjs` repeats the same failure; that wrapper does not establish a second independent bridge defect.

**Required next work:** review the packaging scope and `scripts/refresh_local_update_packages.py`, prepare a new candidate package in isolation, verify all required inputs and private-data exclusion, extract/rebuild/test it, then approve replacement/distribution. Do not run a blind refresh against owner installations. The existing ZIPs remain byte-for-byte unchanged.

### C. UI test contracts disagree with current policy/evidence/branding — confirmed; do not unlock execution

- `tests/smoke.mjs` signal fixture supplies timestamps and prices but no `data_source`/`source` for its scan reading. `src/signallease.js` requires source-matched, current, directional intraday evidence. Therefore the two level-autofill expectations receive cleared fields rather than accepted analytical references. Weakening that requirement would be the wrong repair.
- `tests/platform/notification-sniper-signals.test.mjs` creates readings without a provider generation time. `src/notificationsignals.js` deliberately returns no expiry and WAIT status without generation evidence. Three candidate/expiry expectations fail. Passing a render-clock argument is not provider freshness.
- `tests/platform/restored-demo-adapter.test.mjs` unconditionally installs a listener on absent `#sniperDemoAcknowledgeRestart` before its assertions run. Its three failures are fixture/DOM contract failures, not proof of a live authenticated broker failure. Do not restore transaction controls to satisfy the fixture.
- `tests/platform/branding.test.mjs`, the hosted-market source-label assertion and `shelricktech-master-upgrade.test.mjs` expect older `Shelricktech` / `SHELRICKTECH` text rather than current `SHELRICKTECK`. All seven failures in the slower four-file platform recheck were branding assertions. The original source artwork exists and its missing-copy harness issue was corrected.
- Smoke additionally expects an enabled one-click badge and several previous disclosure/early-exit strings (resale unlock, index CFD, close confirmation). Current release policy intentionally blocks execution. Each presentation assertion still needs contract-level review; **not all of these differences have been proven to be harmless test drift**.

**Files needing follow-up review/correction:** the above tests and their fixtures, together with `src/main.js`, `src/releasepolicy.js`, `index.html` and relevant presentation modules only where a genuine read-only presentation defect is reproduced. Current execution gates, generation/source validation and STOP behavior must not be weakened. No legacy test was deleted, skipped or changed to manufacture a pass in this recovery.

### D. Hosted-market ticket waits / full-suite non-completion — unresolved

The original full Node run exceeded its 420-second budget while hosted-market ticket tests awaited live-level or WAIT text. Tests navigate the trade view and assume ticket behavior while current policy blocks trade controls/navigation and validates source/time/direction. These are plausible interacting causes, **not yet a complete diagnosis of every wait**. The bounded platform pass still did not finish that file. Its expected status string also contains the older brand.

No claim is made that the complete platform suite, `npm test`, `npm run verify`, native terminal behavior or release acceptance passes.

### E. Actual environment/service state — blocked, not guessed

- Shell configuration statically requires production mode, assigned port, valid public origin/auth project/public key, strong distinct session keys and a TLS PostgreSQL URL; production requires explicit non-trading review approval. Validation still fails closed. Actual owner/deployed values were not inspected or changed.
- Shell database readiness checks require schema v1, expected tables, restricted runtime role, RLS/privileges and no privileged fallback. Managed PostgreSQL TLS/login/schema readiness and provider Auth/session round-trips remain unverified.
- Render dashboard/log/config access is not available through the connector in this session. A direct read-only HEAD `/healthz` failed at TLS connection from the sandbox (exit 35); outbound access is restricted. No service-health verdict follows from that failure.
- No actual Cloudflare account, production DB or owner Windows process was contacted or modified. Connected apps were not used to infer a project or database identity.

## 4. Changes made in this recovery

| File | Change |
|---|---|
| `server/shell/diagnostics.js` (new) | Allowlisted safe error classification and missing-environment-name reporting. |
| `server/shell/entry.js` | Structured sanitized startup logging. |
| `server/shell/server.js` | Preserve safe startup reason after cleanup rather than discarding it. |
| `scripts/check-shell-db.mjs` | Structured sanitized check failure; still no migration/fallback. |
| `tests/shell-diagnostics.test.mjs` (new) | 15 regression tests; automatically discovered by existing app test runner. |
| `docs/verification/complete-recovery/*` | Isolated check harnesses, logs, browser evidence, backup/preservation inventories. |
| This report | Findings, evidence limits, outstanding work and release decision. |

Only **three pre-existing inventoried source files** changed during recovery. No dependency, lockfile, release policy, frontend source, migration, deployment template/workflow or original installer archive was changed. Existing dirty-branch work from before recovery is not attributed to this patch.

## 5. Verification results

All install/build and broad test runs used a source-only disposable copy without owner env, credentials, runtime stores or `.git`. Node tests had the repository's outbound-network guard. Python broker tests use fakes; no native order was placed.

| Check | Result | Evidence in `docs/verification/complete-recovery/` |
|---|---|---|
| Clean explicit include-dev installation | PASS | `baseline-install.txt` |
| Main + V2 build | PASS | `corrected-baseline-build-all.txt` |
| Isolated shell build | PASS | `corrected-baseline-build-shell.txt`; shell suite rebuilds final changed source |
| Dependency advisories | PASS: npm audit, 0 advisories reported | `npm-audit.json` (registry snapshot, not an absolute security guarantee) |
| Final server/app/V2 | **983 total: 982 pass, 0 fail, 1 skip** | `postfix-core-groups.txt` |
| Final focused shell + diagnostics | **35 pass, 0 fail** (included in final core, not additional) | `postfix-shell.txt` |
| New diagnostics separately | **15 pass, 0 fail** (overlaps above) | `diagnostics-node22.txt` |
| Shell HTTP/DB/auth/permission fixtures | PASS within shell/core suites | PGlite + fake identity; readiness 200/503, session revocation/expiry, CSRF/origin, roles/RLS, settings/profile persistence, restricted routes, restart and shutdown |
| Chromium built-shell UI | PASS, 7 assertions; zero uncaught JS errors and zero external requests | `browser-result.json`, `browser-check.txt`, `shell-browser.png` |
| Main UI smoke | **393 pass / 9 fail** | `isolated-smoke.txt` |
| Python | **262 total: 259 pass, 1 fail, 2 skip** | `corrected-baseline-python.txt` |
| Bounded platform (20s per-file budget) | **959 counted: 943 pass, 11 fail, 5 cancelled** | `bounded-platform.txt`; timeout/cancellation makes this incomplete |
| Four slow platform files rechecked, 90s budget | **78 total: 71 pass, 7 fail, 0 cancelled** | `platform-slow-recheck.txt`; all seven failures are branding contracts; overlaps bounded run |
| Original full Node attempt | TIMEOUT after 420s | `corrected-baseline-full-node.txt`; not a success |
| Staging target/config guard | PASS | `corrected-baseline-staging-config.txt` |
| workerd Worker tests | **14 pass, 0 fail** | `corrected-baseline-worker.txt` |
| Owner Windows `8788/app` | NOT VERIFIED | Different machine; no owner integration performed |
| Managed DB/Auth and live Render/Cloudflare | NOT VERIFIED | `render-network.txt`; no credentials/schema or deployment changes |

The Chromium check served the final built shell using an intentionally unauthenticated local fixture. It verified assets, hidden workspace, rejected login, password clearing and missing broker POST route. It does not certify successful production sign-in or managed database availability. The normal shell deliberately sets `frame-ancestors 'none'`/`X-Frame-Options: DENY`; no embedded live preview was left running or security header weakened for a screenshot.

### Harness corrections and transparency

The initial isolated export omitted root `index.html`, then Supabase SQL used by static tests and source branding artwork. Those existing files were copied **unchanged** and the hash inventory updated; initial failures were retained, not attributed to application source. No Supabase SQL ran on a managed DB. Use the corrected/latest logs identified above, not initial missing-file cascades.

The initial runner timeout left Node descendants. Only the three verified recovery-owned sandbox processes were terminated. Later bounded runners use their own process groups and terminate those groups on timeout. No unrelated running owner/service process was stopped. Per-file budget failures remain explicitly incomplete even when other assertions pass.

## 6. Preservation and rollback

- Branch and HEAD remain unchanged; no switch, reset, stage, commit, push, merge, schema operation or deployment.
- `before.json` inventories **1,295** original source/fixture/archive files and **4** protected owner-store/sidecar files. Final preservation evidence verifies all originals exist, exactly the three listed original sources differ, and all four protected hashes are unchanged.
- `downloads/complete-recovery-source-before.tar` is a restricted **source-only** pre-edit backup; an isolated restore/hash check passed for its five planned source paths. It is **not** a database or full owner-system backup. Two planned files in that backup were ultimately not edited.
- To roll back this diagnostic change after review, restore only the three edited original paths from that backup and remove only the two new source/test files if their hashes still match this recovery. Do not overwrite subsequent edits or use a whole-branch reset. Audit evidence and pre-existing work should remain.
- Production backup/restore was neither authorized nor claimed. Runtime databases were hash-checked, not opened or migrated.

## 7. Release decision and next acceptance gates

**Do not deploy, distribute the old installers as current, enable DEMO/REAL execution, or automate Sniper.** The narrow diagnostic change is locally verified, but the application as a whole has unresolved release gates.

1. Review/update stale UI test contracts while preserving negative tests for stale/unknown/mismatched signals and every read-only execution boundary. Finish hosted-ticket diagnosis; rerun full smoke/platform/verify successfully.
2. Review packaging inputs, create isolated candidate installers, scan for private data, verify source parity and extraction/rebuild tests, then obtain distribution approval. Preserve original archives until replacement is approved.
3. Obtain read-only Render service logs, installed build/start commands, dependency omission configuration and deployed SHA through authorized service access. Compare them with the approved intended architecture; do not assume local success equals deployed success.
4. In an explicitly approved staging environment, confirm safe env variable presence, managed PostgreSQL TLS/restricted-role/schema readiness and actual Auth/session flows. A reviewed production backup and restore plan must precede any managed schema work. No arbitrary project selection from connected apps.
5. Verify the owner's Windows installation/build identity, startup/API token and read-only browser diagnostics on that machine without opening transaction paths. Confirm Cloudflare live read-only status separately from offline Worker tests.
6. Review the complete existing dirty branch before publication. This session's verification is not permission to push unrelated work or to deploy.

Until these gates pass, the defensible status is **local diagnostic repair verified; complete application recovery and deployment remain blocked**.
