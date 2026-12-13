# Urgent Render Vite failure — fresh verification report

**Disposition: local build checks PASS; production deployment NOT READY / NOT VERIFIED.**

Target: existing Render service `srv-dcctfdui0phs7389fat0`, repository `frednjogu4/SHELRICKTECK-ANALYSIS`, intended deployment branch `main`. This recheck made no runtime-source/configuration changes, commits, pushes, merges, service changes or deployments. All work stays on `arena/a3c9e72d-shelrickteck-analysis`, HEAD `91ce012e921c64ad4a025771f1ccc9c0058cf017`.

## 1. Root cause: what is established, and what is not

The supplied Render error establishes that the legacy `build` script cannot find Vite's executable in its build environment. Both local and freshly inspected published-main manifests correctly declare Vite in **devDependencies**, as `^7.0.0`. The local lock resolves Vite 7.3.8 with its development flag set. This is **not a missing Vite declaration**.

A fresh production-environment installation with development dependencies omitted reproduced the exact error:

```text
> vite build && node scripts/postbuild.mjs
sh: 1: vite: not found
```

Exit code: **127**. In the same omission copy, the separate shell build fails with `ERR_MODULE_NOT_FOUND` for **esbuild**, because it too is a development build dependency. Merely changing the script name would not fix omitted build tools.

With explicit `npm ci --include=dev --no-fund`, Vite and esbuild resolve and the shell builds. This demonstrates a sufficient cause and the correction for dependency omission. **The exact remote setting responsible for Vite being unavailable remains unproven**: authenticated Render tools are unsupported, and a build screenshot cannot distinguish production defaults, `NPM_CONFIG_OMIT`, a production/only npm flag, disabled executable links, wrong install root, or another deployment setting. Local inspection found no omission override, and executable links are enabled. No global installation or dependency-category workaround was used.

The supplied log reports Node 26.15.0. There is no evidence that Node 26 itself caused `vite: not found`; a version pin addresses reproducibility, not the missing executable directly.

A fresh read-only GitHub check confirms `main` at **`b87ad655630206e192936b67fe8c07ca5d5e4cc9`** still has **no shell scripts**, no shell review template and no Node pin file. Its PostgreSQL runtime dependency is also absent. Main's `render.yaml` declares `npm ci --no-fund && npm run build`, while the supplied active build log reports `npm install && npm run build`. Therefore the log and repository declaration differ; the dashboard's actual configuration/source of that difference cannot be verified here.

## 2. Files changed

**This recheck:** only this report and new evidence files under `docs/verification/render-build-investigation-recheck/`. No further package, lock, shell, legacy frontend, workflow or Render-template edits were needed.

**Previously prepared, still local and unpublished:**
- `.node-version`: pins **22.22.3**.
- `render.shell.yaml`: unapplied review template aligned to **22.22.3**, with the proposed shell build/start/health settings already present.
- The isolated implementation, package scripts, dependency changes, matching lock and tests described in `docs/RENDER_BUILD_FAILURE_INVESTIGATION.md` and `docs/NONTRADING_SHELL_PATCH_REVIEW.md`.

**Files a later main-compatible publication candidate must reconcile together:**
- `package.json`: existing local shell scripts, minimal `pg` runtime and verification dependencies; preserve Vite/esbuild as development build tools.
- `package-lock.json`: matching lock for that deliberately selected manifest, not a blind copy of unrelated dirty changes.
- `scripts/build-shell.mjs`, `scripts/check-shell-db.mjs`, `server/shell/**`, `src/shell/**`, the shell test/fixture and reused `server/lib/listenaddress.js`.
- `.node-version`, review-only `render.shell.yaml`, and generated-output `.gitignore` rules.

A shell-only patch was previously extracted against a dirty local baseline; it is **not** a standalone clean-main release patch. Six earlier unpushed commits and unrelated working-tree changes remain preserved. A normal branch push would include those earlier commits and must not be done blindly.

## 3. Dependencies and script verification

