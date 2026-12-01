# Bridge connectivity reporting repair and updated ZIP

## What was established

The pasted UI help text alone does **not establish the Windows connectivity
root cause**. The app had a demonstrable reporting defect: its Exness login catch
replaced any error containing `unreachable`, `timeout`, `refused`, `closed` or
`blocked` with generic Bridge not reachable help. This could hide a valid bridge
reply about broker restrictions, terminal attach or authentication. HTTPS pages
were also told the browser was blocking access and the bridge was fine without
supporting evidence. Some guidance suggested weakening browser/antivirus security.

No owner-PC process, ports, permissions or real credentials are available here.
An unavailable bridge, wrong/stale installation, protocol response, authentication
rejection and uncertain submitted-login outcome must remain distinct diagnoses.

## Changes

- `src/mt5connection.js`: pure formatter distinguishes specific bridge replies,
  health transport failure, unexpected protocol reply, uncertain authentication
  outcome after submission, and local request/validation errors. No network calls,
  credentials, automatic login/order retries or security bypasses.
- `src/main.js`: login UI uses the formatter with `textContent`, not a keyword
  regex or speculative HTTPS HTML. Health stage/state is preserved in errors.
  Both Exness connection surfaces use the same diagnostic guidance. Existing
  Test bridge UI now calls diagnostics with `null` credentials, regardless of
  filled MT5 account/password fields; it never reads those fields in that handler.
- `src/bridge.js`: health requires the expected `pong` instead of accepting any
  non-error reply. Retains observed protocol failures instead of later labeling
  them pure unreachability. Failed connection errors include whether login was
  submitted, so an uncertain outcome is not mislabeled as a stopped bridge.
  Removed speculative connection guidance and advice to weaken security. The
  existing no-credential-replay guard and token/origin/host boundaries are retained.
- `index.html`: Test connection only (no login / orders) and safer same-PC/auth-test
  startup guidance. A local page on8788 and dedicated socket on8787 are separate;
  a rendered page alone does not prove MT5 authorization.
- `bridge/mt5_bridge.py`: comment-only clarification of legacy error-wording
  compatibility. No change to terminal settings, permissions or execution policy.
- Tests: new `tests/platform/mt5-connection-errors.test.mjs`; strengthened auth
  outcome test; updated Node/Python attach and smoke assertions from the obsolete
  UI replacement contract to preserving specific errors. Legacy bridge wording
  remains regression-tested for older installed clients.
- `LOCAL_UPDATE_NOTES.txt`, `START_HERE_LOCAL_PACKAGE.txt`, canonical dist/bridge/PWA
  copies and both existing ZIPs synchronized for build **b2f926fb531e2**.

## Safe owner-local check

1. Download/extract the COMPLETE ZIP, not just app.html or a BAT. Back up existing
   configuration and data. Do not copy another installation's token/path files.
2. Inspect open positions in MT5; disconnect app clients and stop the old bridge
   before starting the updated one. Do not close positions merely to update.
3. Start `bridge\START_MT5_AUTH_TEST.bat` from the extracted installation, and keep
   its startup window open. This disables manual bridge execution as well as the
   independent existing automated-entry/auto-close locks. Do not run competing
   bridges. Credentials/configuration are not reset by this repair.
4. On the SAME Windows PC, open `http://127.0.0.1:8788/app`, press Ctrl+F5, and check
   Settings > Build & delivery for **b2f926fb531e2**. Do not use file://app.html or
   the hosted page to diagnose this local route.
5. In the MT5 broker card use **Test connection only**. It can test the locally
   configured bridge token but never submits MT5 account/password/login or orders.
6. If the local page cannot open, inspect the startup window first. If the page
   opens but health fails, inspect the first failed test/startup line; do not
   infer the browser, terminal or password is at fault. Share only that reviewed,
   redacted failure line, never passwords, tokens, account ids or whole raw logs.
7. No need to disable firewall/antivirus, add arbitrary origins, allow insecure
   content or bypass broker restrictions. Actual owner-local service/port/network
   issues remain unresolved until observed. Do not test with an order.

The existing BAT updater fetches main, not unmerged PR78 content. This supplied
ZIP contains current working-branch fixes; no merge or deployment was done.

## Results

- PASS: full `npm run verify`: **402 smoke**, **1,105 Node passed / 1 skipped /
  0 failed**, **14 Worker**, Wrangler deployment **dry-run**.
- PASS: focused connectivity/auth/package/attach regression **25 tests**.
- PASS: Python compileall and mocked Python **139 tests**, repeated after final
  package-note synchronization.
- PASS: offline Chromium **1440/768/390/320** with no runtime exceptions/overflow;
  disabled automated-entry/auto-close controls retained.
- PASS: dist **11 files**, local bridge/PWA parity **9 files**, both ZIP parity
  checks, whitespace checks.
- The first full run rejected six smoke assertions requiring the old speculative
  guidance; assertions now require safe, evidence-based error distinctions.
  No broker validation or security guard was weakened to pass tests.
- BLOCKED: the actual Windows bridge/startup/network cause and owner-local broker
  authorization. Browser diagnostics cannot establish these without observations.
- NOT TESTED: live Windows startup, broker authentication/data/execution.
- NOT PERFORMED: real broker orders, terminal changes, automated entries, automatic
  position management, credential/config changes, PR merge or manual deployment.

ZIP SHA-256:
- LOCAL: `132e755da3e76fe9e03c5cbc1a6d04159c17b2a8e6789c0dbd400f15162ca04a`
- DEMO: `8dacff1de44663a76cf3fe94c8e8882148ca5de1ae1255f6721878df8e4077c8`

Scratch logs: `/tmp/bridge-reachability-{focused,regression,verify-final,python-final,browser}.log`.
Previous reports remain historical evidence; these build IDs and ZIP hashes
supersede prior consolidated package delivery identifiers, not its safety limits.
