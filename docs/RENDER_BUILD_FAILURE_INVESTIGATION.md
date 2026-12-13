# Render build failure investigation — SHELRICKTECK-ANALYSIS

## Conclusion

**Confirmed immediate failure:** the supplied Render log invokes `npm install && npm run build`, then exits with `sh: 1: vite: not found`. Vite is declared as a **development dependency**, not a runtime dependency. Its executable is unavailable to that deployment's build process.

**Reproduced mechanism:** in an isolated source copy with `NODE_ENV` set to production, `npm install` omits development dependencies by default. Running the existing `build` script then reproduces **the same missing-Vite error, exit 127**. The shell also fails under that omission because its build tool, esbuild, is a development dependency. With an explicit `npm ci --include=dev --no-fund`, both build tools install and both diagnostic Vite and isolated-shell production builds complete.

**Remote attribution limit:** no authenticated Render access is available (connector returned unsupported). Local npm omission settings are absent. The exact Render setting responsible for omission—production defaults, npm configuration, or another override—cannot be proven from the screenshot or an empty Environment panel. Node 26 selection is visible in the supplied screenshot, but there is no evidence that Node 26 caused the missing executable. Pinning tested Node 22 makes the release reproducible; it is not the direct fix for dependency omission.

**Publication blocker confirmed read-only on GitHub:** `main` at `b87ad655630206e192936b67fe8c07ca5d5e4cc9` has no `build:shell`, `start:shell` or `shell:db:check` scripts. It also lacks the proposed shell's `pg` runtime dependency and PGlite/yaml test dependencies. **Do not select the proposed shell commands in Render until the complete isolated shell and its reviewed dependencies are published.** GitHub main's SHA is not evidence of Render's actual deployed SHA.

No code was committed/pushed/merged; no Render settings, real database/schema/roles, credentials, provider users, installed owner apps or production data were changed. No application or cloud resource was provisioned.

## Scope and controlled environment

Repository: `frednjogu4/SHELRICKTECK-ANALYSIS`; existing target service `srv-dcctfdui0phs7389fat0`.

Mandatory branch remains `arena/a3c9e72d-shelrickteck-analysis`; HEAD remains `91ce012e921c64ad4a025771f1ccc9c0058cf017`. The staging index is empty. Six earlier local commits and substantial unrelated working-tree changes are preserved, not included in any push.

The clean build uses an explicit, hashed **source export of the current working tree**, including the existing local shell and previously prepared package/lock changes. **It is not a clean build of HEAD or published main, and is not an immutable release candidate.** Two disposable copies were isolated outside the repository ancestor chain so they could not resolve missing modules/executables from the original `node_modules`. Neither original `node_modules`, `dist`, bridge assets nor owner data were replaced.

Installation used a fresh/clean npm installation, empty separate user/global npm configuration files, an isolated HOME/cache, explicit npm registry, `NODE_ENV` production and engine-strict validation. No owner env file, `.git`, owner database, bridge token/journal/settings, or preinstalled dependency tree was copied. Public source policy/assets needed by the diagnostic build were copied explicitly. Test provider identities/keys are synthetic. SQL/role checks use disposable PGlite only; no managed PostgreSQL connection or provider login occurred.

## Investigation results

