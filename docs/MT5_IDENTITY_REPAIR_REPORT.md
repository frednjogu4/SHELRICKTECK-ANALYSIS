# MT5 stale identity binding repair report

Date: 2026-12-01 UTC  
Repository: `frednjogu4/SHELRICKTECK-ANALYSIS`  
Branch: `arena/3ffe302e-shelrickteck-analysis`  
Base commit: `abd992457bc4c17f6b6882b0b2c206d1c9cacea8`

## Outcome and evidence boundary

Repository repair and a matching Windows-compatible ZIP are complete. **The
owner's Windows installation has NOT been inspected, updated, restarted or
verified by this agent.** No owner restart confirmation has been received.
The sandbox is Linux, had no running MT5 bridge/app, and its
`http://127.0.0.1:8788/app` refused connection. Sandbox localhost is not the
owner's PC. No private Windows process information or credentials were available.

No identity record was reset; no authentication bypass, broker login, order,
close, pending modification, terminal setting change, automatic management,
production deployment, commit or push was performed. Python connector tests
use mocks; Node tests use the repository's outbound-network guard.

## Root cause: established facts versus owner-local diagnosis

The reported bound suffix `••••1523` and server `ExnessKE-MT5Trial10` are
user-provided observations, not newly measured evidence.

**Why both comparisons say NO is established by source inspection:**
`_binding_diagnostics` compares the normalized request's numeric login and
case-insensitive exact server against `_LOCKED_LOGIN` / `_LOCKED_SERVER`.
These are an earlier verified identity retained for the bridge process's
lifetime. They are not a query of the currently visible MT5 terminal. Both NO
means both submitted fields differ from that process binding. Browser disconnect
does not release it. Password failure cannot be inferred from this error.

**The specific incident's trigger remains unverified.** The owner's statement
that the form matches the terminal is consistent with a stale bridge binding,
but duplicate installations/processes or a stale form must be distinguished
locally. The repair does not guess which account/server should be used.

Source inspection found three concrete gaps:

1. The two frontend forms synchronized only on `input` events. Browser autofill
   or programmatic changes can leave them inconsistent. Each Connect handler
   already read its own form directly; **no evidence was found that stored
   identity silently overrode that form during submission.** The fix makes
   submitted DOM fields authoritative and synchronizes non-secret identities
   and tab storage at submission, also handling `change` events. It never fills
   a missing submitted field from hidden fields or storage.
2. The Windows terminal launcher could replace a configured/saved path with
   another installation merely because only that other installation was running.
   Ambiguous discovery could discard configuration. The setup/autostart paths
   could forcibly kill bridge-port owners, implicitly discarding process bindings.
3. A request matching an old binding could call `mt5.login` after an external
   terminal identity change, effectively switching it back. The repair rejects
   that drift before login instead. Identity validation remains mandatory.

These gaps were explained in the conversation **before code modifications**.

## Repair behavior

- Fresh token-protected diagnostics independently compare request versus binding,
  terminal versus binding, and request versus terminal. Reports include masked
  accounts, exact broker server metadata and configured-installation consistency.
  No full account ids, credentials, raw connector errors or filesystem paths are
  added to browser diagnostics. Missing, busy, failed or expired evidence stays
  UNKNOWN; an unavailable configured terminal path fails closed.
- The bridge exposes its bundle, PID, start time, loaded-source SHA-256, current
  disk-source SHA-256, terminal build, connector package version and UI build.
  A page build alone is not proof that the running Python process is current.
- `inspect_bridge.py` performs owner-local Windows CIM/port inspection: Python
  executable and script locations, terminal executable paths/file versions,
  duplicate bridge PIDs, split/unrecognized port owners and saved versus
  current-shell terminal configuration. It never imports MT5, initializes it,
  logs in, writes configuration or terminates a process. Raw process command
  lines remain internal; they and installation tokens are never printed.
  Authenticated read-only diagnostics are requested only for recognized,
  non-split bridge port ownership, at fixed loopback without proxies/redirects.
