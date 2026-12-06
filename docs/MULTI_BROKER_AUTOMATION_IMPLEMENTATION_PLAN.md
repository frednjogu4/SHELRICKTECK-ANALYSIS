# Multi-broker automatic Sniper: implementation and acceptance plan

## Decision and current status

The owner confirmed these intended targets:

1. **LOCAL Exness MT5 DEMO**.
2. **LOCAL Exness MT5 REAL**.
3. **Deriv options API — REAL only**, plus **Deriv MT5 CFDs — REAL only**.
4. Initial implementation target: **automatic Sniper workflow**, not merely a manual order ticket.

This records requirements and a staged implementation plan. It **does not activate trading**, approve a production release, authorize a broker login/order test, change permissions or clear STOP. The preceding broker-readiness audit remains valid: the release is analysis-only and the production adapter/authorization/capability gaps remain.

**Deriv scope clarified: REAL only for each product.** This is the owner-declared implementation target, not verified live account identity, acceptance-test consent or activation authority. Deriv DEMO has not been added to the requested account scope. Any recommended DEMO broker acceptance remains a separate, explicitly approved test scope; REAL-only targeting does not waive release prerequisites. The default plan supports one explicitly selected bound session, not concurrent unattended trading across every configured account. Simultaneous multi-account operation would need an additional reviewed scope and risk model.

Branch: `arena/a3c9e72d-shelrickteck-analysis`; HEAD `f92af2688ce6`. Inspected built UI: `bf8ab3d06d3f3`, not verified as the build running on the owner's PC. No new executable adapter or release flag is introduced by this document.

## 1. Product-specific target matrix

| Target | Existing reusable code | Missing acceptance/implementation | Initial release position |
|---|---|---|---|
| Exness MT5 DEMO | Windows bridge, strict Exness identity binding, read-only candles/quotes, protected DEMO coordinator, durable intent/management primitives | Production loop adapter and independent authorizer, integrated capability certification, external authenticated-route acceptance and reconciliation on intended Windows installation | First proposed broker acceptance phase, only after separate approval |
| Exness MT5 REAL | Read-only identity and market/account evidence; pure draft risk review | REAL execution boundary remains separately locked; complete approved adapter/risk/management/settlement acceptance and account-specific owner authorization | Not enabled by passing DEMO tests |
| Deriv options | Existing Classic/PAT session, contract catalogue, proposal/confirmation and contract-status/portfolio APIs, now externally release-denied | Exact verified environment/account/currency, product-specific risk and eligibility, durable idempotency/reconciliation, production automation adapter, bounded authorization and exit/expiry semantics | REAL target declared; remains read-only and unverified |
| Deriv MT5 CFDs | Some transport/analysis primitives may be reusable after review | Separate broker identity verifier and account-bound adapter; present Exness bridge deliberately rejects non-Exness company identity; broker catalogue/specification/filling/margin/protection/management/settlement acceptance | REAL target declared; no Deriv login through the Exness identity gate |

The current Deriv integration's CALL/PUT contracts are not MT5 CFD positions. Tokens, lots, stake, SL/TP, expiry, margin and settlement must not be interchanged between them. No default/fallback adapter may silently select another broker or switch REAL/DEMO when a selected target fails.

## 2. Account isolation and adapter architecture

### Proposed binding, not current runtime functionality

A reviewed production contract must identify at least:

- broker identity: Exness versus Deriv;
- product/venue: MT5 CFD versus Deriv options;
- explicit environment: DEMO versus REAL;
- verified account identity and broker server/endpoint;
- account currency;
- authorization generation and session identity.

The existing `server/lib/sniperloop.js` key is `(broker: mt5|deriv, accountId, environment)`. It is **not sufficient by itself to introduce both Exness and Deriv MT5 without a broker/server/product collision review**. Extend/version the binding and journal schema deliberately; never reinterpret old private records as another broker/account, overwrite history, or treat a migration failure as permission to trade. Public logs/UI should use redacted or hashed references, not raw identities or credentials.

