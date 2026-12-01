# MT5 permission diagnostic-only repair

## Outcome

**Permission reporting repaired; owner-local MT5 cause remains BLOCKED / NOT VERIFIED.**
No dashboard redesign, terminal setting changes, broker login from this workspace,
orders, order retries/queues, automated entries, automatic closes, merge or deployment
were performed. Existing risk thresholds, execution guards, auth-test mode,
loopback/token/origin protections and the automation repair lock are unchanged.

## What the reported message establishes

The supplied message originated in `_mt5_manual_account_gate` in
`bridge/mt5_bridge.py`. That branch runs after the existing account-trading and
broker-connectivity checks and tests `terminal_info().trade_allowed`. A falsy or
missing terminal flag produces the warning and returns before order submission.
It is **not** a test of the app's automation toggle, and it does not establish a
bad password, investor-password use, or a particular broker restriction.

The exact state of the owner's Windows terminal cannot be established from this
Linux workspace. A fresh owner-local snapshot is needed to distinguish an OFF
terminal flag from missing connector evidence and other restrictions. No flag
was enabled to make this warning disappear.

### Reporting defects found and repaired

1. Authentication's `read_only` / `trade_allowed` reply used only the account
   permission, even when terminal/API permission was OFF or unavailable. The
   response now conservatively aggregates all six permission/identity checks;
   `account_trade_allowed` separately preserves the account evidence. These are
   diagnostic flags, not order authorization or a changed execution policy.
2. Diagnostics omitted terminal Algo Trading, the external Python API restriction,
   account programmatic permission, observation time and stale-status semantics.
3. Diagnostics used a check-then-read lock pattern and could silently present a
   cached connected state during login/terminal attach. They now acquire the
   existing locks nonblockingly, do no connector reads while busy, and mark cached
   evidence BUSY, STALE, REFRESH_FAILED or UNKNOWN rather than current permission.
4. Authentication success toasts could call manual execution and position closing
   “active” without current permission evidence. They now describe authentication
   only and explicitly retain risk checks and per-order confirmation.

## Independent evidence

| Field | Meaning | Permitting flag value (not authorization) |
|---|---|---|
| `terminal_connected` | Terminal's broker connection | `true` |
| `identity_verified` | Current account matches bound Exness login/server/company | `true` |
| `terminal_trade_allowed` | Terminal Algo Trading/programmatic permission | `true` |
| `terminal_tradeapi_disabled` | External Python trading API restriction | `false` |
| `account_trade_allowed` | Account trading permission | `true` |
| `account_trade_expert` | Account programmatic/EA permission | `true` |

Missing/nonboolean fields remain UNKNOWN. Evidence expires after 45 seconds;
connector exceptions are suppressed without exposing raw messages. Failed or busy
refreshes retain an explicitly historical timestamp; no cached flag is assessed
as a current pass. Even all permitting flags return `entry_authorized: false` and
`FLAGS_ON_NOT_AUTHORIZATION`. App automated entries and automatic position
management are separately reported as `DISABLED_DURING_REPAIR` from the existing
bridge lock, not inferred from MT5 terminal flags. Legacy `execution_enabled`
means bridge capability only; it does not grant permission.

## Owner-local observation (no order required)

1. Do not submit another order to test this warning. Inspect existing positions
   directly in MT5 if needed. Keep credentials, account identifiers and the bridge
   token private.
2. For execution-disabled verification, stop existing bridge processes first and
   use the existing `bridge/START_MT5_AUTH_TEST.bat`. This disables manual bridge
   execution as well as the standing automation lock. Do not start competing
   bridges against the same terminal.
3. If authentication is needed, perform it explicitly on the owner's PC only,
   using the local app or existing `bridge/verify_mt5_auth.py` utility. The utility
   requires auth-test mode, hidden local password input and explicit consent;
   it does not place orders. This repair has not run that owner-only procedure.
4. In the existing Automation → Exness / MT5 broker card, inspect **Read-only MT5
   permission diagnostics**. **Refresh permissions only** uses the already
   authenticated transport. It never logs in, initializes MT5, changes settings,
   or replays an order. It makes no bridge request when disconnected. Successful
   existing account refreshes also refresh this read-only diagnostic.
5. Compare the reported flags with MT5's connection indicator, Algo Trading state,
   and Tools → Options → Expert Advisors → “Disable automated trading through the
   external Python API”. Inspect only: do not enable anything merely to clear a
   warning. `tradeapi_disabled=true` is a restriction even if Algo Trading is ON.
6. Account `trade_allowed=false` or `trade_expert=false` is an independent account
   restriction. Investor access is one possible explanation, not a diagnosis.
   Confirm account permissions with the broker locally; never bypass them.
