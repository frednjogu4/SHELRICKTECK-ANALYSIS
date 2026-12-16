# Pro Scalper: AI Scalping Intelligence Centre

`src/proscalper/` is now the default view of the **Pro Scalper** page. It is for **analysis and simulation only**. It cannot place, modify or close an order:

- it does not import the bridge, derivws, `manual/`, sniper or paper-trading execution modules;
- it makes no network requests of its own;
- the tests check both.

BUY / SELL are directions of the evidence. They are not instructions. Every price level on the page is labelled **HYPOTHETICAL**.

The classic Pro Scalper (`#view-proscalper`, with `server/lib/proscalper.js` behind it) has not changed. A switch above the centre moves between the two views: **Scalping Intelligence Centre · 7 timeframes / Classic Pro Scalper**. The app remembers the choice. If the centre ever fails to mount, the page falls back to the classic view. The classic audit and paper logs (`aurum-proscalper-audit-v1`, `aurum-proscalper-paper-v1`) are listed read-only under Signal history.

## Tabs

| Tab | Contents |
|---|---|
| Market direction | Every market with intraday candle history in one table: **BUY / SELL** (confirmed), **LEANING BUY / LEANING SELL** (not confirmed), **WAIT**, **INSUFFICIENT DATA**, **STALE** or **QUEUED**, plus confidence and band, price and its age, 1h / 4h move, trend, higher-timeframe alignment, the reason and the time of the reading. It has filters (All / Bullish / Bearish / Confirmed only) and search. Click a market to open its full analysis on the Dashboard. See [Market direction board](#market-direction-board). |
| Dashboard | **Top bar:** instrument, price, change, spread (only when a fresh two-sided quote verifies it), signal timeframe, session, provider, candle age, price age, and a status of LIVE / DELAYED / CACHED / STALE / UNAVAILABLE.<br>**Signal panel:** BUY / SELL / WAIT / INSUFFICIENT DATA, confidence and band, quality, trend, momentum, volatility, HTF alignment, hypothetical entry zone / invalidation / targets, candle time, computed time and valid-until time.<br>**Also on this tab:** the confidence contributors, the chart, the 7-timeframe matrix, WHY BUY / SELL / WAIT (with conflicts, warnings and every filter) and the hypothetical entry & targets panel with $2 / $3 / $4 / $5 / $10 / custom scenarios. |
| Indicators | Per timeframe: the EMA 200 filter, MACD and Parabolic SAR panels, plus the full indicator table. The table covers EMA 9/20/50/100/200, SMA 50/200, PSAR, RSI, MACD, Stochastic, Momentum, ROC, ATR, Bollinger width, StdDev, candle range and ADX / ±DI. Each row shows current, previous, direction, interpretation, timeframe and calculation candle. |
| Structure & momentum | Confirmed swings, BOS / CHOCH, EQH / EQL, sweeps, the previous session and day highs / lows, and range breakouts, with developing items kept separate.<br>Momentum and volatility: candle-based buying / selling pressure (labelled as an estimate, not order flow), RSI / MACD momentum, ATR, expansion / contraction, candle strength, acceleration and noise. |
| Signal history | Search, direction filter, comparison of two entries, and deletion of selected or all entries (confirmation required). The classic records are read-only. |
| Settings | All settings are a draft until **Save settings**. Saved settings are validated and invalid values are refused with the reason. Reset to defaults requires confirmation. |
| Method | The rules below, as shown in the app. |

## Data path (no new provider, no duplicate engine)

| Concern | Reused from |
|---|---|
| Candles | `historyCandles(sym, g, n, {acrossClosures:true})` in `main.js`, loaded through `marketstate/data.ts` (`MsLoader`).<br>1D, 4H, 1H, 15M, 5M and 1M are requested. 2H is built from closed 1H and is never substituted.<br>Requests are cached and de-duplicated, and are made only while the centre is shown and only when a newer candle can have closed. Rate limits back off. |
| Indicators | `chartdesk/indicators.ts`, the same library used by the Chart Desk, Market State and the chart on this page. Results are memoised per closed-candle array, so ticks cost nothing. |
| Trend, structure, liquidity, volatility, pressure | `marketstate/analysis.analyzeTf`, using the Market State thresholds and the Strategy Builder structure settings. Pro Scalper and Market State therefore never disagree on these. |
| Sessions and levels | `marketstate/context.ts`. |
| Price | The app's price stream (`commandQuote`) plus the page's own tick subscription. Bid / ask come only from the stream. |
| Contract specs | `paper/math.contractOf`, the Paper Trading table. Each spec is stated as an assumption. |
| Chart | The Chart Desk renderer (`drawBase` / `drawCrosshair`). It uses the same series as the engine, and its indicator lines are computed on closed candles only. |

## Signal engine (engine `proscalper-2.0.0`)

The engine evaluates one signal timeframe (5M by default; 1M and 15M are also available). There are eight factors, one input per factor (no double counting):

| Factor | Default weight | Evidence |
|---|---|---|
| Higher-timeframe trend | 20 | Trend direction of the enabled 1D (off by default) / 4H / 1H, weighted 25 / 20 / 15 |
| EMA alignment | 15 | EMA 9/20/50/100/200 stack and the EMA 200 class |
| Market structure | 15 | Swing bias of the signal TF and 15M, plus the latest confirmed BOS / CHOCH within 30 candles |
| MACD | 15 | Line vs signal, line vs zero, histogram (half weight when weakening) |
| RSI | 10 | ≥ 55 bullish / ≤ 45 bearish; overbought / oversold counts at half weight (exhaustion) |
| Parabolic SAR | 10 | State; half weight when unconfirmed or whipsawing |
| Liquidity / price action | 10 | Candle body ≥ 30 %, a sweep within 10 candles, a confirmed range breakout |
| Volatility | 5 | A quality measure (1 / 0.5 / 0), not a direction |

**Confidence** is not a probability:

- **Lean:** the sign of the weighted mean of the directional factors.
- **Points:** Σ w·agreement − penalty (0.5) × Σ w·contradiction + w_vol·quality.
- **Confidence:** round(100 × points ÷ available weight), clamped to 0–100.
- **Unavailable factors:** dropped from the denominator. Coverage = available ÷ configured weight.
- **Bands:** 85–100 Very Strong, 70–84 Strong, 55–69 Moderate, 40–54 Weak, below 40 Insufficient Agreement.

**Result:**

- **INSUFFICIENT DATA** when signal-TF data, a required confirming timeframe or the coverage (70 %) is missing.
- **BUY / SELL** only when every filter passes:
  - data is current;
  - a live / delayed price stream is present;
  - confidence ≥ threshold (70);
  - at least 4 agreeing factors spanning 2 or more timeframes (never a single indicator flip);
  - higher timeframes agree;
  - 15M is not opposed;
  - the EMA 200 filter passes (default: BUY only ABOVE, SELL only BELOW);
  - the candle confirms;
  - volatility is not extreme and not very low;
  - the spread is ≤ 0.3 ATR (when it can be verified).
- **WAIT** in every other case, with the failed filters, the timeframe conflicts and the warnings listed.

**Staleness:** a reading is valid until one signal-TF candle after the newest closed candle, plus 30 s. Without newer candles it expires to WAIT. An old BUY / SELL is never shown as current.

**Hypothetical levels** are shown only for BUY / SELL:

- **Entry zone:** close ± 0.3 ATR.
- **Invalidation:** beyond the confirmed swing (+0.1 ATR) when that is 0.5–3 ATR away; otherwise 1.5 ATR.
- **Targets:** 1R, 2R and the nearest untested opposing level.
- **USD scenarios:** the price move for $X at the scenario lot size. The contract assumption is stated, and the scenario is N/A when no spec is known.

**History** gets one entry per change of direction. With the *Also record WAIT* setting on, WAIT / INSUFFICIENT DATA changes are recorded too. Each entry stores the instrument, timeframe, direction, lean, confidence and band, candle time, condition, agreement, HTF alignment, quality, explanation, factors, hypothetical levels, engine and a settings hash. Optional browser notifications fire for BUY / SELL at or above a minimum confidence.

## Market direction board

The board answers one question for every market: which way is it moving, and is that direction confirmed?

| Reading | When |
|---|---|
| **BUY / SELL** | Every filter passed. This is exactly the Dashboard's BUY / SELL. |
| **LEANING BUY / LEANING SELL** | Not every filter passed, but the weighted evidence (the same eight factors) favours one side with confidence at or above the **clear-direction level** (Settings, default 40). Shown with a dashed outline and "not confirmed", plus the first conflict or failed filter as the reason. It is never counted as a signal and is never recorded in history. |
| **WAIT** | No clear direction: the evidence is balanced, or the lean is below the clear-direction level. |
| **INSUFFICIENT DATA** | A required timeframe is missing. No side and no confidence are shown. |
| **STALE** | The reading's validity (one signal candle + 30 s) has passed without a newer candle. The old direction is not shown as current. |
| **QUEUED** | The market has not been read yet. |

How it loads:

- **Same engine.** Every market is read by the same engine (`evaluate`) and with the same settings as the Dashboard. The Dashboard market's row is the Dashboard reading itself. There is no second scoring.
- **Candles.** Each market needs its signal timeframe, 15M and the enabled higher timeframes (by default 5M, 15M, 4H and 1H). They come through the same `MsLoader` cache, so candles are reused until a newer candle can have closed.
- **Load order and limits.** The Dashboard market always loads first. Other markets are read in turn, oldest reading first, at most two at a time. A per-minute request budget applies (Settings, default 8), which keeps the hosted 12-requests-per-minute limit for the Dashboard's own refreshes.
- **Only while shown.** Nothing is requested while Pro Scalper is hidden.
- **Moves.** The 1h and 4h moves are computed from closed 15M candles only. They show N/A when there are too few candles.
- **Price.** Comes from the app's price stream, labelled LIVE / DELAYED / STALE / UNAVAILABLE with its age.

## TECHNICAL SIGNAL cards (all markets)

The Gold monitor's **TECHNICAL SIGNAL / CONFIDENCE** card is now shown for every market, in three places:

| Where | What |
|---|---|
| **Markets page** | *Technical signal · all markets*: one card per market (all 26). It has filters (All / Bullish / Bearish / Wait / No reading), search, and counts. Click a card to open that market on the Gold page. |
| **Gold page** | A **Market** picker at the top. XAU/USD shows the full Gold monitor as before. Any other market shows its card with the latest price, the entry guide / stop / TP1 / TP2 reference levels (BUY / SELL only), and three actions: Refresh reading, Open chart (Chart Desk) and Open in Pro Scalper. The XAU monitor is hidden, not removed, while another market is shown. The choice is remembered. |
| **Pro Scalper → Market direction** | **Signal cards** layout (the default when the app provides the scan; the table is one click away). Under each card is Pro Scalper's own reading for the same market, kept separate. |

**One reading.** Every card reads the app's existing M1 / M5 / H1 technical scan (`state.mktScan` from `scanSignalsPreferred`). This is the same deterministic analysis and 2-of-3 rule as the Gold monitor and the Market Scanner. No new engine is involved. `src/proscalper/technical.ts` only turns a reading into a card:

- **BUY / SELL:** confidence is the live score of that reading (moved by the price since it was read, exactly as elsewhere in the app). Entry / stop / targets are shown only when the reading has a complete set.
- **WAIT:** shows the scan's own score and a lean up / down when the scan reports one. It never borrows a live score, and placeholder levels are never shown.
- **DAILY** (index markets, daily context only): no score and no levels.
- **STALE / NO DATA / UNAVAILABLE / SCANNING:** no signal (—) and no score, with the reason.

**Refresh.** The scan runs at most once every 90 s, as before. It runs while the Markets page, the Gold page with another market, or Pro Scalper is shown. On the PC app it goes through the local server, and no browser candle connection is opened.

Confidence measures agreement of the evidence. It is not a probability of profit. Analysis only: no card can place an order.

## Storage

- Settings and history: `localStorage` `shelricktech-proscalper-v1` (schema `proscalper-v1`).
- An unreadable stored copy is kept as `…-v1-unreadable` and never overwritten.
- Invalid stored settings are reset group by group, and a note on the page says which groups were reset.

## Tests

- `tests/platform/technical-cards.test.mjs`: the card model (confirmed SELL with live score and levels, WAIT with its own score and lean and no levels, daily / stale / missing readings without a signal or score), the grid order / filters / counts, the Pro Scalper Signal cards (one per market, a card opens the analysis, table one click away, nothing invented without the scan), the wiring in main.js / index.html, and no order path or transaction wording.
- `tests/platform/proscalper-board.test.mjs`: the board's reading rules (confirmed vs leaning, WAIT only without a clear direction, INSUFFICIENT DATA / STALE without a side), the moves from closed candles, the needed timeframes and the board settings, every market read by the same engine within the request budget with the Dashboard market first, cached candles reused, no requests while hidden, row click → Dashboard, and no transaction wording or order path.
- `tests/platform/proscalper-engine.test.mjs`:
  - indicators against independent reference implementations and hand-computed values;
  - chart = engine values;
  - EMA 200 classes, MACD crossovers, PSAR flips / whipsaw;
  - the confidence formula and bands;
  - BUY / SELL / WAIT on conflicts / INSUFFICIENT DATA on missing timeframes / stale expiry;
  - the spread filter;
  - reproducibility and settings validation.
- `tests/platform/proscalper-centre.test.mjs`:
  - the page and its tabs;
  - history persistence, search, compare and confirmed delete;
  - settings validation and persistence across a restart, and confirmed reset;
  - the unreadable copy and legacy records;
  - missing data;
  - the main.js / index.html wiring and the Scanner hand-off;
  - safety scans (imports, network, transaction calls, button wording).

---

# Classic Pro Scalper (analysis only, unchanged)

The Pro Scalper view is an additive module in the existing AURUM workspace. It reuses the pure indicator libraries and existing read-only market data paths; it does not call an order API, the ASTER gate, or any execution bridge. Its BUY/SELL/WAIT is a technical reading, not execution approval. Existing ASTER, authentication, and broker risk checks remain unchanged and authoritative for their existing workflows.

## Deterministic rules and safeguards

- Requires at least 220 chronologically ordered OHLCV candles, valid OHLC bounds, a closed latest candle, and fresh data. Indicators include EMA 200, Parabolic SAR, MACD, RSI, ADX/+DI/−DI, ATR, Bollinger Bands, and a current-to-20-bar average volume ratio.
- Uses the primary timeframe plus two higher timeframes. A directional result is withheld unless the technical bias is strong and both higher frames provide valid, agreeing BUY/SELL confirmation. Contradictions, missing volume, unavailable indicators, stale/forming candles, or inadequate data produce WAIT and explicit rejection reasons.
- Current read paths: connected local MT5 history (M1/M5/M15/H1, with MT5 tick volume); otherwise the existing public Deriv candles plus public tick history. For Deriv, quote observations are counted into each candle as a clearly-labelled tick-volume proxy (quote activity, not traded volume). The proxy is accepted only when the tick history covers all of the latest 21 closed bars and each has observations; otherwise the module stays WAIT and reports the missing coverage.
- Entry and invalidation are analytical references only. No order is opened, no sizing is proposed, and no broker is contacted by the analysis, backtest, or paper-log functions.
- Next-candle percentages are an indicator-confluence heuristic, explicitly not statistically calibrated and never a guarantee or probability of profit. They are withheld when validation rejects the input.
- Backtest is a historical walk-forward next-close comparison with timestamp-filtered higher-timeframe data; results are descriptive, with no simulated capital or orders. The local paper log records a hypothetical setup and checks its next closed candle; it uses no funds and sends no orders. Audit/paper entries are browser-local and bounded to the most recent 100 records.

## Tests

Focused unit and walk-forward checks: `node --import ./scripts/test-network-guard.mjs --test server/tests/proscalper.test.mjs`. The MT5 M15 history extension is covered in `tests/test_mt5_bridge_readonly.py`.
