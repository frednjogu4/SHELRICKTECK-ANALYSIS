> SUPERSEDED — archived 2026-12-25 under `docs/archive/` as historical evidence; not current instructions. Current contract: `SUPPORTED_ARCHITECTURE.md` (repo root).

# Read-only remediation audit — SUPERSEDED BY OWNER-SELECTED RESTORATION

> **Current task:** the owner subsequently chose a safety-adapted restoration of the 30 November application code. See `docs/ROLLBACK_NOVEMBER_30.md` for current source/backup/test evidence. The remediation phases below are a historical progress record, not acceptance of the restored application.

**Overall verdict: NOT PRODUCTION-VERIFIED.** No deployment, merge, installed-app replacement, terminal connection or financial action is authorized or performed by this remediation. Phases 3–8 remain incomplete. Local checks below are not remote-production evidence.

## Scope and provenance

- Source baseline: `223c66948c3e9015dea61bb16fa96b478a313d14`; working branch: `arena/a3c9e72d-shelrickteck-analysis`. All fixes currently belong to the uncommitted working-tree diff against that baseline. No new remediation commit is claimed.
- The requested `repair/remediation-<date>` branch cannot be used under this session's fixed-branch restriction. `main` is untouched. Prior PR/deployment evidence is not current remediation acceptance.
- Architecture inputs inspected: `README.md`, `package.json`, `wrangler.jsonc`, `CLOUDFLARE_WORKER_MIGRATION.md`, `.github/workflows/ci.yml`, `server/lib/release_policy.json`.
- Baseline files and both update ZIPs were copied to ignored `.arena/remediation-before/` before edits. A read-only SHA-256 inventory there records the one existing selected runtime store (`server/data/sniper-v2/events.sqlite`). This is **not** a certified live-database backup or completed restore drill.
- No historical runtime store migration is required or attempted. Only generated `dist/v2/*` publication copies are removed from main's build; V2 source, public source assets and private journals remain. The original generated V2 copies were also backed up before building. Removal from package publication is deliberately restricted to `dist/v2/`, never `server/data/` or public/source V2.
- Release timestamps in manifests are source-commit timestamps, not wall-clock deployment/build attestations. An uncommitted build identifies its baseline Git commit. Exact proposed-commit stamping/CI attestation is still a Phase 7 gate.

## Phase ledger

| Phase | Done | Actually verified | Blocked / remaining | User needed |
| --- | --- | --- | --- | --- |
| 1 — architecture | Canonical contract, current README, historical archive, migration warning | 3 expected failing guards before; 60 passing architecture/doc consistency tests after | Remote/runtime claims intentionally not certified | None for documentation |
| 2 — build isolation / identity | Main-only build; independently attempted main/V2 aggregate; V2 static linking; main/V2 release metadata and footers | `build:all`: MAIN PASS / V2 PASS; 120 targeted tests pass; isolated broken-V2 main build passes and aggregate reports V2 FAIL; reverse failure attempted independently | Browser footer screenshots and deployed identity UNVERIFIED; wider checklist not yet claimed | None for offline work |
| 3 — routing / degraded UI | Not completed | UNVERIFIED | Local/Worker parity, full gating, API-down UI and browser evidence | None yet |
| 4 — staging | No login or deployment attempted | UNVERIFIED | Owner authentication, explicit authorization, deployed HEAD/Worker/health/assets evidence | Owner-side Wrangler login/environment; no secrets in chat |
| 5 — security / data / lifecycle / accessibility | No completion claimed | UNVERIFIED | Full audit, DATA_MANAGEMENT, automated backup and actual restore drill, lifecycle and accessibility | Owner/private-environment checks may be required |
| 6 — analytical accuracy / providers | No completion claimed | UNVERIFIED | Three independent historical comparisons, source/timestamp validation, chart browser checks and actual opt-in live run | External provider connectivity unavailable in sandbox |
| 7 — unified CI / exact commit | No completion claimed | UNVERIFIED | Full checklist wiring, exact proposed-commit checks and per-environment table | Remote CI/owner environment eventually required |
| 8 — final issue ledger / signoff | This incremental ledger started | UNVERIFIED / incomplete | Complete remaining issue evidence and final independent commands | No production signoff until remaining gates pass |

## Issue A01 — conflicting supported architecture and execution claims

