# Broker execution readiness audit

## Verdict

**NOT READY FOR BROKER EXECUTION.** `EXECUTION UNAVAILABLE` is an intentional release restriction, not a verified bad password, bridge failure or emergency STOP. Removing the label or flipping one flag would not supply the missing implementation, authorization or broker acceptance.

Scope: the owner selected **Prepare broker execution**—audit prerequisites without bypassing safeguards or placing orders. This review changes documentation only. No application code, release/risk policy, private settings, terminal permissions, STOP state, credentials or packages were changed. No broker login, terminal connection, `order_check`, order submission/amendment/cancellation/closure, arming or deployment was performed against an owner account.

- Branch: `arena/a3c9e72d-shelrickteck-analysis`.
- HEAD: `f92af2688ce6`; prior working-tree repairs/redesign remain uncommitted and preserved.
- Built application inspected: `bf8ab3d06d3f3`. This does **not** establish which build the owner's Windows installation serves.
- The sandbox's source, tests and preview are not the owner's `127.0.0.1` or a verified broker terminal.

## Follow-up target confirmation

The owner subsequently confirmed LOCAL Exness MT5 DEMO and REAL, both Deriv options API and Deriv MT5 CFDs, and an automatic Sniper implementation target. This declares desired scope, not verified account facts or activation authority. The owner then clarified **REAL only** for both Deriv products. That is desired scope, not independently verified live identity or permission to run a funded test. See `MULTI_BROKER_AUTOMATION_IMPLEMENTATION_PLAN.md` and `audits/MULTI_BROKER_AUTOMATION_SCOPE.json`; the source-level blockers below are unchanged.

## Confirmed source-level blockers

| Finding | Evidence | Required resolution before any approved execution release |
|---|---|---|
| Global analysis-only policy | `server/lib/release_policy.json`: `mode: ANALYSIS_ONLY`, execution/automatic-entry/automatic-closure/REAL flags all false; matching `bridge/release_policy.json` | Independently reviewed execution-release design and acceptance—not a UI toggle, environment variable or storage edit |
| Independent frontend and local API denials | `src/releasepolicy.js`; `server/app.js` mutation middleware and loop-start gate | Preserve denials until an approved implementation satisfies every boundary; no frontend-only unlock |
| Independent bridge denials | `bridge/mt5_bridge.py`: shared `_MUTATING_COMMANDS` registry is release-guarded for external transports | Test the real authenticated external transport, not only direct internal engine calls |
| Manual entry and close engines disabled | `MT5_MANUAL_ORDER_EXECUTION_ENABLED = False`; `MT5_MANUAL_CLOSE_ENABLED = False` | Separate reviewed engine release and validation; a cleared global flag alone is insufficient |
| REAL execution separately disabled | `REAL_EXECUTION_DISABLED = True`; protected `DemoSniper.gate()` requires the DEMO account gate | REAL needs its own implementation, independent review and acceptance; successful DEMO tests are not REAL authorization |
| No production continuous-loop adapter/authority wiring | `server/server.js` calls `createApp` without loop dependencies; `server/app.js` defaults `sniperLoopOptions = {}`; `server/lib/sniperloop.js` requires exact account-bound adapter, durable journal and independent authorizer | Implement and validate all adapter methods, account binding, authorization and production lifecycle; do not register a fake/default adapter |
| Execution capability certification explicitly false | `_supervisor_context()` returns `capabilities_verified: False` | Complete end-to-end certification, including entries, protection/management, reconciliation and automation. Some management backend code exists; this is a certification/integration gap, not a claim that all those handlers are absent |
| Cloudflare is not an MT5 execution runtime | `cloudflare/worker.js` rejects broker execution routes and reports `execution: false` | Keep Windows terminal execution local; deploying the dashboard does not connect a user's terminal |

The loop contract requires `context`, `catalogue`, `scan`, `prepare`, `enter`, `position`, `close` and `settlement`, keyed to an exact broker/account/environment. It also requires fresh complete evidence, verified permissions, USD-denominated evidence, independent send/close authorization, durable write-before-send state and known settlement/flatness before continuing. Tests provide fake adapters; production does not thereby gain an adapter.

## Risk-profile mismatch that must not be hidden

The requested profile is retained in `server/lib/sniperautomationplan.js` as **DRAFT_ONLY**, with `executionAuthorized: false`:

- REAL MT5; explicit owner activation.
- Planned risk of 2% of current equity, no separate dollar cap in the draft.
- One open position account-wide and no pending orders before entry.
- Verified saved daily-loss budget, with stricter backend limits still applying.

The existing protected entry policy is `bridge/entry_policy.json`, read by both Python and `server/lib/entrypolicy.js`:

| Protected policy field | Current value |
|---|---:|
| Maximum planned stop risk | 0.25% of equity |
| Protected daily loss | 1.0% of equity |
| Minimum net reward/risk | 2.0 |
| Maximum account exposure | 1 |
| Maximum spread / stop-distance ratio | 0.2 |
| Maximum entry drift | 0.25 R |
| Maximum required margin / free margin | 0.8 |
| Maximum quote age | 60 seconds |
| Maximum signal age | 300 seconds |

These are source-policy values, **not observed account values or proof of a running authorized execution path**. Individual validators can be stricter. The draft does not replace or relax the protected policy. Deciding an intended profile and approving its implementation is a separate step; this audit changes neither risk nor daily-loss settings.

