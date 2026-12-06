# Sniper Gate: readiness review and deliberate STOP recovery

## Outcome — partial restoration, not an execution release

This change corrects the confusing readiness/STOP UI and adds independent, account-bound DEMO validation and operator recovery. **Market orders, pending amendments/cancellation, partial/full closes and continuous live trading have NOT been re-enabled.** The canonical release is still `ANALYSIS_ONLY`, and lower-level bridge manual/REAL locks remain. Code inspection does not establish a stale flag: production loop adapters, end-to-end management UI integration and acceptance are incomplete, and no owner-terminal broker acceptance is available here. Clearing all flags would not implement those capabilities.

No orders, logins, terminal setting changes, production deployment, STOP reset on the owner's installation, commit/push or merge were performed. The app does not claim EXECUTING merely because a socket connected or a diagnostic passed.

## What changed

### 1. One primary Hub status, independent evidence

The existing hub has one primary supervisor status with state, named reason, next action and an **Exness MT5: CONNECTED / DISCONNECTED / VERIFYING** badge. Redundant legacy hub badges are hidden, not repurposed as authority. The top bar labels browser pause separately, and the shared diagnostic line scopes its STOP observation to the bridge rather than falsely treating a saved browser flag as a backend latch. The global system diagnostic line and continuous-loop telemetry remain separate factual views.

- **READ-ONLY (amber):** connectivity, missing/stale verification, API STOP state unavailable, browser pause, release restriction or missing capability. A checklist exposes the separate facts rather than a generic repeated banner.
- **EMERGENCY STOP (red):** an explicitly observed bridge/API STOP, not inferred from release unavailability or a saved browser pause.
- **EXECUTING:** not emitted by this diagnostic workflow; it requires an actual authorized execution operation. No green execution claim is fabricated.
- **Resume Execution — run checks:** refreshes read-only evidence from the authenticated bridge and local API. It does not log in, turn on Algo Trading, clear STOP, send an order, change release policy or arm Sniper. When the hub is visible, readiness refreshes approximately every six seconds; a stale response expires after 45 seconds. Freshness is not a broker heartbeat or trade authorization.

`src/supervisorgate.js` renders provider text safely. Account changes, disconnects and disposed/replaced views invalidate evidence; late responses cannot authorize anything. Diagnostics and existing analysis/positions/history remain available within their existing authentication boundaries.

### 2. DEMO order validation and timestamped operator sign-off

New authenticated, persistent-socket-only commands: `supervisor_status`, `supervisor_review`, `supervisor_signoff`, `supervisor_stop_review`, `supervisor_stop_release`. All commands are in the bridge's authenticated command registry. HTTP fallback cannot obtain persistent-session authority.

Readiness in `bridge/supervisorgate.py` / `bridge/mt5_bridge.py` checks independently:

- exact bound Exness identity and explicit DEMO mode;
- terminal connection and account/terminal/Python-API permissions (unknown is not allowed);
- complete positions/pending-order snapshot, flat exposure, and no unresolved execution outcome;
- USD account and explicitly verified fee configuration;
- code-owned release policy, manual engine flags and complete production capabilities;
- STOP separately from every other blocker.

For **Validate DEMO plan & sign off (no fill)**, select a fresh complete Exness-candle analysis and explicitly set fixed MT5 lots. The app carries the exact broker symbol returned by MT5, never a guessed suffix or a fake test symbol. If those inputs are missing, the workflow reports `VALIDATION_PLAN_REQUIRED` instead of inventing a trade. The broker symbol must already be selected in MT5: diagnostic code never changes Market Watch selection.

The bridge validates side/SL/TP, symbol identity, broker min/max/step and a diagnostic 1.0-lot ceiling, a quote no older than 30 seconds, existing protected net-RR/cost/stop-risk policy, daily loss and an 80%-of-free-margin ceiling. It then calls **`mt5.order_check` only** with the real selected DEMO symbol, IOC fill policy, deviation 10 and the application's magic number.

**MT5 `order_check` success is retcode `0`; `TRADE_RETCODE_DONE` (`10009`) is a send/fill result and is not accepted as validation success.** Unknown/invalid retcodes, invalid margin, failed prerequisites or changing account/STOP context reject the review. No `order_send`, mock-symbol fill or automatic retry is used. Broker-specific unsupported filling policy is an explicit validation rejection, not silently changed to get a pass.

A successful review issues an opaque, single-use 60-second proof bound to the authenticated socket, account and current STOP generation. The operator confirms a diagnostic sign-off; expiry, replay, account switch, new STOP, session closure or changed context rejects it. The timestamped record contains validation symbol/side/volume/price/retcode and a hashed account fingerprint, not credentials, full login, session token or raw provider exceptions.

