# Calculator Lab: Quantitative Calculator Centre

`src/calclab/` is the default view of the **Calculator Lab** page. Everything it calculates is **educational and simulation-only**. Risk, sizing and P&L figures are hypothetical arithmetic, not instructions. The lab cannot place, modify or close an order: it does not import the bridge, derivws, `manual/` or sniper modules, it makes no direct network calls, and tests check both.

The classic lab (`#view-learn`, four calculators: volatility, drawdown outlook and the rest) is unchanged and one switch away. The switch sits above the centre: **Calculator Centre · 45 calculators / Classic · 4 calculators**. The choice is remembered. If the centre ever fails to mount, the page falls back to the classic lab.

## Categories (45 calculators)

| Category | Calculators |
|---|---|
| Trading mathematics (10) | % change, % gain/loss, price difference, points ↔ pips, basis points, ratio, average, weighted average, compounded %, annualised return |
| Risk & reward analysis | Price risk/reward, R:R, simulated loss and gain, distances, break-even price, break-even win rate, levels chart (BUY and SELL rules enforced) |
| Position sizing education | Risk amount, stop distance, size rounded **down** to the lot step, exposure, loss at stop, pip value, every assumption stated |
| Technical indicators (19) | SMA, EMA, WMA, VWMA, RSI, MACD, Stochastic, ROC, Momentum, ATR, ATR %, Bollinger Bands, StdDev, HV, ADX/DMI, MA alignment, Parabolic SAR, CCI, Williams %R |
| Market volatility (3) | Volatility profile (ATR, ATR %, StdDev, HV, BB width, expansion/contraction); multi-timeframe 1D/4H/2H/1H/15M/5M/1M; daily/weekly range |
| Fibonacci & price levels (3) | Retracement, extension, projection and expansion (0 – 261.8 %); Standard, Fibonacci, Woodie's and Camarilla pivots; PDH/PDL, PWH/PWL, S/R and custom zones |
| Currency & pip mathematics (2) | Pip / point / contract value (JPY pairs, indices, gold, silver, crypto); currency conversion |
| Profit & loss simulation | Gross, spread, fees, net, %, break-even, multi-close-price comparison |
| Market structure measurements | Swings, HH/HL/LH/LL, BOS, CHOCH, distances, swing range, displacement. Candles or manual input. Measurements are shown separately from the rule-based interpretation. |
| Portfolio & performance (2) | Returns, max drawdown, win rate, profit factor, expectancy, R distribution, equity curve, streaks, by instrument and TF. Sources: CSV import (validated), the read-only PAPER ledger, or labelled SAMPLE DATA. Compound growth. |
| Historical scenario testing | EMA cross / RSI reversion / breakout rules on closed candles. Signal on the close, fill at the next open, costs on both fills, open trades not counted, a warning below 30 trades. The full tool is the Strategy Backtesting Lab. |
| Custom formula builder | Variables, + − × ÷ ^, 13 functions, pi / e. Validate, run, save and reuse. |

Every result shows six sections: **INPUTS / FORMULA / CALCULATION / RESULT / INTERPRETATION / DATA QUALITY**, plus the data sources with their status and timestamp. Each result also has copy, JSON and CSV export, and can be saved to history.

## Data path (no new provider, no duplicate engine)

| Concern | Reused from |
|---|---|
| Candles | `historyCandles(sym, g, n, {acrossClosures:true})` in `main.js`, loaded through `marketstate/data.ts` (`MsLoader`). Closed candles only. 2H is built from closed 1H. Requests are cached and de-duplicated, and run only while the lab is shown. |
| Indicators | `chartdesk/indicators.ts` (the same values as the charts). Only WMA, VWMA, Williams %R, StdDev and HV are new, in `calclab/indicators.ts`. |
| Prices / FX rates | `commandQuote` (the app price stream). A rate is used only while its quote is LIVE (≤ 15 s) or DELAYED (≤ 2 min): direct, inverse, or through USD. A rate the user types is labelled USER-SUPPLIED. |
| Contract specs | `paper/math.ts` `contractOf` (the Paper Trading table), labelled "app standard table — an assumption". No spec (synthetics, US100 and others) means the calculation is refused until the user enters their broker's spec. |
| Paper performance | `paper/ledger.ts`, read-only. The hash chain is verified and the current epoch only is used. A broken chain is refused. |

## Accuracy rules

- **Decimal arithmetic** (`decimal.js`, 34 significant digits, half-up for display only) for every money, price and ratio calculation. Indicators use IEEE doubles exactly as Chart Desk does; this is stated on each result.
- **Insufficient history is never computed:** each indicator states its minimum candle count. VWMA requires provider volume on every candle.
- **Missing data shows UNAVAILABLE** with the reason. Nothing is substituted.
- **Formula versions** (`risk-reward@1` and so on) and the engine version (`calclab-1.0.0`) are recorded with every history entry and export. Opening a history entry recomputes it from the saved inputs and warns if the formula version or the market data has changed.
- **The formula parser** is a hand-written tokenizer and recursive-descent parser over a whitelist. It never uses `eval`, `Function`, property access, strings, indexing, assignment or statements. Limits: 500 characters, 400 tokens, depth 40, 30 variables, |exponent| ≤ 1000.

## Storage (this browser only)

`shelricktech-calclab-v1` holds:

- view mode, favourites and recent calculators
- history (up to 500 entries)
- templates (up to 100)
- saved formulas (up to 50)

An unreadable stored document is copied to `shelricktech-calclab-v1-unreadable` before a new one is started. If it cannot be copied, the lab saves nothing that visit. History is deleted only after an explicit confirmation. CSV exports neutralise spreadsheet formulas.

## Tests

- `tests/platform/calclab-maths.test.mjs` (15 tests) covers:
  - reference values for trading maths, risk-reward BUY/SELL, sizing (including refusals), JPY pips, FX with timestamped verified rates, P&L, Fibonacci and the four pivot methods
  - parser rejection of code
  - indicators against Chart Desk, plus WMA / Williams %R / StdDev / HV
  - structure BOS/CHOCH with no look-ahead
  - CSV validation and statistics
  - no look-ahead in the scenario test
  - the read-only paper ledger and its broken-chain refusal
  - static safety
- `tests/platform/calclab-centre.test.mjs` (7 tests) covers:
  - store persistence, limits, the unreadable copy, read-only mode, delete, audit log, exports, the CSV injection guard, and loading only while running
  - a jsdom render: overview, search, calculator, validation, save, export, history compare, delete with confirmation, mode
  - the indicator page, and the `main.js` / `index.html` wiring

## Known limitations

- Contract specs come from one standard table. Brokers differ, so a custom spec is needed for exact sizing on a given account.
- Margin, leverage, swaps and commissions are not part of sizing.
- Indicator values can differ slightly from platforms with different history length (EMA seeding), and this is stated on each result.
- The scenario test is a simplified simulation (one position at a time, stop checked before target inside a candle). The Strategy Backtesting Lab is the full tool. Historical results never imply future results.
- History is per browser. There is no server sync.
