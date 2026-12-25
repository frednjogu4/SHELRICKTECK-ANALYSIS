# Indicator correctness and candle data quality (Market Intelligence, Increment 2)

Date: 2026-12-25. Scope: read-only analysis. Nothing here places, changes or closes an order. The release flags
(`ANALYSIS_ONLY`, `executionAvailable: false`, `automaticEntries: false`, `automaticClosures: false`,
`realExecution: false`) are unchanged.

The owner asked for data quality and indicator correctness first, and for the Market Intelligence scanner to run
by default on the PC. This document records what was measured, what was fixed, and the exact rules now applied.
Every number below comes from a test in this repository that can be rerun. **No claim here is about trading
accuracy.** Correctness means "the app computes the indicator as the published definition does", not "the
indicator predicts the market".

---

## 1. How indicators are checked

`tests/platform/indicator-reference-extended.test.mjs` compares the app's own code with reference values in
`tests/fixtures/indicator-reference-extended.json` (48 series).

* **Input:** 500 seeded synthetic 15-minute candles with volume. They are not market prices. They start Monday
  2026-01-05 00:00 UTC and include a Friday 22:00 → Sunday 22:00 weekend gap (index 472), so session-anchored
  studies such as VWAP are tested across a real gap.
* **References:**
  * TA-Lib 0.8.4 (Python wheel).
  * `ta` 0.11.0 with pandas 3.1.2 and NumPy 2.4.6.
  * Definitions written out in the generator: the TradingView `ta.supertrend` definition, session VWAP,
    historical volatility, and MFI in exact decimal arithmetic.
  * The published StockCharts ChartSchool Wilder RSI worked example.
* **Regenerate:** `python scripts/make-indicator-reference-extended.py tests/fixtures/indicator-reference-extended.json`.
  This needs TA-Lib, `ta` and pandas in a private virtual environment. They are **not** project dependencies; only
  the generator and its output are committed.
* **Method:** each implementation is fed growing prefixes of the candles, the way the app sees live data, so the
  last value of each prefix is compared. That also proves the indicators never use a later candle (look-ahead). A
  separate test changes every candle after a cut-off and checks that no value up to the cut-off moves.
* **Tolerance:** 1e-9 relative (1e-9 absolute below 1).

### 1.1 Exact from the first published value

| Indicator | Implementations checked |
| --- | --- |
| CCI 20 | intel suite, Chart Desk |
| Williams %R 14 | intel suite, Calculation Lab |
| ROC 12, Momentum 10 | intel suite, Chart Desk |
| Aroon up/down 25 | intel suite |
| MFI 14, CMF 20 | intel suite (published from candle 20: volume studies need 21 candles) |
| Donchian 20 | intel suite |
| Keltner (EMA 20 ± 2 × ATR 10) | intel suite |
| Ichimoku conversion 9 / base 26 / span A | Chart Desk; intel suite (the intel snapshot publishes from candle 77) |
| Ichimoku cloud shifted 26 ahead | intel suite |
| Session VWAP (00:00 UTC) | intel suite, indicators.ext, confluence, Chart Desk |
| Historical volatility 20 | intel suite, Calculation Lab |
| Stochastic 14/3/3 %K and %D | intel suite, scanner price action |
| Stochastic RSI (SMA 3 of fast %K) | intel suite |
| WMA 20, VWMA 20, standard deviation 20 (population and sample) | Calculation Lab |
| Average of 14 true ranges (pattern scale) | `server/lib/patterns.js` (after the fix in §2.2) |
| ATR 14 (Wilder) | ORB quality, timeframe evaluation |
| RSI 14 (Wilder) | intel suite, timeframe evaluation, and the published StockCharts example across nine implementations |
| Bollinger 20/2 | timeframe evaluation |
| EMA 9/100/200, SMA 20/200 | intel suite |

### 1.2 Different start rule, then identical ("converges")

These implementations follow a different but legitimate start rule. The test checks the exact point from
which they agree, so a later regression is still caught.

| Indicator | Exact from candle | Why it differs before that |
| --- | --- | --- |
| Parabolic SAR 0.02/0.2 (v2, Chart Desk, Pro Scalper) | 28 (published from 2) | TA-Lib chooses the first trend from the directional movement of candles 0–1 and publishes from candle 1. The app compares close 1 with close 0 and publishes from candle 2. Both agree from the first reversal on. |
| Supertrend 10/3 value and direction (intel) | 23 (published from 11) | TradingView starts in a down-trend. The app starts on the side of the close against the candle midpoint, one candle later. Both agree from the first flip on. |
| Keltner (Chart Desk) | 128 | The Chart Desk ATR counts the first candle's high–low as a true range (also documented in `indicator-parity.test.mjs`). The difference fades geometrically: about 1e-8 at candle 106 and within 1e-9 from candle 128. |
| MACD line (timeframe evaluation) | 123 | TA-Lib starts the fast EMA on the slow EMA's first candle; the app seeds each EMA on its own (also documented in `indicator-talib-reference.test.mjs`). |
| OBV (intel) | 0, with an offset | TA-Lib starts OBV at the first candle's volume, the app at 0. Every value differs by exactly `volume[0]`, so the OBV slope used for evidence is identical. |

