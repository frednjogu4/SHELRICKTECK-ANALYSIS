# Identical MT5 identity rejection — follow-up investigation

Date: 2026-12-01 UTC  
Branch: `arena/3ffe302e-shelrickteck-analysis`

## Finding

**The reported false `IDENTITY_BOUND` rejection has not been reproduced in the
current repository implementation. Its exact Windows runtime cause is not yet
established.** The owner's local observations are acknowledged; they are not a
capture of the full normalized request, its responding process or its in-memory
values. This sandbox cannot inspect the owner's Windows localhost.

Identical authenticated full account/server identities pass the public login
handler in mocked tests using the reported server `ExnessKE-MT5Trial10` and a
**synthetic**, large account ending in `1523`. Different full accounts remain
rejected even when their suffix is also `1523`. No real account number or
password was requested or used.

No runtime/frontend/launcher code was changed in this follow-up. No binding was
reset or overwritten, no process was restarted, and no account/settings were
changed. No actual broker login, execution, automation, merge or deployment was
performed. All connector authentication calls in the tests target mocks only.
The existing repair build's mandatory read-only and execution-OFF locks remain.

The session is fixed to the current Arena branch. No separate branch was
created or switched to. This constraint was disclosed before investigation.
No speculative production fix or new release version was created for an
unreproduced defect.

## Comparison trace

1. `_LOCKED_LOGIN` and `_LOCKED_SERVER` start as `None`. The production assignment
   after successful explicit verification is:
   `int(ai.login), str(ai.server).strip()` (through `actual_server`). The binding
   is assigned only when previously unbound; the reconnect path does not replace it.
2. `_handle_login()` validates digit-only string/integer input, rejects booleans,
   floats, signs, exponents and out-of-range ids, and computes `login=int(text_login)`.
   This also normalizes leading zeros and permitted surrounding whitespace.
   The request server is trimmed before any identity comparison.
3. `_bound_to_another_account()` receives that normalized integer and trimmed
   server. It compares full integer equality and case-insensitive server equality
   while holding the identity lock. Its two production call sites both pass
   these normalized locals; neither passes the original JSON account string.
4. `_binding_diagnostics()` is supplied `int(msg['login'])` and
   `str(msg['server']).strip()` for a mismatch response. The requested comparison
   booleans therefore use the same full numeric identity and trimmed server as
   authorization. Case is ignored; internal characters, punctuation and invisible
   non-whitespace characters are not silently removed.
5. A direct call such as `_bound_to_another_account('123', server)` against an
   integer lock is a type mismatch, because this internal helper expects an int.
   **This is not a demonstrated production-path defect:** `_handle_login()`
   converts the input first. Tests exercise both paths to avoid mistaking an
   incorrectly constructed helper test for the owner's incident.
6. `terminal_info()` controls attachment/path availability, and `account_info()`
   supplies the current terminal identity for drift and post-login verification.
   These do not substitute terminal values into the request-versus-binding
   booleans. A missing terminal does not invent `IDENTITY_BOUND` for a matching
   request. Wrong installations and externally changed identities remain blocked.
   Raw terminal snapshot comparisons are distinct from request normalization;
   they must not be mistaken for request-versus-binding results.
7. Both frontend Connect handlers take a snapshot of their submitted form.
   `connectBridge()` sends the account using `String(creds.login)`; no Number
   conversion is used for a form's account. Unsafe numeric inputs are rejected.
   Both WebSocket and explicit HTTP transport preserve the complete string and
   server in tests. The Python HTTP dispatcher preserves those JSON values and
   routes them to the same handler.
8. The formatter renders literal diagnostic booleans. It does not compare masked
   suffixes or recompute equality from displayed text. An earlier rejected
   request's displayed diagnostic snapshot is not proof of a later form's
   submitted payload; editing a field alone does not generate a fresh response.

Consequently, ordinary integer/string input representation, case differences,
leading zeros, or surrounding request whitespace **do not reproduce both NO**.
A server-only difference produces account YES/server NO. An account-only
difference produces account NO/server YES. Two NO values require two independent
inequalities in this code's normalized inputs/binding, or evidence originating
from different/stale code, process, request or display snapshots.

A mocked same-suffix account plus an invisible server character demonstrates why
visual equality alone cannot establish byte/full-identity equality. This is a
counterexample to visual proof, **not a claim about the owner's values** and not
permission to strip arbitrary characters or weaken validation.

## Multiple processes and installation selection

The earlier repair remains unchanged: `inspect_bridge.py` inventories Windows
bridge Python/script paths, terminal executable/file versions, duplicate bridge
PIDs and split/unrecognized 8787/8788 port owners. The bridge reports its PID,
bundle and loaded/disk source hashes in token-protected diagnostics. Startup
refuses occupied ports and has a Windows named-instance guard. Terminal selection
preserves explicit/saved paths rather than substituting a different installation.

