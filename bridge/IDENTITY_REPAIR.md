# Identity repair 21b-identity-repair.1 — owner-local procedure

## What is known, and what is not

`IDENTITY_BOUND` compares the submitted account/server with the bridge's
in-memory, process-lifetime binding. Both NO means both submitted values differ
from that binding. It does **not** mean both differ from the MT5 terminal now
visible on the PC, and does not diagnose a password failure. Browser disconnect
does not release the binding. No identity-reset endpoint exists.

The repository repair fixes an input-event-only synchronization gap between the
two forms and unsafe launcher behavior (forced port-owner termination and
replacement of a configured terminal path). None of these is proof of the
specific cause on your PC. Windows process/terminal evidence is still required.
The agent's Linux sandbox cannot inspect your Windows localhost.

This release hard-codes AUTH TEST MODE ON: REAL and DEMO access are read-only;
orders, previews for execution, closes, pending changes, automated entries and
automatic position management are disabled. Environment variables cannot opt
out. Existing terminal settings and broker positions are not changed.

## Inspect first — no login or restart

1. Keep the current installation, configuration, credentials, data and journals.
   Do not run an updater or startup launcher merely to diagnose the running
   process: legacy launchers may kill it. Do not delete identity/session records.
2. From a local console in the installed package folder run:
   `python bridge\inspect_bridge.py`
   Use your installed Python executable if `python` is not on PATH. If the old
   installation lacks this file, copy **only** `inspect_bridge.py` beside its
   `mt5_bridge.py` before running it. It uses standard-library modules only;
   it never imports MT5, initializes a connector, submits a login or writes files.
3. Inspect locally: bridge PID(s), Python executable, script location, listeners
   on 8787/8788, terminal executable paths, saved path and current-shell override.
   Two port owners, multiple bridges, inaccessible process paths or unknown
   owners require owner investigation; do not choose/kill a PID automatically.
   Inventory failure is UNKNOWN, never proof that no duplicate exists.
4. When port ownership is recognized, the inspector sends only a token-protected
   `diagnostics` request to fixed loopback, with proxies and redirects disabled.
   It never prints raw process command lines or tokens. Older bridges will not
   provide new runtime/terminal identity fields; missing values are UNKNOWN.
   The old process cannot report facts it was not built to expose.
5. In the updated app, compare separately:
   - requested account/server versus bridge binding;
   - current terminal account/server versus bridge binding;
   - requested account/server versus current terminal (mismatch response);
   - configured installation versus attached terminal directory.
   CURRENT evidence is a read-only point-in-time snapshot, not broker login or
   execution authorization. BUSY/REFRESH_FAILED/UNKNOWN is not a match.
6. If both requested-vs-binding values are NO but requested-vs-terminal values
   are YES, the bridge binding is stale relative to the terminal. If the terminal
   matches the binding but not the submission, inspect the submitted form and
   browser autofill. If both differ, inspect all three identities independently.
   Compare exact server names locally in MT5/Personal Area; never guess a server.
   The UI never restores a missing submitted field from hidden forms/storage.
7. Do not share account numbers, passwords, tokens, raw command lines, HAR files
   or local filesystem paths in chat. Keep full local output on your trusted PC.

## Restart ONLY after the owner confirms

The agent has NOT performed or received confirmation for a Windows restart.

1. First inspect existing positions directly in MT5. This procedure does not
   require closing any position or changing MT5 permissions/account/settings.
2. Confirm locally: **“I have inspected the PIDs and terminal installation,
   intend to keep this terminal/account, authorize stopping only the identified
   bridge, and want the read-only repair release.”** If unsure, stop here.
3. Disconnect all PC/phone app clients. Close the **identified bridge console**
   normally (Ctrl+C). Do not close/restart MT5, kill arbitrary port owners, run
   multiple bridges or rely on browser Disconnect to clear process memory.
   If no identifiable console is available, ask a trusted Windows administrator
   to inspect it; no forced termination command is part of this procedure.
4. Verify the old bridge PID has exited and ports 8787/8788 have no listeners.
   Use the inspector again. With no listener it intentionally reports BLOCKED
   and sends no authenticated request. Do not stop an unrelated service.
5. Extract the versioned ZIP to a **new empty directory**, not over the running
   installation. Retain the complete old folder as a backup. Check
   `REPAIR_MANIFEST.json` and `SHA256SUMS.txt` against your downloaded release.
   The manifest identifies the dirty working-tree source via per-file hashes;
   its base Git commit alone is not a claim that these changes are committed.
6. Copy your existing `bridge_token.txt`, `terminal_path.txt`, local environment
   configuration and any required data/journals to the matching paths in the
   new folder **locally**, preserving originals and access controls. Never paste
   these into chat. Do not replace them with sample defaults. Preserve any
   external journal path in your existing environment. Do not run the legacy
   automatic updater/restart flow for this repair.
7. Open the intended already-authenticated MT5 terminal manually. Verify the
   saved executable path against that actual installation. If incorrect, the
   owner must explicitly correct the local setting; retain a backup and do not
   let discovery substitute another running installation. A conflicting shell
   `AURUM_MT5_PATH` is authoritative and must be reviewed explicitly.
8. Start exactly one `bridge\START_MT5_AUTH_TEST.bat`. The repaired launchers
   refuse occupied bridge ports and unverified paths rather than killing or
   falling back. Selecting a previously unconfigured path requires local YES;
   a closed terminal requires explicit YES before launch. No account credentials
   are collected by terminal discovery.
9. Run the inspector again. Confirm `bundle=21b-identity-repair.1`, expected PID,
   equal loaded/disk bridge SHA-256, matching terminal installation,
   `auth_test_mode=true`, and `execution_enabled=false`. Check the UI build
   against `REPAIR_MANIFEST.json` and `/build.json`. Do not accept a page build
   alone as proof that the Python process was updated. No startup task is added.
10. Open `http://127.0.0.1:8788/app` in a fresh tab or reload the installed PWA.
    Review the visible account, exact server and REAL/DEMO mode. Connect only
    through an explicit owner action. Restart alone never authenticates the app
    or automatically submits stored credentials. No automatic retries/rebinds.
11. Confirm read-only data and diagnostics. Do not test an order, close, pending
    change or automation. If identity/path differs, stop and inspect; do not
    repeatedly restart to force a binding. Rollback is an owner decision only;
    an older package may not have this release's execution lock.

## Remaining Windows verification

Native Windows CIM/port inventory and permissions; named-mutex duplicate launch
protection (including launching two instances simultaneously); terminal path
mismatch/cancellation and saved-path preservation; loaded build SHA/PID; actual
MT5 identity comparison; Chrome/Edge autofill and PWA cache refresh; owner-confirmed
restart and explicit read-only authentication. Mock tests do not establish any
of these facts about the owner's current installation.