- Local root package name, version, dependencies, devDependencies and engines all match the lockfile root.
- GitHub main's own package and lock declarations also agree; they describe the older application, not the unpublished shell.
- A fresh locked installation completed with **engine-strict enabled**. Original and clean-copy package/lock hashes match after installation.
- No local repository/user/global `.npmrc` exists. Effective local omit/include are empty, production/only unset, bin-links enabled, ignore-scripts disabled. Relevant local omission environment settings are unset. Render's actual settings are inaccessible.
- **Local scripts exist and were executed:**
  - `build:shell`: `node scripts/build-shell.mjs`
  - `start:shell`: `node artifacts/nontrading/server.cjs`
  - `test:shell`: builds the shell and runs its actual test file under the network guard.
  - `shell:db:check`: executes the read-only shell readiness checker.
- **Published-main script check:** `build:shell`, `start:shell`, `test:shell`, `shell:db:check` are all **missing**. No successful build is claimed on published main.
- Vite belongs to the existing legacy build path. The independent shell actually uses **esbuild**, not Vite. Both are correctly kept in development dependencies.
- No required dependency is missing after explicit dev inclusion. `npm ls --all` exits 0, but still lists optional absent zod/pg-native/bufferutil/utf-8-validate and extraneous tooling packages @emnapi/runtime/@img/sharp-wasm32/tslib. These are disclosed, not silently installed/pruned. The earlier detailed investigation lists each note; they are not in the active shell graph except the ordinary pg package using its JS implementation.

## 4. Fresh clean-install, build, startup, health and security evidence

Created two new disposable source copies outside repository ancestors, with no inherited `node_modules`, original env files, owner records or `.git`. **457 source/static files** were checked against the reviewed source hashes. A separate empty user/global npm config, isolated HOME/cache, production environment and Node **22.22.3** / npm **10.9.8** were used. This is a clean dependency install of a **working-tree source export**, not a clean Git checkout of HEAD/main or a published immutable candidate.

Actual output:

```text
npm ci --include=dev --no-fund
added 198 packages, and audited 199 packages
found 0 vulnerabilities

./node_modules/.bin/vite --version
vite/7.3.8 linux-x64 node-v22.22.3

npm run build:shell
NONTRADING_BUILD_OK sa94fc595dbb534c3; 227 audited inputs;
isolated output artifacts/nontrading; no credentials included.

npm run test:shell
# tests 20
# pass 20
# fail 0
# skipped 0
```

Nonfatal install warning: deprecated `whatwg-encoding@3.1.1`. No dependency upgrade or global installation was introduced. The broader legacy production build passed in the prior controlled investigation; this recheck focuses on the requested shell and only invokes the legacy build in the omission copy to reproduce its failure.

| Validation | Fresh result / limitation |
| --- | --- |
| Assigned-port public startup | PASS on the actual **source server**: binds `0.0.0.0` using its assigned test port, despite a synthetic loopback HOST setting. |
| Local health | **HTTP 200** at `/healthz`, with a true health boolean after restricted-schema readiness. |
| UI assets | `/`, `/app.js`, `/style.css` each **200**. |
| Unauthenticated session | `/api/app/session` **401**. |
| Financial/broker paths | `/api/signals/scan`, `/api/deriv/buy`, `/api/mt5`, `/api/v2/market` each **404**. |
| Non-public files | `/server.cjs` and `/.env` **404**. |
| Bundle boundary | **227 inputs / 79 packages**; application modules restricted to shell source plus `listenaddress.js`. No ws, AI SDK, broker worker, legacy market frontend or financial route module in that graph. |
| Session/security/env tests | **20/20 pass** includes CSRF/origin restrictions, encrypted sessions, expiry/revocation, authorization/RLS, profile/settings persistence, UI escaping and missing/unsafe configuration rejection. |
| PostgreSQL-compatible behavior | PASS with disposable **PGlite**, including restricted role/schema checks; **not** proof of network PostgreSQL connectivity/TLS/authentication or production grants. |
| Real DB/Auth configuration | Relevant runtime configuration absent in this sandbox. **NOT VALIDATED** against an actual approved target. No credential values were printed, requested in chat or invented as deployment settings. |
| Missing configuration behavior | `shell:db:check` and bundled `start:shell` both exit **1** with redacted errors. This is expected fail-closed behavior, not a successful live startup. |
| Bundled successful live startup | **NOT VERIFIED** with real PostgreSQL/Auth. Healthy startup was tested through the real source server with injected disposable PGlite. |
| Actual Render health/deployment | **NOT VERIFIED / NOT DEPLOYED**. |