**Severity: High (operational safety/documentation).** A user could start deprecated broker components or mistake unsupported trading claims for the read-only product contract. This rating does not claim a new exploitable execution path was found.

**Exact baseline locations and quoted evidence** (`223c669`, recoverable verbatim in the archive, offset +2 lines):

- `README.md:3`: “Exness MT5 local connection with manually confirmed REAL/DEMO orders”.
- `README.md:37`: “Deriv execution all work end-to-end on the public URL.”
- `README.md:1421`: “Manually confirmed orders are supported on MT5-verified USD REAL or DEMO accounts”.
- `CLOUDFLARE_WORKER_MIGRATION.md:1`: migration record lacked a current-contract/supersession warning.
- `SUPPORTED_ARCHITECTURE.md`: absent before remediation; the before guard reports ENOENT.

**Fix / diff:** new `SUPPORTED_ARCHITECTURE.md`; `README.md` begins byte-for-byte with that contract and retains measured historical definitions/figures explicitly UNVERIFIED; `docs/archive/README.before-remediation.md:1` marks the original HISTORICAL / NOT CURRENT; `CLOUDFLARE_WORKER_MIGRATION.md:1` now defers to the contract. No legacy broker code activated or deleted. Unsupported capabilities are documented, not declared technically gated by documentation alone.

**Before/after reproduction:**

```sh
node --import ./scripts/test-network-guard.mjs --test tests/platform/supported-architecture.test.mjs
node --import ./scripts/test-network-guard.mjs --test tests/platform/supported-architecture.test.mjs tests/cloudflareBuild.test.mjs tests/platform/measured.test.mjs tests/platform/market-state.test.mjs tests/platform/news-impact.test.mjs
```

Evidence: `docs/verification/remediation/phase1-before.txt` (0 pass / 3 fail) and `phase1-after.txt` (60 pass / 0 fail). No runtime startup was needed for these documentation checks.

**Regression risk:** historical setup instructions move out of the active runbook; old external links may still describe deprecated components. The archive preserves original evidence; current operational README no longer tells users to connect a broker. Remaining legacy UI gating is Phase 3, not silently treated as fixed.

## Issue A02 — main build coupled to under-evaluation V2 and publishing its assets

**Severity: Medium (release isolation / unsupported exposure).** A V2 configuration error stopped the supported dashboard build; Vite's default copy published the V2 UI in the main artifact. This is not proof of broker execution.

**Exact baseline evidence:**

- `package.json:15`: `"build": "node scripts/build-sniper-v2.mjs && vite build && node scripts/postbuild.mjs"`.
- Baseline `vite.config.js:16–21` had no public-directory restriction; tracked `dist/v2/index.html:1` and other generated V2 assets existed.
- `scripts/build-sniper-v2.mjs:11–16` hashed source but did not parse/link arbitrary V2 modules. A syntax error outside the config could be stamped as a release.

**Fix / diff:** `package.json:15,24,34`, `scripts/build-all.mjs:1–13`, `vite.config.js:17`, `scripts/postbuild.mjs:27–28`, `scripts/build-sniper-v2.mjs:11–13`. Main builds no longer execute V2 validation and copy only an explicit main public-asset allowlist. `build:all` always attempts both and exits nonzero on either failure. `verify` intentionally keeps both validation gates. V2's independent validation uses esbuild in memory (no Runtime/feed/journal startup) before stamping. `scripts/refresh_local_update_packages.py` excludes obsolete generated `dist/v2/` members while preserving public/server source and private-store exclusion rules.

**Before/after command:**

```sh
node --import ./scripts/test-network-guard.mjs --test tests/platform/remediation-build-isolation.test.mjs
npm run build:all
```

Evidence: `phase2-before.txt` records all three failures, including the real main build's SyntaxError from the intentionally broken V2 config. First test fixture lacked `bridge/entry_policy.json`, and initial esbuild format rejected existing top-level await: retained in `phase2-fixture-and-bundler-failure.txt`, corrected without removing assertions. `phase2-isolation-after.txt`: 3 pass. `phase2-final-tests.txt`: includes explicit isolated fault output (`MAIN: PASS / V2: FAIL` and `MAIN: FAIL / V2: PASS`) and 120 total passes. `phase2-build-all.txt`: clean source builds both PASS. Fault injection is confined to temporary source copies; the repository and historical data are not deliberately corrupted.

