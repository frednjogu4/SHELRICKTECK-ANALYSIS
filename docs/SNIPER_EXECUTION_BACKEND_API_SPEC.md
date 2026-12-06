# Sniper Command Centre — proposed execution backend/API specification

**Status: DESIGN ONLY. No endpoints below have been implemented or enabled by this document.**

Companion contract: `docs/api/sniper-execution-v2.openapi.json`. Build checklist: `SNIPER_EXECUTION_BUILD_CHECKLIST.md`. Existing implementation gaps and screenshot observations remain documented in `BROKER_EXECUTION_READINESS_AUDIT.md` and `MULTI_BROKER_AUTOMATION_IMPLEMENTATION_PLAN.md`.

Inspected branch: `arena/a3c9e72d-shelrickteck-analysis`; HEAD `f92af2688ce6`; built UI `bf8ab3d06d3f3`. These are repository facts, not proof of the owner's installed build or live broker condition.

## 1. Scope and non-negotiable distinctions

Requested targets:

| Broker/product | Intended account environments | Runtime |
|---|---|---|
| Exness MT5 CFDs | DEMO and REAL, separately bound | Local Windows execution agent |
| Deriv options API | REAL only | Approved local execution service; not browser-direct trading |
| Deriv MT5 CFDs | REAL only | Separate local Windows broker adapter |

A REAL target declaration is not activation, consent to a funded acceptance test or a relaxation of safeguards. Deriv DEMO has not been added to the owner's requested scope. Any recommended non-funded broker testing requires its own explicit scope. Initially support one active exact-account execution session, not simultaneous trading across every configured account.

### Necessary corrections to the proposed product brief

- **Automatic after explicit activation, not ON by default.** Boot, restored browser state, login, reconnect and account change start OFF or reconciliation-required. Within a valid bounded session, scanning can continue between trades without repeated browser confirmations. Permission/identity/data/journal/STOP faults may pause or revoke it.
- **A BUY/SELL or MTF label is an analytical candidate, not order authorization.** Fresh independent identity, broker facts, plan, costs, news, margin, exposure, release and session checks are also mandatory.
- **Market execution is a request, not a guaranteed instant fill.** Broker execution/filling modes, price movement, rejection, requotes, partial fills and uncertain outcomes must be represented accurately. No "no requotes" or exact-fill guarantee.
- **A quote is not candle history.** A current bid/ask may price an already validated plan, but cannot replace missing OHLC, create H4 candles, RSI/ATR or MTF agreement. No sample-price or zero-volatility fallback.
- **A valid RR is not a target invented to pass RR.** Entry/SL/TP must follow the versioned strategy and broker constraints. Skip an invalid plan; do not move a target arbitrarily or widen risk to make it pass.
- **Profit targets stop entries on verified accounting, not predicted profits.** Realized targets do not guarantee the remaining positions' value or that a profitable close will fill.

The current release policy remains `ANALYSIS_ONLY`. No browser field, API activation request or diagnostic success may override it. Existing code-owned flags and independent bridge/REAL locks remain until a separately approved release implements and verifies the required capabilities.

## 2. System architecture and authority

```text
Command Centre (display + bounded owner commands)
  -> authenticated same-origin local API /api/v2/execution
       -> server-owned session/coordinator and independent authorizer
       -> durable account-wide reservation/intent/profit/audit store
       -> exact-binding broker adapter
            -> authenticated persistent local MT5 agent (Exness or Deriv verifier)
            -> approved Deriv options service connection
       <- broker acknowledgments, fills/deals/contracts, settlement/reconciliation
  <- redacted status/history + authenticated event stream
```

Cloudflare remains analysis-only: it must not proxy broker execution, claim access to the user's terminal or acquire execution credentials. The local browser uses relative URLs; local development proxies `/api` to its backend. Do not put broker credentials or tokens in URLs, query strings, event streams or browser localStorage.

### Binding v2

The server derives an opaque `accountRef` from privately verified broker identity, product, environment, server/endpoint, account identity and currency. Bind each session/plan/intent/lease/ledger to that full tuple and to an authorization generation. The client receives only the opaque reference and redacted facts.

