# Local manual-execution foundation — source implementation

> **Status on `main` (owner decisions, batch 1–2):** the offline manual-execution foundation (`bridge/manualexecution.py`) is on `main` and remains **not activated**. Correction: Deriv connectivity was **kept enabled** by owner decision. REAL and DEMO financial transactions remain disabled (`ANALYSIS_ONLY`).

## Outcome

Implemented the first backend/SDK portion of the proposed local, manually confirmed execution workflow. **This is a partial implementation, not live activation and not a completed trading feature.**

**REAL and DEMO financial transactions remain disabled in the application. Deriv remains disabled.** No production MT5 adapter or real activation-factor verifier is configured for the new protocol. The new authenticated status response reports `DISABLED` and an empty `operational_actions` list. No enable button, autonomous loop, native send implementation, STOP reset or activation workaround was added.

The owner's Windows installation and actual Exness connection remain **UNVERIFIED**. Native source marker: `23-manual-foundation-readonly`; this is not an installed-PC version. No credential was accessed, broker contacted, order submitted, deployment performed or installation changed.

## Implemented in source

### Account-bound manual workflow

New `bridge/manualexecution.py` provides a backend-owned coordinator with the sequence:

1. **Grant:** require an explicitly configured release callback, verified Exness REAL/USD identity and permissions, a local persistent transport, valid account-session evidence, explicit execution consent, and a successful backend step-up callback. Read-only consent alone is not execution authority.
2. **Preview:** accept only an allowlisted instrument, direction, exact lots, SL and TP. Require a backend risk/market planner and explicit immutable risk limits. Generate a server-owned preview, valid for at most 30 seconds and no longer than the account session, signal or grant.
3. **Confirm:** require literal boolean `true` for this exact preview. Browser-supplied execution flags, alternate actions, policy overrides, direct order fields and injected callbacks are not accepted as authority.
4. **Reserve and recheck:** commit an intent reservation, then obtain fresh backend plan evidence and recheck identity, session, grant expiry, risk-policy hash, STOP generation, market freshness and unchanged preview facts immediately before the adapter call.
5. **Record outcome:** accept only normalized acknowledgement evidence matching the intent/request hash and exact quantity with a valid price. Missing, partial, pending or mismatched evidence is `OUTCOME_UNKNOWN`, not success. Provider exceptions are reduced to static error/status codes.

Grant lifetime is at most five minutes and bounded by the existing account session. Grants and previews live only in memory. They do not restore after restart or silently renew. Changing account identity, session reference, permissions, connectivity, policy or STOP generation invalidates authority. Clock rollback withdraws this runtime's authority. Revocation conservatively invalidates the current operator generation and all outstanding grants/previews; it does not wait on blocked planning/step-up I/O.

All risk limits must be supplied explicitly in a backend `ManualRiskPolicy`. There are **no owner-approved numeric live defaults** in this change. Test values are fixture values only. The coordinator also reserves prospective estimated stop risk against the remaining cash and percentage daily-loss budgets. The backend planner still must correctly source and calculate broker specifications, fees, margin, spread, equity/loss basis, exposure and signal evidence; booleans supplied by a browser cannot replace it.

### Durable intent tracking

`ManualIntentJournal` uses SQLite with full synchronous commits and a cross-process OS lease held across reservation, dispatch and outcome storage:

- A `RESERVED` row is committed **before** the adapter is called.
- Intent and account/session/STOP bindings and request fingerprints are hashed. Journal results are allowlisted static codes and an opaque broker reference, with local creation/update timestamps; no raw factor proof, session/grant token, account number or provider exception is stored by this component.
- Duplicate terminal intents are returned from the journal without another dispatch while the original in-memory authorization/preview remains valid. Conflicting reuse is rejected.
- A crash leaving `RESERVED`, an uncertain outcome, corrupt/unavailable storage, or a post-dispatch persistence failure blocks further submission. Unknown outcomes remain blocking across process restarts.
- The journal is bounded to 10,000 records and fails closed at capacity rather than deleting deduplication evidence. Grants/previews are separately bounded.
- No delete, reset or automatic reconciliation override is exposed. A reviewed broker-history reconciliation implementation is still required.

