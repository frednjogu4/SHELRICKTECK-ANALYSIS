# Exness MT5 execution-support: broker evidence boundary

## Status

**First scoped implementation step, not completion or activation of automatic REAL execution.** Exness MT5 is the selected integration. This adds a native evidence component and tests; it does not remove execution restrictions, send orders, register a live adapter or verify an owner terminal.

New source: `bridge/exnessmt5evidence.py`.

The existing code already has protected-entry planners, account-mode gates, a durable manual-entry foundation and a DEMO engine. Replacing those with flag changes would not supply a qualified native send/settlement path. A specific missing piece is independent verification of broker results: an echoed request or MT5 success retcode alone cannot prove that the intended account owns a full, protected fill.

## Implemented

`ExnessMT5Evidence` accepts an injected native SDK and an immutable, backend-owned `ExnessBinding`. It has no dependency on the prior uncommitted manual coordinator, and does not import the MetaTrader5 package.

### Identity and read consistency

- Exact expected login, server, USD currency, Exness company evidence and explicit REAL/DEMO enum. Unknown, contest, boolean/spoofed or contradictory modes fail closed.
- Terminal connection must be a literal true. Terminal/account trading flags are reported separately, never converted into application authorization.
- Identity is read before and after each evidence operation. Internal reads are serialized; backward clock movement latches the instance unsafe, and reads exceeding five seconds are discarded.
- This is **not** an atomic native send barrier. An external terminal process can change accounts independently. A future sender still needs the bridge's shared authentication/account/STOP locks and final checks.
- Account fingerprints are matching keys, not credentials or authorization tokens. Outputs omit raw login/server and broker order/deal/position IDs. Binding and intent objects suppress field reprs.

### Exact catalogue and quotes

- Uses an explicit application-symbol to native-symbol mapping. No suffix guessing or `symbol_select` calls.
- Reports configured instruments missing from the broker catalogue as unavailable; duplicate or incomplete catalogues fail.
- Quotes require the exact selected native symbol, a positive point, valid positive bid/ask, and provider timestamps no more than five seconds old and not future-dated.
- Millisecond timestamps are used when available; legitimate missing/zero milliseconds can use provider seconds. Malformed timestamps are not silently repaired. Quote freshness is checked again after the final identity read.

### Entry-result verification

`EntryIntent` carries the expected account fingerprint, durable intent/request hashes, direction, exact lots and protective stops, approved fill-price interval, sent timestamp, ownership magic and deterministic intent comment. These must come from a separately authorized and persisted intent, not an HTTP payload.

`verify_entry(intent, raw_result)` returns `FILLED` only when all of the following agree:

1. The intent is bound to this exact configured account and is still fresh after all reads.
2. Native result is full `TRADE_RETCODE_DONE` (10009), not PLACED, DONE_PARTIAL, a missing result or a boolean stand-in.
3. Native request echo matches action, direction, exact symbol, lots, SL/TP and ownership metadata.
4. `history_deals_get(ticket=...)` supplies one exact entry deal matching the native order/deal references, position identity, direction, volume, comment, magic, timestamp and actual result price.
5. The actual fill price is within the intent's bounds.
6. A complete position/order snapshot contains only the expected position, with matching ownership, price, lots and broker-side SL/TP; no unrelated pending order or position is ignored.
7. Account identity is unchanged after those reads.

Any absent, stale, partial, inconsistent or unreadable post-send evidence becomes **OUTCOME_UNKNOWN**, not a rejection or an automatic retry. Raw provider messages do not escape in that result. A readback failure does not prove that no order was filled.

A matched response includes an opaque broker reference, actual lots and price, and `execution_authorized:false`. It describes an observed fill; it does not grant permission to send another order. It must not be mapped to a live-loop acknowledgement by merely adding missing fields.

### Closed-position evidence

`settlement` requires an observed account-wide flat position/order snapshot and linked native history for the exact account, symbol, owned position and original entry ticket. It checks unique tickets, supported entry/exit directions, ownership, valid chronology/prices and balanced original/exit volume, including multiple partial exits.