The existing loop key `(mt5|deriv, accountId, environment)` must be versioned before adding Deriv MT5. An Exness account and a Deriv MT5 account must never collide because their account numbers happen to match. Preserve private journals; no implicit rebinding or reinterpretation of old records. Unknown schema, unreadable history or failed migration blocks execution.

### Authorization layers

All layers must pass independently:

1. Authenticated local operator/service principal, origin protection and appropriate role.
2. Code-owned release capability for exact broker/product/environment/action.
3. Fresh verified account, server, currency and required broker permissions.
4. Explicit bounded session activation and unexpired generation.
5. Independent STOP states and known outcomes, including durable state.
6. Per-action strategy/risk/news/cost/exposure/market/margin authorization.
7. Durable account-wide reservation before a possible send.
8. Broker-supported action, acknowledgment and reconciliation.

Same planning/decision logic may be reused across DEMO/REAL where product semantics match. Environment binding, approvals and acceptance evidence are separate; never silently downgrade or switch accounts to obtain a fill.

## 3. Data and strategy contract

### Market evidence

Every evidence object records binding, broker symbol, provider/source, timeframe, requested/returned closed-bar counts, provider candle times, quote time, observation time, integrity/freshness verdict and evidence version. Keep provider time and observation time distinct; a receipt timestamp cannot refresh old data.

Whole-series OHLC validation precedes forming-bar exclusion. Enforce order/uniqueness, finite positive prices, high/low consistency, justified session-gap treatment and timeframe boundaries. Indicators use only validated source-consistent closed bars. Volume is unavailable when absent; MT5 tick volume is not exchange traded volume.

The trading signal remains the versioned shared M1/M5/H1 decision. M15/H4 chart context does not silently change it. Unsupported or stale symbols receive a logged skip with the evidence code. If identity, permissions, STOP, account exposure, storage or authorization is unknown, block the entire affected session—not just one symbol.

All watchlist symbols are **requested scope**, not unconditional eligibility. Activation freezes the independently verified eligible symbol set. Newly added/enabled markets require a new validated configuration and activation; removing/disabling a symbol may revoke its entry permission immediately but does not close a position. An incomplete scan cannot advertise a best candidate across all markets. Default per-symbol selection can be all watchlist markets, but unavailable/unapproved markets stay ineligible with reasons.

### Primary/fallback policy

Prefer the selected broker's verified candles and quotes. A fallback is usable only if the execution policy explicitly permits that source for that instrument and verifies its provenance, mapping, timing and quality. Never blend partial candles from different providers or relabel public Deriv/Yahoo history as Exness broker candles. Otherwise fail closed and continue analysis/diagnostics where possible.

For the supplied H4 screenshot, the actual failed request/source is still unproven. Add allowlisted typed diagnostics for selected source, timeframe, requested/returned count, freshness and error code before proposing a repair. H4 support exists in both inspected source paths; quotes alone are not its repair.

### Broker-specific plan construction

A server-generated plan includes immutable `planRef`, exact binding, strategy/config/policy hashes, side, broker symbol, evidence references, executable entry estimate, volume/contract terms, protection/expiry, gross/net risk/reward, costs/slippage reserve, margin and expiration.

For MT5:

- Estimate BUY entry from current ask; SELL from current bid. Account for broker-specific close-side pricing and stop/freeze constraints.
- Derive a strategy-consistent SL and target from validated evidence. BUY requires `SL < entry < TP`; SELL requires `TP < entry < SL`. An override is a new plan and must pass every check.
- Use broker specifications and profit/margin calculations rather than a generic contract-size guess. Size on estimated monetary stop loss plus verified fees and slippage reserve.
- Round volume down to permitted steps. If the minimum volume exceeds risk budget, reject—never round up to force a trade.
- Require analytical RR and cost-adjusted net RR to satisfy the applicable policy, with net RR at least 2.0. Missing cost evidence is not zero cost.
- Validate filling policy and protection support. `order_check` validates a proposed request; retcode 0 is not a fill. No filling-mode guessing to make rejection disappear.
- Refresh quote, exposure, margin, permission, authorization and STOP evidence at send time. On fill-price drift/protection mismatch, use the separately authorized protection-failure procedure; never rewrite history to pretend the original RR held.

