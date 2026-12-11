# SHELRICKTECK-ANALYSIS — Execution Architecture Review & Controlled Capability Implementation

**Branch:** `arena/a3c9e72d-shelrickteck-analysis`
**Scope:** Audit + safe, **simulation-only** lifecycle specification and transparency. No live broker connection, no order submission, no production-setting change, no deployment of unverified changes.
**Live-money submission:** disabled (unchanged). All financial release barriers remain closed.

---

## 1. Repository implementation audit (existing architecture)

### Frontend execution controls & order tickets
- `src/releasepolicy.js` — code-owned `RELEASE_POLICY`. `assertExecutionAvailable()` throws unless `executionAvailable === true`. `installReadOnlyControls()` hides/disables every execution control (`#placeOrderBtn`, `#sniperExecToggle`, `[data-close-mt5-ticket]`, etc.) and is explicitly "UX defence, not authorization: the backend independently refuses mutations."
- `src/main.js` — Sniper analysis/order-ticket; `#azUseSetup` loads an informational signal into the ticket (label clarifies it is information only, must be reviewed/confirmed).
- `src/demosniperui.js` — `createDemoSniperUI` backend-owned gating; every entry requires its own explicit confirmation; REAL is read-only; execution requires `RELEASE_EXECUTION_UNAVAILABLE` to be lifted by independent authorization (it is not).
- `src/snipersignalpanel.js` — signal service panel carries the permanent `SIGNALS ONLY` / `INFORMATIONAL SIGNAL — NOT AN ORDER OR TRADE AUTHORIZATION.` label.

### Backend API routes & service boundaries
- `server/app.js` — exposes read-only status routes: `/api/release-policy`, `/api/broker-scope`, `/api/platform/status`, `/api/execution-mode`, `/api/sniper/loop`, `/api/sniper/automation-plan`, plus simulation/analysis routes. **No route opens live execution**; the only mutate-capable bridge commands are gated by `MUTATING_BRIDGE_COMMANDS` + `assertExecutionAvailable()`.

### Broker adapters & account-state detection
- `server/lib/brokerscope.js` — `BROKER_SCOPE` is frozen: `financialTransactions:false`, `derivConnectivity:false`, `sessionContract:'exness-readonly-session-v1'`. "No storage/env/query flag can open it."
- `src/exnessaccount.js` — `verifyExnessSnapshot` validates protocol consistency/freshness; never derives mode from account number or UI.
- `src/exnessdemoauto.js` / `bridge/demoautoentry.py` — DEMO opt-in auto-entries, gated by `FINANCIAL_TRANSACTIONS_DISABLED` when `ACCOUNT_MODE_ONLY` is set; local Exness DEMO only, not a general release.
- `server/lib/executionmode.js` — `createExecutionModeService` returns `DEMO_BLOCKED` unless a whole independently-verified chain holds (runtime local, `policy.mode==='DEMO_ONLY'`, exact DEMO binding, a real adapter present). **Production factory currently has NO execution adapter → DEMO stays blocked.**

### Signal generation & entry-level calculations
- `server/lib/snipersignalstrategy.js` — `evaluateSniperSignal` produces a read-only `SIGNALS_ONLY` analytical setup: entry, stop-loss, TP1/TP2 (model-projected 2.1R/3R), timeframe, rationale, indicators, market-data source, expiry, status. Returns the full informational data model with the permanent label.
- `bridge/entry_policy.json` — `protected-entry-v1`: `maxRiskPct 0.25`, `maxDailyLossPct 1.0`, `minNetRR 2.0`, `maxQuoteAgeSeconds 60`, `maxSignalAgeSeconds 300`, `maxAccountExposure 1`.

### TP1, stop-loss & position-management logic
- `bridge/demosniper.py` — JSONL strict atomic bounded replay, prefix continuity, sticky journal uncertainty, deep-copy publication after fsync, conservative linked settlement.
- `server/lib/localexecution/coordinator.js` — offline, code-owned SIMULATOR only (`isOfflineBroker` required); statuses `PREPARED / SIMULATED_ACKNOWLEDGED / SIMULATED_REJECTED / SIMULATED_OUTCOME_UNKNOWN`; `STOP_LATCHED`, `RECONCILIATION_REQUIRED`; a lingering `RESERVED`/`OUTCOME_UNKNOWN` blocks later sends.
- `server/lib/localexecution/simulator.js` — synthetic offline broker; never a live adapter.

### Audit logs, database persistence & reconciliation
- `bridge/manualexecution.py` — `ManualIntentJournal` (SQLite, `synchronous=FULL`, fsync, lease-locked) now also owns an append-only `events` table: market_observation, sniper_alert, proposed_order, authorization_decision, human_confirmation, order_request, broker_response, verified_outcome, reconciliation_event. No secrets persisted.
- `server/lib/snipersignalstore.js` — private SQLite (WAL+FULL), lease fencing, durable signal/event cursors; `SIGNALS_ONLY`, no execution.
- `bridge/demosniper.py` — reconciliation on restart without automatic resubmission.