| Requested check | Evidence and result |
| --- | --- |
| Inspect `package.json` and lock | Local manifest/lock inspected; GitHub main manifest/lock independently retrieved read-only at the recorded SHA. |
| Is Vite a dev dependency? | **YES**, declared `^7.0.0`; local lock resolves **7.3.8**, with its dev flag set. Do not move it into runtime dependencies or install it globally. |
| Does the lock match? | **YES** locally: name, version, dependencies, devDependencies and engines match the lock's root record. `npm ci` succeeds with engine-strict, `npm ls --all` exits 0, and clean-copy package/lock hashes remain identical to their source snapshots. GitHub main's own root manifest/lock declarations also match; those files describe the older app, not the unpublished shell. No lock rewrite was necessary. |
| Does npm omit development dependencies? | **Local original environment: no omission found.** No repository/user/global `.npmrc` was present; effective omit/include are empty, production/only unset, bin-links enabled. Relevant environment settings are unset. **Controlled reproduction: production environment defaults omit to dev**, reproducing Vite/esbuild failures. **Actual Render config: unknown.** |
| Do shell-specific scripts exist? | **YES locally:** `build:shell`, `start:shell`, `test:shell`, `shell:db:check`, with matching files. **NO on checked published main.** No scripts were invented or added in this investigation. |
| Non-trading build boundary | **PASS locally:** 227 bundled inputs, 79 ordinary transitive packages; application inputs restricted to `server/shell/`, `src/shell/` and `server/lib/listenaddress.js`. No `ws`, financial/market app module, broker worker or AI SDK in the shell input graph. HTTP deny checks pass. |
| Pin/test Node 22 | **PASS:** `.node-version` now pins **22.22.3**; unapplied shell template matches. Actual clean commands ran on Node **22.22.3**, npm **10.9.8**, with engine-strict enabled. Vite declares `^20.19.0 || >=22.12.0`, so the selected release satisfies its engine range. Original project engine range was not narrowed or rewritten. |
| Clean install/build | **PASS:** `npm ci --include=dev --no-fund` installs 198 packages, audits 199, reports 0 vulnerabilities. Vite resolves as **7.3.8**. Both `npm run build` (diagnostic only) and `npm run build:shell` exit 0 in the corrected disposable copy. |
| Shell tests | **20/20 PASS**, 0 failed, 0 skipped, from the clean installation. Includes strict config/TLS policy, CSRF/origins, sessions/expiry/revocation, RBAC, RLS/privileges, persistence, route isolation, UI and real source-server lifecycle/public binding. |
| Health HTTP 200 | **PASS locally:** an additional real HTTP smoke test starts the source shell on `0.0.0.0` using the assigned port and disposable PGlite; `/healthz` returns 200 with a true health boolean. HTML/JS/CSS return 200, unauthenticated session returns 401, sampled financial/broker routes return 404. **Render health remains unverified.** |
| Database configuration | **Synthetic checks PASS:** verified TLS required, unsafe config rejected, restricted role/schema/RLS checked in PGlite, errors redacted. Missing real configuration makes DB-check/start commands exit 1 as intended. **Actual target, network TLS, provider mapping, remote backup/restore and production grants are NOT validated.** |
| No destructive database operations | No production/owner database access or migration. SQL plans were exercised only in disposable PGlite fixtures. No owner records, schemas, settings or journals were changed. |
| No trading deployment | Nothing was deployed. The verified isolated shell artifact/route allowlists exclude financial functionality. The legacy diagnostic build generates a broader frontend **only in the temporary copy** and is not an approved deployment artifact. |

The clean-copy shell artifact release ID is `sa94fc595dbb534c3`. Its inventory contains only `server.cjs`, `app.js`, `index.html`, `style.css`, `release.json`, `build-inputs.json`, and `THIRD_PARTY_NOTICES.txt`. Only the explicit shell UI files are publicly served; server bundle and manifests are not HTTP assets. Although the full repository installation contains historical SDK/WebSocket packages, those packages are not in the isolated shell bundle and no legacy routes, proxy or worker are mounted. This does not mean historical trading code was deleted from the repository.

## Exact files requiring changes / publication

### Changes made locally in this investigation

| File | Exact change | Supporting evidence / impact |
| --- | --- | --- |
| `.node-version` | New file pinning 22.22.3. | Clean installation, both builds, 20 shell tests and the health smoke ran on that exact runtime. Pin applies only after reviewed publication; actual host version precedence still needs dashboard verification. |
| `render.shell.yaml` | Changes only its proposed `NODE_VERSION` from 22.16.0 to 22.22.3. | Aligns the **unapplied review template** with the tested pin. Build/start/health commands already existed and were not changed. It is not an instruction to apply/provision a Blueprint. |
| `docs/RENDER_BUILD_FAILURE_INVESTIGATION.md` and `docs/verification/render-build-investigation/*` | This report, source/hash inventories, read-only publication check, controlled runner, command logs and results. | Documents actual results, expected failures, harness corrections and limitations. No runtime secrets or deployable generated application bundle included. |