For Deriv options, verify exact contract type, stake/max loss, payout, currency, duration/expiry and early-sale support. CALL/PUT is not an MT5 lot/SL/TP plan. Products unable to meet the approved strategy/risk/exit contract are ineligible. A natural-expiry-only workflow needs an explicit capability and accounting contract; it cannot masquerade as a universally closeable target loop.

## 4. Risk/session configuration

The current protected source policy is unchanged: 0.25% maximum entry risk, 1% protected daily loss, minimum net RR 2 and one protected account exposure. The requested 2% REAL profile remains a draft with stricter limits applying; it is not implemented by this specification. Do not raise a protected limit to match a UI request. Current coordinator evidence is USD-only; other currencies need verified conversion/accounting support first.

Configuration fields:

| Field | Semantics |
|---|---|
| `accountRef`, `environment` | Must match independently verified immutable binding; mode selector is not account conversion/login |
| `symbols` | Explicit unique broker-verified eligible subset; no implicit catalogue expansion |
| `sizing.mode` | `FIXED_LOTS` or `RISK_PERCENT` only where the product supports it |
| `sizing.value` | Positive decimal string, bounded by protected policy and broker limits; effective approved value returned separately |
| `protection.mode` | Versioned automatic strategy plan, or separately validated explicit overrides; never absent protection where required |
| `maxOpenPositions` | Initially 1 account-wide, counting external positions and pending exposure according to policy; UI cannot raise protected cap |
| `maxDailyLoss`, `maxSessionLoss` | Positive account-currency limits from verified approved settings; lower applicable limit wins |
| `maxDrawdownPercent` | Approved equity high-water mark definition, including floating exposure/costs; not a browser balance counter |
| `profitTarget` | Unit, amount, immutable baseline, accounting scope and optional owned-position exit authorization |
| `maxCycles`, `expiresAt` | Finite, backend-bounded activation scope; no unlimited permanent authorization |
| `closeOwnedOnTarget` | Explicit preauthorization for eligible session-owned exposure only; false by default |

Reject unknown fields, unsupported units, non-finite/negative values, unknown currencies, stale baselines and unsafe limits with named codes. No `authorized`, `riskPassed`, `releaseEnabled`, `newsClear` or `ignoreStop` client assertion is accepted.

## 5. REST API surface — proposed v2 namespace

All listed paths are under **`/api/v2/execution`** and are proposals, not current endpoints. Existing `/api/sniper/loop`, release-policy, news and STOP routes remain separately guarded; do not alias v2 requests around current denials.

| Method/path | Authority and behavior |
|---|---|
| `GET /capabilities` | Redacted runtime/build/policy and per-binding/product action support; unsupported/unreleased stays false |
| `GET /context?accountRef=…` | Fresh redacted account/mode/permission/STOP/exposure/authorization facts, observation ages and blockers; no login/setting changes |
| `GET /market-evidence?accountRef=…&symbol=…&timeframe=…` | Read current evidence/typed chart diagnostic state, not invented candles or entry permission |
| `POST /sessions` | Owner creates a **DRAFT** from requested configuration; validates and returns effective constraints; does not arm or send |
| `GET /sessions/{sessionId}` | Authoritative session state, blockers, configuration version, authorization expiry, evidence status and profit/exposure summary |
| `POST /sessions/{sessionId}/activation-challenges` | Owner requests short-lived, single-use challenge bound to account/config/policy/STOP/evidence generations; unavailable release rejects |
| `POST /sessions/{sessionId}/activate` | Owner redeems exact challenge with explicit acknowledgment; rechecks all gates, grants bounded server-side session authority only; no immediate fill claim |
| `POST /sessions/{sessionId}/stop` | Revokes session automation/generation, fences unsent work; does not clear STOP, close positions, cancel broker orders or reset profit target |
| `POST /order-intents` | **Execution service only**, not the browser. Submits immutable server-generated plan reference under a valid session; atomically reserves/deduplicates before possible send |
| `GET /order-intents/{intentId}` | Persisted intent/send/ack/fill/unknown/reconciliation state; not a fresh order attempt |
| `GET /positions?sessionId=…` | Reconciled owned and external exposure/counts with provenance/freshness; redact identifiers except opaque handles |
| `POST /sessions/{sessionId}/exit-jobs` | Explicit owner close request or narrowly preauthorized target-triggered service action; session-owned eligible exposure only, one durable intent per action |
| `GET /sessions/{sessionId}/profit` | Verified ledger progress, currency/baseline, costs completeness and durable target latch; unknown is null, not zero |
| `GET /history?sessionId=…&cursor=…&limit=…` | Cursor-paginated signal/skip/plan/order/fill/settlement/STOP/target history; owner scoped and redacted |
| `GET /events?sessionId=…&after=…` | Authenticated server-sent stream, durable cursor/sequence and heartbeat; reconnect replays events only, never commands |
| `GET /safety/stop` | Independent control-plane/agent STOP generations and acknowledged/unknown states |
| `POST /safety/stop` | Authenticated emergency stop, available even when execution is unavailable; persist entry denial immediately, revoke/fence work, request agent halt; no automatic liquidation |
| `POST /safety/stop/release-challenges` | Owner-only explicit recovery review; no reset yet; require reconciled/flat state and no unresolved intents under initial policy |
| `POST /safety/stop/release` | Single-use generation-bound reviewed release; audit/persist before acknowledging clear; **never arms**, resumes or resets target |

