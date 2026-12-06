# Automatic Sniper — developer build and acceptance checklist

**Implementation checklist, not a completed release.** All implementation boxes below are intentionally unchecked. Companion specification: `SNIPER_EXECUTION_BACKEND_API_SPEC.md`; proposed contract: `api/sniper-execution-v2.openapi.json`.

Confirmed target scope: Exness MT5 DEMO + REAL; Deriv options REAL only; Deriv MT5 CFDs REAL only. Workflow: automatic after explicit bounded owner activation. No funded test or execution activation is authorized by this checklist. Preserve `ANALYSIS_ONLY`, STOP, private credentials/settings/history and all existing tests throughout development.

## Step 1 — establish an immutable baseline

- [ ] Record branch/HEAD, dirty-file inventory, page/served/API/bridge versions and current test results; preserve unrelated work.
- [ ] Back up intended Windows installation's private configuration, databases, journals, STOP files and logs privately; never package or commit them.
- [ ] Read current `server/lib/release_policy.json`, `bridge/release_policy.json`, `bridge/entry_policy.json`, source guards and relevant audit reports. Do not flip flags to obtain a working demo.
- [ ] Confirm one account-bound session at a time; simultaneous multi-account execution is outside the initial agreed scope.
- [ ] Document environment/runtime isolation and distinguish repository source from the owner's actual Windows build.

**Exit criterion:** reproducible baseline and recovery plan, with no credentials printed and no operational changes.

## Step 2 — diagnose and reproduce the H4 data failure read-only

Existing touchpoints: `src/main.js`, `src/snipercommand.js`, `src/sniperindicatorproof.js`, `src/marketdata.js`, `src/bridge.js`, `bridge/mt5_bridge.py:handle_history`.

- [ ] Obtain redacted runtime/build, verified account/mode, snapshot age and selected chart-source/error evidence from the intended installation.
- [ ] Compare M5 and H4 on the same identified source and exact broker-resolved BTC symbol.
- [ ] Distinguish bridge timeout, account-freshness routing, public-provider failure, insufficient bars and validation failure using allowlisted codes. Do not dump raw broker errors/credentials.
- [ ] Add a failing isolated regression for the demonstrated cause, then the smallest data-routing/history/error-presentation fix.
- [ ] Preserve whole-series validation, closed-bar/timeframe rules, freshness and explicit source labels. A live bid/ask cannot replace OHLC.
- [ ] Ensure a missing H4 chart cannot fabricate a trade plan or alter the independent M1/M5/H1 decision.

**Exit criterion:** reproduced failure either repaired with evidence or honestly classified unavailable; no invented prices/timestamps or relaxed validation.

## Step 3 — finalize policy and product capabilities

- [ ] Resolve the requested draft 2% risk profile against the unchanged protected 0.25% limit by explicit policy review, not a browser setting. Preserve stricter effective limits pending approval.
- [ ] Define effective account-wide exposure, pending-order, daily/session-loss, drawdown, cost/news and currency rules across every entry path.
- [ ] Document market execution and supported broker filling modes; no guarantee of instantaneous fill or no requotes.
- [ ] Define options-specific maximum loss, payout, expiry and early-sale support; reject MT5 SL/TP/pip assumptions applied to CALL/PUT.
- [ ] Disable unsupported target units and products. Define pip weighting/cost treatment before permitting any pip-based target.
- [ ] Treat missing data, unknown permissions and uncertain settlement as blockers, not configuration defaults.

**Exit criterion:** reviewed, versioned capability/risk specification for each exact product/environment; no unauthorized risk increase.

## Step 4 — version binding and durable storage

Proposed new modules (not existing implementations): `server/lib/executionbinding.js`, `executionstore.js`, `executionleases.js`.

- [ ] Bind broker + product + environment + server/endpoint + exact account + currency; expose only opaque references publicly.
- [ ] Version the existing `sniper-loop-v1` identity/journal contract. Test Exness/Deriv MT5 same-number collisions.
- [ ] Add append-only intent/audit records and transactional reservation/profit/STOP/target generations with appropriate filesystem/database durability.
- [ ] Preserve and migrate existing journals only with explicit schema validation; unreadable/unresolved records fail closed.
- [ ] Use account-wide cross-engine/process leases with fencing; prove concurrent agents cannot share an active authorization/reservation.
- [ ] Keep raw credentials in approved private Windows/service storage, not journal/UI/URLs/fixtures.

**Exit criterion:** restart, corruption, disk-full, permission-error, migration and competing-process tests pass without any send after failed persistence.

## Step 5 — implement the proposed API as denied-by-default

Proposed route module: `server/routes/execution-v2.js`; mount through existing authenticated `server/app.js`. The OpenAPI document does not register these routes.

- [ ] Implement validation, strict request schemas, owner/service roles, local origin/host/CSRF protections and opaque-resource access checks.
- [ ] Capabilities/context/status/history expose redacted truth, not optimistic release availability.
- [ ] All writes use durable idempotency with request-hash conflicts; distinguish command acceptance from fills.
- [ ] Execution-service-only intents reject browser callers even with a syntactically valid plan/session ID.
- [ ] Preserve existing frontend, API, bridge, raw WebSocket and Cloudflare release denials; no legacy-route bypass.
- [ ] Add contract tests for every response/error status and denied account/mode/product/state transition.

