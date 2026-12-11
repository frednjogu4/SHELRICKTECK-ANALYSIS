# Sniper Entry — Execution Integrity & Acceptance Criteria (Addendum)

**Branch:** `arena/a3c9e72d-shelrickteck-analysis`
**Status:** Implementation complete and committed. **No live account connected, no orders placed, no production settings changed, no deployment performed.**

This report applies the EXNESS MT5 Execution Integrity and Acceptance Criteria
addendum to the existing Sniper Entry implementation. It distinguishes three
concepts that must never be interchangeable:

> A **signal/alert** is information. A **user confirmation** is an authorization
> request. A **verified broker response** is evidence of execution.

---

## A. Signal alert data model

Every Sniper alert is produced by `evaluateSniperSignal` (already a read-only,
`SIGNALS_ONLY` analytical producer). The addendum required a complete, explicit
schema. `server/lib/snipersignalstrategy.js` now emits, for every alert:

| Required field | Present |
|---|---|
| Unique signal ID (`signal_id`) | yes — derived from a stable content tuple, identical to the durable store row key |
| Instrument and broker symbol (`instrument`, `broker_symbol`) | yes |
| Signal generation timestamp UTC (`generated_at`) | yes |
| Direction BUY/SELL (`direction`, `side`) | yes |
| Current broker quote (`current_quote`, `quote_timestamp`) | yes — explicitly flagged `reference: true` (model reference, not a live executable quote) |
| Proposed entry level (`proposed_entry`) | yes |
| Proposed take-profit level(s) (`proposed_take_profit`) | yes — `[tp1, tp2]` |
| Proposed stop-loss level (`proposed_stop_loss`) | yes |
| Signal expiry timestamp (`expiry`) | yes |
| Timeframe (`timeframe`) | yes |
| Confidence score if available (`confidence`) | yes — `null` (not modelled) |
| Technical rationale and indicator values (`rationale`, `indicators`) | yes |
| Market-data source and quote timestamp (`market_data_source`, `quote_timestamp`) | yes |
| Signal status `ACTIVE / EXPIRED / INVALIDATED / CONFLICTED` (`status`) | yes — `SIGNAL_STATUSES` exported; `advanceSniperSignal` already yields `EXPIRED`/`INVALIDATED`; `detectConflicts()` flags opposing open signals `CONFLICTED` |

A permanent, user-visible label is attached to every alert and to the signal panel:

> **INFORMATIONAL SIGNAL — NOT AN ORDER OR TRADE AUTHORIZATION.**

Proposed prices are never presented as confirmed execution prices; the quote is
labelled a reference and the evidence notice states it is "Analytical reference
only. Not a fill, execution approval, win probability or profit guarantee."

---

## B. Order-ticket workflow

A signal may populate an order ticket (existing `azUseSetup` in `src/main.js`
and the `createDemoSniperUI` review path). The confirmation dialog now forces the
operator to independently review, in the prompt itself:

- broker, account identity, account mode
- instrument, BUY/SELL, order type **MARKET**
- volume, current quote, estimated execution price
- proposed stop-loss / take-profit
- estimated monetary risk, available margin

A signal **never** triggers submission automatically. Submission requires an
explicit per-order confirmation (`confirm(...)`), and the manual execution
handler rejects any submit without `confirmed is True` (`MANUAL_CONFIRMATION_REQUIRED`).

---

## C. Server-side submission gate

`bridge/submissiongate.py` implements a pure, fail-closed gate covering all
thirteen checks. It performs no network, broker, credential or storage access;
it only inspects supplied context/request/grant/policy. Any failed or unavailable
check returns a short `GATE_*` failure code instead of `None`.

1. User authentication
2. Account identity (derived identity digest must match the grant)
3. Account authorization (grant valid)
4. Account mode
5. Explicit human confirmation
6. Signal validity and expiry
7. Quote freshness
8. Symbol specifications
9. Requested volume
10. Exposure and risk limits
11. Available margin
12. Duplicate request status
13. Emergency STOP state

The gate is invoked inside `ManualExecution.submit` immediately before the
durable reservation; any non-`None` result fails closed. Connectivity is never
treated as a transaction.

---

## D. Broker outcome verification

