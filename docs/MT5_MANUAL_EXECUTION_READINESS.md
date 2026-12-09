# Exness MT5 confirmed-manual execution — preparation, NOT enabled

## Owner request and actual status

The owner changed the earlier read-only scope and selected **Exness / MetaTrader 5** for DEMO and REAL trading. The working interpretation is manual trading, with a fresh preview and explicit confirmation before each order; not autonomous trading, Deriv trading, account rebinding, STOP recovery or changes to terminal permissions.

**Requested enablement is incomplete. DEMO and REAL execution remain disabled.** This change is safety preparation, not an activation or deployment. The existing `ANALYSIS_ONLY` release policy and `REAL_EXECUTION_DISABLED` lock are unchanged. No credentials were requested, no broker connection was made, no order was placed and no owner installation or website was modified.

The user-authorized future scope does not establish that the historical November 30 trading implementation was correct. Simply changing release flags would also expose old one-click and retry/deduplication paths without the required independent checks.

## Completed safety prerequisites

### M01 — bind previews to their account and STOP generation

- File: `bridge/mt5_bridge.py:1149–1174,1364–1368,1440–1444` (`_manual_preview_binding`, `handle_order_preview`, `handle_order`).
- Before: `_MT5_PREVIEWS[preview_id]` stored only `created`, `plan` and `signal_context`; the plan contained mode/symbol/size/risk but no snapshot of the original account binding or STOP generation.
- Fix: capture the server-owned account fingerprint, explicit mode and STOP generation. Verify it across preview calculation, when consuming the preview, and immediately before the entry send call. Missing legacy binding fails closed with `PREVIEW_BINDING_CHANGED`. Client-provided identity does not replace server evidence; the fingerprint stays server-side.
- The existing independent locked-account checks remain. In current production defaults all execution is already denied; these are latent prerequisites for a future release, **not a claim that live unauthorized orders were observed**.
- Regression tests cover fake DEMO and REAL mode, identity change, intervening STOP generation, missing legacy binding, and identity change during the final margin calculation. Positive fake tests confirm an unchanged preview can still reach the fake broker exactly once; the fix does not merely reject everything to obtain green.

### M02 — no one-click / no daily-loss override at external dispatch

- File: `bridge/mt5_bridge.py:2295–2312`, `_release_guard`.
- Before: after a hypothetical authorized release, the external `order` registry would pass `direct: true` to the legacy one-click engine.
- Fix: after the release-denial gate, require a well-formed issued-preview identifier, exact boolean confirmation, no direct/one-click mode and no daily-loss override. Failure returns `MANUAL_PREVIEW_REQUIRED` before the engine/send. Lower-level legacy engine regression tests remain intact; no new execution endpoint or broker integration is added.
- The release gate still rejects external order requests by default. Tests exercising a hypothetical authorized release patch only the isolated fake module policy and restore it afterward.

Severity for M01/M02: **Medium latent safety/authorization defects before activation**, not proof of an exploitable live release. No execution release is approved by these two fixes.

## Actual evidence

Commands and logs under `docs/verification/mt5-manual-preparation/`:

```sh
PYTHONPATH=tests python3 -m unittest test_mt5_manual_preparation
node --import ./scripts/test-network-guard.mjs --test tests/platform/november30-rollback.test.mjs server/tests/release-policy.test.mjs tests/platform/order-management-client.test.mjs
python3 -m unittest discover -s tests -p 'test_*.py'
python3 scripts/refresh_local_update_packages.py --check
```

- `before.txt`: 6 tests ran; 6 failure events across the safety cases/subcases. The disabled-release check passed. Mock fill messages are **fake test data**, not actual trades.
- `after-aborted-patch.txt`: retained failed rerun after an atomic patch script refused an ambiguous text match. The source had not been written by that aborted script; no success was claimed.
- `after.txt`: extended 8 tests pass, including negative and positive cases in isolated fake DEMO/REAL contexts. A `REAL fill` line in this file is the fixture's mocked `order_send`, not an MT5 connection or financial action.
- `node.txt`: 8 Node checks pass, including production HTTP/WebSocket denial and unchanged read-only browser transport policy.
- `python.txt`: initial full Python run found 3 ZIP parity failure events because the changed bridge had not yet been synchronized into the two ZIPs; retained as a failure, not hidden. `python-after-package-refresh.txt` is the subsequent full-run result.
- `preservation.txt`: package parity and original private/runtime hash comparison. Four original inventoried files must remain untouched.

The pre-change bridge and both ZIPs were copied into ignored `.arena/mt5-manual-preparation-before/`. The original November rollback source/safety hashes remain in `docs/verification/rollback-november30/source-manifest.json`; its new explicit `safetyAmendments` entry records this later hardening. The rollback regression reverses only these declared changes and still verifies the original baseline hash. No old test was skipped or weakened to permit execution.

## Blocking work before any execution activation