### Cloudflare staging & local configuration
- `cloudflare/worker.js`, `cloudflare/platform.js` — staging worker/platform; serve the same built front-end and read-only API surface.
- `render.yaml` — non-trading/admin-only Render config (unchanged).

### Existing release policy & execution restrictions
- `server/lib/release_policy.json` — `mode:"ANALYSIS_ONLY"`, `executionAvailable:false`, `automaticEntries:false`, `automaticClosures:false`, `realExecution:false`, code `RELEASE_EXECUTION_UNAVAILABLE`. "No environment/storage/HTTP flag can enable it."

### Implemented / incomplete / disabled / simulated / unavailable
| Aspect | State |
|---|---|
| Analytical signals (generation, TP1/SL projection) | Implemented (read-only) |
| Execution-state transparency labels | **Added** (this task) — see §2 |
| Safe execution lifecycle state machine | **Added** (this task, simulation-only) — see §3/§4 |
| Manual DEMO opt-in (gated) | Implemented but blocked by release policy |
| Automatic entries / closures | Disabled by `release_policy.json` |
| Real (live) execution | Unavailable; no adapter registered |
| Broker financial transactions | Disabled (`BROKER_SCOPE.financialTransactions:false`) |
| Deriv connectivity | Disabled |
| Cloudflare staging execution | Read-only |

---

## 2. Execution-state transparency (section 2)

`compute_execution_status(release, verified, halted)` (Python `bridge/executionlifecycle.py` + JS `server/lib/executionstatus.js`) returns exactly one of:

- `ANALYSIS_ONLY` — release permits some execution but no broker is connected.
- `SIMULATED` — only the code-owned offline simulator is the execution path.
- `BROKER_CONNECTED` — **only** when independently verified: authenticated **and** connected **and** fresh **and** financial transactions enabled **and** DEMO mode verified **and** a real adapter present. Never from a UI toggle, query string, storage flag, or account permission.
- `EXECUTION_UNAVAILABLE` — release policy disables execution (the current truthful state).
- `EXECUTION_AUTHORIZATION_REQUIRED` — broker verified but no explicit per-request authorization yet.

**Invariant:** a simulated fill is never represented as a real broker execution. The machine labels every fill `simulation_only:true, broker_submitted:false`.

---

## 3. Safe execution lifecycle specification (sections 3 & 4)

Documented and tested **without submitting live orders**. Full lifecycle steps 1–11:

1. Receive & validate a market signal — `receive_signal` (deduplicates by `id`).
2. Generate a proposed entry — `propose_entry` (entry/TP/SL from the signal).
3. Calculate TP1 & stop-loss — contained in the proposed levels.
4. Display instrument, direction, quote, timestamp, rationale — signal fields surfaced read-only.
5. Validate proposed order against risk policy — `preview_order` enforces quote freshness + positive volume/price/levels.
6. Present order preview for review — `ORDER_PREVIEW` state.
7. Record explicit authorization event — `record_authorization` (never auto-derived).
8. Record proposed execution request in durable audit journal — `record_audit` (append-only `AUDIT_RECORDED`).
9. Reconcile simulated execution states & position-management events — `submit_simulated` classifies the simulated ack.
10. Record TP1, stop-loss, closure, cancellation, error events — `tp1_reached`, `stop_loss_reached`, `request_closure`, `position_closed`, `REJECTED`, `BROKER_DISCONNECTED`.
11. Automatic-management state machine — see below.

### State machine (transitions)
`IDLE → SIGNAL_RECEIVED → SIGNAL_VALIDATED → ENTRY_PROPOSED → ORDER_PREVIEW → AUTHORIZATION_RECORDED → AUDIT_RECORDED → SUBMITTED → (ACKNOWLEDGED | REJECTED | RECONCILIATION_REQUIRED) → FILLED → TP1_REACHED → CLOSURE_REQUESTED → POSITION_CLOSED`.

Side/error transitions (simulated fixtures only):
- `DUPLICATE_SIGNAL` (idempotency)
- `STALE_QUOTE` (quote age > policy)
- `BROKER_DISCONNECTED` (uncertain, no auto-retry)
- `REJECTED` (terminal, no retry)
- `EMERGENCY_HALT` (operator stop; blocks all transitions)
- `RECONCILIATION_REQUIRED` (partial fill, timeout, unknown)

`can_auto_resubmit()` is **always False**. The architecture never automatically resubmits an uncertain request.

---

## 4. Missing-component report

- **Live broker execution adapter** — not registered/implemented for production. `executionMode`/`BROKER_SCOPE`/`RELEASE_POLICY` all block it.
- **Independent execution authorization & verification** — required by policy; not granted in this release.
- **Qualified REAL/manual activation authority** — not present.
- **Real-time *execution* against live markets** — intentionally unavailable; only analysis scanning is real-time.
- **Durable coverage for legacy direct/pending caches** — not fully durable (pre-existing, out of scope to invent).
- **Complete pre-intent audit + account-level settlement completeness** — partially covered; not production-complete.

---

## 5. Architecture & data-flow diagram