Every deal must explicitly supply finite profit, commission, swap and fee components. Missing fees are **not** filled with zero. The sum is labelled `attributed_net_usd` with status `POSITION_CLOSED_HISTORY_OBSERVED` and **`costs_verified:false`**. Unlinked account charges and independent history completeness are unresolved; this is deliberately **not** a broker-loop `SETTLED` acknowledgement or complete-account realized-P&L claim.

Strict limitations are intentional: added/reversed positions, multiple entry deals, broker-altered ownership comments, changed position ticket/identifier, missing fee fields or ambiguous history require reviewed reconciliation rather than an optimistic success.

## Integration boundary

This component is not registered by `mt5_bridge.py` or a transport handler. It exposes no `enter`, `close`, `start`, `submit`, login or order-sending method. No module-level native SDK instance, credential store or broker connection exists.

It is **not** the complete eight-method execution adapter expected by `createSniperLoop`. Its intended future use is behind the authenticated native boundary, after independently approved planning and durable reservation, to validate the sender's genuine result and subsequent history. It cannot replace:

- operator/session authentication, explicit REAL consent and activation-factor verification;
- exact fresh account binding, protected entry/risk/spread/margin/news/daily-loss checks;
- a shared, race-safe final-send/STOP lease and durable write-before-send intent;
- an owner-qualified native sender, ownership-safe exits and complete cost/history reconciliation;
- restart reconciliation and the Node-to-native adapter/authority contract.

The working-tree manual foundation remains unregistered (`_MANUAL_EXECUTION = None`); no one-click, automatic entry, automatic exit or REAL policy was enabled. Existing public-market SIMULATION is unchanged.

## Verification performed

Evidence directory: `docs/verification/exness-mt5-evidence/`.

| Check | Result |
|---|---|
| New broker-evidence tests | **30/30 PASS**, injected SDK only |
| New component + existing manual/account/auth/read-only/risk/DEMO-pipeline Python subset | **187/187 PASS** |
| Simulation/public-data UI and SDK guard Node regression | **48/48 PASS**, network guard enabled |
| Independent MAIN/V2 builds | **PASS / PASS**, disposable copy |
| Full Python before | **336 tests, 72 failures, 1 error, 2 skips** |
| Full Python after | **366 tests, 72 failures, 1 error, 2 skips** |
| Full Python comparison | Identical failure/error event multiset after normalizing only the known attach-test wall-clock `since` value |
| New Python syntax | AST parse PASS |
| Existing source/data preservation | **2,126 inventoried files unchanged**, none removed |

Tests cover REAL/DEMO and unknown modes, identity drift, disconnected terminals, permission separation, missing exposure snapshots, symbol mapping, bid/ask freshness and clock rollback, late-read expiry, raw retcode/request/deal/position mismatches, partial/unknown fills, original account binding, ownership, full-volume exit balance, missing/foreign/duplicate history, all explicit cost components and provider-error redaction. Mutating native SDK methods are assertion traps; an AST check also verifies that the component contains no calls to initialize/login/shutdown/symbol_select/order_check/order_send.

No full-Node-suite rerun or new production-browser test is claimed for this Python-only, unregistered component. Previous broad-suite blockers remain. There are no project lint/typecheck scripts; passing targeted tests and builds is not a full-repository-green claim.

The owner Windows PC, MetaTrader5 package/session, native API behavior, actual quotes, fills, commissions, terminal permissions and installed bridge version remain **UNVERIFIED**. Controlled fixtures are not provider evidence. No real order was used as a connectivity test.

## Preservation and next work

Only new source/tests/documentation/evidence are added in this step. The native bridge, broker release policies, prior dirty work, owner stores/STOP, dependency manifests, generated pages and installer packages were not modified. Builds/full tests ran in disposable copies without owner databases. No push or deployment is performed.

Next engineering gates are to implement/review the shared final-send/STOP barrier, genuine native sender and exposure-reducing exits, durable broker-history reconciliation and complete cost attribution, then wire the native adapter to the authenticated coordinator with approved risk limits. Owner-local Windows verification is required before considering any separate activation. **Automatic REAL execution remains unavailable; this report does not claim otherwise.**

### Reproduce the new component tests without a terminal

```sh
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s tests -p 'test_exness_mt5_evidence.py' -v
```

Do not initialize a real terminal or provide credentials to run this test.
