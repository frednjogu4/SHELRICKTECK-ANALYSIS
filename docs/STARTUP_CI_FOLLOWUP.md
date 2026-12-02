# Startup / CI follow-up to PR #80

## Scope

Resolve the newly failing Node CI checks and the outstanding local Gold-chart teardown error. This does not authorize a deployment, new merge, broker mutation or execution-policy change. All production execution remains unavailable. Earlier acceptance boundaries in `MASTER_REPAIR_VERIFICATION.md` still apply. PR #80 was merged at `1c012bfd69a7`; this repair remains on the fixed session branch.

## Proven causes and repairs

1. **CI failed at dependency audit, before Node tests.** GitHub job `143583881946` (run `46915961593`) records successful install, failed `npm audit --audit-level=high`, then skipped verification. Current audit reproduced GHSA-37g9-w4hg-h9qr: unbounded automatic pong responses in ws <8.23.0. Both direct ws 8.22.0 and Miniflare's exact ws 8.21.0 were affected. Direct dependency now requires `^8.23.1`, with an npm `ws: "$ws"` override so Miniflare cannot retain the vulnerable nested version. The regenerated lockfile resolves all uses to 8.23.1. Wrangler was not downgraded and the audit gate was not weakened. `npm ls ws` confirms deduplication; audit reports 0 vulnerabilities.

2. **Actual async chart callback outlived its document.** An instrumented full hosted-markets run reproduced the outstanding failure and established this stack: `$` -> `renderGoldChart` -> `refreshGoldChart`. A pending history request reaches the chart task's `finally` after jsdom closes its window, then rendering queries the destroyed document. Earlier mock-only mitigations were insufficient. `refreshGoldChart` now captures its mounted host/document, verifies ownership before applying success/error state, and renders/reloads only while that exact host remains mounted in that document. Busy/reload flags are released on disposal; queued timers recheck ownership. No global rejection suppression or blanket DOM-null fallback was added.

3. **Deterministic regressions.** `app-shell.test.mjs` gives the real chart task a deliberately delayed mock history reply that is allowed to finish after window close (not withheld by the harness). Cases cover late success, late error, host replacement, queued reload cancellation, and normal visible errors while mounted. Against the old production source: 3 failed / 1 passed, including the exact querySelector exception. With the repair: 4/4 passed. Test-only task access is appended by esbuild in the test harness, never exported by production. No assertion was removed, timeout increased, or new skip introduced.

4. **A second independent lifetime bug in Market State.** The first repaired full Node 22 run still failed (1142 passed / 1 failed / 1 skipped, including the failed-file summary). A focused trace established `$` -> `msRender` -> `msLoad` after the chart test closes its document. `msLoad` now checks the exact mounted host/document as well as its existing request-generation token before applying results, updating error state, requesting subsequent timeframes or rendering. Its busy flag is released without disturbing a newer run. Three additional deterministic disposal tests deliver the held first-timeframe reply after success/error/replacement disposal; they also assert no later timeframe requests and no state mutation. All three fail on the previous code and pass with the repair. Total focused lifecycle suite: **7/7**. Earlier CI success on the Gold-only fix did not supersede that local failure.

## Candidate identity and packaging

Source repair commits: `0d9799bcbf5e` (dependency/Gold) and `d58563cc0ff5` (Market State). UI build: **`babfd7a674eeb`**, byte-identical on Node 22/24. `dist/` (11 files) and local PC page (9 files) verified. Both Windows ZIPs refreshed for dependency/frontend changes and checked against source; runtime/private data excluded as before.

SHA256:
- LOCAL: `e3862117069c88df413bdc4e02135997d0ca7d4a3b860b910b6a66bd9bf9eeb3`
- DEMO: `10b61ab9661ff3559940098b31cd04fe42522d330849aa657b679e1e45edba86`

The legacy DEMO filename does not enable execution. No owner installation was updated. Preserve existing journals, STOP state, private settings and backups; use `START_HERE_LOCAL_PACKAGE.txt` for approved installation/rollback. User-selected rollback remains `c35c8ba6dc2f3dbcb040282bbd74b80f9342ef76`, code only, without restoring older private journals over newer ones.

## Verification