- Startup checks occupied ports before attaching. A Windows named mutex guards
  simultaneous bridge instances in the same Windows session. Launchers no longer
  forcibly kill bridge-port owners, discard existing configuration or substitute
  a different installation. New path selection/closed-terminal launch requires
  explicit local YES; unverified selection blocks bridge startup.
- **This repair release hard-codes AUTH TEST MODE ON, with no environment
  opt-out. REAL and DEMO financial execution are OFF.** Order/close/pending
  changes, automated entries and automatic position management remain disabled.
  Successful login is reported read-only. Independent REAL execution rejection,
  token/origin gates, explicit credentials, account/server/company/mode checks,
  and no-replay transport behavior are retained.
- The UI's Test bridge control no longer collects credentials or implicitly
  submits a login. Authentication remains an explicit Connect action.
- No reset/rebind/restart endpoint, account-switch action or automatic login
  retry was introduced. Legacy policy tests explicitly enable isolated mock
  capabilities to retain coverage; they do not enable the production repair build.

## Build identity and Windows package

- Bridge bundle: **`21b-identity-repair.1`**
- UI build: **`bce1f6068a97f`** (workspace version `1.0.0`)
- Bridge SHA-256:
  `050cf7bb277c117a4d204f90651518c763cae77bb6d1dc7c7ef24db446b5944b`
- Versioned artifact:
  `AURUM_MT5_IDENTITY_REPAIR_21b-identity-repair.1.zip`
- ZIP SHA-256:
  `8b472d4973ccc9bd13fe1103bc53eee5339035bc4dd269c7cd02474dfe488cb7`
- 223 files; Windows FAT/DOS-compatible ZIP headers. This is a Python/Node Windows
  runtime package following the repository's existing convention, not a newly
  compiled standalone `.exe`.
- Includes built UI/PWA, bridge, local server/source/launchers, read-only inspector,
  `bridge/IDENTITY_REPAIR.md`, `REPAIR_MANIFEST.json`, and `SHA256SUMS.txt`.
- The manifest records the base commit and working-tree status qualification;
  per-file hashes identify the actual uncommitted repair sources. The base commit
  alone does not identify these changes.
- Both existing local/demo update ZIPs were synchronized to the same canonical
  files and now describe the read-only repair lock. Use the versioned package's
  owner-operated procedure, not legacy updater/restart instructions.
- Existing private-data packaging exclusions remain in place: no installation
  tokens, terminal paths, environment files, account data, journals, logs or
  `node_modules` are included. Existing owner files were not edited or deleted.

## Changed files

- Bridge/runtime: `bridge/mt5_bridge.py`; new `bridge/inspect_bridge.py`.
- Windows startup: `bridge/SETUP_AND_RUN.bat`, `bridge/AUTO_START.bat`,
  `bridge/START_MT5_IF_CLOSED.ps1`.
- Frontend: `src/main.js`, `src/mt5identity.js`, `src/mt5binding.js`,
  `src/bridge.js`.
- Packaging: `scripts/refresh_local_update_packages.py`; new
  `scripts/make_identity_repair_package.py`; both existing
  `FREDRICK_AURUM_{LOCAL,DEMO}_UPDATE.zip` archives; new versioned repair ZIP.
- Generated delivery surfaces: `dist/index.html`, `dist/AURUM_Workspace.html`,
  `dist/build.json`, `dist/sw.js`, `bridge/app.html`,
  `bridge/pwa/build.json`, `bridge/pwa/sw.js`.
- Tests: new `tests/test_mt5_identity_repair.py`;
  `tests/test_mt5_auth_service.py`, `tests/test_mt5_bridge_attach.py`,
  `tests/test_mt5_bridge_readonly.py`, `tests/test_release_packages.py`,
  `tests/platform/mt5-auth-service.test.mjs`,
  `tests/platform/mt5-binding.test.mjs`, `tests/smoke.mjs`.