All schema/role test operations occurred only inside disposable PGlite fixtures. No production/owner database was contacted or migrated. The test network guard blocks external provider/broker connections. The full repository install contains historical SDK/WebSocket dependencies; their presence is not hidden, but they are excluded from the isolated shell artifact and no related routes/proxy/worker are mounted.

## 5. Render settings: confirmed versus proposed

**Confirmed from the supplied log, not a live dashboard read:** the failed attempt uses `npm install && npm run build` and reports Node 26.15.0.

**Confirmed by fresh repository inspection:** main's Blueprint still names the legacy build/start path and has no isolated-shell file; local `.node-version` and the unapplied shell template both pin **22.22.3**, which was used for the fresh tests.

**Proposed only after complete shell review, approval and publication:**

```text
Build: npm ci --include=dev --no-fund && npm run build:shell
Start: npm run start:shell
Health check: /healthz
Node: 22.22.3
```

The host must supply `PORT`. Do not select missing scripts on the existing main revision. Do not apply a broader resource-creating Blueprint, mark production as staging, set fake database credentials, disable TLS/security checks, or fall back to the legacy trading app to obtain a green health check. Actual dashboard build/start/Node/environment/health settings and deployed SHA remain unconfirmed.

## 6. Remaining blockers

1. Shell scripts/code/dependencies/pin are **not published on main**. Assemble a narrowly reviewed main-compatible candidate and matching lock, reconcile six earlier commits/unrelated changes and inspect external auto-build/deploy triggers before any push.
2. Actual Render omission configuration and deployed SHA are unknown. A safe dashboard review must establish effective commands/Node/npm settings before changing them.
3. Real Auth/PostgreSQL target, network TLS, schema/role grants and admin bootstrap are unverified. Synthetic tests do not satisfy real database-connectivity acceptance.
4. Before any real schema operation: obtain separate approval; verify existing target/data/namespace; take a secure owner-approved backup and verify isolated restoration; review additive plans and restricted roles. No automatic migration is permitted.
5. A published candidate needs protected verification and separately approved deployment, followed by actual Render health/assets/auth/RBAC/database persistence/route-denial/log/SHA/rollback checks. Historical wider-suite failures are not waived by the shell's focused passes.

## 7. Deployment readiness and preservation

**Not ready to claim deployment success.** Local install, shell production build, source startup, health and synthetic security/DB tests pass. Publication, real database connectivity and actual deployment checks remain incomplete. Nothing was deployed or exposed.

During this recheck, all **457 exported source/static hashes** and **4 protected owner-store hashes** remained unchanged; package/lock hashes match before/after; branch/HEAD and empty staging index are unchanged. No Git history rewrite, file cleanup, owner process termination, production setting edit or destructive owner-data operation occurred.

Fresh evidence: `docs/verification/render-build-investigation-recheck/`, especially `summary.json`, `commands.json`, `published-main.json`, `configuration.json`, `clean-install.txt`, `shell-build.txt`, `shell-tests.txt`, `health-smoke.txt`, and the omission/fail-closed logs. `run.py` and `health-smoke.mjs` record the controlled checks. Prior fuller investigation, harness-error disclosures and the runtime-pin patch remain unchanged in `docs/RENDER_BUILD_FAILURE_INVESTIGATION.md` and its evidence directory.
