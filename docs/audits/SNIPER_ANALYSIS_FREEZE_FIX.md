# Sniper Entry: read-only analysis freeze repair

## Finding

The reported Cloudflare page is the Sniper Entry / broker hub (`view-automation`), not the separate Sniper scanner page. Its `sniperDemoReview` button inherited `createDemoSniperUI`'s broker/account/hosted execution gates. A disconnected hosted visitor therefore could not request public read-only analysis. This was a disabled control, not evidence of a working request that had stalled.

## Changes in this repair

- Added a clearly separate read-only analysis card and supported-market selector to the actual broker-hub page.
- Added `src/sniperanalysisui.js`, a small UI controller with no broker command or execution dependency. It calls the existing `scanSignalsPreferred` analysis pipeline: local Exness-first analysis when available, otherwise the existing labelled public fallback.
- Both the new card button and the existing read-only analysis button use this independent controller in the current analysis-only release. The existing broker controller and its permission checks remain intact for protected broker operations.
- Added READY / LOADING / WAIT / UNAVAILABLE / ANALYSIS AVAILABLE states, a 30-second UI deadline, and explicit retry availability. A timed-out request is not automatically retried. Underlying read-only work may finish later; generation checks prevent it from overwriting a timeout or another market's displayed result.
- Changing the selected market clears the previous displayed reading and invalidates its pending request. Duplicate clicks while busy do not start another request.
- Results identify the market, supplied source, timeframes, provider candle timestamp when supplied, and reason. Existing freshness/withholding checks run again at presentation. WAIT/unavailable results do not render placeholder entry/SL/TP references.
- Provider text is rendered using text nodes, not HTML. Thrown exception messages are not exposed in the new error display.
- Rebuilt browser/PC delivery files and refreshed both canonical local-update archives.

## Safety and preserved work

No execution policy, broker authorization, account identity, permissions, risk limits, emergency STOP, order submission, cancellation, modification or closure path was enabled or relaxed. No actual terminal/broker operation, login, updater, STOP release, deployment, push or merge was performed. Existing dirty work predating this request was preserved; the whole working-tree diff must not be attributed to this repair. The main page/source before this change are retained under `.arena/sniper-button-before/`.

## Verification

- Focused analysis, sizing, market-scope and existing restored-DEMO adapter/controller suites: **29 passed, 0 failed** (`/tmp/sniper-button-adapter-sizing-corrected.log`). Covers public analysis with execution locked, timeout/retry/late completion, market changes, stale/empty/failure responses, safe text rendering, duplicate clicks, WAIT references and scrolling feedback into view when using the original lower-page button.
- Real bundled application / mocked Worker hosted broker-hub scenarios: **2 passed, 0 failed** (`/tmp/sniper-button-complete-integration.log`). Checks hosted guest analysis and fully unavailable providers, with execute/auto-close still disabled.
- Offline Chromium: **3 scenarios passed, 0 page errors**, desktop, mobile and mobile with the browser STOP flag. All API/provider/socket traffic was blocked. Analysis remains available, unavailable-feed feedback is explicit, retry works, execution stays locked and there is no horizontal overflow. Evidence: `docs/screenshots/sniper-analysis/verification.json` and sibling PNGs. Reproduce with `scripts/verify-sniper-analysis-browser.mjs` and externally installed browser dependencies.
- Browser diagnostic development: its initial predicate incorrectly classified every POST as a financial mutation, including the existing startup `/api/local-session` request and read-only `/api/signals/scan` requests. That initial check failed in all three scenarios (`/tmp/sniper-button-browser.log`); request inspection (`/tmp/sniper-button-browser-requests.log`) identified only those two paths. The final check retains all blocked non-GET attempts and requires every one to be an exact POST to those paths; no unexpected/broker mutation request is permitted. All such requests were intercepted and aborted throughout; no actual authentication or financial state was changed. Final rebuilt-page result: `/tmp/sniper-button-browser-complete.log`.
- ZIP verification initially correctly reported the newly added browser verification script missing from both archives. Both were refreshed; byte-parity check then passed.
- Full Python unit discovery: **221 tests, 219 passed, 2 skipped** (`/tmp/sniper-button-python.log`); broker/MT5 operations are mocked in these tests, not real fills.
- Release package Python tests: **4 passed** (`/tmp/sniper-button-latest-package-tests.log`).
- Distribution check: **11 files passed**; PC mirror check: **9 files passed**. `git diff --check` passed.
- First full `npm run verify`: **failed**, 1,250 Node tests / 1,246 passed / 3 failed / 1 skipped (`/tmp/sniper-button-verify.log`). The existing extracted broker-adapter tests found `INSTR is not defined` because the public-analysis setup had been added inside the extracted broker initializer. The public-analysis initializer was moved into its own function, called independently at application startup, and the unnecessary cross-controller paint hook was removed. The existing tests and assertions were not changed; all three then passed with the analysis/controller suites.
- An intermediate corrected full run (`/tmp/sniper-button-verify-corrected.log`) was stopped before completion to include the final feedback-scroll usability change. It is not a completed pass.
- Second completed `npm run verify`: **failed**, 1,251 Node tests / 1,249 passed / 1 failed / 1 skipped (`/tmp/sniper-button-verify-final.log`). Existing sizing-control tests extract the single function between `paintSniperSizingHelp` and `initializeRestoredDemoSniper`; placing the new initializer between those declarations broke that test's expression parsing (`Unexpected token 'function'`). The new initializer was moved before the sizing helper, retaining both original boundaries. No existing tests or assertions were changed. All 29 focused analysis, sizing, market-scope and broker-adapter/controller tests subsequently passed.
- Latest full `npm run verify`: **PASSED (exit 0)**, log `/tmp/sniper-button-verify-complete.log`: production build, smoke checks, **1,251 Node tests / 1,250 passed / 0 failed / 1 skipped**, **14/14 Worker tests**, and Wrangler deployment dry-run all passed. Both earlier completed full-run failures remain recorded above; they were corrected without changing existing test assertions.

## Delivery / acceptance boundary

Working build: `b5858ca7df58f`. Both `FREDRICK_AURUM_LOCAL_UPDATE.zip` and `FREDRICK_AURUM_DEMO_UPDATE.zip` contain this local repair. The existing `.bat` updater downloads GitHub main and does not install unpublished working-tree changes.

The screenshot's Cloudflare build is not updated by these local edits. No live deployment or owner Windows installation has been performed, and live provider availability is not established by offline/mocked tests. A real feed outage should now be reported as UNAVAILABLE rather than an apparently frozen control. Automated/manual execution and auto-close intentionally remain unavailable in this release.

Structured counts, browser observations and final source/package SHA-256 hashes are recorded in `SNIPER_ANALYSIS_FREEZE_VERIFICATION.json`.