## 2. Defects found and fixed

Both defects were found by the reference test. A check proves the test catches them: it temporarily restored the
old code and the test failed on exactly the expected cases (MFI, the tie at candle 290, and the pattern ATR). It
passes with the fixes.

### 2.1 MFI wrongly treated a tie as a move (`server/lib/intel/indicatorsuite.js`)

* **Bug:** MFI sorts each candle's money flow by whether its typical price `(H+L+C)/3` rose or fell. At candle 290
  the two typical prices are equal in decimal, but floating point gave a difference of about 3e-14. The flow was
  then counted as positive instead of being ignored, and MFI was **about 7% off** for the next 14 candles.
* **Fix:** typical prices within a relative 1e-12 of each other are a tie.
* **Reference:** TA-Lib makes the same floating-point mistake there. The fixture therefore stores MFI computed in
  exact decimal arithmetic, after asserting that TA-Lib agrees within 1e-9 everywhere else.

### 2.2 The pattern scale averaged 13 true ranges, not 14 (`server/lib/patterns.js`, `atrOf`)

* **Bug:** the window started one candle late, so it averaged `len − 1` true ranges and divided by `len − 1`.
  That gave a maximum relative error of 0.18 against the documented 14-candle average.
* **Effect:** the value scales the pattern-detection thresholds, so some patterns were judged against the wrong
  size.
* **Fix:** the window now holds `len + 1` candles, which gives exactly `len` true ranges.
* **Checks:** `server/tests/patterns.test.mjs` (8 tests) still passes. `patterns.js` is a retained safety file
  in the November 30 rollback manifest, so the change is declared there as a `safetyAmendments` entry.

## 3. Candle data quality (`server/lib/intel/dataquality.js`)

Every timeframe of every analysis is now checked before any indicator runs.

* The checks never modify, fill, smooth or resample candles. They decide whether a timeframe is
  **UNUSABLE**, **DEGRADED** or **GOOD**, and say exactly why.
* An unusable timeframe becomes `UNAVAILABLE` in the matrix with the failing check as its reason. If it is the
  analysis timeframe, the classification is `UNAVAILABLE`. Missing data is never treated as negative evidence.
* Rules version: `intel-dq-2026-12-25` (`DQ_RULES`).

| Check | Outcome | Meaning |
| --- | --- | --- |
| `NO_CANDLES` | fail | the provider returned nothing |
| `MISSING_OR_NON_FINITE_FIELDS` | fail | a time or price is missing, NaN or infinite |
| `NON_POSITIVE_PRICE` | fail | a price ≤ 0 |
| `OHLC_INCONSISTENT` | fail | high below open/close/low, or low above open/close |
| `CONFLICTING_DUPLICATE_TIMES` | fail | two different candles share one opening time |
| `DUPLICATE_TIMES` | fail | the same candle appears twice |
| `OUT_OF_ORDER` | fail | opening times are not increasing |
| `FUTURE_CANDLE` | fail | a candle opens after now |
| `NO_CLOSED_CANDLES` | fail | only a forming candle |
| `CANDLE_SIZE_MISMATCH` | fail | most consecutive candles are closer than one candle: wrong timeframe returned |
| `OFF_GRID_TIMES` | fail if more than 50%, else warn | opening times not on the timeframe's UTC grid. Skipped for providers whose daily candles open at an exchange session (Yahoo). |
| `MISSING_CANDLES` | fail if more than 25% of expected, else warn | candles missing while the market should be open |
| `INSUFFICIENT_HISTORY` | fail | fewer than 60 completed candles |
| `FEED_FROZEN` | warn and stale | 8 or more trailing identical flat candles (O=H=L=C) while the market is open |
| `FROZEN_RUNS` | warn | such a run earlier in the history |
| `SUSPECT_SPIKES` | warn | a log return more than 12 robust deviations (MAD) from the median that the next candle reverses by at least 60%. Needs 50 or more candles. The candle is kept as received. |
| `SHORT_HISTORY` | warn | fewer than the 300 candles requested |
| `DATA_STALE` | warn and stale | the latest completed candle closed more than 2 candles + 120 s ago while the market is open |
| `TIMEFRAMES_DISAGREE` | warn (engine) | see §3.2 |
| `FORMING_CANDLE_EXCLUDED` | info | the still-forming candle was dropped; only completed candles are analysed |
| `SESSION_GAPS` | info | gaps inside the market's closed hours: weekend, daily break or holiday |
| `UNCLASSIFIED_GAPS` | info | gaps in a market with no configured intraday calendar (indices, stocks, ETFs). Reported, not penalised. |
| `MARKET_CLOSED` | info | the market is closed; the last candle belongs to the last session |