**Regression risk:** new main public assets must be deliberately added to the allowlist. V2 UI is no longer reachable from main's static publication; its separate research server remains under evaluation. Static linking cannot prove runtime correctness; denial tests are retained. Package checks must reject stale generated V2 publication members without deleting original source or journals.

## Issue A03 — release identity incomplete across API/UI components

**Severity: Medium (diagnosis / release provenance).** A process restart marker is not a release ID; inconsistent identity can hide stale pages or mismatched deployments.

**Exact baseline evidence:**

- `server/app.js:349–355`: `build: BOOT_ID` with BOOT_ID from random bytes; no release object.
- `cloudflare/worker.js:517–527`: health returned runtime/engine/symbol information, no deployed release object.
- `scripts/build-sniper-v2.mjs:16`: `JSON.stringify({version:'2.0.0',id,files},null,2)`; no git/timestamp.
- `public/v2/index.html:10`: static `SNIPER / COMMAND CENTRE v2.0` footer.
- Main `index.html` had no release footer; build metadata existed only in Settings diagnostics.

**Fix / diff:** public-only projection in `server/lib/buildidentitymodel.js:1–12`, safe file reader `server/lib/buildidentity.js:1–6`, local health `server/app.js:354–355`, Worker health reads its deployed ASSETS manifest (no provider request), `src/buildinfo.js` footer renderer and loaded-page/served-manifest mismatch guard, `index.html` release footer, `scripts/build-sniper-v2.mjs:20–24`, `server/v2/runtime.js` release status and `public/v2/{dashboard.js,index.html}` footer. Legacy BOOT_ID retained for stale-tab logic. Invalid/missing metadata becomes UNAVAILABLE; arbitrary fields/secrets are not projected. No trading endpoint is added.

**Before/after commands:**

```sh
node --import ./scripts/test-network-guard.mjs --test tests/platform/remediation-build-identity.test.mjs
node --import ./scripts/test-network-guard.mjs --test tests/platform/remediation-build-isolation.test.mjs tests/platform/remediation-build-identity.test.mjs tests/platform/supported-architecture.test.mjs tests/platform/buildinfo.test.mjs tests/platform/build-revision.test.mjs tests/platform/pc-package.test.mjs tests/platform/worker-http.test.mjs tests/v2/core.test.mjs
```

Evidence: `phase2-identity-before.txt` fails at module import because the requested footer renderer did not exist (not a claim that all individual assertions ran red). `phase2-identity-after.txt`: 112 pass; extended `phase2-final-tests.txt`: 120 pass. Tests use injected Worker assets, JSDOM, temporary local store and ephemeral loopback listener; no real provider/account is contacted. V2's existing isolated journal tests verify release status plus `realLocked` and `brokerDemoEnabled` denial flags. Browser screenshots, real deployed Worker identity and exact-proposed-commit attestation remain **UNVERIFIED**.

**Regression risk:** a broken manifest no longer invents identity but may show unavailable metadata; the footer waits for the existing metadata poll. Same-content builds retain reproducible source metadata; neither a timestamp nor a successful health response proves deployment or provider freshness. Phase 7 must bind the final exact source commit to release evidence.

## Independent deployment boundary (not yet a release authorization)

After all remaining offline gates and explicit owner approval, from the exact reviewed checkout on the owner's machine:

```sh
git rev-parse HEAD
npm ci
npm run verify
python3 -m unittest discover -s tests -p 'test_*.py'
npm run verify:local
python3 scripts/refresh_local_update_packages.py --check
npx wrangler login
npm run cf:deploy:staging
npx wrangler deployments list --config wrangler.jsonc
```

Do not paste login output containing secrets into chat. Obtain the actual staging URL from Wrangler (do not assume a branch preview is staging), then fetch its `/build.json` and `/api/health`, verify asset hashes and run the still-pending Phase 3 parity/gating browser suite. These commands alone are not sufficient acceptance until Phases 3–7 define and pass their remaining gates. No production deployment is claimed.

## Additional offline verification — interim snapshot