**Exit criterion:** v2 API behaves correctly with fake adapters and blocked capabilities; no production broker adapter registered.

## Step 6 — implement bounded activation and revocation

Proposed module: `server/lib/executionsessions.js`; reuse/review `server/lib/sniperloop.js` semantics.

- [ ] Create DRAFT sessions with effective protected limits; no arming or order in draft creation.
- [ ] Add short-lived single-use activation challenges bound to exact account, config/policy versions and STOP/evidence generations.
- [ ] Require explicit owner activation after fresh validation. No repeated browser dialogs are needed inside a valid automatic session, but per-action independent guards remain mandatory.
- [ ] Expire/revoke authority on account/permission/session change, loss of lease, STOP, unresolved outcome or critical evidence failure.
- [ ] Boot/restart/reconnect restores OFF or reconciliation-required; never silently resumes.
- [ ] Watchlist additions/enabling/sizing/target edits require reviewed configuration and fresh activation. Symbol removal revokes entries without closing unrelated exposure.

**Exit criterion:** replay/expiry/account-switch/config-change/STOP race tests pass; UI cannot grant authority by storage flags or field injection.

## Step 7 — implement the Exness MT5 DEMO adapter first

Proposed module: `server/adapters/exnessmt5.js`, using a reviewed authenticated persistent local-agent protocol. Reuse safe primitives from `bridge/demosniper.py`, `bridge/ordermanagement.py`, `bridge/execution_quality.py` and `bridge/supervisorgate.py` only where contracts fit.

- [ ] Implement `context`, `catalogue`, `scan`, `prepare`, `enter`, `position`, `close`, `settlement` with independent broker-sourced evidence.
- [ ] Preserve strict Exness company/server/account checks and DEMO-only pilot binding; no REAL fallback.
- [ ] Derive complete broker-valid plans from versioned strategy evidence; broker-based loss/margin sizing, lot-step rounding down and cost-adjusted RR.
- [ ] Verify one protected exposure account-wide including manual/external positions and pending intents/orders.
- [ ] Enforce permissions, fresh bid/ask, fees/slippage, market/session, news, margin, SL/TP and filling mode before a possible send.
- [ ] Treat `order_check` retcode 0 as validation, not a fill. Do not send validation requests to an owner terminal without separate authorization.

**Exit criterion:** offline adapter contract tests and independent code review pass. No actual broker test is implied.

## Step 8 — harden send, acknowledgment and reconciliation

- [ ] Persist reservation, recheck all mutable gates, persist SENDING, then make at most one local send attempt per intent.
- [ ] Validate acknowledgment binding, symbol, side, volume, broker identifiers, fill/protection evidence and ownership.
- [ ] Partial/missing/mismatched acknowledgments and transport loss after possible send halt for reconciliation.
- [ ] Add broker-history/position/contract reconciliation for restarted SENDING/unknown intents. Never delete evidence or auto-send again under a new key/session.
- [ ] Separate definitive pre-send errors/rejections from unknown outcomes using structured send-stage data, not text regexes.
- [ ] Record actual execution deviations and protection failures; only run a preauthorized bounded recovery action, otherwise halt and alert without claiming protection.

**Exit criterion:** fault-injected crashes at every persistence/send/ack boundary produce no blind duplicate attempts, false fills or false flatness.

## Step 9 — implement verified profit accounting and target latch

Proposed modules: `server/lib/executionprofit.js`, `executiontargets.js`.

- [ ] Reconcile realized broker deals/transactions with commissions/fees/swaps, partial-close allocation, reversals and deduplication.
- [ ] Freeze session baseline and target currency/percent formula; do not include deposits or unrelated P&L without a separately approved accounting scope.
- [ ] Keep unknown totals null and entries blocked where required accounting is incomplete; never label stale profit current.
- [ ] Atomically persist target latch and entry-fencing generation before broadcasting TARGET_REACHED.
- [ ] Fence unsent work and reconcile in-flight work honestly; a transmitted request cannot be recalled by the latch.
- [ ] Optional target exits require explicit preauthorization, supported product semantics and owned exposure only; unknown exit result never becomes "all closed".
- [ ] Require fresh explicit activation after a reviewed new target/session. Late ledger corrections cannot auto-resume.

**Exit criterion:** fees, partial fills, duplicate settlements, missing history, funding changes, late corrections and target/send races pass against independent expected ledgers.

## Step 10 — implement safety control independently

- [ ] Authenticated STOP remains available under release denial and faults; persist entry denial/revoke/fence immediately.
- [ ] Report per-agent acknowledged, unreachable and unknown states. Never claim successful remote STOP delivery merely because API received the request.
- [ ] STOP does not force liquidation or remove native broker SL/TP.
- [ ] STOP release is owner-only, challenge/generation/session/account-bound, explicit, audited and persisted; requires reconciliation and initial-policy flatness.
- [ ] Releasing STOP does not arm a session, reset a target latch or replay an intent.