`accountRef`, `sessionId`, `planRef` and intent/position handles are opaque resource identifiers, not bearer authorization. Server authorization scopes all reads and writes to the authenticated principal and exact binding. Do not expose a credential-returning connect endpoint in this contract; credential provisioning/authentication is a separate private owner workflow.

### HTTP/security rules

- Same-origin authenticated local operator session, strict origin/host allowlists and CSRF protection for operator writes. Validate incoming WebSocket origin and authenticated persistent-session identity separately.
- Service-only intents require independently authenticated execution-agent/service identity plus role authorization; a browser token or forged request field cannot claim that role.
- All POSTs require `Idempotency-Key`. Match principal + binding + operation + payload hash. Same key/same request returns the original resource/result; same key/different payload is 409. Persist deduplication across restart.
- Idempotency is **not exactly-once broker delivery**. Once possibly sent, an unknown outcome cannot be resent under another key or a new session. Enforce signal/plan uniqueness and account-wide pending reservations too.
- Use decimal strings for money/volume; UTC instants for provider/observation times and monotonic durable sequence/generation for ordering. Reject unknown JSON properties. Bound requests/cursors, retention and resource consumption.
- `Cache-Control: no-store` on account/session/order/profit/safety responses. No tokens in query parameters or SSE URLs. Use authenticated fetch streaming or a properly secured same-origin session cookie.
- 200/201: resource/state accepted as described; 202: durable job accepted, **not a fill**; 400: malformed; 401: unauthenticated; 403: unauthorized/release denied; 409: state/version/idempotency/binding conflict; 422: unsupported/unsafe configuration or invalid plan; 429: rate limited; 503: required dependency/evidence unavailable.
- Every error has `code`, safe message, `requestId`, `observedAt`, `retryPolicy` and optional redacted blockers. Never automatically retry financial writes based only on HTTP status or message text. `retryPolicy` is `READ_ONLY_RETRY`, `NEW_REVIEW_REQUIRED`, `RECONCILE_ONLY` or `NEVER`.

### Proposed envelopes

Schemas describe intended contracts; there are no real account IDs, sample market prices or claimed fills in this document.

- Session response: `{requestId, sessionId, accountRef, state, configVersion, policyVersion, activationExpiresAt, entryEnabled, blockers, observedAt}`.
- Intent response: `{requestId, intentId, sessionId, state, sendMayHaveOccurred, brokerAckVerified, fillStatus, observedAt}`.
- Profit response: `{requestId, sessionId, currency, realizedNet, baselineBalance, targetAmount, targetReached, targetLatchedAt, coverageComplete, ledgerVersion, observedAt}`. Nullable amounts stay null until verified.
- Event: `{eventId, sequence, sessionId, accountRef, type, providerAt, observedAt, schemaVersion, payload}` with an allowlisted payload. Signal and decision events include source, evidence/strategy/config versions and skip reasons, not execution authorization inferred from confidence.

