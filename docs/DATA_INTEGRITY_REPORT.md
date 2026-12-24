# Data integrity

Date: 24 December 2026. Base: `main` at `5362a42007151113bd5e41d3678961689dc9ae62` (build `bf027725c0d7d`, version 1.0.0). Work branch: `arena/832af18d-shelrickteck-analysis`.

## Market data

| Path | Checks | State |
|---|---|---|
| PC and hosted Node, signal reads in the Worker | complete OHLC, positive prices, high and low consistent, strictly rising time; otherwise the whole series is refused | source, tests |
| Browser and Worker chart history | same price checks; broken single rows are left out; **now** a repeated or out-of-order series is refused whole (R-04) | fixed, tested on both |
| Volume | Deriv publishes none; stored as 0 and never estimated | source |
| Live tick on the server | refused when older than 15 s, in the future, or for another symbol | source |
| Failover | any fallback source is named on the page; if nothing answers, the page says unavailable | browser run in "offline" mode, no invented values |
| Rate limits | browser client: own per-minute budget and growing pause. Server feed: two retries, no special handling of a rate-limit answer (**open**, P3) | source, tests |

A row dropped from chart history leaves a gap that is not marked on the chart. Signals do not use that path.

## Indicators

Compared with TA-Lib 0.8.4 on recorded synthetic series (`scripts/make-indicator-reference.py`, 57 checks, all pass).

| Indicator | Result |
|---|---|
| SMA, EMA, RSI, ATR, Bollinger, stochastic | equal to 1e-9 |
| MACD, ADX, +DI, Chart Desk ATR | different start value, equal by candle 300 |
| Warm-up | no value before enough candles |
| Look-ahead and repainting | adding later candles never changes an earlier closed value |
| Flat market RSI | was 100, now 50 (R-05) |

Not compared with an outside reference: −DI, Parabolic SAR, swing points, support and resistance, trend lines, `tfevaluation`, `asterevidence`, `patterns`, `src/smcplaybook.js`. They have the project's own tests only.

Scores shown in the app describe how much evidence agrees. They are not calibrated probabilities, and no page claims a success rate from them.

## Stored records

| Store | Protection |
|---|---|
| Signal, paper and simulation databases (SQLite) | write-ahead log, full sync, integrity check on opening, refuses a newer schema |
| `store.json` | written to a temporary file, then renamed; a damaged file stops the server and is left untouched. Keeps the last 500 signals and 2,000 usage rows |
| Browser records | each page validates its own; Analysis History counts unreadable ones and shows how many |
| Intelligence records | content hash; a changed record is not shown as genuine |

**Recovery drill (runtime, temporary folder):** 50 settings changes and 20 usage rows were written, the process was killed with the write-ahead file still open, then the updater's own backup and restore ran. The restored copy held revision 51 with the last value, and all 20 rows.

No owner database was opened, moved or changed. No migration is part of this work. The cloud database's editable position records (R-14) need a separate reviewed migration.
