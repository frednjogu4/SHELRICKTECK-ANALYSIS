# Sniper Entry — automatic read-only market scanner

> **Superseded (14 Dec 2026):** the Sniper Entry interface described here was replaced by the single read-only Sniper Entry dashboard. Modules and tests named below that were removed are listed in [`SNIPER_ENTRY_REDESIGN.md`](SNIPER_ENTRY_REDESIGN.md). This file is kept as a historical record.

> Historical first scanner increment, build b065daa006e9a. The subsequent automatic detailed-analysis/chart extension and its current verification/delivery status are documented in [SNIPER_AUTOMATIC_WORKFLOW.md](SNIPER_AUTOMATIC_WORKFLOW.md). Execution remains unavailable; neither increment completes the requested automatic-trading workflow.

## Delivered behavior

- New independent **Automatic market scanner** bar in the Command Centre.
- Choose **My watchlist** or **All supported markets**, then switch the scanner on. The current application catalogue has 26 supported display symbols; this is not every instrument offered by a connected broker.
- Results update progressively for each symbol and reuse the actual existing `scanSignalsPreferred` analysis service, including its identity/freshness checks and explicitly labelled provider fallback behavior. No production fixture or sample price was added.
- At most two *market scan calls* run concurrently. Each existing market analysis can itself request multiple timeframes. The next cycle starts 30 seconds after the whole previous cycle completes, not every tick or exactly every 30 seconds.
- Each request uses the existing shared M1/M5/H1 closed-candle strategy. BUY/SELL/WAIT remains a versioned analytical result, not a win probability, authorization, or guaranteed instantaneous signal change. Existing series and freshness validation still applies. The switch does not log into or switch broker accounts.
- This lightweight loop does not fetch six supplemental indicator-proof histories for every symbol on every cycle. Supplemental trend/level tiles can remain UNAVAILABLE until selected-market analysis supplies fresh proof. Chart history and the selected-market Analyze button retain their separate validated request path; no chart refresh or proof is falsely claimed from a basic scanner result.
- Rows show provider provenance and candle time. Missing/failed/stale evidence is unavailable or WAIT, never a fabricated signal or order plan.
- The switch starts OFF on mount/reload. It is not restored from browser storage. Changing account identity or scanner universe stops it; returning to the page does not automatically resume.
- Leaving Sniper Entry or hiding the tab stops polling. Two already-issued read-only provider requests may still finish; their results are discarded. Repeated toggling cannot multiply these pending connections.
- A 30-second per-market timeout stops further scheduling. Underlying timed-out reads retain their slots until settlement; no new run starts while they remain unresolved. Failure/restart status is visible.
- Existing watchlist/settings and STOP state are preserved. Only ordinary watchlist edits use the existing watchlist storage key.

## What is deliberately not enabled

**Automatic DEMO and REAL trading remain unavailable.** The UI says so next to the scanner switch. No fake execution toggle, broker order function, order adapter, authorization grant, risk-policy relaxation or STOP reset is introduced by this feature. The scheduler's API has no execution operation.

An account label of REAL or DEMO does not grant permission to submit/close orders. The production v2 execution service, verified broker adapters, durable risk/exposure reservations, account-bound activation, unknown-outcome reconciliation and profit/exit ledger remain incomplete. Flipping release flags cannot implement them.

The user's screenshot shows `CANDLE_SYMBOL_UNRESOLVED` for XAU/USD H4. This feature does **not** guess a symbol suffix, select an ambiguous broker instrument, generate candles, change terminal settings or claim to repair that installed mapping. A failed chart request remains explicit. Analytical public-provider fallbacks, where already available, remain labelled and cannot authorize MT5 trading.

## Implementation

- `src/sniperautoscan.js`: bounded read-only scheduler; frozen scope, non-overlapping cycles, drain-aware stop/restart, timeout, sanitization and explicit lifecycle.
- `src/snipercommand.js`: accessible scanner switch, watchlist/all-catalogue scope, progress/source labels and lifecycle cleanup.
- `src/main.js`: injects the existing read-only scanning service and publishes guarded results to the shared market-reading state.
- `src/snipercommand.css`: responsive navy/gold scanner controls.
- `tests/platform/sniper-auto-scan.test.mjs`: ten new scheduler tests, all injected/synthetic.
- `tests/platform/sniper-command-centre.test.mjs`: two added scanner integration cases; existing assertions retained.
- `tests/browser/sniper-auto-scanner.mjs`: built-UI desktop/mobile offline integration and saved-setting preservation.

The previously pending local document-navigation repair is preserved in `bridge/mt5_bridge.py` and its tests; see `audits/LOCAL_DOCUMENT_NAVIGATION_REPAIR.md`. It is not newly attributed to scanner implementation.

## Verification