**Exit criterion:** permission loss, process restart, newer STOP, storage failure and recovery replay tests pass with fail-closed state.

## Step 11 — implement Deriv options and MT5 as separate products

Proposed modules: `server/adapters/derivoptions.js`, `server/adapters/derivmt5.js`; a separate reviewed Windows broker verifier for Deriv MT5.

- [ ] Keep Deriv requested scopes REAL only; do not infer consent for funded testing or add DEMO accounts implicitly.
- [ ] Verify options API account/environment/currency, exact contract terms, tradability, loss/payout/expiry and early-sale capabilities.
- [ ] Replace/review process-memory-only accounting/reservations with durable complete account reconciliation before automation release.
- [ ] Audit/harden `confirmSmart`/`confirmSmartFresh`: socket-closed/unavailable/expired text must not cause another buy after a possibly transmitted request.
- [ ] Build Deriv MT5 identity verification without weakening the existing Exness verifier. Prevent cross-terminal/account and server/product binding collisions.
- [ ] Reject products that cannot meet strategy/net-risk/protection/exit requirements; no fake SL/TP, payout or exchange volume.
- [ ] Keep production capabilities unavailable until each distinct product/environment has its own acceptance evidence and release approval.

**Exit criterion:** isolated product-specific tests pass; no unapproved REAL or DEMO broker tests are run as a workaround.

## Step 12 — wire the Command Centre controls and telemetry

- [ ] Single authoritative backend state model, environment selector, bounded master control, profit target, sizing/SLTP limits and symbol scope.
- [ ] Master OFF by default; do not show EXECUTING based on login or MTF confidence.
- [ ] Show requested versus effective limits and unsupported units/products clearly.
- [ ] Use authenticated event streaming with durable cursor; reconnect fetches status/history, never repeats commands.
- [ ] Separate analytical BUY/SELL, executable-plan eligibility, session authority, submission, actual fill, exposure, settlement and profit latch.
- [ ] Preserve desktop/tablet/mobile behavior, existing user settings/history and accessibility. Show readable reasons for symbol skips and session faults.
- [ ] Trade History logs every evaluated signal/skip/intent/ack/fill/settlement and verified profit change with redacted identifiers and provenance.

**Exit criterion:** offline browser tests cover account/mode switches, target latch, stale/missing data, denied activation, duplicate controls, mobile drawer and absence of false fills/authorization.

## Step 13 — run complete regression and packaging checks

- [ ] `npm ci`.
- [ ] `npm run build`.
- [ ] Refresh both canonical ZIPs using the existing package script after source/build changes, before package-parity tests. Freeze source/build/package bytes during final verification.
- [ ] `npm test` and `npm run verify` (includes a rebuild, Worker tests and Wrangler **dry-run**, not deployment). Recheck package parity after that rebuild; if bytes changed, resynchronize both packages and rerun final package/parity checks on the resulting frozen artifacts.
- [ ] Relevant Python suites using fake MT5 and isolated private state; explicitly exclude owner integration opt-ins unless separately approved.
- [ ] New binding/adapter/ledger/API/security/fault-injection tests and desktop/mobile browser acceptance.
- [ ] `node scripts/verify-dist.mjs`, `node scripts/pc-page.mjs --check`, package sync/integrity/source parity and `git diff --check`.
- [ ] Preserve failed/incomplete run history; no skipping/rewriting old tests to manufacture green.
- [ ] Scan release packages/logs for private runtime data, credentials and full identifiers. Verify build/bridge/policy consistency and private-data-preserving updater behavior.

**Exit criterion:** frozen-source regression evidence and independently reviewed implementation; still not broker acceptance or activation.

## Step 14 — obtain explicit acceptance scope, then release separately

- [ ] Obtain owner consent for exactly bounded non-funded/funded broker tests, account environment, actions and recovery/remaining exposure. The current planning request is not that consent.
- [ ] Use actual authenticated external transport for acceptance, not only internal engine calls that omit transport/release/session boundaries.
- [ ] Verify account identity, permissions, provider entitlement/coverage, broker symbols, acknowledgments/protection, journals and settlement on the intended Windows installation.
- [ ] Resolve all unknown outcomes before proceeding. Record skipped/unavailable tests as unverified, not accepted.
- [ ] Independently approve per-target execution capability and deployment. Never infer REAL approval from DEMO success or Deriv permission from Exness permission.
- [ ] Preserve rollback/private data/STOP history. A rollback must not auto-resume an old session or remove broker protections.
- [ ] Only then allow exact-account bounded activation under the approved release; mode changes require fresh verification and activation.

**Exit criterion:** documented per-target release approval and owner-specific acceptance, not just a merged PR, UI badge or passing simulation.

## Specification-delivery status

Only the API design, OpenAPI artifact, checklist and documentation-contract tests are delivered in this step. No checklist implementation box is marked complete. Application source, risk/release policy, existing built UI and update packages are intentionally unchanged. See `api/SNIPER_EXECUTION_CONTRACT_VALIDATION.md` for what was actually checked.