No Windows process inventory can be inferred from this Linux sandbox. Its port
8788 did not respond and no MT5 bridge process was present. These facts do not
establish the absence of duplicate processes on the owner's PC.

## Changes in this follow-up only

- New `tests/test_mt5_identical_identity.py`: 11 mocked invariants covering
  repeated exact reconnect, int/string/leading-zero/outer-whitespace/case
  normalization, agreement between diagnostics and rejection, internal-helper
  input preconditions, same-suffix different ids, exact server differences,
  both-NO counterexample, invalid account formats, unavailable terminal, and
  authenticated HTTP JSON same/different identities. Tests assert no rebinding,
  initialization, shutdown or broker orders.
- `tests/platform/mt5-auth-service.test.mjs`: three additional tests for both
  submitted forms using the reported server and a synthetic large id ending
  `1523`, unsafe-number rejection and explicit HTTP serialization.
- This report.

The previous turn's broader working-tree repair changes are still present;
they are not newly introduced runtime changes in this follow-up.

## Verification

**Full `npm run verify` completed successfully (exit 0)** after the follow-up
tests were added. Unlike the previous turn's intermediate run, this was a clean
full run with synchronized packages:

- Build: PASS; UI remains `bce1f6068a97f`.
- Smoke: **402 passed**.
- Node: **1,128 run; 1,127 passed, 1 skipped, 0 failed**. This run includes all
  three new serialization/unsafe-number/HTTP tests.
- Worker runtime: **14 passed**.
- Wrangler: **dry-run only**, completed successfully; no deployment occurred.
- Complete Python discovery, run separately and also through the PC bridge Node
  wrapper: **198 run; 196 passed, 2 skipped, 0 failed**. Includes the 11 new
  identical-identity tests; connector calls are mocked.
- Focused frontend authentication suite: **17 passed**.
- `python -m compileall -q bridge tests`: PASS.
- Local page parity: **9 files**, PASS.
- Dist verification: **11 files**, PASS.
- Both existing local/demo ZIP parity checks: PASS.
- Versioned ZIP per-file checksums/runtime/source parity: PASS in Python release
  tests; existing artifact SHA-256 and bridge SHA-256 remain unchanged.
- Whitespace: PASS with `core.whitespace=cr-at-eol` for existing Windows batch
  file conventions.

Verification did not import a real Windows connector or authenticate a broker
account. Native Windows PID/path inventory, actual terminal identity, installed
build and rejection-response correlation remain unverified. Tests establish the
repository behavior, not the cause of an unseen local process's rejection.

## Matching Windows package (unchanged runtime)

Since no runtime defect was reproduced or runtime file changed, a new package
version would falsely suggest a new production fix. The existing package remains
byte-matched to the inspected repair runtime and built UI:

- Bridge bundle: `21b-identity-repair.1`
- UI build: `bce1f6068a97f`
- Runtime bridge SHA-256:
  `050cf7bb277c117a4d204f90651518c763cae77bb6d1dc7c7ef24db446b5944b`
- Artifact: `AURUM_MT5_IDENTITY_REPAIR_21b-identity-repair.1.zip`
- ZIP SHA-256:
  `8b472d4973ccc9bd13fe1103bc53eee5339035bc4dd269c7cd02474dfe488cb7`

No claim is made that this package is installed on the owner's PC. This follow-up
is not an instruction or authorization to install/restart it. REAL stays
read-only, and all bridge order execution and automatic management stay disabled.

## Evidence needed next — read-only, no restart or credentials

On the trusted Windows PC, use the already supplied `bridge/inspect_bridge.py`
from the installed folder with the owner's existing Python runtime. If missing,
copy only that inspector file beside the installed bridge script; do not run an
updater/launcher to inspect. It reads local inventory and token-protected
`diagnostics`, never imports MT5, initializes it, submits a login or writes files.
If it reports unrecognized/split port ownership or UNKNOWN, do not bypass that
result or terminate anything automatically.

Compare locally, and share **only non-secret status fields** if further analysis
is wanted:

- responding PID, bridge bundle, UI build and loaded/disk hash equality;
- duplicate/split/unrecognized process flags (not raw command lines or paths);
- terminal freshness and terminal-account/server-versus-binding booleans;
- configured-installation match;
- requested-account/server-versus-terminal booleans and request-versus-binding
  booleans from the **same existing rejection response**, if available;
- whether the displayed rejection was generated before or after the currently
  reviewed form values.

Older running bridges may lack new diagnostic fields; missing fields are UNKNOWN,
not evidence of equality. Do not send full account ids, passwords, tokens,
filesystem paths, HAR captures or raw request bodies. Do not restart, reset a
binding, change credentials/settings or submit orders to obtain this evidence.
The exact cause must remain unconfirmed until the responding runtime and request
can be correlated; the masked suffix alone is not a safe replacement for full
identity validation.
