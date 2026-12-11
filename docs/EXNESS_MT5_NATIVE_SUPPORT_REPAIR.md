# Exness MT5 native execution-support repair

## Disposition

**Support repairs implemented in existing Python paths. Live-money submission remains disabled. Not a production execution approval.** No terminal was contacted, no credentials supplied, no order submitted to a broker, no deployment performed, no STOP cleared, and no SDK installed. All execution evidence below is injected SDK/controlled simulation evidence, not an Exness transaction.

Work stays on Arena's fixed dedicated branch `arena/a3c9e72d-shelrickteck-analysis`, starting this increment at `ed5de8f8e7e5fcb6191528546e1ed9a1bf99c37f`. Pre-existing uncommitted changes were inventoried and preserved; the commit contains only this increment's changes. In particular, the account-only/session/DEMO-auto additions already present in the working tree are not silently included in this commit.

## Actual lifecycle and integration boundaries

```text
Owner Windows PC (NOT the hosted Render service)
  MT5 package import / dependency preflight
    -> attach_terminal: configured terminal or inspected default, initialize
    -> authenticated socket + origin/token checks
    -> serialized handle_login: explicit login/password/server/mode
       -> terminal attach -> login -> exact account/server/broker/mode verification
       -> server-owned binding + session/permission snapshot
       -> failed/disconnected/changed identity invalidates authorization
    -> read-only diagnostics / catalogue / symbol resolution / ticks / candles

Existing Sniper DEMO coordinator (release-blocked externally)
  server-owned closed-candle signal + signed news
    -> account/session binding + explicit DEMO arm
    -> native protected-entry preview
       -> fresh account, symbol, quote, lot/stop sizing, margin, daily P&L,
          position/exposure, fees, risk, reward and drift checks
    -> explicit per-intent confirmation + durable journal lease/dedup
    -> append SENDING + fsync to EXISTING sniper_execution_journal.jsonl
    -> handle_order under existing order lock
       -> refresh identity/positions/quote/risk/news/STOP/binding
       -> validate native request precision + quote + filling mode [repaired]
       -> ONE existing order_send call (mock only in this work)
       -> exact typed echo + broker request ID + complete DONE fields [repaired]
       -> explicit rejection OR acknowledgement OR OUTCOME_UNKNOWN [repaired]
    -> append terminal result + fsync to SAME journal
    -> monitor: entry deal -> position_id -> matching owned position
    -> separately confirmed target -> durable close SENDING -> handle_close
    -> close ACK is NOT settlement
    -> absent position + unique, owned, balanced entry/exit deal components
       -> LINKED_DEAL_COMPONENTS_OBSERVED; costs_verified=false [repaired]

Existing DEMO management coordinator
  preview -> order_check (0 means validation, NOT execution)
    -> explicit confirmation, fresh risk/identity/permission/STOP checks
    -> EXISTING order_management_journal.jsonl SENDING + fsync
    -> existing single order_send -> ACK/REJECTED/UNKNOWN
    -> restart/load/transition checks and shared uncertainty latch [hardened]

Independent release barriers (remain CLOSED)
  ANALYSIS_ONLY release + disabled native entry/close flags + REAL disable
    + account-only guard in pre-existing working-tree changes
    + no registered manual native adapter / step-up authority
    + STOP / risk / identity / authorization / unknown-outcome gates

Hosted Node application
  server/server.js -> createApp -> createSniperLoop
    -> eight-method broker contract + durable journal + independent authorize
    -> NO qualified native MT5 adapter registered by production startup
  Public-data SIMULATION and synthetic paper replay are separate existing
  non-broker services. Neither can attest to an Exness order or account.
```

The Node loop is **not** the Python native dispatcher. `server/lib/sniperloop.js`, its existing journal, `server/app.js` and `server/server.js` were inspected, not replaced or wired to a permissive adapter. The existing `supervisorgate.py` review/signoff does not grant broker authority; `capabilities_verified` remains false. `bridge/entry_policy.json` remains unchanged: 0.25% risk, 1% daily loss, 2 net RR, one exposure, 60-second maximum quote age and 300-second signal age.

## Findings, repairs and remaining gaps

