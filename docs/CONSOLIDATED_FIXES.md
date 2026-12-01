# Consolidated fixes — delivery status

## Included in the current working-branch packages

UI Build ID: **b1dcd7813b057**. Build identity reflects UI bytes; documentation
and package-note updates do not require a different UI build.

| Work | Status and limitation |
|---|---|
| MT5 terminal/account/API permission diagnostics | Implemented; independent tri-state flags and timestamp/freshness handling. ON flags do not authorize trades. |
| Bound-account/server mismatch diagnostics | Implemented; masked suffix, bound server and separate match indicators. No reset, account switch or retry. |
| Password convenience | Browser password-manager hints implemented. Browser controls consent/save/autofill; no app-managed MT5 password persistence or auto-login. |
| Sniper Hub | Readiness checklist and read-only monitoring shortcut implemented; misleading arming instructions corrected. |
| Arm Sniper Execution | **NOT IMPLEMENTED AS ENABLED**. Both app and bridge repair locks remain active, and the checkbox is disabled. This package does not fix actual automated-entry enablement. |
| Auto-close / automatic position management | **DISABLED**. No new authorization or change to existing broker SL/TP. |
| MSN Dow/watchlist | External context link only, as approved. No MSN quote/headline ingestion, internal signal generation or execution authorization. |
| Stale-source/TradingView warning | Diagnosed only. Missing source label was misleadingly described as missing timestamp; chart provider/timeframe may differ. **No code fix included.** |
| Protected risk/security controls | Existing policy, account binding, token/origin/loopback guards retained. No risk limit increase. |
| Windows updater | Existing UPDATE_LOCAL_APP.bat shared unchanged. Downloads main, not unmerged branch content. |

## Repository delivery boundary

At reinspection, GitHub `main` is at merge **e21d025** (PR77), with UI build
**b13714746d9fd**. PR76 and PR77 are merged. Commit **680e7a0** (Sniper readiness
and MSN context) remains on the current Arena branch and was not yet present
on main at that inspection. A report that a PC was updated does not establish
which source/build the PC actually runs. Inspect Settings > Build & delivery.

This follow-up consolidates current package notes and startup guidance, retaining
historical notes only under an explicitly superseded heading. Removed current
instructions that implied verified staging parity or a browser switch could
unlock unreleased automation. No runtime policy or launcher code was changed by
this documentation/package refresh. New package delivery is not a live deployment
or a merge.

## Update packages

Both existing archives contain the current canonical working-branch sources,
dist, bridge/PWA copies, existing BAT/PowerShell updaters and updated root-level
instructions. No competing dashboard or update script was created.

- `FREDRICK_AURUM_LOCAL_UPDATE.zip`
  - SHA-256: `84dcafdcc43ec2cba59e20ecb15941c7c2843ec309e71027c6e36362606048ce`
- `FREDRICK_AURUM_DEMO_UPDATE.zip`
  - SHA-256: `3e7bcaf496c5568d61a49a55d964d3fce102a5173643f11a69644b6866fb6460`

Until the working-branch changes are merged, the unchanged BAT updater fetching
main cannot deliver the latest readiness/MSN build. The attached complete ZIP
provides that exact branch package for review/diagnostic installation. Back up
first, disconnect app clients, preserve private configuration/tokens/data, stop
the old bridge before restarting, and use `bridge/START_MT5_AUTH_TEST.bat` for
execution-disabled verification. See `START_HERE_LOCAL_PACKAGE.txt` inside the ZIP.
Do not close positions simply to update or run competing bridges.

## Tests and limitations

Re-ran for this package/documentation refresh:

- **PASS:** Python compileall and full mocked Python suite **139 tests**.
- **PASS:** focused package/updater, Sniper preparation, auth and binding Node
  suites **30 tests**.
- **PASS:** canonical dist **11-file** verification; local page/PWA **9-file**
  parity; both ZIP parity checks; whitespace checks.

For the unchanged runtime/UI at 680e7a0, earlier local verification passed:

- Full `npm run verify`: smoke **402**, Node **1,099 passed / 1 skipped / 0 failed**,
  Worker **14 passed**, Wrangler **dry-run only**.
- Offline Chromium **1440/768/390/320 px** with no runtime exceptions or horizontal
  overflow; readiness sends no bridge commands and does not arm or start scans.

The full six-minute Node/Worker verification was not repeated just for these
text/package-note changes. Fresh follow-up PR CI is not yet verified. Owner-PC
installation, actual broker/terminal/account restrictions, trusted broker/news
validation and live execution remain **BLOCKED / NOT TESTED** here. No broker
credentials, orders, retries, terminal settings, user data, merge or production
deployment were changed/performed during this follow-up. Existing untracked
`docs/screenshots/verification/` was preserved and not packaged.

Detailed reports: `PLATFORM_AUDIT.md`, `MT5_PERMISSION_DIAGNOSTIC.md`,
`MT5_BINDING_RECOVERY.md`, `SNIPER_ENTRY_PREPARATION.md` in this docs directory.