This is conservative at-most-one-attempt coordination under the tested assumptions, **not a guarantee of exactly-once broker execution**. A broker may accept a request before a process dies or loses its response. File integrity, crash/power-loss behavior, OS leases and permissions still require Windows-specific verification. Linux cross-process tests are not Windows certification.

### Native bridge integration, still closed

`bridge/mt5_bridge.py` registers:

- `manual_status`: authenticated, session-verified, read-only capability status.
- `manual_grant`, `manual_preview`, `manual_submit`: financial mutations, denied by the current account-verification scope; independent release/REAL/engine/auth-test barriers also remain inside the handler.
- `manual_revoke`: revocation only; no order, STOP reset or enabling effect.

The new mutations are included in the comprehensive financial-denial set. Legacy order/Sniper/management routes keep their existing independent DEMO-only release wrapper; that boundary was not relaxed or repurposed. No legacy order-send path was rerouted through the new coordinator, so this change does **not** claim to fix all legacy lifecycle gaps.

`_MANUAL_EXECUTION` is deliberately `None`. No environment variable, query parameter, browser payload or SDK method installs an instance. Even hypothetical release-flag changes alone cannot create the missing production adapter, factor verifier and policy configuration. Account reauthentication, session rejection, explicit HTTP disconnect, socket close and STOP revoke a future configured coordinator's authority. Native status cannot assert live readiness.

### Browser SDK

`src/bridge.js` now exports `manualExecutionStatus()` and a narrowly allowlisted `manualExecutionCommand(stage, payload)`. The new mutation names are also guarded by `src/releasepolicy.js`.

Grant/preview/submit reject before any network activity while the immutable financial scope is disabled. Status requires a verified account session. Revoke does not connect or authenticate implicitly. Unsupported stages, transport-type injection and client activation/policy fields are rejected. No automatic retries, remembered grant, factor fallback or auto-confirmation was added. There is **no newly enabled operator UI**.

## Tests and evidence

Evidence: `docs/verification/local-manual-foundation/`. Builds and runtime tests ran in the existing isolated source copy, not against the owner's stores or native terminal.

| Check | Result | Evidence |
|---|---|---|
| New coordinator, persistence, concurrency and native-boundary tests | **38 passed** | `python-targeted.txt` |
| SDK guards plus existing account-mode JavaScript tests | **29 passed** (5 new SDK tests + 24 existing account-mode tests) | `node-targeted.txt` |
| Existing account-mode/authentication/read-only/risk/pipeline Python subset | **119 passed** | `python-regression.txt` |
| Existing shell / MT5 execution-model / risk Node subset | **25 passed** | `node-regression.txt` |
| Main and V2 independent builds | **PASS**, isolated copy | `build.txt`; main revision `bcba4bcee34b2` |
| Chromium read-only login/disconnect regression, built main app with mocked MT5 | **PASS**, REAL and DEMO; zero page errors, external requests, Deriv sockets or financial commands | `browser.json`, `browser.txt`, screenshots |
| Full Python discovery | **NOT GREEN**: 332 tests, 72 reported failure events, one error, two skipped | `python-full.txt` |
| Full-suite failure comparison | Same reported failure events as the prior 294-test run, ignoring only the clock value in one attach-test subtest label | `failure-comparison.json` |
| Source syntax, diff and preservation | Checked separately | `preservation.json`, `results.json` |

Tests include mandatory confirmation, missing/rejected factor callbacks, read-only consent rejection, policy changes during/after step-up, wrong sessions, stale/future market evidence, every backend prerequisite, malformed and huge numeric inputs, risk limits, exact preview consistency, expiry, identity changes, STOP, revocation during blocked I/O, commit-before-dispatch evidence, duplicate/conflicting intent reuse, process restart with unresolved intent, competing processes, corrupt/unavailable journals, persistence failure after dispatch and redaction of provider exceptions. No real factor or broker service was used.