There is also a legacy general MT5 open-position helper with an upper ceiling of 10 (`bridge/risklimits.py`). That must not be mistaken for the stricter protected one-exposure rule. A future adapter must prove the intended one-position invariant across all entry paths, pending orders, concurrent requests, independent processes and external terminal activity; changing a displayed limit is not proof of account-wide enforcement.

## Owner-installation facts still UNKNOWN

No live installation evidence was collected. In particular:

- Intended broker and account environment: LOCAL Exness MT5 REAL versus DEMO, or another broker.
- Windows served build and corresponding local API/bridge version.
- Exact bound identity and explicit account environment, verified privately on the PC.
- Terminal/account connection and fresh account/position/pending-order snapshots.
- `terminal_trade_allowed`, `terminal_tradeapi_disabled`, `account_trade_allowed`, `account_trade_expert`; missing/unknown flags must block.
- Bridge STOP, API killswitch, browser pause and unresolved-outcome state, each independently.
- Account currency, symbol availability/specifications, trade sessions, supported filling modes, min/max/step volume, stops/freeze levels, quotes/spreads, margin and broker-estimated stop loss.
- Verified costs and slippage reserve; entitled news/calendar evidence, freshness, coverage and signatures. Public dashboard calendar content is not independent execution news clearance.
- Broker positions/orders/history reconciliation and private journal integrity/ownership.
- Broker acceptance, protected SL/TP acknowledgment, partial/rejected/ambiguous outcomes and final settlement.

A socket, successful login, `trade_mode == 0`, successful diagnostic review or `order_check` does not establish execution authorization or a fill. A stale/missing permission is not a pass. Unknown outcomes require reconciliation, never a blind retry.

## Safe next steps and acceptance gates

### 1. Confirm the intended target—no credentials

Confirm only the broker, **LOCAL** runtime, explicit REAL/DEMO target and intended initial operation (for example, deliberately confirmed entry versus unattended automation). No passwords, tokens, full account numbers or unredacted screenshots are needed in chat.

### 2. Collect read-only Windows evidence

From the intended installation's existing diagnostics, provide only:

- Page build ID and served `/build.json` content ID, not a process boot ID confused with a content build.
- Runtime and API/runtime agreement.
- Broker label, account mode REAL/DEMO/UNKNOWN and whether identity is verified—**not the identity itself**.
- Bridge/API connectivity, snapshot age and currency code.
- Permission states, STOP/pause states, open-position/pending-order counts and named blocker/error codes, with identifiers removed.

Do not clear site data, reset/rebind the account, edit credentials or risk settings, activate terminal trading, reset STOP, run an order-preview/send script, or disable security controls merely to make a diagnostic green. If evidence is unavailable, record UNKNOWN rather than inferring it.

### 3. Specify and implement a bounded release before activation

After the target and requirements are confirmed, prepare a reviewed implementation plan for the missing production adapter, independent authorizer, durable journal/leases, account scope, protection/management and settlement/recovery. Resolve risk-profile discrepancies explicitly. Keep the current release denied while implementing and testing.

A protected, deliberately confirmed DEMO acceptance phase is recommended before any separately reviewed REAL release. It is not authorized by this audit. REAL unattended automation is not a continuation of a read-only diagnostic check.

### 4. Distinguish offline validation from external-route acceptance

Retain tests for missing/stale evidence, wrong account/environment, STOP races, changing permissions, catalogue completeness, broker volume/stops/margin constraints, trusted news, net RR, account-wide exposure, uncertain outcomes, crash recovery and duplicate prevention. A mock REAL adapter test proves only the state-machine test case, not a REAL broker integration.

`tests/test_owner_mt5_demo_integration.py` is explicitly opt-in and was **not run** in this audit. Its old execution case invokes the internal `_DEMO_SNIPER` engine directly. It must not be used as sole proof that a future approved external authenticated transport, release gates, session binding and actual broker acknowledgments work end to end. Do not run or enable its order-related opt-ins as a workaround for the current release restriction.

### 5. Separate owner consent and actual activation

Only a later explicitly approved, independently verified release may expose its intended execution capability. Activation, account binding, fresh risk/news checks, STOP state and any per-operation confirmation remain independent. Never automatically resume or replay after disconnect, restart or ambiguous response. STOP recovery, if needed, requires its own authorized review; this audit does not reset it.

## Checks performed for this audit

All fresh audit checks use isolated mocks/fake MT5 and local test servers, with Node outbound-network guarding. Local test-socket log messages do not indicate a connection to the owner's terminal. Test fixtures may exercise mock STOP recovery or order handlers in temporary isolated state; no owner/runtime STOP or financial position was touched.

| Check | Result |
|---|---|
| Node release-policy, loop, draft-risk, risk-gate and trusted-news suites | **74/74 passed**, zero skipped |
| Python analysis-release, supervisor and order-management suites | **37/37 passed** |
| Worker runtime suite | **14/14 passed** |
| Canonical/Python release-policy copies | Byte-identical |
| Application/policy/build/package hashes before versus after audit | Verified unchanged |
| Windows/broker login, order checks or fills | **Not performed** |
| Full build/full `npm run verify` rerun | Not performed for this documentation-only audit; prior redesigned build's recorded verification remains separate |

Logs: `/tmp/broker-execution-readiness-node.log`, `/tmp/broker-execution-readiness-python.log`, `/tmp/broker-execution-readiness-worker.log`. The persistent machine-readable summary is `docs/audits/BROKER_EXECUTION_READINESS.json`. New files for this task are only this report and that JSON summary.