Minimum blocker/error taxonomy: `RELEASE_EXECUTION_UNAVAILABLE`, `BROKER_ADAPTER_UNAVAILABLE`, `ACCOUNT_BINDING_MISMATCH`, `ENVIRONMENT_MISMATCH`, `BROKER_IDENTITY_UNVERIFIED`, `PERMISSION_UNVERIFIED`, `EMERGENCY_STOP`, `STOP_STATE_UNVERIFIED`, `AUTHORIZATION_EXPIRED`, `CANDLE_SOURCE_UNAVAILABLE`, `CANDLE_HISTORY_INVALID`, `CANDLE_HISTORY_STALE`, `QUOTE_UNAVAILABLE`, `PLAN_UNAVAILABLE`, `NET_RR_BELOW_MINIMUM`, `COSTS_UNVERIFIED`, `NEWS_UNVERIFIED`, `SYMBOL_UNSUPPORTED`, `BROKER_FILL_POLICY_UNSUPPORTED`, `RISK_LIMIT`, `DAILY_LOSS_LIMIT`, `DRAWDOWN_LIMIT`, `ACCOUNT_EXPOSURE_LIMIT`, `MARGIN_UNVERIFIED`, `JOURNAL_UNAVAILABLE`, `LEASE_CONFLICT`, `OUTCOME_UNKNOWN`, `PROTECTION_UNVERIFIED`, `TARGET_REACHED`, `PROFIT_EVIDENCE_INCOMPLETE`, `PIP_TARGET_UNSUPPORTED`, `RECONCILIATION_REQUIRED`.

## 6. States, concurrency and submission algorithm

Session lifecycle:

```text
DRAFT -> [explicit challenge + activation] -> ARMED_WAITING
ARMED_WAITING -> SCANNING -> READY -> RESERVING -> SUBMITTING
  -> POSITION_OPEN -> SETTLING -> ARMED_WAITING
Invalid candidate -> logged SKIP -> continue eligible scan while authority is valid
Critical failure -> PAUSED / FAULTED / RECONCILE_REQUIRED
Target latch -> TARGET_REACHED (no automatic resume)
Owner stop / expiry / STOP -> STOPPED / EXPIRED (no automatic resume)
```

Intent lifecycle:

```text
RESERVED -> SENDING -> ACKNOWLEDGED -> FILLED -> SETTLED
                    -> PARTIALLY_FILLED -> RECONCILE_REQUIRED
                    -> definitive REJECTED
                    -> OUTCOME_UNKNOWN -> reconciliation only
```

Production flow, under one broker-account-wide fencing lease:

1. Read durable STOP/target/authorization generations and independently verified context.
2. Check complete broker exposure including external/manual activity and outstanding reservations/intents.
3. Validate frozen eligible catalogue, fresh closed-bar signal and full server-generated plan.
4. Independently authorize action; reserve durable signal/plan/intent and loss/exposure budget transactionally. Write failure means no send.
5. Refresh mutable broker facts and recheck policy/config/STOP/target/session generations immediately before possible send. Invalidate expired plan and skip without fabricating a replacement.
6. Write `SENDING` durably before handing the request to the broker adapter. Use broker-supported client IDs where available, but do not claim they guarantee exactly-once behavior.
7. Definitive pre-send/rejection evidence may terminate the intent safely. Any ambiguous result, restart with SENDING, partial/mismatched acknowledgment or transport loss becomes reconciliation-required. **Do not re-quote/re-buy merely because an error string says expired, unavailable or socket closed.**
8. Reconcile actual fills, protection, positions/contracts, costs and settlement. Record rejects and unknown outcomes as such. Never invent a fill, profit or flat account.

Check lease fencing/generation at every boundary and use broker/OS deployment controls to prevent competing agents. A final local check cannot recall a request already transmitted: STOP and target guarantees must explicitly distinguish unsent work from in-flight work. "At most one local send attempt per intent" is an implementation target; "exactly one broker fill" is not a network guarantee.

## 7. Profit target and auto-stop specification

### Accounting scope