```
                         ┌────────────────────────────────────────────┐
                         │  Frontend (src/*)                           │
                         │  releasepolicy.installReadOnlyControls()    │
                         │  snipersignalpanel (INFORMATIONAL label)    │
                         │  demosniperui (confirm per entry)           │
                         └───────────────┬────────────────────────────┘
                                         │ read-only API (no live exec)
                                         ▼
                         ┌────────────────────────────────────────────┐
                         │  Backend (server/*)                         │
                         │  app.js: /api/release-policy, /broker-scope │
                         │  /execution-mode, /platform/status          │
                         │  executionstatus.computeExecutionStatus()   │
                         │  snipersignalworker (real-time SCAN only)    │
                         │  localexecution/coordinator (OFFLINE SIM)   │
                         └───────────────┬────────────────────────────┘
                                         │ simulated fixtures only
                                         ▼
                         ┌────────────────────────────────────────────┐
                         │  Persistence (append-only)                   │
                         │  snipersignalstore (SIGNALS_ONLY)            │
                         │  manualexecution.ManualIntentJournal        │
                         │    intents + events (no secrets)            │
                         │  demosniper JSONL replay                     │
                         └────────────────────────────────────────────┘

   GUARDS (never bypassed): RELEASE_POLICY.executionAvailable=false
   BROKER_SCOPE.financialTransactions=false  realExecution=false
   automaticEntries=false  automaticClosures=false  STOP latch
```

---

## 6. API contract documentation (execution-relevant)

| Route | Method | Purpose | Execution? |
|---|---|---|---|
| `/api/release-policy` | GET | Current code-owned release policy | Read-only |
| `/api/broker-scope` | GET | Account-verification scope (financial tx disabled) | Read-only |
| `/api/execution-mode` | GET | DEMO mode prerequisite status | Read-only |
| `/api/platform/status` | GET | Platform status (runtime, build, entry policy) | Read-only |
| `/api/sniper/loop` | GET | Real-time signal scan loop state | Analysis only |
| `/api/sniper/automation-plan` | GET | Planned automation (disabled by policy) | Read-only |
| `/api/sniper/loop/start` | POST | Start scan worker (analysis, no exec) | Analysis only |

No route accepts a live order. `MUTATING_BRIDGE_COMMANDS` exist but each is refused by `assertExecutionAvailable()` while the release is disabled.

---

## 7. Automated test results

- **Python:** `tests/test_execution_lifecycle.py` — **14 PASS** (transparency precedence, full simulated happy path, duplicate/stale/partial/timeout/rejection/disconnection/halt, append-only journal).
- **Node:** `server/tests/execution-status.test.mjs` — **5 PASS** (five labels, release-disabled → UNAVAILABLE, UI toggle cannot flip to connected, fully-verified → BROKER_CONNECTED, SIMULATED labelled distinctly).
- Prior suites remain green: `tests/test_sniper_entry_acceptance.py` (21), `tests/test_local_manual_execution.py` (33), `tests/test_mt5_native_support.py` (21); Node core 182.

---

## 8. Failure & recovery test results

| Scenario | State | Auto-retry? |
|---|---|---|
| Duplicate signal | `DUPLICATE_SIGNAL` | No |
| Stale quote | `STALE_QUOTE` | No |
| Simulated rejection | `REJECTED` (terminal) | No |
| Partial fill | `RECONCILIATION_REQUIRED` | No |
| Timeout / unknown | `RECONCILIATION_REQUIRED` (latched) | No |
| Broker disconnection | `BROKER_DISCONNECTED` | No |
| Emergency halt | `EMERGENCY_HALT` (blocks all transitions) | No |
| Restart with `RESERVED` intent | `RECONCILIATION_REQUIRED`, no resubmit | No |

All verified by the lifecycle tests in §7.

---

## 9. Local vs Cloudflare staging parity

Both surfaces build from the **same source tree** and read the **same `release_policy.json` / `BROKER_SCOPE`** guards, so the execution *policy* is identical: `ANALYSIS_ONLY`, `executionAvailable:false`, `financialTransactions:false`. The Node test-network guard (`scripts/test-network-guard.mjs`) blocks accidental transport in tests for both.

**Parity gap (explicit):** I have **not** deployed unverified changes to either `http://127.0.0.1:8788/app` or the Cloudflare staging worker, because (a) the task's own acceptance criteria forbid deploying unverified changes, and (b) live execution must remain disabled. The new modules are additive, build-clean, and test-covered; the owner should deploy with their own verification. No live account, credential, or execution flag was changed anywhere.

---

## 10. Unresolved blockers

1. **No production broker execution adapter** — live execution is out of scope and blocked by policy.
2. **Independent execution authorization/verification** not granted.
3. **Windows MT5 / Exness live integration** cannot be performed in this environment; fixtures are not broker proof.
4. **Real-time *execution*** against live markets remains intentionally unavailable; only real-time *analysis scanning* runs.
5. **Deployment to local/staging** deferred per the no-unverified-deploy rule.

---

## Security & reliability retained

Independent authorization boundaries, account-identity checks, environment separation (DEMO/real), immutable append-only audit records, idempotency (duplicate-signal detection), and emergency-stop are all preserved. No broker credentials are exposed in frontend code, logs, or repository files. Existing user data, stores, journals, and STOP were not modified by this task.