- Documentation: new `bridge/IDENTITY_REPAIR.md` and this report;
  `bridge/README.md`, `docs/MT5_BINDING_RECOVERY.md`.

## Verification performed

| Check | Result |
|---|---|
| `npm run build` | PASS; canonical dist, bridge page and PWA regenerated |
| Python full discovery | PASS: **187 run, 185 passed, 2 skipped** |
| New identity-repair Python suite | PASS: **14 tests**, included above |
| Smoke | PASS: **402 checks** |
| Final focused Node auth/binding/permissions/local-hosting | PASS: **34 tests** |
| Final PC bridge wrapper suite | PASS: **5 tests**, including Python discovery and release parity |
| Worker runtime | PASS: **14 tests** |
| Local page parity | PASS: **9 files** |
| Dist validation | PASS: **11 files** |
| Both existing update ZIP parity checks | PASS |
| Versioned ZIP source bytes, manifest, checksums and Windows ZIP integrity | PASS; included in Python discovery |
| Python compileall | PASS |
| Git whitespace check | PASS with `core.whitespace=cr-at-eol` for existing Windows CRLF batch convention |
| Inspector on Linux | Expected BLOCKED/exit 2; no connector or login attempted |

The broader Node run completed **1,125 tests: 1,123 passed, 1 failed, 1 skipped**.
Its sole failure was the PC bridge wrapper's embedded Python release-parity test:
the long-running suite reached it while ZIPs were still being regenerated after
the final UI build. After synchronization, full Python discovery and all **5**
tests in that wrapper suite passed on rerun. The broad Node suite was not rerun
in its entirety after packaging; do not describe it as a single clean full run.
Final focused suites also cover the subsequent credential-free Test bridge UI.
The initial smoke checks pinned bundle `21a`; those assertions were updated for
the deliberately versioned repair bundle and all 402 checks then passed.

Regression coverage includes stale request and stale binding as distinct cases;
both NO while request matches the terminal; external identity drift without
switch-back; unknown/busy/expired/failed diagnostic evidence; incorrect and
unavailable configured terminal paths; path verification after reattachment;
case/slash normalization; duplicate ports before attach; mocked Windows duplicate
mutex refusal; duplicate/split process inventory; output redaction; mandatory
read-only lock despite environment opt-out; both form submissions and stored/wire
identity consistency under eventless autofill; no credential or HTTP replay;
configuration preservation and no forced port-owner termination; and matching
versioned package contents.

## Owner-confirmed restart and remaining Windows verification

Follow **[`bridge/IDENTITY_REPAIR.md`](../bridge/IDENTITY_REPAIR.md)**. It separates
read-only inspection from a restart, requires explicit owner confirmation,
disconnects clients, closes only the identified bridge normally, preserves the
old installation and private files, installs into a new empty folder, starts one
read-only bridge, checks loaded build/PID/paths, and requires explicit Connect.
It never requires closing broker positions or restarting/reconfiguring MT5.

Still required on the owner's Windows PC:

1. Actual bridge PID, Python executable, script location, loaded version/hash,
   port ownership and duplicate-process inventory.
2. Actual attached MT5 installation/build and current authenticated terminal
   identity versus binding and visible submitted form; old bridges may lack the
   newly added runtime fields, which must be treated as UNKNOWN.
3. Native CIM permissions, PowerShell launcher behavior/cancellation and saved
   path preservation; real Windows named-mutex behavior under concurrent starts
   and across Windows sessions (port checks also apply).
4. Owner-confirmed stop/start, package installation and explicit read-only
   authentication, with `auth_test_mode=true` and `execution_enabled=false`.
5. Chrome/Edge password-manager/autofill behavior, installed-PWA cache refresh,
   actual terminal connectivity and read-only account data.

No real broker/Windows verification is claimed by the mock suites. Do not send
credentials, complete account ids, raw process command lines, local filesystem
paths or HAR captures back to chat. A safe status-only confirmation can report
bundle/UI build, read-only flags and YES/NO/UNKNOWN comparisons.