Adapters must be server-owned, explicitly registered for exact bindings and backed by an independently verified owner session. The browser may request bounded activation; it must not provide trusted signals, broker facts, permission booleans, news clearance or a substitute adapter.

### Reuse the coordinator contract where semantically valid

Existing method names are `context`, `catalogue`, `scan`, `prepare`, `enter`, `position`, `close`, `settlement`. Each target must prove its own implementation, not merely implement methods returning optimistic booleans.

- `context`: fresh exact identity, environment, currency, permissions, independent STOP states, complete positions/orders/contract snapshot and known outcomes.
- `catalogue`: verified eligible broker/product instruments and capabilities. Application symbols are not proof of broker availability, permissions or interchangeable instrument prices.
- `scan`: validated same-source closed-candle evidence and unchanged shared strategy; complete eligible-universe coverage before any "best" claim. Missing markets mean incomplete, not a manufactured winner.
- `prepare`: broker-specific sizing, quote, cost/news/risk, volume/contract constraints, margin and protective/expiry plan; no send or permission change.
- `enter`: atomically reserve an account-scoped durable intent, recheck authorization/gates, send at most once, validate acknowledgment or mark unknown.
- `position`: reconcile broker-owned position/contract state, identity and costs; do not confuse a browser row with a broker record.
- `close`: only an authorized owned position/contract operation, with supported close semantics and fresh action-specific checks. No forced liquidation merely because the coordinator stops.
- `settlement`: broker deals or final contract settlement, verified realized net/currency and final exposure. A close request, profit trigger, ticket or optimistic acknowledgment is not final settlement.

Use capability negotiation where a product cannot implement a required method. Reject unsupported automation at activation; do not advertise a close-capable loop and discover that a live contract cannot be sold.

## 3. Automatic-session contract

The proposed automatic workflow may avoid a browser confirmation for every trade **only after** a separately approved implementation establishes explicit, bounded, exact-account owner activation. This is a design requirement, not a current authorization mechanism.

Activation must bind eligible instruments/product, explicit environment, verified risk/daily-loss/session-loss limits, maximum cycles/session duration, ownership/exit policy and authorization expiry. Saved settings, remembered login or a generic "on" checkbox cannot grant authority. Every financial action still requires independent backend authorization and current evidence.

Required behavior:

1. No automatic start at boot, restored browser session, login, reconnect or new account selection.
2. No silent account, environment, product or broker switching/failover.
3. Revoke activation on identity/session/permission change, STOP, invalid evidence, lost journal/lease, uncertain outcome or expired authorization.
4. Reserve durable intent **before** a possible send and enforce cross-request/process ownership. A journal lease in one engine is not automatically a global cross-engine account lock.
5. Never blindly retry an ambiguous send, timeout, socket closure, partial/mismatched acknowledgment or interrupted close. Reconcile first; uncertainty halts the session.
6. OFF/STOP prevents new coordinator actions and does not promise to recall an in-flight broker request or close positions. Preserve broker-side protections.
7. No next cycle until prior settlement/flatness and external/pending exposure are independently reconciled.
8. Label analytical confidence honestly; no profitability, exact-fill or exact-net-return guarantee.

## 4. Risk specification: preserve existing limits until reviewed

The earlier requested Exness REAL profile remains **draft only**: 2% planned current-equity risk, no separate dollar cap in that draft, one open position account-wide, no pending orders before entry and verified saved daily-loss budget. It does not change the current protected entry policy: maximum risk 0.25%, protected daily loss 1%, net RR at least 2 and maximum protected exposure 1. Stricter applicable guards continue to win; no setting is raised to reach the draft value.

Before implementation is accepted, specify and prove:

- One-position/one-exposure enforcement across all relevant account entry engines, pending orders, concurrent processes and externally opened positions. The legacy general MT5 helper's maximum of 10 is not the protected one-exposure authority.
- Exact broker volume min/max/step, order filling, quote age, stops/freeze rules, broker-estimated stop loss, independently verified fees/slippage reserve, free margin and daily net loss.
- Loss limits across restart and account changes, preserving private history and accounting for unresolved exposure. No client-authored daily P&L authority.
- USD-only initial evidence if retaining the existing coordinator restriction. Other currencies require independently verified conversion/risk accounting, not an assumed 1:1 conversion.
- Independent trusted-news freshness, coverage, provenance and signature validation; missing coverage/entitlement blocks. The chart calendar is not execution clearance.