Default: realized net from this activated session's broker-acknowledged owned trades/contracts, in one verified account currency, after all attributable commissions, fees, swaps and verified charges. Exclude deposits/withdrawals/credits and unrelated/manual P&L unless a separately approved account-wide metric and complete accounting policy is selected. The protected daily-loss gate still considers the required account-wide exposure/loss scope.

Deduplicate immutable broker deal/transaction identifiers by exact binding. Partial closures and corrections need explicit allocations/reversals, not counting the same profit twice. Persist baseline, ledger version and last fully reconciled broker cursor/time. Missing history or unsettled costs means `coverageComplete=false` and `realizedNet=null` when a reliable total cannot be established. Never replace unknown totals with zero or a prior total labelled current. Loss of mandatory profit/risk accounting pauses entries.

Supported target units:

- `CURRENCY`: positive amount in verified account currency.
- `PERCENT_BALANCE`: freeze independently verified starting balance at activation; monetary target = baseline × requested percent / 100. Do not recalculate it on every balance update. Funding/baseline ambiguity pauses and requires review.
- `PIPS`: only if a versioned capability specifies one eligible MT5 instrument, pip size, trade-volume/partial-close weighting and net-cost treatment. Reject mixed-symbol pip aggregation and Deriv option pip targets with 422. Initial multi-market release should expose currency/percent only, disabling unsupported UI choices.

### Atomic target latch

When complete verified realized net reaches the target:

1. In the ledger/session transaction, persist `TARGET_REACHED`, latch time and a new entry-fencing generation before publishing success.
2. Prevent new reservations and fence previously unsent work; acknowledge that already-transmitted requests may still fill and must be reconciled.
3. If `closeOwnedOnTarget=false`, leave existing broker protections/positions intact; report open exposure clearly.
4. If explicitly preauthorized and supported, create a bounded exit job for session-owned eligible positions only. Do not close all account positions merely because they are visible. Every exit has its own intent, eligibility, ownership and outcome checks; options may not permit early sale.
5. Show **“🎯 PROFIT TARGET REACHED — TRADING STOPPED”** only after the durable latch. Exit-job status remains separately visible: pending, completed, blocked or unknown. Do not claim all positions are closed until broker reconciliation proves it.
6. Later ledger corrections or a falling profit total must not clear the latch or resume trading. A new reviewed configuration/session and explicit activation are required; STOP recovery remains separate.

Close requests may realize less than the displayed trigger and can incur further costs or losses. Neither the target nor automatic exits guarantee a final net amount.

## 8. Dashboard/control contract

The master control sends bounded create/activate/stop commands; its displayed state comes from the backend, not localStorage. Show requested versus effective limits. The environment selector chooses a verified account resource—it never changes the environment of a logged-in account or silently logs in elsewhere.

Display separately:

- runtime/build agreement; verified broker/product/mode; snapshot/quote/candle freshness;
- release availability versus authenticated connection versus session authority;
- system/session state, current action, blockers and authorization expiry;
- analytical signal and strategy confluence versus complete validated executable plan;
- planned versus actual fill/protection/settlement values;
- owned/external/pending/unknown exposure counts;
- verified realized target progress and open unrealized exposure, never merged into one misleading profit figure;
- most recent executed/unknown/rejected intent, with redacted handles and timestamps.

Trade History consumes the broker-reconciled ledger/events and preserves existing history. Missing chart data remains explicit. A quote fallback must not make unavailable indicators look live. No default-ON control, fake green EXECUTING state, silent mode switch or client-side risk approval.

## 9. Migration, testing and approval boundaries

This specification is not a patch that enables the existing engine. Reuse the tested coordinator, read-only diagnostics, validated analysis, news verifier and durable primitives where their contracts hold. Version identity/journals and implement distinct broker adapters rather than disabling Exness checks. Audit existing Deriv process-memory ledgers and text-classified confirmation retries before production automation.

Keep the current immutable release denials and account safeguards during development. Test with isolated fake broker adapters and fault injection first. No broker login, order_check, financial request, STOP reset, permission change, new production adapter, package rebuild, merge or deployment is performed as part of producing this document.

An independently approved future execution release requires external authenticated-route acceptance, deployment controls and owner-specific verified evidence. A mock REAL test, design document, build, diagnostic check or merged PR is not broker acceptance or an activation instruction.
