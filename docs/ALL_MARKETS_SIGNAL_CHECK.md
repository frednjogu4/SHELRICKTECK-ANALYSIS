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
structure gate. Option 3 was not implemented then; the owner authorized it on 28 Dec 2026 (below). Known
consequence: on the `chop` audit series the Signal Analyzer now publishes BUY while the scan confluence
abstains (WAIT).

### Smaller notes

- `POST /api/signals/analyze` on the PC answers 502 for the six index CFDs (the Worker answers with the daily
  reading). The PC page only calls this route for XAU/USD, so nothing visible is affected. Listed for Phase 3.
- The ASTER publication check labels `marketDataFresh` FAILED whenever the engine has no 2-of-3 confirmation,
  because it reads `det.ok`, which means "confirmed", not "fresh". It only affects ASTER publication, never the
  reading. Listed for Phase 3.

## 28 December 2026 — the Signal column says why it is waiting, and option 3 lands

The owner reported the Market Scanner's Signal column showing **Wait on every market** with nothing to say
why. Two things were true at once, and only one of them was a defect.

### The defect: a withheld direction was worded as a lean

A market whose 1m / 5m / 1h votes confirm BUY (or SELL) and whose direction the signal gates then withhold is
sent to the page as `signal: 'WAIT'` with `bias: 'bullish'` (or `'bearish'`) — the same shape as a market that
never had a confirmation. The Signal cell worded the bias first, so the row read **“Wait · ▲ leans up”** and the
gate that held the direction, its measurement and the direction itself were only in the tooltip. A column of
those rows looks like nothing is running.

The cell now names the first gate that failed, in the gates' own order (structure → alignment → extension →
reward:risk) and in the gates' own words:

| Row state | Signal cell |
| --- | --- |
| 2-of-3 BUY, withheld by the reward:risk gate | `Wait ▲ · RR 0.82 < 1.5` |
| 2-of-3 SELL, withheld by the over-extension gate | `Wait ▼ · over-extended` |
| 2-of-3 BUY, withheld by a timeframe conflict | `Wait ▲ · TFs disagree` |
| RANGING market, price mid-range | `Wait ▲ · mid-range` |
| RANGING market, direction against the edge rule | `Wait ▲ · wrong edge` |
| No 2-of-3 confirmation at all (unchanged) | `Wait · ▲ leans up` |
| No candle data (unchanged) | `Stale data` / `No data` / `Feed unavailable` |

The tooltip keeps the gates' full sentence (`WAIT — the signal gates withheld BUY: Reward:risk 0.82 is below
1.5. Rejected. — 1m +3 BUY · 5m +2 BUY · 1h +1 BUY`), and a withheld row still carries no entry, stop or target.

### Option 3 — the pullback stop — implemented (owner decision, 28 Dec 2026)

The remaining reason a confirmed direction rarely published was arithmetic, not data: on a trend-aligned
direction the stop sat beyond the **far side of the whole 15-minute range** (about 20 hours of candles) + 1×ATR,
so a BUY near the top of that range risked almost the entire range to reach a target just above it. Measured on
generated candles, the median structural R:R of the withheld directions was **0.98** against the 1.5 the
reward:risk gate requires.

On a trend-aligned direction — BUY on `BULLISH_HH_HL`, SELL on `BEARISH_LH_LL` — the stop now sits beyond the
**last pullback** + 1×ATR:

- `server/lib/indicators.js` `fibonacciAndLevels()` now also returns `lastPivotLow` / `lastPivotHigh`: the most
  recent pivot confirmed by the same two-bars-each-side fractal that already builds `structure` (a pivot cannot
  be the last bar, so it is always a finished pullback, never a guess).
- `server/lib/signalgates.js` `rangeLevels()` uses it when `GATE_RULES.pullbackStopEnabled` is true, the
  structure is trend-aligned, the direction matches the structure and the pivot is on the entry's risk side.
  Everything else — RANGING markets, a context frame with no pivot, a pivot that is behind the entry, a counter-
  trend direction — keeps the range-extreme stop, so this rule can only ever keep the stop the same or nearer.
  The measured move target (option 2), the 2-of-3 confirmation, the structure gate, the alignment gate and the
  over-extension gate are unchanged.
- Every gated reading now says which stop rule it measured: `gates.stop_basis` and `gates.target_basis`
  (`trend-pullback` / `range-extreme`, `trend-measured-move` / `range-opposite-edge`), and `context.stopBasis`.
  Entry, stop loss, TP1 and TP2 on the ticket are **not** touched: the gates still only decide whether a
  direction may be published, and `rrr` remains the structural reward:risk the gate measured.
- The Sniper Entry desk copies the two pivot fields into its own gate frames (`src/sniperdesk/engine.ts`), so the
  desk, the PC server, the Worker and the browser all measure the same stop.

`node tests/tools/all-markets-synthetic-check.mjs` (60 generated scenarios, 26 markets, PC scan, PC analyze
route and Worker scan — test-fixture prices, never market data) after the change:

| | before option 3 | after option 3 |
| --- | --- | --- |
| Readings publishing BUY / SELL, per live market (of 60 scenarios) | 4 (2 BUY + 2 SELL) | **6 (4 BUY + 2 SELL)** |
| Directions held back | 41 | 39 |
| of those, reward:risk below 1.5 | 37 | **15** |
| median structural R:R of the held-back directions | 0.98 | **2.19** (≥ 1.5 in 24 of 39) |
| PC and website agree on every market and scenario | yes | yes |

The most common remaining hold is the over-extension check (`OVEREXTENDED`, 32 of 39), then the timeframe
conflict (17 of 39), the reward:risk gate (15 of 39), the RANGING edge rules (5 + 3) and `WRONG_EDGE`. The
over-extension count is inflated by the generator — a seeded random walk sits several ATR from its own
15-minute EMA200 far more often than a currency pair does — so it is not evidence for changing that limit.

**The live answer is one command.** `npm run check:markets` (documented at the top of this file) sends the same
read-only scan for every market to the PC server and prints, per market: the reading, the age of its newest
candle, the engine's lean before the gates and the gate that held it back. That is the column above, on real
market data, in one screen — no order, account or bridge request.