### Deriv options are a separate risk model

For supported options, the verified contract terms determine maximum loss, payout, duration and whether early sale exists. Do not manufacture MT5 lots, stop-loss prices, RR=2 or close support for an option that has none. An instrument/product which cannot satisfy the approved strategy and risk/exit contract is **ineligible**, not a reason to relax the rule. Natural-expiry-only automation requires its own explicit contract and independent review rather than masquerading as the current close-at-target loop.

The legacy options proxy has in-memory process-lifetime ledger/risk state. The PAT path also has in-memory opens/day/reservation structures. These are not proof of complete account-wide durable restart-safe automation accounting. Reconcile against authoritative portfolios/statements/settlement and introduce durable, account-bound ownership/reservation state before automated execution acceptance.

### Deriv confirmation retry review

`server/lib/derivpat.js` has `confirmSmart` / `confirmSmartFresh` legacy re-quote logic. Its stale-error classifier includes text such as `socket closed`, `not available` and `expired`. Before any automatic release, distinguish proven **pre-send / definitive broker rejection** from **possibly sent / unknown outcome** using structured send-stage/error evidence and durable intents. Message text alone must not authorize another buy after an uncertain result. Existing mock stale-proposal success tests are not proof of live duplicate prevention. Current external release denials stay intact while this is reviewed.

## 5. Screenshot: H4 chart issue is separate from execution

The supplied screenshot shows BTC/USD with H4 selected, an unavailable candlestick chart and a WAIT assessment labelled M1/M5/H1. The top runtime/build/account evidence is not visible. The Exness sidebar label does not prove fresh authenticated identity or account mode. No Windows diagnostics or live provider logs were obtained from the image.

Source inspection confirms:

- `bridge/mt5_bridge.py:handle_history` includes MT5 H4 support and requests up to 300 rates; the centre requests 260.
- The Deriv proxy supports four-hour granularity (`14400`), and the chart maps H4 to that interval.
- The central chart chooses local MT5 only when its explicit identity/terminal/environment and account timestamp are verified/fresh (45-second requirement); otherwise it requests **labelled public Deriv history**.
- The M1/M5/H1 signal scan and supplemental M5 trend proof have their own requests. A fresh reading there is not proof that the independent H4 request succeeded or used the same source.
- Bridge request timeout, local history availability, source selection, public-provider reachability and whole-series validation are distinct potential failures. The chart's generic catch message cannot identify which one occurred from this screenshot.

**No root cause is proven and no chart repair is claimed.** Do not weaken candle validation, lengthen freshness without justification, use lower-timeframe rows as H4, inject samples or force a broker-verified label to hide the problem.

Read-only diagnostic/repair work package, before execution work:

1. Obtain page/served build IDs and the current redacted account/runtime/bridge/API/snapshot states from the intended installation.
2. Record selected chart source, timeframe, requested/returned count, latest provider candle time and allowlisted typed error/validation code—no tokens, full account IDs or raw sensitive exceptions.
3. Compare M5 and H4 on the **same explicitly identified source**. Do not mix provider histories or infer support from the other result.
4. Check symbol resolution against the broker-returned symbol and independently verified catalogue; do not guess suffixes or change account binding.
5. Add a fixture reproducing the actual typed failure, then implement the smallest correction to routing/history/error presentation. Retain WAIT/unavailable when evidence is genuinely unavailable.

The current symbol resolver may select an invisible symbol in Market Watch as part of ordinary history access. A strictly observational diagnostic must not accidentally change terminal selection: use already-selected instruments or obtain a separately scoped owner decision. No real-terminal history request or symbol selection was performed here.

## 6. Staged work packages and release gates