`bridge/executionoutcome.py` classifies a broker adapter response into the
explicit vocabulary — `DRAFT`, `AWAITING_CONFIRMATION`, `REJECTED`,
`SUBMISSION_PENDING`, `FILLED`, `PARTIALLY_FILLED`, `OUTCOME_UNKNOWN`,
`RECONCILIATION_REQUIRED`. A raw API response is **never** proof of a fill:

- the adapter must return the exact echoed `intent_id`, `request_hash` and a
  `broker_ref` token, otherwise the outcome is `OUTCOME_UNKNOWN`;
- a `PARTIAL` fill (or a `FILLED` with mismatched volume) is reported as
  `PARTIALLY_FILLED`, **never** as a complete `FILLED`;
- a timeout or unverifiable response is `OUTCOME_UNKNOWN` and latches the
  runtime into reconciliation (no automatic resubmission).

The internal journal keeps its existing `ACKNOWLEDGED / REJECTED / OUTCOME_UNKNOWN`
status for compatibility, and surfaces the richer `outcome_state` as evidence.

---

## E. Durable journal

`ManualIntentJournal` now also owns an append-only `events` table (legacy
`intents` table preserved; existing journals are migrated on open). Each
submission records, in order, immutable event rows for:

1. `market_observation`
2. `sniper_alert`
3. `proposed_order`
4. `authorization_decision`
5. `human_confirmation`
6. `order_request`
7. `broker_response`
8. `verified_outcome`
9. `reconciliation_event`

Events are insert-only (no UPDATE/DELETE), carry correlation ids, and contain no
secrets (no session, grant, binding, or step-up proof is ever written).

---

## F. Testing and acceptance

All acceptance criteria are demonstrated by controlled, mocked tests. No real
account, broker connection, credential or network is used; successful mocked
dispatch is explicitly **not** proof of a live fill.

| # | Criterion | Where verified |
|---|---|---|
| 1 | Alerts cannot submit orders | `tests/test_sniper_entry_acceptance.py::test_alerts_cannot_submit_orders`; `server/tests/sniper-entry-acceptance.test.mjs` (no `submit` path on a signal) |
| 2 | Expired alerts cannot populate an executable confirmation | `test_expired_alerts_cannot_populate_confirmation` (Python) + `expired alerts cannot populate an executable confirmation` (Node) |
| 3 | Changing the account invalidates the previous confirmation | `test_changing_account_invalidates_confirmation` |
| 4 | Changing volume invalidates the previous confirmation | `test_changing_volume_invalidates_confirmation` (volume bound to the confirmation) |
| 5 | Revoked authorization blocks submission | `test_revoked_authorization_blocks_submission` |
| 6 | Emergency STOP blocks submission | `test_emergency_stop_blocks_submission` |
| 7 | Stale quotes block submission | `test_stale_quote_blocks_submission` |
| 8 | Duplicate requests are rejected | `test_duplicate_requests_are_rejected` (single dispatch, replayed intent) |
| 9 | Partial fills are not reported as complete | `test_partial_fill_not_reported_as_complete` (`PARTIALLY_FILLED`, not `FILLED`) |
| 10 | Timeouts result in `OUTCOME_UNKNOWN` | `test_timeout_results_in_outcome_unknown` (transport timeout and explicit `TIMEOUT` outcome) |
| 11 | Restart recovery does not automatically resubmit | `test_restart_recovery_does_not_auto_resubmit` (lingering `RESERVED` intent → `MANUAL_RECONCILIATION_REQUIRED`) |
| 12 | Journal records remain consistent | `test_journal_records_remain_consistent` (append-only, strictly increasing seq, no secrets, no new events on replay) |

The gate's fail-closed behaviour for each of the thirteen checks is asserted
individually in `test_submission_gate_fails_closed_on_each_check`, and the outcome
vocabulary in `test_classify_outcome_states`.

---

## G. Completion report

### Existing components reused
- `ManualExecution` / `ManualIntentJournal` (durable, fsynced, lease-fenced order journal) — extended, not replaced.
- `evaluateSniperSignal` / `advanceSniperSignal` / `signalId` (read-only analytical signal producer) — extended with the full alert schema.
- `DemoSniper` / `DemoAutoEntry` auto-entry gating — unchanged; their existing checks already enforce the same principles.
- `bridge/demosniper.py` journal recovery — unchanged.
- Node `createDemoSniperUI`, `snipersignalpanel.js`, `sniperanalysisui.js` — extended with the informational label and explicit review prompt.