**Sign-off is diagnostic evidence, not an execution license.** It cannot enable the release or substitute for independent trusted-news clearance, fill/SLTP/pending/partial-close acceptance or fresh send-time risk/permission checks. A user click must not certify unimplemented execution paths.

### 3. STOP is releasable deliberately, never reset by boot

A missing STOP file boots clear. An explicitly saved STOP survives restart; malformed/unreadable STOP data remains fail-closed until reviewed. Release unavailability never writes the STOP file.

STOP remains an immediate action: delaying it for a confirmation dialog could prevent a timely halt. Confirmation is required for **release**, not for the immediate safety stop. The supervisor review cannot silently trigger STOP. A slow `order_check` does not block the memory latch or its reply; STOP revokes diagnostic proofs without waiting for validation I/O.

The new **Release Stop** action:

1. Reads separate bridge and API recovery challenges; does not clear either one yet.
2. Requires the same authenticated socket/account, a verified complete **flat** broker snapshot, no pending orders, no unknown in-memory outcome, no unreadable journal and no durable `SENDING`/`OUTCOME_UNKNOWN` record.
3. Asks the operator to confirm inspection of broker positions, pending orders and execution history.
4. Rejects expired (30 seconds), replayed, unconfirmed or other-session proofs, account changes and any newer STOP.
5. Acquires the order-operation lock non-blockingly; an active operation prevents release. Rechecks identity/exposure before persisting.
6. Writes an audit request and atomically persists the bridge clear state before changing the memory latch. Disk/audit failure leaves STOP active.
7. Separately releases the API STOP using its generation-bound challenge, still respecting the existing diagnostics-key policy. API failure does not masquerade as both stops cleared.
8. Re-reads both states. Only then clears the browser's own pause indicator. It disarms entries/target management and **never resumes/retries** orders.

If only an old browser pause remains, the UI says **Review & clear browser pause**, not “backend emergency STOP.” The same explicit review ensures backend facts are clear. Restarting either process alone is not recovery, and a new STOP during confirmation invalidates the old request.

The old restart-acknowledgment handler remains for compatibility but its button is hidden in this hub; the visible recovery is the challenge-based workflow. Backend raw `/api/ctl/killswitch` compatibility behavior is retained for existing authenticated clients; the new UI uses `/review-release` and `/release` with generation/single-use checks. These are local single-operator controls, not a multi-instance remote kill-switch protocol. A configured diagnostics key is still required; the new panel does not request/store a key and reports denial for owner-managed recovery.

### 4. Private evidence and updater safety

Operator evidence is fsynced to private `bridge/supervisor_audit.jsonl` with restrictive file creation permissions. No raw identity or credential is recorded. Audit failures reject sign-off/recovery instead of claiming success.

The audit file is ignored by Git, excluded from release ZIPs and preserved by the Node, PowerShell and embedded BAT updaters. Credentials, terminal paths, STOP files, existing execution journals and `server/data/` remain private and preserved. Both canonical Windows update packages must be refreshed after code/build changes.

### 5. Guarded DEMO order-management backend (additional implementation)

`bridge/ordermanagement.py` now handles `modify_position`, `modify_pending`, `partial_close`, `close_position` and `cancel_pending` through authenticated persistent-socket `management_preview` / `management_submit` commands, plus account-bound `management_history`. `src/bridge.js` exposes `managementCommand`; this is a backend/client protocol implementation, **not newly mounted trading controls or autonomous supervisor authority**.

- Both browser and backend retain the immutable release restriction; the separate manual-close engine switch remains OFF. No REAL management, release unlock or terminal setting changes.
- A non-filling preview uses `order_check` retcode **0**, exact owned ticket/magic, verified DEMO identity and permissions, fresh symbol metadata/quotes, broker lot steps, stops/freeze levels and protection checks. Pending amendments cannot add lots, extend expiry or increase monetary stop risk, and must pass protected net-RR/risk/cost/daily checks. Closing uses the opposite deal side bound to the exact position, not an inverted entry signal.
- Submission requires explicit confirmation of the single-use 30-second, session/account/STOP-generation-bound preview. Facts are rebuilt after `order_check` and again after durable reservation. STOP, changed evidence, expiry or disk failure prevents sending. This protocol does not authorize the requested continuous no-per-trade-confirmation loop.
- A private fsynced `order_management_journal.jsonl` records `SENDING` **before** the only send, followed by `ACKNOWLEDGED`, `REJECTED` or `OUTCOME_UNKNOWN`. Records include timestamp, binding, symbol, ticket, side, request/volume/price and broker retcode/evidence. Exact echoed request and DONE evidence are checked; a DONE response is not proof of final realized profit or flatness. Requotes/rejections are never automatically retried; partial, pending, missing or mismatched acknowledgments halt on unknown outcome.
- Restarted SENDING/unknown/unreadable journals set the shared uncertainty latch, blocking legacy/manual/Sniper entry paths as well. Supervisor readiness and STOP recovery include this journal. A per-journal OS file lease prevents competing management processes; **this is not a cross-engine/distributed broker lock**. Independent bridge processes/external MT5 activity still require deployment controls. No automatic unknown-outcome reconciliation or journal-reset endpoint is implemented.
- The private journal is Git-ignored, excluded from both ZIPs and preserved by all three updater implementations. No owner runtime journal was edited.

