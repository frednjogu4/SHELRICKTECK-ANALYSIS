# 30 November application restoration — safety-adapted

## Result and scope

The owner selected **restore code, retain safety locks**. The repository application now uses the last saved revision from 30 November 2026 as its application-source baseline:

- **Target:** `26f40a6b29dd5c7dd2c8f3f49a9120b9b352e57e`
- **Git-recorded time:** `2026-11-30T21:36:05+00:00`
- **Commit:** “Separate read-only MT5 permission evidence from application automation”.
- **Branch:** `arena/a3c9e72d-shelrickteck-analysis`, unchanged. No reset, history rewrite, branch creation, merge or push was performed.

This is **not a byte-for-byte full-system rollback**. Thirty-two historical application files (root `index.html` and 31 `src/` files) were restored, with explicitly recorded safety adaptations in `src/main.js` and the HTML. The current backend, Python bridge, Cloudflare adapter, broker transports, authentication protections, input/data validation, dependencies, CI and safe updaters were retained rather than restoring obsolete broker-capable behavior. Newer unreferenced modules and V2 research source are retained for preservation; they are not imported by the restored application or published with its main UI build. Nothing has been installed on the owner's PC or deployed to the website. No V2 journal or other historical store was migrated.

See `verification/rollback-november30/source-manifest.json` for every restored source hash, every declared source adaptation, and byte-preserved safety-code hashes. The new regression test reverses only the declared adaptations and proves that each restored file then matches the original historical source. It separately proves that retained safety code is unchanged. The build's normal Git metadata identifies the current development baseline, **not** the historical target or a new deployment; the rollback source is identified by this manifest and the visible notice.

## Safety adaptations, deliberately not rolled back

- Existing `ANALYSIS_ONLY` policy remains locked: execution, automatic entries, automatic closures and REAL execution are all false. No broker execution/connect implementation or order stub has been added.
- Current browser broker transports, local session/authentication code, release diagnostics and service-worker integration remain. Current backend and bridge independently refuse financial mutations. Existing STOP, binding and journal protections remain intact.
- Historical entry/close/news-execution entrypoints now call the existing release-denial guard before work. The existing read-only control installer disables execution controls in the old DOM. Historical automation's repair lock remains true. Reference risk wording is not relaxed; the lower historical RR wording is adapted to 2.0.
- Current MT5 permission explanations are retained: permission flags are not authorization. The first targeted run caught the historical wording regression; the existing test was kept and passed after retaining the current formatter.
- Current typed MT5 error rendering is retained, including text-only rejection display and read-only health diagnostics. The old error-message heuristic and advice to weaken browser mixed-content protections are not restored.
- Session restoration is deferred until module initialization completes. An offline browser run actually caught the historical saved-session temporal-dead-zone crash; the known later startup fix was retained, and the same shared-session desktop/mobile browser run then passed. Browser storage was not cleared to hide the failure.
- Read-only connection/guest notices and a permanent historical-baseline notice prevent authentication being mistaken for trading permission. Main UI and API release identity remain distinct from the old source target.
- The current dependency lock and protected updaters are kept. Package root-file lists were synchronized across Python, Node and both CRLF Windows updater payloads, correcting the earlier remediation consistency failure without weakening its test.

## Post-rollback additions declared in the manifest (22 December 2026)

These are **additive** and analysis-only. They are recorded as declared adaptations
(`restored[].adaptations` for the two application sources, `safetyAmendments` for the backend)
rather than as silently rewritten hashes; the regression test reverses exactly these patches and
still proves that every restored file equals its November 30 source.

- **ORB + SMC research module** (`server/lib/orb`, `server/lib/smc`, `server/lib/orbsmc`, new files):
  session-resolved opening ranges, breakout/retest classification, liquidity-sweep → displacement →
  BOS → FVG sequence, the universal signal card and walk-forward validation. Reference:
  `docs/orb-smc/ORB_SMC_MODULE.md`.
- **Read-only API mount** (`server/orbapi.js`, 11 appended lines in `server/app.js`): six
  `/api/orb/*` routes that read candles and return derived research. They refuse to serve unless the
  release policy is `ANALYSIS_ONLY`, place nothing and write nothing. `AURUM_ORB_ENABLED=false`
  switches them off.
