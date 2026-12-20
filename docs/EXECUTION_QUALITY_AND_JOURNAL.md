# Protected MT5 execution and performance evidence

## What changed

New MT5 market orders (preview and direct), send-time rechecks and pending placements now share `bridge/execution_quality.py` through `_protected_entry`. The direct path previously calculated risk without enforcing the preview's stop-risk limit, and allowed SL/TP omissions. This repair closes that gap; it is not a claim that the gap caused any particular historical loss.

The protected policy requires:

- Broker-side SL **and** TP on every new entry; even a saved “net-target-first” preference cannot omit TP. Existing positions and their SL/TP are not rewritten. Manual exits/cancels remain available under their existing account/permission gates.
- Estimated stop risk including conservative cost reserves ≤ **0.25% current equity**, estimated net reward/risk ≥ **1.5**, spread ≤ **20%** of stop distance, broker stop distance plus spread, and margin ≤ **80%** free margin.
- Realized daily P/L above **−1% current equity**, independent of the legacy DEMO override. This is a realized-loss guard, not an equity drawdown guarantee or a starting-day-equity calculation.
- No other open position or pending entry account-wide. This conservative first release prevents stacking correlated exposures rather than claiming to estimate every cross-asset correlation.
- Explicit verified round-trip fees per lot, known broker risk/margin calculations, fresh broker ticks and verifiable open/pending exposure. No silent lot increase, target stretching or martingale.
- For linked signals: connected Exness-candle analysis, matching side, original analysis timestamp, no invalidation, max five-minute age/TTL, and ≤ **0.25R** drift from the original entry. Fallback venues remain usable for analysis, not MT5 signal-linked execution. Missing timestamps never become fresh just because an envelope was rendered.
- Pending placements require specified-time expiry support and expire within five minutes or the linked signal's earlier expiry. The broker may still trigger during a price gap; this is not an app-side recheck at activation.

The current frontend refuses new MT5 entries against older bridges that do not advertise this policy and verified fee configuration. It defaults to linking the current signal. Explicitly unchecking that option permits **manual-unattributed** entries, not exemption from broker cost/risk checks. Manual calendar checks block known high-impact release windows ±15 minutes; an unavailable calendar is explicitly not presented as “no news.” Sniper retains its existing configurable session/news supervisor.

This does not enable trading, arm Sniper, send test orders or promise profitable trades. Authentication hardening from the preceding commit remains; the owner's original `-6` login cause/successful Windows authentication is still unverified.

## Required local setup

Use the current branch's packaged files in the correct local installation. Restart BOTH app and bridge and verify `/build.json` against the delivered build ID. This unmerged branch is not necessarily what the normal main-branch updater downloads.

Save the account's round-trip cost once in the PC-local app (Sniper Entry → Execution → Trading cost, typed `SET FEE <value>`; per account, `bridge/owner_fees.jsonl`, see `OWNER_TRADING_COST.md`), or run `bridge\START_PROTECTED_LOCAL.bat` to enter the non-secret, account-specific round-trip fee estimate per lot in account USD. Enter explicit `0` only after verifying that account/instrument is commission-free. The launcher supplies `AURUM_MT5_ROUND_TRIP_FEE_PER_LOT`; alternatively configure it locally before your normal launcher. Missing, negative or nonfinite estimates block entries. Verify fee schedules across instruments; a single process-wide estimate must conservatively cover the instruments traded, otherwise use a safer estimate or do not trade them.

`AURUM_MT5_QUALITY_SLIPPAGE_POINTS` defaults to two broker points of additional reserve. Spread is conservatively reserved again even though executable-side entry prices already reflect spread. These are **estimates**, not guaranteed net costs. Gaps, future spread changes, variable fees, slippage and overnight financing can exceed them; no automatic overnight holding-cost model is claimed. Risk limits do not guarantee fills or bound gap losses.

First verify authentication using `START_MT5_AUTH_TEST.bat` / `verify_mt5_auth.py` from the prior audit. That mode still blocks all entry/close/cancel execution regardless of these settings. Only the owner should separately decide to exit test mode, select DEMO and authorize controlled tests. Do not enable REAL automation to validate this change.

## Local journal and evidence

