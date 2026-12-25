# All-markets signal check — 25 December 2026

The owner asked to recheck every market's signal. This is what was checked, what was found and what changed.

## How it was checked

The sandbox cannot reach Deriv, Yahoo or MT5, so the check was run on **generated candles**. That means 60 seeded
random-walk scenarios, each scaled to every market's price level, with trends, pullbacks and ranges. These are
test-fixture prices, never market data. Each scenario went through the **real code paths**:

- PC server `POST /api/signals/scan` (what the Market Scanner, Dashboard and Watchlist read on the PC);
- PC server `POST /api/signals/analyze`;
- the Cloudflare Worker `POST /api/signals/scan` (what the website reads).

All 26 built-in markets were covered, giving 4,680 readings in total. Re-run it with
`node tests/tools/all-markets-synthetic-check.mjs`.

On the PC, with live data, run **`npm run check:markets`** while the PC app is running. It sends the same read-only
scan for every market and prints one line per market: reading, source, age of the newest candle, the engine's lean
before the gates, and which gate held it back. It sends no order, account or bridge request.

## Results

| Markets | PC scan | Website scan | Notes |
| --- | --- | --- | --- |
| 10 forex pairs, XAU, XAG, BTC, ETH, 6 synthetics | A reading every time (0 errors) | A reading every time | PC and website agree on every market and scenario. A scenario gives the same decision on every market, so no market has a price-scale bug. |
| US30, NAS100, SPX500, GER40 | Daily index reading | Daily index reading | Daily context only: **always WAIT by design** (no order levels from daily data). |
| **US100, UK100** | **FEED_ERROR on every scan (bug)** | Daily index reading | **Fixed**, see below. |

### Bug fixed: US100 and UK100 always failed on the PC

Neither has a Deriv market, and both were missing from the PC server's index map (`server/lib/indices.js`). The PC
scan therefore asked Deriv for them, and both rows came back `FEED_ERROR` on every scan. The website already read
them from Yahoo's daily data (`US100 → ^NDX`, `UK100 → ^FTSE`). The PC now uses the same codes: US100 is an alias of
NAS100, and UK100 is added next to GER40. The test `tests/platform/index-scan-coverage.test.mjs` checks three things:
every market without a Deriv feed has a daily source, the codes match the Worker's, and a PC scan of US100/UK100
returns a daily reading without asking Deriv. The rollback manifest declares the change as a safety amendment.

### Finding (not changed): BUY/SELL is held back on every market

Across the 60 scenarios, the engine leaned **BUY or SELL in about 70%** of them (2-of-3 timeframe confirmation). The
signal gates from #147 then turned **every one of them into WAIT**. The result is 0 BUY and 0 SELL on any market, on
the PC and on the website. A typical run on EUR/USD (the same on every market):

| Gate that held the BUY/SELL back | Share of held-back signals |
| --- | --- |
| Reward:risk below 1.5 (`RR_BELOW_MIN`) | ~95% (alone in ~15%) |
| Over-extended from EMA200 (`OVEREXTENDED`) | ~65% |
| 1m/5m/15m not aligned (`TF_CONFLICT`) | ~40% |
| Wrong edge / mid-range (RANGING only) | ~20% |

The median structural reward:risk of the held-back signals was **about 0.1**. The cause is arithmetic, not data:

- The gate's target is the **opposite side of the 15-minute range** (the last 80 candles, about 20 hours). The stop
  sits beyond the near extreme plus 1×ATR.
- A confirmed BUY normally appears when price has just risen, so it sits near the **top** of that range. The target
  (the range high) is then barely above the entry.
- With the price at a fraction *p* of the range *R*, a BUY passes only when `(1−p)·R ≥ 1.5·(p·R + ATR)`. That
  means **p ≤ 0.4 − 0.6·ATR/R**: the BUY must sit in the lower ~35% of the range. A fresh 1m/5m/1h BUY confirmation
  almost never does. A SELL has the mirror-image problem.

So the gates do what they were specified to do: they fail closed and never let a weak setup through. But together
with the 2-of-3 trend confirmation they leave **almost no room for any BUY/SELL** in trending markets. That is why
every market shows WAIT. **This rule was approved in #147 and is not changed here.** Options for the owner:

1. **Keep as is.** Only range-bottom BUY fades and range-top SELL fades that are also confirmed on 1m/5m/1h can pass;
   these are rare.
2. **Trend target for trending structures** (BULLISH_HH_HL / BEARISH_LH_LL). Measure the target from the previous
   swing (a measured move), or use the next higher-timeframe level, instead of the range edge the price is already
   at. RANGING markets keep the range rule.
3. **Pullback stop for trending structures.** Put the stop beyond the last pullback low/high + 1×ATR instead of the
   far range extreme, so the risk side matches a trend entry.

Any of options 2–3 changes when BUY/SELL can appear on every surface, and on the PC's DEMO/Sniper AUTO, which trade
the same gated reading. They need the owner's explicit decision first.

**Owner decision (2026-12-25): option 2, trend target.** Later on 25 Dec 2026 the owner authorized option 2
(`docs/PC_AUTOMATION_INCREMENT3_REPORT.md`): trend-aligned BUY on `BULLISH_HH_HL` and SELL on `BEARISH_LH_LL`
use a measured-move target from the previous swing while the far-extreme + 1×ATR stop, the 2-of-3 trend
confirmation and the over-extension check stay unchanged. RANGING markets keep the range-edge target and
structure gate. Option 3 is not implemented. Known consequence: on the `chop` audit series the Signal Analyzer
now publishes BUY while the scan confluence abstains (WAIT).

### Smaller notes

- `POST /api/signals/analyze` on the PC answers 502 for the six index CFDs (the Worker answers with the daily
  reading). The PC page only calls this route for XAU/USD, so nothing visible is affected. Listed for Phase 3.
- The ASTER publication check labels `marketDataFresh` FAILED whenever the engine has no 2-of-3 confirmation,
  because it reads `det.ok`, which means "confirmed", not "fresh". It only affects ASTER publication, never the
  reading. Listed for Phase 3.