### Files changed
- `bridge/manualexecution.py` — imports the gate and outcome classifier; adds the explicit `submit` gate (fail-closed), volume binding, append-only `events` table + `record_event`, and `outcome_state` evidence.
- `server/lib/snipersignalstrategy.js` — full alert schema (A), `INFORMATIONAL_LABEL`, `SIGNAL_STATUSES`, `signalId`, `detectConflicts`.
- `src/snipersignalpanel.js` — permanent informational label in the signal panel header.
- `src/demosniperui.js` — confirmation dialog now surfaces broker, account mode, order type MARKET, volume, quote and margin.
- `src/main.js` — ticket-loading toast notes the signal is informational and must be reviewed/confirmed.

### New files
- `bridge/sniperalert.py` — canonical alert data model + validation (`build_signal`, `validate_signal`).
- `bridge/submissiongate.py` — the thirteen-check fail-closed `evaluate_submission_gate`.
- `bridge/executionoutcome.py` — explicit outcome-state `classify_outcome`.
- `tests/test_sniper_entry_acceptance.py` — Python acceptance suite (all F criteria + gate + outcome).
- `server/tests/sniper-entry-acceptance.test.mjs` — Node signal-model acceptance suite.
- `docs/SNIPER_ENTRY_ADDENDUM_REPAIR.md` — this report.

### Backend routes added or modified
- No new HTTP/WS routes were added. Submission logic remains inside the existing
  in-process, backend-owned manual-execution path. The gate and outcome
  classifier are pure functions with no transport surface.

### Frontend components changed
- `src/snipersignalpanel.js` (informational label), `src/demosniperui.js`
  (review prompt), `src/main.js` (ticket-load note). No new build tooling or
  dependencies were introduced.

### Database migrations
- `ManualIntentJournal` now also creates an `events` table. **Legacy journals that
  contain only the `intents` table are migrated automatically on open** (the
  append-only events table is added when missing; the `intents` schema and
  existing rows are untouched). No external migration script or production DB
  change is required, and no production store was opened or modified.

### Tests executed and results
- Python: `tests/test_sniper_entry_acceptance.py` + `tests/test_local_manual_execution.py` — **54 tests PASS**; `tests/test_mt5_native_support.py` — **21 tests PASS** (no regression).
- Node: durable-signals + new acceptance + core (sniper-loop, local-execution-offline, sniper-simulation) — **182 tests PASS**.

### Outstanding integration dependencies
- A real Exness MT5 terminal / account, Windows localhost owner session, and a
  qualified, independently registered live/manual adapter remain **unconfigured
  and unregistered**. Fixture results are not broker- or deployment-proof.
- `exnessmt5evidence.py` (existing evidence adapter) remains unregistered; no
  production activation authority was granted.
- Independent entry, protected-position and owned-ticket verification against a
  live broker is not performed here.

### Unverified broker behaviours
- Actual API retcodes, partial-fill reconciliation, position/deal correlation,
  and settlement are only exercised through controlled fakes. No live fill,
  rejection, partial fill or timeout was observed against a real broker.
- The `PARTIALLY_FILLED` / `OUTCOME_UNKNOWN` / `RECONCILIATION_REQUIRED` states
  are classified from adapter evidence only; they are not confirmed by broker
  history in this task.

### Production deployment status
- **Not deployed. Not deployed to Render. No push performed.** Live-money order
  submission remains disabled; all financial release barriers (account mode,
  explicit per-order confirmation, STOP, risk/daily-loss, duplicate guard,
  reconciliation latch) remain closed. No credentials, SDK install, broker order,
  journal deletion or STOP reset occurred.

---

## Safety / preservation notes
- All changes are inside the existing native/execution-support architecture; no
  second engine, second journal, or redesigned Sniper Entry was introduced.
- Pre-existing unrelated dirty working-tree state (including `bridge/mt5_bridge.py`)
  was left untouched and unstaged.
- No secrets, credentials, or broker identity are written to any journal or log.