- **ORB Intelligence panel** (`src/orbintelligence.js`, 63 appended lines in `index.html`,
  53 in `src/main.js`): the read-only view of that module, mounted **inside the existing Strategy
  Backtesting Lab view**. No historical element, id or sentence was altered or removed, no
  top-level view or navigation entry was added, and no control that can place, modify or close a
  trade exists in it. The Market state page keeps its single control; the panel calls nothing
  declared in that block (`tests/platform/market-state.test.mjs` still enforces the separation).
- **Verification** of this addition: `tests/platform/orb-intelligence.test.mjs` (24),
  `server/tests/orb-*.test.mjs` and `server/tests/smc-flow.test.mjs` (116 in total), plus the
  unchanged guards `tests/platform/november30-rollback.test.mjs`,
  `tests/platform/hosted-markets.test.mjs`, `tests/platform/market-state.test.mjs` and
  `tests/platform/pc-package.test.mjs`.


## Recovery and preservation

Before restoration, **712 files** of the complete tracked/non-ignored working tree were archived and every archive member hash was verified. The ignored recovery directory is:

```text
.arena/rollback-nov30-before/
  working-tree.tar.gz
  working-tree-sha256.json
  missing-tracked-files.json
  working-tree.patch
  index.patch
  status.txt
  head.txt
  private-files-sha256.json
```

The snapshot includes the uncommitted remediation work and both prior ZIPs. It does not include `.git` or `node_modules`, does not replace an installation and is not a certified hot-SQLite backup. Four existing private/runtime files were inventoried by hash only and must remain unchanged. Their contents are not printed in evidence. No credentials, journal contents or private-store contents are added to Git or update packages.

To inspect/recover the pre-rollback code, first extract this snapshot into a **separate empty directory** and compare hashes against its manifest. Do not extract over an installed application, reset STOP, or copy old stores into a live installation. Keep the recovery snapshot local/private; it is not automatically committed and is not a user data backup/restore drill.

Both canonical ZIPs are refreshed from the safety-adapted current working tree, **not** replaced with old broker-capable ZIPs. Their app HTML and PWA release metadata must match the new build, preserve private-store exclusions, retain research source, and omit obsolete generated `dist/v2/` publication files. The package may be inspected but has not been installed. Safe update scripts are preserved; they are not run against an installation during this restoration.

## Verification and limits

Evidence is in `docs/verification/rollback-november30/`:

- `before.txt`: all 3 new rollback regression checks failed before restoration.
- `after.txt`: initial 3 checks passed. Later runs include subsequent compatibility adaptations and retained-code hashes.
- `targeted-tests.txt`: first targeted run, 117 passed / 1 failed / 1 existing skip (MT5 permission wording).
- `targeted-tests-after-permission-fix.txt`: 118 passed / 0 failed / 1 existing skip. Skipped broker integration is not certified.
- `build-and-safety-tests.txt`: rollback, build identity/isolation and service-worker isolation checks pass (18 checks).
- `diagnostic-compatibility.txt`: rollback source identity and typed MT5 error-rendering checks pass (9 checks).
- `updater-tests.txt`: all 6 updater checks pass, including identical root-file lists and preservation/rollback behavior.
- `browser-import-failure.txt`: initial harness import-path error, retained honestly.
- `browser-saved-session-failure.{txt,json}`: real historical saved-session crash before retaining the startup fix. No test was deleted or weakened.
- `browser-results.json`, `browser.txt`, `desktop.png`, `mobile.png`: final offline Chromium navigation/lock checks. **Two viewports, 42 navigation checks, zero page errors** in the initial passing run; final build rerun output supersedes intermediate build IDs. APIs deliberately return 503, WebSocket is unavailable and external requests are blocked. These are not real market/account observations. Both footers must actually fetch matching release metadata, not merely display an ID in an unavailable message.
- `smoke.txt`: first broader unchanged smoke suite, 397 passed / 5 failed. Retaining typed sign-in diagnostics and the Gold analysis-only signature corrected three mismatches. **`smoke-after-diagnostic-fix.txt`: 400 passed / 2 failed.** Remaining failures are the index-card DEMO-execution guidance assertion and the historical REAL/DEMO manual-order client-contract assertion. Execution remains unconditionally denied before the old manual-order body. These source-contract mismatches are **unresolved failures**, not skipped tests or a green release. No broker execution is reintroduced merely to pass them. The full default Node suite has **not** been certified for this safety-adapted historical UI.
- `final-checks.txt`: final build, offline tests, Python, Worker tests/dry-run, package parity and private-file preservation results when completed. Individual failed/incomplete commands remain failures, not implied success of the whole checklist.

