# Signal gates & manual review (21 Dec 2026)

**Why:** the seven-timeframe engine showed "SELL — Quality 84/100" in a RANGING market. Price was 3620 in a
3613.14–3647.88 swing range and 1m read WAIT 31/100. The engine only measures how strongly the indicators
lean one way. It never asked whether the lean was tradeable. The fix adds four mandatory gates after the
engine. Any failed gate turns the published verdict into **WAIT**.

## Gates (`src/signalgates.js`, pure)

| Gate | Rule | Fails closed when |
|---|---|---|
| Structure | RANGING: no trade in the middle 50% of the swing range. Only a *SELL range-top fade* (top 25%) or a *BUY range-bottom fade* (bottom 25%) can pass. Trending structures (HH/HL, LH/LL) are not range-position gated. | swing range / structure missing |
| TF alignment | 1m, 5m and 15m must each show the verdict's direction. Exception: 1m = WAIT with score > 50. | any of the three frames missing or stale |
| Extension | SELL blocked when price < EMA200 − 1.5×ATR. BUY blocked when price > EMA200 + 1.5×ATR. | EMA200 or ATR missing |
| Reward:risk | Ticket levels: SL beyond the range extreme + 1×ATR, TP at the opposite side of the range. RR < 1.5 → rejected. | levels cannot be derived |

**Inputs:** the range, ATR and EMA200 come from the **15m** frame (the slowest alignment frame). The price
is the newest closed **1m** candle. The engine's own lean is kept as `confluenceVerdict` for review. Its
`qualityScore` is unchanged and shown as "Confluence N/100".

**Panel label:** `Confluence 84/100 — Actionability: BLOCKED (reasons: …)` or `… ACTIONABLE (SELL range-top fade)`.

**Consequence of the stop/target rule:** a trend-continuation entry near the edge of its own range has a
far stop and a near target. It almost always fails RR ≥ 1.5. Setups that pass are entries in the upper
part of the range for SELL, and the lower part for BUY.

**Where the gates apply:**
- the Signal Analyzer seven-timeframe verdict (`buildMultiTimeframeAnalysis`);
- the Market Intelligence brief (`main.js`, `gateConfluence(computeMultiTimeframeConfluence(...))`).

**Where they do not apply:** the Worker/Gold-monitor scan (`localDecision`, 1m/5m/1h). That engine has no
15m frame, so these gates are not applied there.

**Historical case**, covered in `tests/platform/signal-gates.test.mjs`:
- 3620 is at 19.9% of the range, i.e. the **bottom** zone (≤ 3621.825). A SELL is not allowed there.
- 1m WAIT 31 (≤ 50) is a TF conflict.
- SL 3651.88 / TP 3613.14 give RR 0.22.
- Result: **WAIT**, `Confluence 84/100 — Actionability: BLOCKED (reasons: SELL at range bottom, TF conflict, RR 0.22 < 1.5)`.

## Manual review panel (`src/signalreviewpanel.js`, `src/signalreview.js`): Signal Analyzer, analysis only

- **Review Ticket:** enabled only for an ACTIONABLE verdict. Shows:
  - symbol, direction, the F9 order type ("Sell — Market" / "Buy — Market"), entry, SL, TP and RR;
  - size = balance × risk% ÷ SL distance. Lots are shown only when the owner enters the contract size; the app never guesses it.
  - the permanent label **INFORMATIONAL SIGNAL — NOT AN ORDER OR TRADE AUTHORIZATION.**
- **Pre-trade checklist:** items (a)–(d). "Acknowledge" stays disabled until all four are ticked and RR ≥ 1.5. Acknowledging only marks the log row as *taken*. Nothing is sent anywhere.
- **Pending-order cheat sheet:** Sell Limit above price · Sell Stop below · Buy Limit below · Buy Stop above.
- **One trade at a time:** applies to this panel's tickets only. Uses the open MT5 positions when the PC bridge is connected (read-only `positions`). Otherwise a log row that was taken and has no result yet counts as open. The scanner basket / desk multi-position settings are unchanged.
- **Circuit breaker:** 3 losing trades closed today → "Daily loss limit reached — trading paused until tomorrow." Losses come from the connected MT5 account's closed deals: read-only `deals_history(2)`, net of commission, swap and fee, with partial closes of one position counted once. Without the bridge, the results recorded in the log are used.
- **Trade log:** stored in localStorage `shelricktech-signal-trade-log-v1`, max 500 rows. Each row holds timestamp, verdict, the engine lean, gate results, score, taken? and the result. A new row is written only when a symbol's signal state changes. The review summary unlocks after 20 taken trades.

**Unchanged by this work:**
- `bridge/release_policy.json`, `server/lib/release_policy.json`, `server/lib/brokerscope.js`, `server/lib/executionmode.js`;
- the existing confirmed manual / opt-in AUTO DEMO paths.
