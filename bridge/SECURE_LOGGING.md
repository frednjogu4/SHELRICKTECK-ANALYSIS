# MT5 bridge secure logging and account-data redaction

This is a local bridge diagnostic hardening change. It does not authorize, send, retry or change orders; it does not change broker scope, account binding, execution policy or identity recovery. No deployment or live-broker validation is implied.

## Public diagnostic boundaries

- `bridge/securediagnostics.py` (Python) and `server/lib/bridgediagnostics.js` (JavaScript) provide matching rules for log lines, account/diagnostic responses and browser display. They recursively sanitize nested objects, omit credentials when the boundary requests omission, and suppress exception objects, stacks and traces. Python’s bridge file logger and Node’s backend logger use the shared boundary.
- Passwords, bridge/Deriv/provider tokens, API keys, authorization headers, cookie values, session IDs, phone numbers and private keys are never public diagnostic values. Known runtime secrets and configured secret environment values are replaced if echoed in text; recognized token formats and credential assignments are also masked. Both successful and failed browser diagnostic frames are sanitized; no raw provider response bodies are returned as diagnostics.
- Account/login identifiers are masked (for example `••••7890`); the exact, printable Exness broker server remains available for identity troubleshooting. Hidden server characters are escaped in read-only evidence. A public session reference is a non-authenticating generation fingerprint; it is stable across verified snapshots of a session, and changes when that session is revoked or replaced. It is not the private transport SID or token.
- Diagnostic codes retain a legacy alias when needed: for example `AUTHORIZATION_FAILED` remains the browser/old-client-compatible alias of `AUTHENTICATION_FAILED`; direct Python login still preserves native MT5 code `-6`. Explicit session lifecycle codes remain available to account guards. PID, safe request IDs, masked process/installation labels and terminal folder names needed for local troubleshooting are retained. Full filesystem paths and OS usernames are not shown.
- Every bridge diagnostic has a safe `diag-…` reference, canonical `diagnostic_code` and a `diagnostic` object with a fixed description, UTC timestamp, component, recovery action and intervention classification. The sign-in screen displays the reference and masked evidence without logging a password. Browser disconnect does not clear the bridge’s account binding. A failed login is not retried automatically.

## Local logs and Windows startup

- Primary bridge: when launched as `bridge/mt5_bridge.py`, diagnostics default to `bridge/logs/bridge-<PID>.jsonl`. The process also writes sanitized JSON lines to its console. The Python logger rotates at 1 MiB, keeps five backups, and prunes matching files older than seven days. It also limits retained files from a single process to the configured backups; old process files are pruned by age.
- Local backend: `server/data/diagnostics/backend.jsonl` is owner-private and opt-in on hosted runtimes (set `AURUM_DIAGNOSTIC_LOG_DIR` explicitly if required). The same 1 MiB, five-backup and seven-day limits apply. Python and Node log stores use owner-only POSIX modes or an explicit current-user SID ACL on Windows; failure to secure a file disables that file sink, without printing raw errors. Set `AURUM_DIAGNOSTIC_LOG_DISABLED=1` to disable the primary bridge and backend file logs; console diagnostics still follow the same sanitization policy.
- Windows `START_ALL_LOCAL.bat` filters setup child stdout/stderr line by line and uses `bridge/secure_startup.ps1` to protect the transcript (current-user ACL, inheritance disabled). It removes transcript username, machine and host metadata. It never starts setup if the security filter or initial log protection fails; failures are reported without raw exception output. The local API launcher uses `scripts/secure-api-log.mjs` to filter and bound stdout/stderr; it refuses to launch the child if initial log protection fails. Log filenames are printed without the installation’s absolute path.
- The launchers do not automatically stop or restart an existing bridge or terminal; a conflicting listener is reported as `BRIDGE_MULTIPLE_INSTANCES` for owner action. A bridge/terminal already running is reused only when it satisfies the existing checks.
- Synthetic tests exercise redaction, canonical references, native login evidence, no raw provider output, log rotation and owner-private permissions. Windows ACLs and PowerShell execution are not verified in this Linux sandbox; PowerShell scripts are syntax-checked with a parser. No credentials or real account data were used. Do not share raw logs, passwords or `bridge_token.txt`; share only a diagnostic reference or explicitly redacted evidence.

## Verification

```text
python -m unittest discover -s tests -p 'test_secure_diagnostics.py' -q
python -m unittest discover -s tests -p 'test_mt5_*.py' -q
python -m unittest discover -s tests -p 'test_exness_account_modes.py' -q
node --test tests/platform/secure-diagnostics.test.mjs
node --test tests/platform/mt5-auth-service.test.mjs tests/platform/mt5-connection-error.test.mjs tests/platform/mt5-identity-bound-diagnostic.test.mjs tests/platform/mt5-identity-inspection.test.mjs tests/platform/auth-connect.test.mjs tests/localHosting.test.mjs tests/platform/pc-package.test.mjs
npm run typecheck
npm run build
npm run test:server
npm run test:platform
```