### 3.1 Session calendar used for gaps

* **Forex, metals and commodities** are expected closed:
  * from Friday 22:00 to Sunday 22:00 UTC;
  * during the 21:00–22:00 UTC daily break;
  * on the holidays in `server/lib/markethours.js`.
* **Crypto and synthetic indices** are always open.
* **Daily candles:** weekends are closed, except for 24/7 markets.

A weekend hole in EUR/USD is a `SESSION_GAPS` info. The same hole in BTC/USD is `MISSING_CANDLES`. Both cases
are covered by tests.

### 3.2 Cross-timeframe consistency

For each pair of adjacent available timeframes from the **same provider** (1M→5M, 5M→15M … 4H→1D), the smaller
candles are rebuilt into the larger buckets and compared with what the provider published.

* **Which buckets:** only complete buckets are compared. A bucket with any smaller candle missing is skipped,
  never filled in.
* **What decides:** high, low and close, within a relative 1e-6. Open differences are only counted
  (`openDifferences`), because feeds differ on whether a candle opens at the previous close or at the first tick.
* **When it fails:** with at least 5 buckets compared and more than 20% mismatched, the larger timeframe gets
  `TIMEFRAMES_DISAGREE`, is marked DEGRADED and its score is multiplied by 0.7. Its candles are still not
  replaced.
* **Where it is reported:** `record.dataQuality.crossTimeframe` lists every pair with `compared`, `mismatched`,
  `openDifferences`, `maxRelDiff` and up to three example times.
* **Test fixtures:** the original fixtures (`frames()` in `server/tests/helpers/intel-fixtures.mjs`) draw each
  timeframe independently. The check correctly reports them as disagreeing, and a test states this. The new
  `frames({ nested: true })` builds every timeframe from the one below it. With it, all eight timeframes are
  GOOD, all seven pairs are CONSISTENT, and swapping one timeframe for an independent draw flags exactly the two
  pairs that touch it.
* **Not yet verified on live data:** Deriv is not reachable from the build sandbox, so this check has not been
  run against live Deriv candles. It should be checked on the PC: open `/api/intel/analyze?symbol=EUR/USD` and
  read `dataQuality.crossTimeframe`. If live candles disagree, the effect is a DEGRADED flag and a lower
  data-quality factor, never an invented candle.

### 3.3 Score

The score is a deterministic product of penalties, from 0 to 1:

```
score = (0.6 + 0.4 · min(1, bars / 300))
      · (stale            ? 0.3 : 1)
      · (1 − min(0.5, 2 · share of expected candles missing))
      · (any off-grid time ? 0.7 : 1)
      · max(0.5, 1 − 0.15 · suspect spikes)
      · (earlier frozen run ? 0.85 : 1)
      · (timeframes disagree ? 0.7 : 1)        (applied by the engine)
```

* **Status:** UNUSABLE when any fail check fires (score 0). DEGRADED when the score is below 0.8 or any warn
  fires. GOOD otherwise.
* **Where the score goes:**
  * The score feeds the 5-point data-quality family and the stale-data WAIT rule.
  * `record.dataQuality.byTimeframe` gives the status, score and issues of every timeframe. The API returns it
    unchanged.
* **Not a prediction:** the score describes the candles, not the market.

## 4. Background scanner: on by default on the PC

| `INTEL_SCANNER_MINUTES` | PC (local server) | Hosted server |
| --- | --- | --- |
| not set | **on, every 15 minutes** (`pc-default-on`) | off (`hosted-default-off`) |
| `0`, `off`, `false`, `no` | off (`turned-off`) | off |
| a number > 0 | on at that interval, minimum 5 (`configured`) | on (explicit opt-in) |
| anything else | off, with a note (`invalid-setting`) | off |

* **Who starts it:** only `server/server.js`, through `app.locals.marketIntelligence.startBackground()` after the
  server is listening. No HTTP request and no route mount starts it; a test proves both.
* **When:** the first scan runs one minute after start-up, so start-up stays fast.
* **Limits:** concurrency is bounded (default 2, maximum 6), and per-provider rate limits apply (Deriv 120/min,
  Yahoo 20/min) with retries, back-off and circuit breakers.
* **Shutdown:** the scanner stops with the server.
* **What it does:** the scanner only reads public market data and records analyses in `intel.sqlite`. It cannot
  place, modify or close anything.

## 5. Reproduce

```
node --test --import ./scripts/test-network-guard.mjs tests/platform/indicator-reference-extended.test.mjs
node --test --import ./scripts/test-network-guard.mjs server/tests/intel-*.test.mjs server/tests/patterns.test.mjs
node --test --import ./scripts/test-network-guard.mjs tests/platform/november30-rollback*.test.mjs
```