7. After any owner-authorized local change, use the read-only refresh again and
   check observation time/freshness. ON flags do not enable app automation and do
   not establish successful execution, strategy quality or live-data readiness.

## Changed files

- `bridge/permissionstatus.py`: pure tri-state evidence/freshness/check assessment.
- `bridge/mt5_bridge.py`: read-only observation, lock-safe refresh, conservative
  login permission reporting and clarified terminal warning; no execution-policy
  or risk-threshold changes.
- `bridge/verify_mt5_auth.py`: primitive allowlist for the new permission evidence.
- `src/mt5permissions.js`: safe text-only presentation, browser-side expiry and
  disconnect/refresh-failure handling.
- `src/bridge.js`: diagnostics frame on existing authenticated transport.
- `src/main.js`, `index.html`: status panel in the existing broker card and
  permission-only refresh; corrected success messages, no duplicate dashboard.
- `tests/test_mt5_auth_service.py`, `tests/platform/mt5-auth-service.test.mjs`,
  `tests/platform/mt5-permissions.test.mjs`: mock-only regression coverage.
- `scripts/audit-dashboard.mjs`, `docs/verification/mt5-permission-layout.json`:
  offline responsive/disconnected-refresh evidence; audit navigation selector
  corrected to the actual Overview view.
- `bridge/README.md`: owner-local diagnostic guidance.
- Canonical `dist` / bridge page / PWA copies and both existing update ZIPs:
  synchronized build artifacts, not a separate implementation.

## Verification

| Check | Result |
|---|---|
| Python compileall | PASS |
| Full mocked Python suite, including release-package parity | PASS — 137 tests |
| Focused Node auth/permission suites | PASS — 16 tests |
| Chromium offline 1440 / 768 / 390 / 320 px | PASS — one diagnostic panel, no horizontal overflow or runtime exceptions; disconnected refresh sends no bridge request |
| Canonical dist, bridge/PWA and update-ZIP parity | PASS |
| Full `npm run verify` | PASS — smoke 402; Node 1,089 passed / 1 skipped / 0 failed; Worker 14 passed; Wrangler dry-run passed |
| Owner Windows terminal flags, broker/account restriction cause | BLOCKED — no owner-local evidence |
| Real broker authentication/data/execution | NOT TESTED |
| Production deploy / PR merge | NOT PERFORMED |

The first broad test attempt correctly rejected stale release ZIPs and an exact
warning-phrase smoke assertion. ZIPs were refreshed, and the clarified warning
retains the app-automation-disabled wording; no control was weakened to pass.
The full Node run outlived the foreground tool timeout and continued in its
original process; no duplicate verification run was started.

Build ID: `bb008290c4e37` (canonical UI). Final update ZIP SHA-256:

- LOCAL: `d8950716fc07cd9875b47a3c420da1a2a3d3ca8cdd5f5a23cfce0babb6d962dc`
- DEMO: `9c572f86336f51599d2014eea46014d441449dabc86760e525287c712c124987`

Full verification logs were retained in sandbox `/tmp/mt5-diag-verify.log`,
`/tmp/mt5-diag-python-final.log`, `/tmp/mt5-diag-node-focused.log` and
`/tmp/mt5-diag-browser.log` (scratch logs are not committed).

### Follow-up verification

Reinspection confirmed the existing implementation at commit `26f40a6` meets
this diagnostic-only request; no duplicate repair or execution-policy change was
needed. Re-ran Python compileall and the full mocked Python suite (**137 PASS**),
focused Node auth/permission suites (**16 PASS**), local page parity (**9 files**),
both ZIP parity checks and whitespace checks: **all PASS**. Existing untracked
`docs/screenshots/verification/` was preserved untouched; credentials and local
configuration were not modified.

GitHub CI for `26f40a6` is now verified **PASS**: full build/test/dry-run on
**Node 22 and Node 24**, and mocked bridge suites on **Python 3.11 and 3.13**.
Evidence: https://github.com/frednjogu4/SHELRICKTECK-ANALYSIS/actions/runs/46518472838 .
The PR also reports a successful external `Workers Builds: cloudflare-staging`
check; this is not evidence of owner-local MT5 connectivity or operational
acceptance, and this repair did not trigger a manual deploy or merge.

These mock/offline/CI results do not establish broker readiness. The owner's
current terminal/API flags and account restrictions remain **BLOCKED / NOT
VERIFIED** until inspected locally without submitting an order. The prior
comprehensive operational acceptance blockers in `docs/PLATFORM_AUDIT.md` still
apply.