The broad Python failures were retained, not suppressed. They continue to include legacy authorization/error-precedence/message expectations and original stale installer parity checks. Earlier smoke/platform/release blockers remain. There is no new full-suite-green, deployment-ready or live-readiness claim. Chromium verifies continued **read-only behavior**, not a live manual-trading UI.

## Remaining work before any activation could be considered

1. Implement and independently review an owner-local MT5 adapter and complete final-send coordination. The adapter must independently validate raw broker acknowledgements, ownership, account mode/permissions, exact instrument/quantity and broker history—not merely echo the coordinator's hashes.
2. Implement a real, replay-resistant activation-factor verifier tied to the operator, current session/account and policy hash. The injected test callback is not MFA.
3. Approve actual instrument/currency scope and risk limits; implement and verify the trusted broker planner. USD-only checks in this foundation do not implement multi-currency execution.
4. Implement reviewed broker-history reconciliation and operational status/history recovery. The current safe behavior is to remain blocked on ambiguity; deleting the journal is not recovery.
5. Build the operator-facing per-order review/confirmation UI with truthful disabled/ready/sending/unknown states and explicit revocation, without enabling legacy one-click or automatic trading.
6. Separately specify and implement modifications, cancellations, partial fills and exposure-reducing exits. This coordinator implements **market-entry protocol infrastructure only**, not those financial actions.
7. Review the remaining legacy lifecycle/logging paths and full-suite failures without weakening their safety assertions.
8. Prepare a matching reviewed package, then verify the owner's installed Windows version, native runtime, filesystem protection, account evidence and behavior locally. Existing ZIPs and generated repository pages remain unchanged and must not be presented as this update.

A future demo-terminal exercise or real activation still needs its own explicit scope and prerequisite evidence. Never use a real order as a connection test. The existing release-policy files, REAL block, manual execution flags and Deriv restrictions remain closed. No terminal permission or STOP state was changed.

## Changed files in this task

Existing files modified:

- `bridge/mt5_bridge.py`: disabled protocol registration, status/error projection, revocation lifecycle hooks and new source marker.
- `src/bridge.js`: guarded manual protocol SDK and revocation allowance.
- `src/releasepolicy.js`: new mutation names included in the browser execution guard.
- `.gitignore`: private future manual-ledger/lock and SQLite rollback-journal patterns.

New source/tests:

- `bridge/manualexecution.py`
- `tests/test_local_manual_execution.py`
- `tests/local-manual-gates.test.mjs`

New report/evidence: this report and `docs/verification/local-manual-foundation/`.

Pre-edit inventory: `docs/verification/local-manual-foundation/before.json`. Source-only backup: `downloads/local-manual-foundation-before.tar` (private permissions). Owner databases/sidecars, installers, release-policy JSON files, prior reports/evidence, dependency/lock files, generated repository pages, branch, HEAD and index were preserved. No commit, push, merge, install, deployment or database migration was performed.

## Reproduction

Use an isolated copy, project dependencies and Python 3/Node 22; do not attach a terminal:

```sh
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s tests -p 'test_local_manual_execution.py' -v
node --import ./scripts/test-network-guard.mjs --test tests/local-manual-gates.test.mjs tests/exness-account-modes.test.mjs
PYTHONDONTWRITEBYTECODE=1 PYTHONPATH=tests python3 -m unittest test_exness_account_modes test_mt5_auth_service test_mt5_bridge_readonly test_mt5_risklimits test_demo_sniper_pipeline
npm run build:all
```

The build refreshes generated pages **in that copy**. Native test ledger files are confined to temporary directories. The Chromium regression reuses `docs/verification/exness-account-modes/browser-check.mjs` with `TEST_WORKTREE` and `TEST_EVIDENCE` set to the isolated build and this evidence folder.