| Phase | Proposed deliverable | Gate before advancing |
|---|---|---|
| A — read-only diagnosis | H4 source/error evidence and a minimal validated data/UI fix if a code defect is reproduced | Matched build/source, reproducible failure, regression and package parity; no execution unlock |
| B — contracts/isolation | Versioned broker/product/server/account binding, durable journal migration, leases, capability contract and independent authorization design | Wrong broker/mode/server/account and migration/replay tests fail closed; no account automatically authorized |
| C — Exness DEMO implementation | Protected local adapter + per-action authorizer + bounded automatic-session lifecycle | Offline contract/integration tests and independent code review; existing release remains denied during development |
| D — owner-approved DEMO acceptance | Separately authorized, bounded Windows tests through actual external authenticated transport | Explicit owner consent for each acceptance scope, real acknowledgments/SLTP/exposure/settlement evidence, no ambiguous retry; simulations/skips not acceptance |
| E — Deriv product adapters | Options and MT5 implementations with distinct identity/risk/exit/catalogue semantics | REAL-only product scopes; verified exact accounts and eligibility; any recommended DEMO broker testing separately authorized; no Exness gate bypass or unapproved funded test |
| F — any REAL release | Independently reviewed per-target release and exact-account activation | DEMO evidence is necessary but insufficient; explicit REAL scope, risk approval, reconciliation and operational recovery acceptance |

Recommended coding order: A → B → C; develop Deriv contracts in isolation, not by weakening the Exness bridge. No calendar date for release is promised. Merging/deploying, resetting STOP and enabling a REAL session are separate decisions, not automatic consequences of a passing test or this plan.

### Acceptance matrix required for each product/environment

- Exact broker/server/account/currency/DEMO-REAL binding, authorization expiry and account-switch/reconnect revocation.
- Missing/stale/future identity, permissions, quote, candles, symbol specification, catalogue completeness, costs and news all block.
- Account-wide exposure/pending limits, volume/contract constraints, cost-adjusted risk, daily/session budgets and margin.
- STOP before validation, during validation, after durable reservation and during possible send; no startup reset.
- Definitive reject versus pre-send failure versus unknown send outcome; crash/restart/replay, disk/lease failure, concurrent engine and manual/external exposure.
- Partial/mismatched fills, broker-side protection, supported amendments/partial exits/close, expiry/early-sale restrictions and exact owned-ticket checks.
- Realized net/currency/settlement evidence, flatness before the next automatic cycle, immutable private audit trail, no raw secrets in browser/network logs.
- Read-only cloud routes, old saved-session behavior, chart signal consistency, mobile UI, source/build matching and update-package preservation.

## 7. Checks and boundaries for this planning step

Fresh targeted run: **63 Node tests, 63 passed, zero failures/skips**, `/tmp/multi-broker-readiness-node.log`. Suites: Deriv PAT, connection, proxy, legacy confirmation behavior, release denials, command-centre chart/model and independent indicator references. They use mocks/synthetic fixtures and the existing outbound-network guard. They do not establish live broker behavior, trusted-provider availability, duplicate-free real sends or Windows account readiness.

Application, risk/release policies, built UI and both package hashes were checked against the preceding audit and remain unchanged. No build/full verification rerun or new package upload was needed for this documentation-only step. The preceding full redesign verification remains historical evidence for its unchanged build, not execution approval.

Persistent machine-readable scope: `docs/audits/MULTI_BROKER_AUTOMATION_SCOPE.json`. The supplied screenshot remains an attachment; it was not copied into a public repository artifact or uploaded to an external app.

## Next evidence needed

From the intended Windows app, provide only **page/served build IDs and redacted diagnostics**: runtime, broker label, explicit environment, identity-verified state, bridge/API state, snapshot age, permission/STOP states and named blocker/error codes. For H4 include the selected source and typed failure if available. No passwords, PATs, bridge tokens, full account IDs or unredacted journals/screenshots are required in chat.

**Scope decision completed:** Deriv options REAL only and Deriv MT5 CFDs REAL only. The remaining requirement is independently verified account/build/data evidence and a reviewed implementation/acceptance process—not another environment selection. Execution stays blocked; no funded acceptance test is authorized by selecting REAL.