History → **Execution-quality journal** stores allowlisted broker-confirmed **app market fills** in local browser storage. No password, bridge token or raw account number is stored in this journal. Account/mode isolation uses a bridge-generated account key, hashed with the configured local bridge token. Changing token/installation/browser/device can break attribution; this is not an encrypted cross-device accounting database.

Recorded fields include signal/reading and strategy version, timeframe, original entry/time, requested price, actual fill, slippage, lots, SL/TP, estimated cost reserve, initial risk and protected policy. Manual entries are explicitly unattributed. CSV export uses spreadsheet-injection protection and exports only the currently selected account/mode's reconciled rows.

On **Sync Broker History**, confirmed entry-deal IDs are matched to broker position cash flows. Raw commissions/swaps/fees are summed once across the entry and all partial exits. A related bridge bug that attached the entire entry fee to every partial exit is fixed by volume allocation for legacy execution rows. String deal identifiers preserve precision for reconciliation.

The journal scores only complete, single-entry closed positions with matching volumes and known raw costs. Open/partial positions, missing history/costs, truncated results, reversals and scale-ins stay unverified/unallocated—never fabricated zero-cost wins. Pending placements are **not** falsely recorded as fills; automatic pending-fill attribution and multi-entry risk allocation remain future work. Old trades lacking captured signal provenance cannot be retroactively attributed from guesses. The local history window currently uses 30 days / a maximum of 300 returned execution rows; truncation makes outcomes unverified.

Observed metrics include net expectancy per closed position, mean R based on estimated initial risk, win rate, average win/loss, profit factor, closed-sample drawdown and longest losing streak. Groups are separate by account/mode/symbol/side/strategy/timeframe/currency. Small samples are marked insufficient; even ≥100 trades is not proof of an edge. Legacy row-level history totals are labelled separately and must not be mistaken for complete-position strategy evidence.

## Scope and limitations

- MT5 CFD entry protection and its confirmed-fill journal are implemented. **Deriv's different option/contract products retain their existing stake, payout and risk mechanisms**; no CFD stop-distance math is imposed on them. A unified broker-independent, cost-calibrated strategy validation engine is not claimed.
- Existing dashboard, TradingView, analysis indicators, Deriv integration, account credentials/configuration and existing positions were not replaced with mock data.
- No new indicator or historical optimization was added. No claim of passing out-of-sample/walk-forward or profitable forward tests is made without trade data.
- Historical losses cannot be diagnosed without a sanitized trade sample. Neither these checks nor a BUY/SELL bias establish a probability of profit.
- The UI labels directional bias versus a preview-only trade-ready state. Every actual send must still pass broker revalidation; one-click does not exempt it.

## Verification and release

Automated tests use mocked MT5 and network-blocked browser/server suites—never real credentials or broker orders. The new tests cover risk/cost/spread/SL/TP, late/expired/reversed signals, preview binding, final-tick freshness, pending exposure/uncertain-result lockout, raw partial-exit fees, confirmed-fill attribution, account/mode isolation, incomplete history, expectancy and CSV security.

PASS results and the exact commit/build are supplied in the delivery summary. Both Windows ZIPs, `/app` assets, dist and PWA metadata are refreshed and parity checked. A Git recovery tag beginning `recovery-execution-quality-` preserves pre-change commit `c89ae2e`. Pre-existing untracked verification screenshots were left untouched.

**NOT TESTED:** owner Windows runtime, real MT5 authentication/order handling or any profitability outcome. **BLOCKED:** live staging publication/verification in this sandbox; its main-only deployment workflow must not be bypassed by an unauthorized merge. Cloudflare tests/dry-run validate the read-only build, not deployment or Windows broker execution. All work remains on the existing feature branch/draft PR; no production merge is performed.


### Recorded automated results

- PASS full `npm test`: smoke 402; Node 1,054 passed / 1 skipped / 0 failed, followed by focused reruns for additive exact-identifier metadata and its new precision regression test.
- PASS Python discovery: 123 tests.
- PASS Worker runtime: 14 tests; build/dist/ZIP parity, syntax and whitespace checks; Cloudflare deployment dry-run.
- PASS full npm audit: 0 vulnerabilities.
- QA history: the first smoke run failed one obsolete source-string assertion because immutable signal context was added to preview requests. The assertion was updated to require the new argument; final full smoke passed. No broker or real credential was used.