| Area | Finding before this increment | Change / disposition |
|---|---|---|
| Installation and initialize | Windows-only dependency, attach and initialization diagnostics already implemented; cannot prove owner installation here | Preserved; mock tests distinguish absent terminal, initialize failure and login failure |
| Authentication and identity | Existing exact account/server/mode/broker binding, serialized auth, redacted errors and explicit reconnect | Preserved; no automatic credential replay, mode fallback or connection-as-fill claim |
| Symbols/quotes | Existing unique symbol resolution, quote/candle freshness, trade-mode checks; no final tick-grid validation | Final native entry/close request validates exact symbol/side, finite uncrossed bid/ask, millisecond-aware quote age, lot step/bounds, digits and `trade_tick_size`; no silent correction |
| Filling | Legacy `trade_filling_mode` and incorrect mask-to-enum mapping | Uses native `filling_mode` and `trade_exemode`. FOK bit 1 -> enum 0, IOC bit 2 -> enum 1; RETURN prohibited for Market Execution. Missing evidence blocks. Pending requests use RETURN. No trial-send fallback |
| Retcodes | Legacy unknown/timeouts could become apparent definitive rejections; malformed reply could raise | Shared pure classifier integrated into entry/close/management. Timeout, transport error, partial, pending and unknown remain uncertain; only allowlisted explicit non-execution replies reject; no retries |
| ACK | Echo equality could accept bool/int equivalence; incomplete DONE could become fill | Sniper ACK requires typed exact echo, positive request/order/deal IDs, finite positive price and matching full volume. Response distinguishes ACK from independent position/settlement verification |
| Journals | Sniper replay accepted torn last line, partial replay, identity rewrites and terminal-state regression; errors did not always latch other paths | Atomic bounded replay, envelope and transition validation, newline check, observed-prefix protection against truncation/replacement, deep-copy publication only after fsync, sticky journal error and shared uncertainty latch. Existing journal retained, no migration/reset |
| Management recovery | Corrupt management journal/rewritten transitions could be insufficiently fenced | Atomic replay, immutable identity/request checks, terminal-state regression checks, missing-known-intent detection and shared uncertainty latch on corruption |
| Auditing | Entry row lacked safe signal/preview/authorization context | Existing SENDING record now includes broker/mode/side, requested sizing/protection, allowlisted preview including price/quote time/risk, signal, and passed-confirmation/binding/risk decisions. No preview/arm capability IDs or raw account number added |
| Settlement | Close history summed arbitrary entry/exit sets and labelled complete P&L VERIFIED | Requires position absent, unique owned deals, supported IN/OUT directions, explicit finite components and balanced volume; rechecks identity after history. Labels linked components, **not complete costs**. Rechecks and downgrades older optimistic VERIFIED rows when inspected |
| Redaction/status | Raw result comments or send exception text could escape into result/journal/log | Entry/close failure text and success comments use controlled labels; diagnostics separates unknown symbol/quote/risk/authorization from connection. No raw provider exception in send logs |

### Intentionally unresolved — blockers, not hidden successes

- The REAL/manual native workflow remains unregistered (`_MANUAL_EXECUTION=None`); independent activation-factor, production risk/planner and account/session integration are not certified. This increment does **not** complete or enable that workflow.
- The previous read-only `ExnessMT5Evidence` component remains separate from execution authority. This repair integrates validation helpers into existing handlers, not a second executor or journal. Independent native entry-deal/protected-position verification is still needed before treating legacy `filled`/`EXECUTED` as more than a complete broker ACK. Existing monitor maps entry deal to position but is not a qualified REAL reconciliation adapter.
- Legacy direct/manual and pending-order handlers still have in-memory reply caches rather than the coordinator's durable write-before-send coverage. They must not be enabled as a production bypass. No new journal was created to conceal this limitation.
- The existing journal now records accepted intent context and subsequent rejection/uncertainty/ACK, but does **not** durably record every pre-intent failed login, scan or preview validation. It is not a complete security-event ledger. Existing supervisor audit remains separate from transaction records.
- Native mocked DEMO records are identified as DEMO, not relabelled SIMULATION or REAL. They exercise actual handlers against fake SDKs. The pre-existing Node modelled simulation ledger remains separate; its modelled P&L is not copied into native broker records. No verified final broker/account P&L is claimed.
- Unknown outcomes block and survive restart; this is containment/reconciliation support, not automatic recovery approval. A deleted journal cannot be detected by a brand-new process without external integrity authority. Existing bytes are never repaired, truncated or rewritten. File fsync is exercised; Windows filesystem/power-loss durability and owner recovery need installation testing.
- No Windows MT5 build/version, real Exness symbol metadata/filling mode, executable quote, account permissions, history completeness or account-level charges can be verified in this Linux sandbox. A connected terminal alone would not resolve these blockers.

## Verification

All Python/native tests used injected SDKs; local socket tests exercise authentication on temporary loopback ports only. Test files and runtime writes ran in disposable `/tmp/mt5-native-*` copies. Build outputs in the owner's working tree were not regenerated.

- **21 new support tests PASS** (`tests/test_mt5_native_support.py`).
- **134 focused Python tests PASS** across new support, existing pipeline, management, evidence, auth and diagnostics. One known failing registry-expectation test is explicitly excluded from this focused selection and included in the full run; the stronger account-only guard returns `FINANCIAL_TRANSACTIONS_DISABLED` rather than the test's expected older release code.
- **47 staged-source handler/pipeline tests PASS** against the selectively staged native handler, not only the dirtier working-tree version.
- **138 Node tests PASS**: existing loop, offline execution and simulation regression suites, with the network guard.
- MAIN and V2 builds **PASS** in both disposable baseline/current copies.
- Full Python baseline: **366 tests, 72 failure events, 1 error, 2 skipped**. Current: **387 tests, the same 72 failure events, 1 error, 2 skipped**. Failure-event comparison normalizes only the attach test's volatile `since` timestamp. The repository is **not globally green**. Existing release/archive parity, legacy activation expectations, and public-data-policy expectations remain failing; no archive was rebuilt to hide them.

