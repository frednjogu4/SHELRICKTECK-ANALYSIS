> Superseded recovery procedure: see [`bridge/IDENTITY_REPAIR.md`](../bridge/IDENTITY_REPAIR.md)
> and `docs/MT5_IDENTITY_REPAIR_REPORT.md` for release 21b-identity-repair.1.
> The historical results below are not verification of the current Windows process.

# MT5 bound identity recovery and browser password-manager support

## Scope and outcome

The owner chose **not sure which account is bound** and approved **browser
password-manager support**. No account switch, terminal permission change,
automated entry, automatic position management or broker order was authorized
or performed. Existing automation repair locks remain ON (automation OFF).

The screenshot's `IDENTITY_BOUND` error is a bridge-process identity mismatch,
not a bad-password diagnosis and not the earlier terminal permission warning.
Once a bridge verifies an account/server, it retains that identity for its
process lifetime. Browser disconnect alone intentionally does not release it.
The mismatch rejects login before MT5 account switching. We cannot determine the
owner's bound account or whether the form login/server is wrong from this
sandbox; do not infer which field is wrong from the screenshot.

## Changes

- `bridge/mt5_bridge.py`: authenticated diagnostics now include masked bound
  account suffix and bound server. `IDENTITY_BOUND` replies independently state
  whether the requested account and requested server match. Full account numbers
  and passwords are not added to diagnostics. Nonblocking identity-lock reads
  report unknown while busy. No reset/rebind endpoint, restart, login retry,
  broker restriction bypass or execution-policy change was added.
- `src/mt5binding.js`: text-only masked identity/recovery guidance, rejecting
  unmasked account ids. Unknown diagnostics never assert a verified binding.
- `src/main.js`, `index.html`: guidance displayed in the existing sign-in and
  broker card after a mismatch and on successful diagnostics. Disconnect
  wording now explains that binding persists. Password fields provide standard
  username/current-password autocomplete hints and field names for browser
  password managers; the app does not store passwords or auto-submit them.
  App Forget controls explain browser-managed passwords must be deleted
  separately. Password clearing and explicit login requirements remain intact.
- `tests/test_mt5_auth_service.py`: no-order/no-login/no-reinitialize tests for
  wrong account and wrong server with terminal present/missing; masked read-only
  binding diagnostics. Existing permission, auth, risk and lock tests retained.
- `tests/platform/mt5-binding.test.mjs`: binding guidance, masking, unknown state,
  password-manager field annotations and disabled automation controls.
- `bridge/README.md`: safe local recovery and browser-manager instructions.
- Canonical dist, bridge/PWA copies and both existing update ZIPs synchronized.

## Owner-local next steps (no order required)

1. Install the updated local package while preserving your existing configuration
   and token; merging repository code does not update the Windows process.
2. On an explicit login rejection, compare **Bridge bound identity** suffix and
   server locally against MT5 and your broker Personal Area. Account/server match
   indicators identify which input differs without exposing a full account id.
   Do not share credentials or account details in chat.
3. To keep that identity, enter the matching account and exact server on every
   client. Do not guess another server or automatically reuse credentials across
   accounts. Autofill does not verify the server or REAL/DEMO selection.
4. If you later deliberately choose another account: first inspect/manage
   existing positions directly in MT5, disconnect app clients, stop the old
   bridge, then start a single bridge with `START_MT5_AUTH_TEST.bat`. Authenticate
   explicitly. Do not close positions merely to clear a login warning, run
   competing bridges, or assume browser disconnect resets the binding.
5. On your own trusted PC, Chrome/Edge may offer to save/autofill the MT5 password.
   Saving is browser-controlled, not guaranteed by autocomplete hints. If there
   is no offer, use your browser password-manager settings to manage a local
   entry for `http://127.0.0.1:8788`. This environment has not tested the owner's
   browser save prompt, vault encryption/sync policy or autofill behavior. Never
   enable saving on a shared/untrusted PC. Explicit Connect is still required.
6. The application still never persists plaintext MT5 passwords in localStorage,
   sessionStorage, configuration or logs. Your browser manager has its own
   security/sync settings; the app neither controls nor deletes its saved entries.

## Verification

- PASS: `python -m compileall -q bridge tests`.
- PASS: full mocked Python suite **139 tests**; no real MT5 connector or orders.
- PASS: focused Node auth/permission/binding suites **20 tests**.
- PASS: complete `npm run verify`: **402 smoke**, **1,093 Node passed / 1 skipped /
  0 failed**, **14 Worker passed**, Wrangler deployment **dry-run only**.
- PASS: offline Chromium at **1440/768/390/320 px**, no runtime exceptions;
  repair toggles remain disabled; disconnected refresh does not send a command.
- PASS: local page/PWA parity **9 files**, dist verification **11 files**, both
  update-ZIP parity checks, whitespace checks.
- Initial broad verification failed only because existing release ZIPs had not
  yet been refreshed; refreshed them and reran full verification successfully.
- BLOCKED: owner's actual bridge identity, local package installation/restart,
  broker connectivity and current account/terminal permissions.
- NOT TESTED: native Chrome/Edge save prompt and autofill on the owner's PC.
- NOT PERFORMED: terminal setting changes, real broker login/orders, automatic
  trading, automatic position management, merge or manual deployment.

Build: `b13714746d9fd`. Scratch logs: `/tmp/binding-{python,node-focused,verify-final,browser}.log`.
The prior PR #76 was already merged; these follow-up changes are on the existing
Arena working branch, not a claim that the new changes are installed or merged.
