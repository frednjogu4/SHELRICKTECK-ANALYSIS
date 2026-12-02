# Startup / CI follow-up to PR #80

## Scope

Resolve the newly failing Node CI checks and the outstanding local Gold-chart teardown error. This does not authorize a deployment, new merge, broker mutation or execution-policy change. All production execution remains unavailable. Earlier acceptance boundaries in `MASTER_REPAIR_VERIFICATION.md` still apply. PR #80 was merged at `1c012bfd69a7`; this repair remains on the fixed session branch.

## Proven causes and repairs

1. **CI failed at dependency audit, before Node tests.** GitHub job `143583881946` (run `46915961593`) records successful install, failed `npm audit --audit-level=high`, then skipped verification. Current audit reproduced GHSA-37g9-w4hg-h9qr: unbounded automatic pong responses in ws <8.23.0. Both direct ws 8.22.0 and Miniflare's exact ws 8.21.0 were affected. Direct dependency now requires `^8.23.1`, with an npm `ws: "$ws"` override so Miniflare cannot retain the vulnerable nested version. The regenerated lockfile resolves all uses to 8.23.1. Wrangler was not downgraded and the audit gate was not weakened. `npm ls ws` confirms deduplication; audit reports 0 vulnerabilities.

2. **Actual async chart callback outlived its document.** An instrumented full hosted-markets run reproduced the outstanding failure and established this stack: `$` -> `renderGoldChart` -> `refreshGoldChart`. A pending history request reaches the chart task's `finally` after jsdom closes its window, then rendering queries the destroyed document. Earlier mock-only mitigations were insufficient. `refreshGoldChart` now captures its mounted host/document, verifies ownership before applying success/error state, and renders/reloads only while that exact host remains mounted in that document. Busy/reload flags are released on disposal; queued timers recheck ownership. No global rejection suppression or blanket DOM-null fallback was added.

3. **Deterministic regressions.** `app-shell.test.mjs` gives the real chart task a deliberately delayed mock history reply that is allowed to finish after window close (not withheld by the harness). Cases cover late success, late error, host replacement, queued reload cancellation, and normal visible errors while mounted. Against the old production source: 3 failed / 1 passed, including the exact querySelector exception. With the repair: 4/4 passed. Test-only task access is appended by esbuild in the test harness, never exported by production. No assertion was removed, timeout increased, or new skip introduced.

## Candidate identity and packaging

Source repair commit: `0d9799bcbf5e`. UI build: **`b1e67abd670ba`**, byte-identical on Node 22/24. `dist/` (11 files) and local PC page (9 files) verified. Both Windows ZIPs refreshed for dependency/frontend changes and checked against source; runtime/private data excluded as before.

SHA256:
- LOCAL: `767274e09902cc8f35bc2d1b1d0bf9938e5152a20304f5b905cfe770a229fbd0`
- DEMO: `f7665fbe47f037b4e83c03c89af4551021e360b984aab57d55af404d4b9b39ce`

The legacy DEMO filename does not enable execution. No owner installation was updated. Preserve existing journals, STOP state, private settings and backups; use `START_HERE_LOCAL_PACKAGE.txt` for approved installation/rollback. User-selected rollback remains `c35c8ba6dc2f3dbcb040282bbd74b80f9342ef76`, code only, without restoring older private journals over newer ones.

## Verification

- npm audit: **0 vulnerabilities** after patch; high/critical blocker unchanged.
- Server Node suite with patched ws: **326 tests, 325 passed / 1 existing skip**, no failures.
- Worker runtime with patched ws: **14/14 Node 22**, **14/14 Node 24**.
- Node 22/24 build: both passed, identical build identity and package parity.
- Wrangler dry-run Node 22/24: both passed, no upload/deployment.
- Python 3.11: **181 tests, 179 passed / 2 owner-Windows skips**.
- Chart lifecycle red/green: unfixed 3 failures, repaired **4/4**.
- Final full Node suites, browser and remote CI: pending; results will be appended, not presumed.

Staging still requires an approved deployment to receive the startup fix. Offline tests/Worker tests do not establish live staging/provider/Windows/MT5 acceptance. No merge/deploy is performed by this follow-up.