`docs/verification/mt5-native-support/results.json` records the result summary. Local logs in the same directory contain detailed runs; timestamps emitted by the sandbox clock are not owner-terminal timestamps or proof of deployment.

### Required scenario coverage (all mocked, not broker acceptance)

| # | Scenario | Exercised evidence |
|---|---|---|
| 1 | Terminal absent | auth `test_missing_terminal_separate_from_initialize_and_login_failure` |
| 2 | Authentication failure | auth `test_bad_password_or_wrong_server_minus_six_is_not_overdiagnosed` |
| 3 | Wrong server | auth `test_exact_server_and_account_verified_after_login` |
| 4 | Account mismatch | same auth test, binding mismatch tests and pipeline 04/12 |
| 5 | Unknown mode | auth `test_modes_never_fallback_to_another_mode`; evidence identity/mode cases |
| 6 | Invalid symbol | new symbol/side schema test and existing evidence symbol mapping tests |
| 7 | Stale quote | new stale/future/millisecond test and pipeline 05 |
| 8 | Volume precision | new no-round-up/bounds/nonfinite cases |
| 9 | Price precision | new tick-size test and real-handler pre-send block |
| 10 | Permissions disabled/unknown | pipeline 04/04b; existing permission diagnostics |
| 11 | Risk/margin/daily loss rejected | pipeline 05; no mock send |
| 12 | Duplicate request | pipeline 02; new durable rejection + same intent; one mock send |
| 13 | Broker rejection | new explicit native 10006 and existing management rejection cases |
| 14 | Partial fill | new partial-fill containment; no retry; evidence partial cases |
| 15 | Position/deal reconciliation | pipeline 09/10; evidence exact owned position; new balanced/duplicate/absent-position settlement cases |
| 16 | Journal failure/recovery | new torn/schema/truncation/fsync cases; existing management write-failure restart |
| 17 | Emergency STOP | pipeline 06/12/18, new final native block; STOP history remains inspectable |
| 18 | Restart/reconnect | pipeline 02/13, new startup uncertainty, auth explicit same-identity reconnect; no order replay |

## Modified files

- `bridge/mt5support.py`: pure validators/classifier/linked component checks, **no SDK/storage/send capability**.
- `bridge/mt5_bridge.py`: existing entry/close/pending filling, pre-send validation, ACK parsing, redaction and diagnostics integration. Selectively staged task-only hunks preserve earlier uncommitted changes.
- `bridge/demosniper.py`: existing journal recovery, audit enrichment and conservative settlement.
- `bridge/ordermanagement.py`: existing management journal and retcode consistency.
- `tests/test_mt5_native_support.py`: new controlled failure/recovery tests.
- `tests/test_demo_sniper_pipeline.py`, `tests/test_mt5_bridge_readonly.py`: genuine SDK metadata/ACK/volume/history fixture updates and settlement-label assertions; no production gate opened.
- This report and machine-readable verification summary.

No change to entry policy, auth rules, STOP/recovery authority, release policy, Node execution contract, production startup adapters, databases, credentials, installers or existing journal contents.

## Preservation and safe installation instructions

The pre-task inventory covers **2,132 existing files**. Exactly the five existing source/test files listed above changed; **2,127 other inventoried files remained byte-identical**, and **zero were deleted**. New helper/test/report files are additions. Owner stores, journals, STOP state, databases, downloads, release archives and unrelated dirty work remain unchanged. No history reset, branch switch, broad staging, push or deployment occurred.

1. Review the task-only commit together with outstanding uncommitted owner work; do not treat this working tree or existing ZIP downloads as a reviewed deployable release. The archives are known stale and were deliberately preserved.
2. On a reviewed Windows staging installation, stop the bridge and back up existing state without clearing STOP or deleting journals. Install matching source modules as one reviewed unit; `mt5support.py` is required by the repaired handlers. Use the existing pinned installation/requirements procedure rather than installing MT5 packages on Render.
3. Keep ANALYSIS_ONLY, REAL disable and manual/automatic execution switches closed. Render remains non-trading/admin-only. Do not start the eight-method loop with an invented broker adapter.
4. Run dependency preflight and existing authenticated **read-only** diagnostics locally. Enter credentials only in the owner-local UI. Verify exact server/account/mode, native terminal build, permissions and symbol metadata independently; diagnostic connection is not authorization.
5. Reconcile uncertain records against broker positions and native history under owner review. Do not delete a journal, reset an account, clear STOP, or blindly retry to make a warning disappear. A corrupt/torn journal now intentionally quarantines further mutations.
6. Rebuild/review installers separately when authorized. Future controlled DEMO/native acceptance and independent REAL release review are separate work. This report supplies **no instruction or approval to enable live-money execution**.