The incremental two-file runtime-pin patch is `downloads/render-build-investigation-node22.patch`. Isolated application and resulting file hashes were verified. It is a supplement to the previous local shell review patch—not a complete clean-main deployment patch. Previous review downloads remain unchanged and retain their older template snapshot.

### Already prepared local files that still need a reviewed publication candidate

- `package.json`: existing four shell scripts must be published with the shell. Minimum `pg` runtime dependency and PGlite/yaml verification dependencies must be reconciled against main, **without copying unrelated previous script/dependency changes blindly**.
- `package-lock.json`: current local lock is consistent and needs no repair; the eventual clean-main candidate must include the matching lock for its deliberately selected dependencies. Current unpublished dependencies cannot be assumed present on main.
- `scripts/build-shell.mjs`, `scripts/check-shell-db.mjs`, `server/shell/**`, `src/shell/**`, the shell tests/fixture, and reused `server/lib/listenaddress.js`: publish together only after scope/history review. These exist and passed the clean-copy checks; no placeholders should be substituted.
- `.gitignore`: previously prepared exclusions keep generated shell output out of source publication.
- Original `render.yaml`, legacy startup/build scripts, trading frontend, and workflows were **not modified in this investigation**. The existing Blueprint creates broader staging/analysis resources and must not be applied to solve this task.

No additional package declaration, Vite dependency move, global install, broad rebuild, fake DB setting, or production security relaxation is needed to resolve the demonstrated dependency-omission mechanism. A separate shell-publication gate remains necessary.

## Commands and outcomes

Executed with isolated config/HOME, Node 22.22.3, production environment and engine-strict:

```sh
npm ci --include=dev --no-fund                  # exit 0
./node_modules/.bin/vite --version              # vite/7.3.8 ... node-v22.22.3
npm ls --all                                   # exit 0; optional notes below
npm run build                                  # exit 0; TEMPORARY legacy diagnostic only
npm run build:shell                            # exit 0; isolated output
npm run test:shell                             # 20/20 pass
npm run shell:db:check                          # expected exit 1 without real config
npm run start:shell                             # expected exit 1 without real config
node --import ./scripts/test-network-guard.mjs health-smoke.mjs
# exit 0; real local /healthz HTTP 200, temporary PGlite only
```

Separate omission reproduction: production environment + `npm install --no-fund --no-audit` installs runtime dependencies only; `npm config get omit` reports dev; `npm run build` exits 127 with `vite: not found`; `npm run build:shell` exits 1 with missing esbuild. This proves a sufficient failure mechanism, not the actual deployed configuration's provenance.

Only **after** scope review, approval and publication, the proposed existing-service settings remain:

```text
Build: npm ci --include=dev --no-fund && npm run build:shell
Start: npm run start:shell
Health: /healthz
```

Let the host assign `PORT`. Do not use the successful legacy diagnostic build as the non-trading deployment. Do not change commands on a revision without the shell scripts.

## All observed errors, warnings and missing dependencies