The new management tests exercise all five actions with a fake MT5, durable duplicate suppression, broker rejection/ambiguous outcomes, restart blocking, own-reservation handling, permissions/identity, concurrent journal lease, stale evidence, partial-volume/dust rules, disk errors, and STOP/expiry/position changes during reservation, and proof invalidation on login attempts. Passing these tests does not certify actual Exness behavior.

## Remaining work before safe execution enablement

| Requested item | Result |
|---|---|
| Separate release, actual STOP and browser pause | Implemented and regression-tested locally. |
| One primary supervisor status and actionable checklist | Implemented; responsive disconnected-browser checks plus mocked connected workflow tests. |
| Read-only validation and timestamped operator sign-off | Implemented using real handler logic with a fake MT5 connector; actual Windows acceptance unavailable. |
| Deliberate STOP release, durable persistence and no silent resume | Implemented and tested with temporary private files/fakes; no owner STOP changed. |
| Clear the release restriction as stale | **Not justified.** Missing production capabilities and broker acceptance remain named blockers. |
| Enable market entries/pending modification/cancel/SLTP/partial/full closes | **Not enabled.** Five guarded DEMO amendment/exit handlers and a browser protocol helper are now implemented/tested with fakes. End-to-end management controls, autonomous integration and broker acceptance remain unfinished; release/engine locks remain OFF. |
| Automatic Sniper execution | **Not enabled.** Production continuous-loop adapters and send-time integration remain unfinished. |
| Max lots/daily loss/open positions/trades per hour across every execution path | Existing protected risk limits remain untouched; diagnostic volume/daily/margin checks added. A verified account-wide trades/hour implementation across all requested paths is **still required**, not claimed complete. |
| Requote/slippage/partial/unknown handling | New DEMO management handler validates deviation, exact request echo and retcodes; ambiguous/partial/pending outcomes halt durably. No blind send retry/backoff. Real broker acceptance remains outstanding. |
| DEMO open → modify SL/TP → partial close → full close with DONE retcodes | **Not tested on a real MT5 terminal and not claimed working.** Requires secured owner Windows installation, an approved execution implementation/release, broker symbol/risk/fee evidence and actual deal/position confirmation. |
| Hosted website / physical laptop update | Local build and package parity only. No push, merge, deployment or physical installation in this change. |

## Verification

Current build **`b1db18d25d403`**, version `1.0.0` (embedded base stamp `dfe19fb21613`; uncommitted working-tree changes). The port 4100 app and health endpoints respond HTTP 200 and `/build.json` matches. The environment-generated build timestamp is not broker/provider freshness evidence.

Current management follow-up: **210 Python tests run, no failures, two existing owner-Windows skips**, including **18 new management tests**. The first attempt correctly failed ZIP parity; both archives were refreshed and the complete suite rerun successfully. New browser release-gate tests: **2/2 passed**. Build/dist/PC mirroring and refreshed ZIP parity passed. Current logs: `/tmp/management-python-final.log`, `/tmp/management-tests-final.log`, `/tmp/management-client-tests.log`.

| Management follow-up verification | Observed result |
|---|---|
| Complete non-hosted partition, 130 files | **1,139 tests: 1,138 passed, 0 failed, 1 skipped**, `/tmp/management-system-packaged-final.log`. |
| Focused client/updater/PC bridge/supervisor UI | **21/21 passed**, `/tmp/management-focused-final.log`. |
| Latest Python suite after reconnect-proof revocation | **210 run, no failures, 2 Windows skips**, `/tmp/management-python-final.log`. |
| Offline smoke | **402 passed**, `/tmp/management-smoke-final.log`. |
| Offline Chromium, current built UI | **3 scenarios, no failures/page errors**, `/tmp/management-browser-final.log`. |
| Worker runtime first follow-up run | **13 passed, 1 failed**: rate-limit test received HTTP **500 instead of 400** on an empty scan request, `/tmp/management-worker-final.log`. No assertion changed. |
| Worker runtime unchanged full rerun | **14/14 passed**, `/tmp/management-worker-recheck.log`. The first failure's root cause/intermittency remains unresolved; no unconditional all-green claim. |
| Build / dist / PC mirrors / ZIP parity / diff whitespace | **Passed**, current build `b1db18d25d403`; both archives include the new module and preserve private journals. |
| Worker deployment dry-run | **Passed**, `/tmp/management-dry-run-final.log`; no deploy. |

