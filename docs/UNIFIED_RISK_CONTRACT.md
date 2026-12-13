# Read-only risk contract and consolidation register

## Authority (binding)

Release mode is **ANALYSIS_ONLY**, DEMO and REAL broker mutations unavailable. A PASSED check, `approved`, `eligible`, `ok`, broker permission, socket authentication, diagnostic signoff or simulated fill never grants execution authority. `server/lib/release_policy.json` is the code-owned release boundary; server and bridge denials must remain independent of UI controls. No broker sends, modifications, cancellations, closes, STOP resets or automatic entries/closures are acceptance actions.

Synthetic paper sessions are separate, explicitly SIMULATION-labelled research with synthetic unit economics. They cannot attest to broker DEMO performance. Historical backtests are neither live prices nor forecasts.

## Required analytical contract

- Explicit symbol, broker product and source; identity binding (login/server/broker), environment and observation time when account-dependent. Unknown identity is not DEMO.
- Trusted positive finite numeric account equity/day-start equity/free margin. Booleans, blank strings, NaN and missing values are not zero or verified quantities.
- Closed, ordered, genuine provider OHLC, timeframe and timestamps. Quote bid/ask must be independent provider evidence; last price is not a fabricated spread. Live, cached, historical and simulated evidence are distinct.
- BUY: stop < entry < TP1 < TP2; SELL reverses inequalities. Positive finite quantities. RR alone cannot establish protective orientation.
- At most 0.25% equity planned loss per entry, 1% daily loss, one account-wide position/pending exposure, halt after three consecutive losses; net reward/risk >=2. Daily/reserved risk reduces remaining budget. These are analytical ceilings, not loss guarantees or execution permission.
- Costs include verified spread, round-trip commission, swaps/reserves and conservative slippage; no missing-as-zero fees. Contract tick size/value/currency, lot min/max/step, stop distance and broker-calculated margin are mandatory for broker-lot estimates. Round DOWN; never increase to broker minimum beyond budget.
- Freshness, news restriction, drawdown/loss history, pending exposure, STOP latch/generation and reconciliation must be known; UNKNOWN/INVALID/MISSING means WAIT/BLOCKED. No uncertain-outcome retry or STOP clearing on restart.
- Every decision preserves evidence timestamps, sources, policy version, reasons and non-authority. No fill/profit/instant-close/loss-cap guarantee.

## Existing engines: actual scope, not claimed equivalence

| Module | Actual responsibility | Consolidation constraint / remaining gap |
|---|---|---|
| `server/v2/market-contract.js`, `market-analysis.js`, `trade-plan.js` | Seven-timeframe read-only market model and pure broker-plan estimates; strict identity/quote/spec/cost/margin/STOP checks; plan explicitly has `executionAuthorized:false` | Best existing reference for broker-aware analysis, but not an authorized broker service. Only verified server-owned evidence is acceptable; client booleans do not authenticate anything. Demo-only planner cannot be silently generalized to REAL. |
| `server/v2/risk.js`, `config.js` | Synthetic-unit paper risk, closed synthetic signals, freshness, 0.25%/1%/one position/three-loss cap, cost-adjusted RR>=2 | Finite sizing/loss checks now reject arithmetic overflow and all outcomes declare `executionAuthorized:false`. Unit value and fees are simulation assumptions, NOT broker lot sizing. Legacy six-frame simulation config is not the seven-frame market read model; do not relabel it complete. |
| `server/lib/riskgate.js` | Legacy RISK/BOSS report, PASSED/FAILED/UNKNOWN checks. Broker checks additionally require protected cost-risk/net RR>=2, quote, directional protection, exposure and daily loss. Return explicitly forbids execution | Legacy standalone reward-to-risk check uses gross RR>=1 and fixed-stake Deriv exception; this is NOT policy-equivalent to protected planner. No three-loss/day-start/drawdown completeness in this report alone. Must not be reused as sufficient eligibility. Preserve historical consumers until additive checks and equivalence vectors are validated. |
| `server/lib/riskintelligence.js` | Deterministic candle analytics, ATR/volatility/regime/context | No broker/equity/order dependencies. Not a sizing or authorization gate. Strict numeric normalized-candle typing and future-series rejection repaired in the DEMO-isolation increment, with before/after probes and regressions. Full series provenance and cross-engine consolidation remain open. |
| `bridge/entry_policy.json`, `execution_quality.py` | Shared protected constants and broker-aware validation helpers | Reference constants include RR2, 0.25%/1%, max exposure1. Gate results do not bypass release lock. Windows/broker semantics unverified here. |
| `bridge/risklimits.py` | Historical compatibility open-position count cap10, request can only lower it | NOT canonical one-exposure policy. Coercion and malformed container acceptance repaired: only list/tuple snapshots and exact integer (not bool/float/string) requested limits accepted. Regression: `tests/test_risklimit_evidence.py`; canonical cap remains unresolved. Protected broker plan checks stricter exposure separately. Disabled paths must not be re-exposed. |
| `bridge/supervisorgate.py` | Session/context-bound diagnostic review, signoff and audit, explicit `execution_authorized:false`; STOP preserved | Readiness not execution. Terminal permission checks are observations only; do not instruct user to enable permissions. Not a full unified risk calculator. |

## Safe consolidation sequence

1. Preserve original stores, policy and historical source manifests; maintain failing test evidence.
2. Add shared pure evidence validators and cross-language vectors before replacing any numeric engine. Cover BUY/SELL orientation, exact boundaries, stale/future times, unknown fees/currency, overflows, bool/string coercion, simultaneous position/pending exposure, reserved daily risk and three losses.
3. Expose differences as explicit scope/reason fields. Never aggregate synthetic and broker metrics or claim generic legacy APPROVED equals protected eligibility.
4. Move read-only consumers to validated canonical contracts incrementally, retaining compatibility façades and archived baselines. Delete no engines until numerical/consumer equivalence is demonstrated.
5. Re-run Node22/24/Python, no-send, restore and historical-manifest integrity gates for every increment. No execution implementation is part of this plan.

This document records an inspected contract and concrete gaps. It does not certify all five engines as unified or complete.