| Observation | Classification / disposition |
| --- | --- |
| Screenshot: `vite: not found` | Actual Render build failure. Controlled omission reproduced it exactly; clean explicit inclusion corrected the mechanism locally. |
| Omission reproduction: `ERR_MODULE_NOT_FOUND` for esbuild | Expected missing dev build dependency for shell; corrected by explicit dev inclusion, not by merely changing script names. |
| `APP_DATABASE_CHECK_FAILED` / `APP_STARTUP_REJECTED` | Expected fail-closed errors when real configuration is deliberately absent. No credentials echoed and no fallback/database migration performed. These remain real deployment blockers until approved configuration/schema gates pass. |
| Clean install: deprecated `whatwg-encoding@3.1.1` | Nonfatal transitive development-tool warning; not the Vite failure. No dependency upgrade was silently introduced. |
| `npm ls`: optional zod, pg-native, bufferutil, utf-8-validate absent | Explicitly **optional** dependency notes, not required missing dependencies. SDK/WebSocket optional packages are outside the shell graph. pg-native is not used by the tested JS PostgreSQL client configuration. |
| `npm ls`: @emnapi/runtime, @img/sharp-wasm32 and tslib marked extraneous | Observed even immediately after the locked clean install; `npm ls` exits 0. These optional/tooling tree notes are disclosed rather than treated as required missing modules. None is in the shell bundle. No live dependency tree was pruned or altered. |
| Initial harness: npm rejected the same `/dev/null` for both config sources | Test-setup error, before install. Corrected to separate empty config files; initial error logs retained. Not a repository/npmrc fix. |
| Initial version probe: PGlite package.json subpath not exported | Probe error, not a missing PGlite package. Read installed metadata directly; corrected probe and actual PGlite imports/tests pass. Initial log retained. |
| Initial legacy diagnostic: bridge/entry_policy.json unresolved | Source-copy omission, not a missing repository file. Confirmed tracked non-secret policy exists, copied it unchanged into the disposable copy, reran both install/build/tests successfully. Initial log retained. |
| Published main lacks shell scripts, pg, PGlite and yaml | Confirmed publication-scope blocker; not a mismatch in the current local lockfile. Separate reviewed dependency/script publication is necessary. |
| Real managed-PostgreSQL/Auth configuration not available | Real database/TLS/backup/restore and provider validation remain unperformed; synthetic tests must not be represented as production evidence. |

## Preservation, evidence and remaining gates

Before edits, recorded **450** source/config hashes, current branch/HEAD/status and four protected owner-store hashes. Created mode-0600 source backup `downloads/render-build-investigation-before.tar` and verified isolated restoration of all three archived files. This is a **source backup, not an owner/remote database backup**.

Final check: the only changed existing source/config file among those 450 is `render.shell.yaml` with the intentional version-pin adjustment; `.node-version` is new. Original package/lock, legacy outputs, workflows and four protected owner-store hashes are unchanged by this task. No staging or commit occurred. The original worktree is not reset, cleaned or replaced.

Evidence directory: `docs/verification/render-build-investigation/`.
- `results.json`: acceptance matrix, preservation, exact commands/exit codes, boundary and runtime summary.
- `configuration-and-copy.json`, `before.json`, `controlled-paths.json`: safe config inspection, source-copy inventory and baseline.
- `published-script-check.json`: GitHub main scripts/dependency/lock check at exact SHA.
- `clean-install.txt`, `runtime-versions.txt`, `vite-resolves.txt`, `dependency-tree.txt`.
- `legacy-production-build-diagnostic.txt`, `isolated-shell-production-build.txt`, `shell-clean-tests.txt`.
- `health-smoke.txt`, `health-smoke.mjs`: explicit local HTTP results and runner.
- `omit-dev-*.txt`, `missing-config-*.txt`: expected fail-closed/reproduction evidence.
- `harness-initial-*.txt`, `initial-controlled-results.json`: retained initial harness failures.
- `artifact-build-inputs.json`, `artifact-release.json`: shell graph and content hashes.

Remaining gates: inspect/approve the exact publication scope and six earlier commits; confirm external auto-build/deploy triggers before any push; assemble and clean-test a main-compatible candidate with minimum dependency/lock changes; obtain separate approval for actual service settings. Before any real schema change, verify the actual database identity, existing records/grants and approved auth mapping, take a secure owner-approved backup, restore/verify it in isolation, and review additive namespace/roles/bootstrap. No migrations may be run as a side effect of fixing the build.

**Overall: dependency-omission failure mechanism confirmed and local clean build/health acceptance demonstrated. Production deployment acceptance is NOT complete: shell is unpublished, real DB/Auth readiness is unverified, and Render health/config/SHA remain unknown.**