The management helper is not mounted as an execution UI; current browser checks only certify the read-only readiness panel. Actual broker lifecycle acceptance, global trades/hour integration, production autonomous adapters and the earlier hosted full-run timeout remain outstanding.

The table below preserves the earlier readiness-repair regression results; it is not a claim that every suite has been rerun on the management follow-up. The earlier hosted full-run timeout remains unresolved.

| Verification | Observed result | Evidence scope |
|---|---|---|
| New Python supervisor regressions | **11/11 passed** | Faked MT5 through real handlers, temporary STOP/audit files. |
| New UI/API-recovery unit tests | **11/11 passed** | Eight supervisor UI cases and three isolated API kill-switch recovery cases; no provider traffic. |
| Final focused compatibility run | **31/31 passed** | System-status, supervisor UI, original DEMO adapter, original PC bridge/package wrapper and new API recovery cases. |
| Complete final non-hosted server/app/platform partition, 129 files | **1,137 tests: 1,136 passed, 0 failed, 1 skipped** | Final built/package source, outbound network blocked. |
| Complete hosted-app run | **79 passed, 1 failed** | Market State test “when a later look fails...” timed out waiting for the failed refresh. No full-green claim. Run preceded the final presentation-only Bridge STOP/browser-pause label split. |
| Unchanged failed hosted test alone on final source | **1/1 passed** | Failure did not reproduce in isolation. Full-run timing reliability/root cause remains unresolved; its failure has not been waived. |
| Final smoke journey | **402 passed**, `RESULT: ALL GOOD` | Offline application flow and policy assertions. |
| Python full bridge/package suites | **192 run, no failures, 2 existing owner-Windows skips** | Mocked broker behavior only, re-exercised by final package wrapper. |
| Final Worker runtime | **14/14 passed** | Local runtime checks. |
| Final built-page Chromium | **3 scenarios passed, no failures/page errors** | Desktop 1440px/mobile 390px fresh boot and browser-paused/disconnected case. Each scenario checks visible READ-ONLY state, explicit connection, named reason, hidden duplicate badges, disabled unsafe actions and no horizontal overflow. |
| Artifact checks | **Passed** | 11 dist files, 9 mirrored PC files, both canonical Windows ZIPs in sync. |
| Final Worker deployment dry-run | **Passed** | Bundle/assets/bindings only; **no deployment**. |
| `git diff --check` | **Passed** | No weakened trading/risk/STOP assertions. |

Browser evidence: `docs/screenshots/supervisor-gate/verification.json` and three PNGs beside it. Harness: `scripts/verify-supervisor-browser.mjs`; every broker/API/socket call is blocked. UI screenshots cannot certify a real connected terminal.

The first broad run caught a real updater regression: inserting the audit-preservation path had introduced a bare LF into the required ASCII CRLF Windows launchers. The exact-byte regression was retained; both updater payloads were restored to CRLF. Narrow `.gitattributes` entries preserve their existing byte contract and recognize CRLF as intentional, without relaxing the updater test. The complete final partition above was then rerun with zero failures.

The initial Chromium harness tried to inject a paused-browser fixture into a sandboxed chart frame and raised a `localStorage` SecurityError. Fixture setup was restricted to the app origin; the final run has zero errors. No app exception handler or failed assertion was removed.

Current package SHA-256:

- `FREDRICK_AURUM_LOCAL_UPDATE.zip`: `1d589636d4e921759c2a21bcf3f85a955952cdd30cc5c118c7ca514486d6d8bc`
- `FREDRICK_AURUM_DEMO_UPDATE.zip`: `7f9e6d4d70fbfd95a80ea90e1285db44906c377cd6941c9c35c2299786837dca`

These are local artifact checks, not a public deployment or physical Windows installation.

Focused reproduction covers release-versus-STOP separation, explicit permissions/mode, bad symbol/quote/cost/exposure, validation retcode 0 versus fill retcode 10009, one-use/expiry/account/session-bound sign-off, disk/audit failures, new STOP during confirmation, unknown journal outcomes after memory reset, non-blocking STOP during held `order_check`, API diagnostic-key protection, cancelled/partial UI recovery, stale views and safe text rendering.

No actual MT5 account, economic provider or live money was used by these tests. The two existing owner-Windows integration tests remain explicitly skipped without the secured owner environment. Passing fakes must not be promoted to a claim of broker acceptance.
