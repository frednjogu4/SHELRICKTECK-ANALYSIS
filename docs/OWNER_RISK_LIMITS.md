# Owner-set risk limits (owner-risk-limits-v1)

Owner decision, 18 Dec 2026: "daily loss will highly depend with investment, let me be setting it since it
either be 1% or even 80%". The fixed limits (0.25% per trade and 1% daily for automation, 1% / 3% for manual
orders) became limits the owner sets.

## What can be set

| Limit | Range | Default while not set |
|---|---|---|
| Risk per trade (% of equity at the stop, costs included) | 0.1% – 5% | manual / Market execution 1%; automation and Sniper AUTO 0.25% |
| Daily loss limit (% of the day's starting balance, UTC day) | 1% – 80% | manual / Market execution 3%; automation and Sniper AUTO 1% |
| Lots per order | fixed: **0.10** | not settable |

Once a value is set it is **one setting for every order path**: manual and Market-execution orders, REAL
automation, and Sniper AUTO on DEMO and REAL. The Sniper risk / daily-loss controls stay as an optional
extra tightening (the effective value is the smaller one; leave them empty to use your limits). When only
the risk is set, automation never lets one trade's risk exceed its daily loss limit.

## How to change them

Settings → **Risk limits**, only in the PC app (`http://127.0.0.1:8788/app`). Hosted / Cloudflare views show
the values read-only.

* **Raising** a limit asks for a confirmation and then the typed phrase with the new value, e.g.
  `SET DAILY LOSS 20%` or `SET RISK 2%`. This applies on DEMO as well, because one setting covers DEMO and
  REAL. While a value is not set yet, a raise is measured against the strictest default (0.25% / 1%).
* **Lowering** applies at once.
* The bridge checks the range and the phrase again (`risk_limits` command); the UI is not the gate.
* Each change applies to the next order or entry; an order already sent is not changed.

## Record and failure behaviour

Every change is appended to `bridge/owner_risk_limits.jsonl` (hash-chained, kept across updates, never
bundled in a package, git-ignored) and to the app audit journal (`RISK_LIMITS`). If that record fails its
integrity check, the strictest limits (0.25% / 1%) apply everywhere and changes are blocked until it is
restored or removed.

## Code

* `bridge/ownerlimits.py`: store, ranges, phrase, journal.
* `bridge/mt5_bridge.py`: `risk_limits` handler, `_manual_risk_pct()` / `_manual_daily_loss_pct()`,
  capability `max_risk_pct` / `max_daily_loss_pct`.
* `bridge/autotrader.py` `owner_limits()`, `bridge/ordermanagement.py`, `bridge/execution_quality.py`.
* `src/risklimitspanel.js` (Settings card), `src/localmanual.js` (capability up to 5% / 80%),
  `src/manual/store.ts`, `src/execpanel/plan.ts` `prefillRiskPct`, `src/sniperdesk/desk.ts` `limits()`.
* Tests: `tests/test_owner_risk_limits.py`, `tests/test_sniper_demo.py` (15d),
  `tests/test_local_manual_market_orders.py`, `tests/platform/risk-limits-panel.test.mjs`,
  `tests/platform/local-manual-ui.test.mjs`.