**Not production-verified.** The original November 30 system's subjective “working well” behavior is not independently certified. Real provider connectivity, broker/terminal connectivity, owner Windows startup, hosted deployment identity and full-suite acceptance are UNVERIFIED. No financial actions, permissions changes, STOP reset, deployment or automatic update installation were performed.

## Independent owner checks (no deployment performed here)

For an isolated checkout on a development machine, not the live installation:

```sh
npm ci
npm run build
node --import ./scripts/test-network-guard.mjs --test tests/platform/november30-rollback.test.mjs server/tests/release-policy.test.mjs tests/platform/local-updater.test.mjs
python3 -m unittest discover -s tests -p 'test_*.py'
npm run verify:local
python3 scripts/refresh_local_update_packages.py --check
```

The supported read-only local entrypoint is `npm run api` then `http://127.0.0.1:4100/app`, but starting it can create/append development stores. Do not point acceptance runs at owner history. An already installed PC application and the hosted website will not change until a separately approved installation/deployment. Do not use a force push or an old trading launcher as a substitute for this safe restoration.

## Final local verification receipt

- Final UI build: **`bd77600c3165a`** (`dist/build.json`); historical source target remains `26f40a6`, not the build metadata's current-branch baseline commit.
- Final combined targeted Node checks: **149 total / 148 passed / 0 failed / 1 existing integration skip**.
- Python: **234 total / OK / 2 existing skips**. Tests use fake terminal/provider collaborators; their fill log messages are not actual broker actions.
- Worker runtime tests: **14 passed / 0 failed**. Wrangler **dry-run exits 0**; no deployment or authentication performed.
- Offline desktop/mobile browser: **2 cases / 42 navigation checks / 0 page errors**, with matching release footer and execution controls disabled; external calls are blocked.
- PC generated-page parity: **9 files synchronized**. Both ZIP check commands pass.
- `git diff --check`: passes. Four inventoried private/runtime files remain hash-identical to their pre-restoration state; see `final-preservation.txt`.
- Remaining broader smoke failures: **400 passed / 2 failed**, unchanged tests retained. Full-suite and production acceptance remain **UNVERIFIED**. No merge, push, deployment, owner-PC replacement, broker connection or financial action performed.

## Later MT5 request — initial hardening only

After this restoration, the owner requested Exness/MT5 confirmed-manual DEMO and REAL trading. It remains **not enabled**. `docs/MT5_MANUAL_EXECUTION_READINESS.md` records the blocking work and the first preview-binding/confirmation hardening. The manifest's original retained-code hashes are preserved; its explicit `safetyAmendments` entry records the subsequent bridge-only hardening, and the regression reverses it to verify the original baseline. Original restoration verification above is a historical receipt, not full acceptance of this later task. No execution policy, terminal permission or STOP state was changed.

## Subsequent PR-preparation checkpoint

The owner approved preparing the current safety-adapted changes for a new PR (not activating the separately delivered historical execution archive). The previously failing two smoke checks are now resolved **without changing or skipping the smoke tests**: actual index navigation and connection-success messages now describe release denial, rather than implying broker authentication permits execution. `tests/platform/restoration-execution-notices.test.mjs` ran red (2 failures) before the fix; it and the source-restoration guards pass after. The historical source manifest records the actual notice adaptations. `docs/verification/pr-preparation/smoke.txt` records **402 PASS / no failures**; `notices-before.txt` and `notices-after.txt` retain the before/after evidence. Earlier smoke-failure receipts in this document remain historical evidence, superseded only for those checks. Full-suite/remote CI acceptance is a separate gate, not established by smoke success. Historical archives under `downloads/` are excluded from Git and are not part of this release. Execution remains disabled.

## Completed full-run gate — draft only

The PR-preparation full run completed: **1579 default Node cases / 1519 passed / 59 failed / 1 skipped; `npm run verify` exits 1.** The old smoke failures are fixed (402 pass, unchanged tests), but additional restoration integration/lifecycle/feed regressions block merge. `docs/verification/pr-preparation/RESULTS.md` and `failures.json` contain the current verdict and every failing case. Separate Python (242 total, OK, 2 skips), Worker (14 pass), npm audit (0 reported vulnerabilities), Wrangler dry-run and offline browser checks do not override the failing full gate. Prepare a **draft PR only**; no merge, deployment, owner-PC installation or trading activation. Historical workspace downloads are excluded from Git.