- npm audit: **0 vulnerabilities** after patch; high/critical blocker unchanged.
- Server Node suite with patched ws: **326 tests, 325 passed / 1 existing skip**, no failures.
- Worker runtime with patched ws: **14/14 Node 22**, **14/14 Node 24**.
- Node 22/24 build: both passed, identical build identity and package parity.
- Wrangler dry-run Node 22/24: both passed, no upload/deployment.
- Python 3.11: **181 tests, 179 passed / 2 owner-Windows skips**.
- Chart lifecycle red/green: unfixed 3 failures, repaired **4/4**.
- Final browser checks: **63 route/viewport checks, zero page errors/failed checks, 12 external requests blocked**. Evidence under `docs/screenshots/startup-ci-followup/`; offline Chromium only, all APIs intentionally unavailable.
- Full local Node 22 on the repaired application source: **1146 tests, 1145 passed / 0 failed / 1 existing skip**, plus **402 smoke checks passed**; no asynchronous-after-test or trace errors. Full local Node 24 on `70fc388`: **1146 tests, 1145 passed / 0 failed / 1 existing skip**; no asynchronous-after-test errors. The pre-existing reservation skip remains explained in the master report; no new skips were added. Node 22 used the same final application source before the test-only history-counter scope correction; CI below verifies that correction on both runtimes.

## Read-only staging comparison

A fresh fetch of `https://cloudflare-staging.frednjogu4.workers.dev/build.json` now returns **`b09042b684273`**, source `946678ab3920` (reported build timestamp `2026-12-01T17:13:39+00:00`). This differs from the previously observed `b7a18e48d6bbc` and contains PR #80's saved-session startup fix. The endpoint changed outside the commands run for this follow-up; no manual deployment or deployment workflow was invoked here. A reload can pick up that release without clearing saved data. This manifest alone does not establish the user browser's cached revision or live provider health.

The newer follow-up candidate **`babfd7a674eeb`** is not on that endpoint. Its dependency/lifecycle changes require a separately approved merge/deployment. Existing automatic Cloudflare branch-preview build checks can run after pushes, but they are not proof of production endpoint parity. Offline tests/Worker tests do not establish live staging/provider/Windows/MT5 acceptance. No merge/deploy is performed by this follow-up.

## Intermediate results retained honestly

- The Gold-only repair passed CI run `46918693026`, but the independent local full run subsequently found the separate `msLoad` callback. It was not treated as complete acceptance.
- The combined repair passed Node 22 CI in run `46921391238`; its Node 24 job failed a newly added regression whose assertion counted **all startup API requests**, not just chart-history reloads (13 versus 12); that counter did not identify the extra request as a chart reload. Commit `70fc388` counts the actual history-handler invocations and requires exactly one. The complete state/DOM assertions, request hold, teardown delivery and timeouts are retained. The 7/7 targeted lifecycle suite passed again on Node 24. This corrects measurement scope rather than suppressing the failed condition.

## Final disposition

- **CI green on code/test commit `70fc388b2c33c213b1fa2af6f998b4a7fc3e80fe`**: normal PR run [46923248901](https://github.com/frednjogu4/SHELRICKTECK-ANALYSIS/actions/runs/46923248901) and verification-only dispatch [46923231202](https://github.com/frednjogu4/SHELRICKTECK-ANALYSIS/actions/runs/46923231202) both succeeded. Node 22/24 jobs include clean dependency installation, audit, build, smoke, full suites, workerd, deploy **dry-run only**, and committed-dist parity. Python 3.11/3.13 syntax/unit-test jobs passed. Dispatch was used while the normal push-triggered run had not yet appeared, not to bypass a failed check.
- Both final local Node suites completed with **zero failures**. The original post-teardown errors were fixed in application ownership checks, not hidden with process handlers or test skips. The optional diagnostic listener in the Node 22 run only printed stacks; node:test continued to fail any unhandled rejection, as the initial traced run demonstrated.
- Final dependency audit: **0 vulnerabilities**. All installed ws references resolve to 8.23.1, including Miniflare.
- Final real workerd suites: **14/14 each Node 22/24**; dry-runs passed on both.
- Final Python 3.11: **179 passed / 2 owner-Windows skips** (181 total).
- Final offline Chromium: **63 checks, 0 page errors, 0 failed checks**, desktop/tablet/mobile. Mobile screenshot visually inspected.
- Both archive parity checks, dist verification and PC-page verification passed after all source changes. Hashes above are final for the packaged candidate.

**[PR #82](https://github.com/frednjogu4/SHELRICKTECK-ANALYSIS/pull/82)** is the follow-up from the fixed session branch to main. It is not merged or deployed here. Documentation/screenshots were finalized after the verified code commit without changing application code, dependency manifests or archives.

The specific dependency-audit and async-teardown verification blockers are resolved by the evidence above. This does **not** erase the separate owner Windows/MT5/DPAPI/live-provider/exhaustive-system acceptance boundaries from the master report. No trading action, permission change, STOP reset, private-data deletion, manual deployment or new merge was performed. Pre-existing `docs/screenshots/verification/` was not changed or staged.