- Targeted scheduler + Command Centre: **40 passed** (`/tmp/sniper-auto-scan-targeted.log`).
- Full Python bridge/regression: **228 tests successful, including 2 skips** (`/tmp/sniper-auto-scan-python.log`). All MT5 interactions use test fakes; skips are not broker acceptance.
- Offline built Chromium: **2 checks, 0 page errors**, desktop and mobile. Each selected all 26 supported symbols, completed a scan, displayed explicit unavailable data with provider/API transports blocked, kept execution disabled, stopped/reloaded OFF and preserved a synthetic unrelated setting. Record: `verification/sniper-auto-scanner-browser.json`.
- First browser test attempt timed out because it looked for internal enum spelling `WAITING_NEXT_CYCLE`, while the UI intentionally renders human-readable `WAITING NEXT CYCLE`. Only the new test's label expectation was corrected; the product was not modified and no assertion skipped. Failed log retained: `/tmp/sniper-auto-scanner-browser.log`; final log: `/tmp/sniper-auto-scanner-browser-final.log`.
- Default-concurrency full `npm run verify`: **failed** at existing test `the main live chart includes the four timeframe market-state view and follows its selected market`, which timed out waiting for four tiles. Node completed 1358 tests: 1356 passed, 1 failed, 1 skipped; Worker/dry-run stages did not run after failure. Log retained: `/tmp/sniper-auto-scan-verify.log`.
- The failing chart test passed **unchanged** in isolation (`/tmp/sniper-auto-scanner-chart-regression-isolated.log`). Scheduling/resource contention is a possibility, not a proven cause; no test assertions, timeout values, or chart code were changed to suppress the failure.
- A fresh full pipeline with **all 143 Node test files**, explicit test-file concurrency 2, identical outbound network guard, smoke, Worker and Wrangler dry-run completed successfully; its final outcome is recorded below. This is the historical b065daa006e9a run, not evidence for subsequent source changes.
- Both canonical ZIPs were refreshed after the build and include the new scheduler source. No private runtime is bundled. The initial build is `b065daa006e9a`; final parity/build facts recorded below.

No broker login, order_check, submit/close/modify/cancel, live-market acceptance, terminal permission change, risk-limit change or production deployment was performed. The scanner controls are ordinary application changes, not proof of installation on the owner's PC. Source is saved on the current fixed Arena branch; it has not been pushed or merged in this step, avoiding another automatic hosting publish.

## Final regression and delivery

Build **b065daa006e9a** is frozen and both canonical packages pass parity checks; nine bridge copies match dist. All three protected release/entry policy hashes are unchanged. No private runtime members were found in either package.

The full bounded-concurrency pipeline exited **0**: build; **402 smoke passed**; **143 Node test files / 1358 tests / 1357 passed / 0 failed / 1 skipped**; **14 Worker tests passed**; Wrangler **dry-run only** passed. It includes the previously timed-out chart test unchanged. The initial default-concurrency failure remains recorded above; its root cause is not established and default CI behavior has not been remotely revalidated. No unconditional release-readiness claim is made.

Reproduction: use the same inventory of all `*.test.mjs`/`*.test.js` files in `server/tests`, `tests`, `tests/platform` as `scripts/run-node-tests.mjs`; run Node with `--test --test-concurrency=2` and the existing `scripts/test-network-guard.mjs` inherited through NODE_OPTIONS, then run the normal Worker tests and Wrangler dry-run. No test files, cases, or timeout assertions are excluded or modified by that concurrency setting. Execution log: `/tmp/sniper-auto-scan-full-bounded.log`; machine-readable record: `audits/SNIPER_AUTO_SCANNER_VERIFICATION.json`.

LOCAL package: 2,648,659 bytes; SHA-256 `bd555d873446f13d93bdff2d1f76b646d84d71354cb9d2c8e453229429914ffe`.

DEMO package: 2,648,097 bytes; SHA-256 `a8d3b1cc59194f8cb77771e271e0572bf88aa4c48632dc1305297ae31eecf8ed`.

A private LOCAL review copy was uploaded as `SHELRICKTECH_AUTO_SCANNER_ANALYSIS_ONLY_b065daa006e9a.zip`, Drive ID `1TRFb9YLHn59Bi8c5P1GLgdwou5fO0uEM`. Drive permission listing confirmed one owner permission and no other grantees/public access. This is file delivery, not installation or production deployment.

Follow the packaged `START_HERE_LOCAL_PACKAGE.txt`: back up private runtime, explicitly target the intended installation and use the downloaded ZIP through `AURUM_UPDATE_ZIP_URL`, reviewing the dry-run before any owner-controlled apply. The ordinary updater downloads main, which does not yet contain this scanner; it is not an installation method for an unmerged review build. Do not delete credentials/history/journals/STOP files or terminate unknown processes to install it. Windows acceptance remains unperformed.