1. **Durable intent protocol and reconciliation:** existing `_MT5_ORDER_REPLIES`, `_MT5_CLOSE_REPLIES` and `_MT5_ORDER_UNCERTAIN` are process-memory state. Persist account-bound intent/reservation/send/outcome evidence before sending; restart, timeout and partial/ambiguous acknowledgements must never permit a blind resend. A journal merely written after sending is insufficient. No automatic recovery/reset endpoint is authorized.
2. **Scoped MT5-only capability:** enabling a global execution flag must not enable Deriv, pending-order mutation, automatic Sniper entries, target closures or management routes. Scope UI and dispatch to verified, explicitly confirmed manual MT5 actions only.
3. **Permission and risk audit at the final boundary:** verify current identity/mode, terminal connection, account and programmatic permissions, API restriction state, quote freshness, symbol/volume rules, required SL/TP, known fees/slippage, net RR at least 2, 0.25% estimated entry-risk cap, 1% daily-loss cap, one account-wide exposure and the three-loss halt. Missing/unknown evidence blocks. Preserve closed-candle/no-repaint and signal provenance gates; do not stretch levels to pass.
4. **Preview/confirmation/session lifecycle and closure audit:** expiry, changed inputs, logout/password/account changes, stale tabs, manual close ownership/confirmation and no callback/target watcher bypass. Authenticated socket or `trade_mode=0` is not authority.
5. **Test-before-activation:** mocked HTTP/WebSocket/UI integration for each allowed and denied operation, durable journal restart/fault-injection tests, full default regression acceptance and package parity. The two pre-existing broader smoke failures from the rollback remain unresolved; they are not green here.
6. **Independent owner-PC acceptance:** installed build identity and private backups, no-send account/permission/quote/preview checks for the intended Exness account on Windows. Any actual DEMO test order requires fresh explicit user authorization at the terminal/application and must not be inferred from the code-development request. REAL activation requires separate reviewed evidence; no safety/performance/fill guarantees are possible.

## Current verdict

**NOT PRODUCTION-VERIFIED; DEMO AND REAL EXECUTION NOT ENABLED.** These changes reduce prerequisites but do not complete the requested enablement. Do not flip `executionAvailable`, manual bridge flags or `REAL_EXECUTION_DISABLED` as an activation shortcut, reset STOP, weaken terminal security settings, paste tokens into chat, or install an old broker-capable ZIP. No independent activation command is provided because the required gates above are not yet implemented/verified.

## Final local receipt for this preparation increment

- New Python safety tests: **8 passed**. Complete Python suite after ZIP refresh: **242 tests, OK, 2 existing skips** (`python-after-package-refresh.txt`). The 2 skipped tests are not certified.
- Final focused Node tests: **17 passed / 0 failed** (`node-final.txt`), including unchanged default financial-mutation denial, updater parity and original rollback source verification with the explicit reversible amendment.
- No new frontend build was needed for bridge-only hardening; the previously verified UI build remains `bd77600c3165a`. This is not a claim of browser verification of a trading UI, which has not been enabled.
- Both update ZIPs are refreshed and checked; the installed owner application remains untouched. Original private/runtime-file SHA-256 preservation and `git diff --check` results are recorded in `preservation.txt`.
- The old 2 broader smoke failures remain open. Full default Node and live Windows/MT5 acceptance were not rerun or certified for this increment. No merge, push, deployment, live order, STOP reset or terminal-permission change.
- **Overall: NOT PRODUCTION-VERIFIED; requested DEMO/REAL enablement incomplete and disabled.** Risk estimates, stops and confirmation checks cannot guarantee a maximum realized loss or a fill price.

## Subsequent PR-preparation checkpoint

The owner approved preparing the current safety-adapted changes for a new PR (not activating the separately delivered historical execution archive). The previously failing two smoke checks are now resolved **without changing or skipping the smoke tests**: actual index navigation and connection-success messages now describe release denial, rather than implying broker authentication permits execution. `tests/platform/restoration-execution-notices.test.mjs` ran red (2 failures) before the fix; it and the source-restoration guards pass after. The historical source manifest records the actual notice adaptations. `docs/verification/pr-preparation/smoke.txt` records **402 PASS / no failures**; `notices-before.txt` and `notices-after.txt` retain the before/after evidence. Earlier smoke-failure receipts in this document remain historical evidence, superseded only for those checks. Full-suite/remote CI acceptance is a separate gate, not established by smoke success. Historical archives under `downloads/` are excluded from Git and are not part of this release. Execution remains disabled.

## Completed full-run gate — draft only

The PR-preparation full run completed: **1579 default Node cases / 1519 passed / 59 failed / 1 skipped; `npm run verify` exits 1.** The old smoke failures are fixed (402 pass, unchanged tests), but additional restoration integration/lifecycle/feed regressions block merge. `docs/verification/pr-preparation/RESULTS.md` and `failures.json` contain the current verdict and every failing case. Separate Python (242 total, OK, 2 skips), Worker (14 pass), npm audit (0 reported vulnerabilities), Wrangler dry-run and offline browser checks do not override the failing full gate. Prepare a **draft PR only**; no merge, deployment, owner-PC installation or trading activation. Historical workspace downloads are excluded from Git.
