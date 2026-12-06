# Requested REAL/local MT5 automation — requirements and risk-review draft

## Owner-confirmed requirements

- Local Windows MT5, REAL environment.
- Automatic entries only after an explicit owner switch-on; not per-entry manual confirmation.
- All app-supported markets independently verified tradable by the broker, not arbitrary or guessed MT5 symbols.
- Maximum **planned** per-trade loss: **2% of current verified account equity**. The owner explicitly selected percentage-only, with **no separate US$5 cap**.
- At most **one open position across the entire account**, including manual/other-market positions. Any pending order blocks a new-entry review.
- Read the daily-loss limit from verified saved settings. Do not substitute a default or interpret missing/zero/invalid limits as unlimited.
- Independent stricter backend risk and daily-loss caps remain effective. A 2% maximum does not raise a stricter protected cap.

The planned stop loss includes independently verified estimated fees/slippage buffer. This is not a guarantee of maximum realized loss: gaps, slippage, execution failures and fees can make actual losses larger.

## What this change implements

`server/lib/sniperautomationplan.js` captures the requested profile as an immutable **DRAFT_ONLY** object and provides a pure, non-executing risk-review function. It checks typed/fresh/account-matched evidence, verified USD equity, permissions/STOP, complete positions and pending orders, saved/protected loss limits, supported/tradable broker symbols and stop/cost estimates. It uses the lower of the requested 2% and the protected risk cap, and the lower of saved/protected daily-loss caps. Existing daily net losses reduce the available budget; a proposed stop plus costs must fit the remainder. No broker-minimum rounding up or fabricated price/lot/FX values are introduced.

The draft supports USD accounts only until a verified FX conversion contract exists. The risk review takes already independently verified server evidence or synthetic test evidence; browser assertions must never be used as live broker evidence.

`GET /api/sniper/automation-plan` returns the requirements preview under the existing local API authentication, with `Cache-Control: no-store`, `status: DRAFT_ONLY` and `executionAuthorized: false`. There is no POST/activation action on this endpoint. No live account IDs, tokens or settings values are returned. The pure risk reviewer is not exposed as a client-authoritative authorization endpoint.

Even a `WITHIN_DRAFT_RISK_LIMITS` result **always** includes `executionAuthorized: false` and requires independent execution checks. It is not a broker preview, order_check, authorization, arm decision or permission to trade. The draft is not wired into a live send path.

## What this change does not do

**REAL trading is NOT enabled.** The code-owned release policy still sets execution/automatic entries/automatic closures/REAL execution to false. The bridge's REAL execution block remains unchanged. No live loop adapter is registered. The existing frontend `risk_pct` sizing mode describes notional exposure, not this new stop-loss risk-review draft, and has deliberately not been repurposed or mislabelled.

No Windows terminal connection, account authorization, terminal AutoTrading switch, broker order/close/modify/cancel/replay, STOP release, owner install, updater, deployment, push or merge was performed. Existing private runtime data and settings were not read or changed. The server source and full pre-change working-tree patch were backed up under `.arena/automation-plan-before/`; unrelated earlier dirty work is preserved.

Remaining implementation/acceptance blockers include a verified local MT5 adapter, protected saved-settings integration, stop-loss-based broker sizing and currency conversion where needed, independent release/account/permissions/news/symbol/spread/cost/margin/risk gates, durable single-account coordination across all entry sources, reconciliation/idempotency, and owner Windows acceptance. Do not turn on release flags as a substitute for these requirements.

## Verification

- New draft risk/API tests plus unchanged loop suite: **42 passed, 0 failed** (`/tmp/automation-plan-focused.log`). All financial/account evidence is synthetic. Checks include 2%-only semantics, one position account-wide, pending-order blocking, saved daily budget, stricter backend caps, fees/slippage, changed equity, unknown/stale/mismatched evidence, authentication, read-only API behavior, no loop activation and immutable production release denial.
- Full `npm run verify`: **passed, exit 0** (`/tmp/automation-plan-verify.log`): 402 smoke checks; 1,262 Node tests / 1,261 passed / 0 failed / 1 skipped; 14/14 Worker tests; production build and Wrangler deployment dry-run passed. The dry-run was not a deployment.
- Full Python unit discovery: 221 tests / 219 passed / 2 skipped (`/tmp/automation-plan-python.log`), with mocked broker behavior only.
- Distribution integrity: 11 files passed. PC build mirror: 9 files passed. Both canonical update ZIPs passed byte-parity checks and contain the new draft module/tests/API source. `git diff --check` passed. Frontend build remains `b5858ca7df58f`: this change is backend-only and does not alter the page's trading switches.
- Structured counts and current source/archive hashes: `docs/audits/SNIPER_AUTOMATION_DRAFT_VERIFICATION.json`.

**Outcome: requested profile and non-executing risk-review draft prepared and tested. Live autonomous trading support is not complete or enabled.**