- `python3 -m unittest discover -s tests -p 'test_*.py'`: **234 tests, OK, 2 existing skips**; `docs/verification/remediation/phase2-python.txt`. The fill-related log messages come from the existing fake terminal tests, not broker connections or financial actions. Skipped tests are not counted as verified.
- `npm run verify:local`: **9 synchronized files** between `dist/` and compatibility `bridge/` copies. Both update ZIPs were refreshed from the development checkout and checked; no installed package was replaced. The canonical contract, audit, archived README and migration warning are included.
- `git diff --check`: passed at this snapshot. Historical-store SHA-256 comparison: **1 checked / 0 changed**. See `phase2-preservation-and-packages.txt` for the final snapshot command output.
- `npm run verify`: **IN PROGRESS / outcome UNVERIFIED**. The foreground tool reached its 180-second limit but the original process continued, so it was not launched a second time. The retained `phase2-full-verify.txt` already records both builds PASS and smoke **402 PASS**; the full Node runner is still executing. Do not infer overall success from partial TAP output. Worker-runtime and Wrangler dry-run stages depend on that run completing. A separate log follower is available; it does not rerun tests.
- No real provider, owner Windows installation, Cloudflare deployment or browser release-footer screenshot is certified. Phases 3–8 remain pending; this is a progress delivery, not final remediation signoff.

## Owner-selected November 30 restoration supersedes remediation

The owner selected restoration of code with safety locks retained. `docs/ROLLBACK_NOVEMBER_30.md` records the actual target (`26f40a6b29dd5c7dd2c8f3f49a9120b9b352e57e`), 32 historical application files, explicitly adapted main/HTML, retained backend and denial protections, verified pre-rollback working-tree snapshot, and new evidence. No tests are removed to force success; prior remediation tests remain available even where they describe post-November UI. Backend and source-identity checks are not a claim that every historical UI feature is correct.

The formerly running remediation full Node run eventually ended with **1,649 passed / 1 failed / 1 skipped**. Its failure was updater root-file list disagreement, not a deploy result. The restoration's updater synchronization fixes that disagreement and the same 6 updater tests pass (`docs/verification/rollback-november30/updater-tests.txt`). This is **not** a rerun/pass claim for the full Node suite after historical UI restoration. Current smoke/browser/Python/package evidence belongs to the restoration report, not the superseded phase ledger.

## Follow-up M01/M02 — Exness MT5 manual execution preparation

The owner changed scope to request DEMO/REAL Exness/MT5 trading with per-order confirmation. **Requested enablement remains incomplete and disabled.** See `docs/MT5_MANUAL_EXECUTION_READINESS.md` for exact functions, before evidence, severity, regression commands and remaining blockers. Initial changes bind a preview to server-side account/mode/STOP generation and reject one-click/override submissions at external dispatch, even under a hypothetically authorized future release. Default release policy and REAL lock are unchanged; all test executions use fake terminal objects. The original rollback safety hash is retained and verified through a reversible, explicitly recorded amendment. No live trade or installation was performed.

## Subsequent PR-preparation checkpoint

The owner approved preparing the current safety-adapted changes for a new PR (not activating the separately delivered historical execution archive). The previously failing two smoke checks are now resolved **without changing or skipping the smoke tests**: actual index navigation and connection-success messages now describe release denial, rather than implying broker authentication permits execution. `tests/platform/restoration-execution-notices.test.mjs` ran red (2 failures) before the fix; it and the source-restoration guards pass after. The historical source manifest records the actual notice adaptations. `docs/verification/pr-preparation/smoke.txt` records **402 PASS / no failures**; `notices-before.txt` and `notices-after.txt` retain the before/after evidence. Earlier smoke-failure receipts in this document remain historical evidence, superseded only for those checks. Full-suite/remote CI acceptance is a separate gate, not established by smoke success. Historical archives under `downloads/` are excluded from Git and are not part of this release. Execution remains disabled.

## Completed full-run gate — draft only

The PR-preparation full run completed: **1579 default Node cases / 1519 passed / 59 failed / 1 skipped; `npm run verify` exits 1.** The old smoke failures are fixed (402 pass, unchanged tests), but additional restoration integration/lifecycle/feed regressions block merge. `docs/verification/pr-preparation/RESULTS.md` and `failures.json` contain the current verdict and every failing case. Separate Python (242 total, OK, 2 skips), Worker (14 pass), npm audit (0 reported vulnerabilities), Wrangler dry-run and offline browser checks do not override the failing full gate. Prepare a **draft PR only**; no merge, deployment, owner-PC installation or trading activation. Historical workspace downloads are excluded from Git.
