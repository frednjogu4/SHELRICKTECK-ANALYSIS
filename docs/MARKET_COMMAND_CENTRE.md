# Market Command Centre: React terminal

The Command Centre (`#view-overview`) is now a React + TypeScript market terminal. It is titled **MARKET COMMAND CENTRE**, with the subtitle *Global Market Intelligence | AI Analysis | Real-Time Monitoring*. It replaces the old static overview cards and markets list.

The Command Centre is **analysis only**. It has no order, ticket or "Trade" button. It does not call any broker command endpoint, and it never changes the execution policy. The Exness verified-account panel and the platform-operations cards above it are unchanged.

## What it shows

| Area | Content | Source |
|---|---|---|
| Header | Nairobi clock (EAT, UTC+3), market-data status, AI engine status, broker status, last update, next-cycle countdown, dominant session, Refresh and Settings | Page price stream, `/api/health`, broker snapshot, session clocks |
| KPIs | Total instruments, active opportunities, bullish markets, bearish markets, high volatility, market-data status | Rows built from real readings only |
| Watchlist | 19 markets in 5 groups: Symbol, Price, Bid, Ask, Change %, Trend, RSI, Volatility, Signal and action. Search, asset, trend and volatility filters, sorting, favourites | Live ticks, engine reading, D1/H4/H1 analyses |
| Chart | Candles M1–D1 plus W1. EMA 20/50/200, Bollinger, S/R, trendline, entry/SL/TP, volume, RSI, MACD and ATR panes. Zoom and pan | Shared `buildAnalysis` chart data; W1 built from daily candles |
| AI Market Intelligence | Overall trend, strength score, volatility, dominant session, key observation, strongest bullish/bearish, key levels, breakouts, reversal risk, timeframe conflicts, upcoming events, trading opportunities, momentum, risk warning | Deterministic rules over the analyses (no language model writes these sentences) |
| Top Opportunities | Validated engine BUY/SELL setups only: price, entry zone, SL, TP1–TP3, confidence, R:R, age, expiry, justification, VIEW ANALYSIS | Engine reading plus the checks below |
| Market Sentiment | Forex, Gold, Silver, US indices, European indices, Crypto | Calculated technical sentiment (see below) |
| Multi-Timeframe Matrix | XAUUSD, EURUSD, GBPUSD, NAS100 across D1, H4, H1, M30, M15 and M5, with an alignment column | Analyzer trend versus engine vote |
| Risk Monitor | Risk class and the 7 scored factors, each with its rule | `riskAssessment` |
| Economic Calendar & News | Next 12 h / next 24 h / this week; All / Medium+ / High only. Time (EAT), event, currency/country, impact, previous, forecast, actual, related markets. Headlines below | `/api/news/calendar`, `/api/news/feed` |
| Session Monitor | Sydney, Tokyo, London, New York: status, EAT hours, local hours with UTC offset, countdown, session volatility, related markets | Each city's own clock (DST-aware) |
| System Health | Analysis & data, and broker execution, reported separately | Observed only (see below) |
| Portfolio | Broker balance, equity, open P&L, closed trades | The existing portfolio block, adopted unchanged |
| Quick Navigation | 11 links to the specialist workspaces | Views that exist in the app |

**Universe.** The watchlist is the 19 markets of the brief, mapped onto the app catalogue (`server/lib/symbols.js`):
- Forex: EURUSD, GBPUSD, USDJPY, GBPJPY, AUDUSD, USDCAD, USDCHF, NZDUSD
- Metals: XAUUSD, XAGUSD
- Indices: US30, NAS100, US500 (app symbol `SPX500`), GER40, UK100
- Commodities: USOIL, UKOIL
- Crypto: BTCUSD, ETHUSD

**USOIL and UKOIL** have no price or candle provider in this app. They stay listed with the reason *No price or candle provider*; no price or signal is invented for them.

**Index CFDs** have live intraday data only through Exness MT5 in the PC app. On the web they show the engine's daily reading and no intraday analyses.

**Bid and Ask** are shown only when the PC bridge supplies them. The public feed sends a single price, so these columns read "—" and the spread is reported as unavailable.

## Rules

All rules live in `src/command/model.ts` and are shown in the UI next to their result.

**Trend (watchlist and KPIs).** Uses the analyzer trend of D1, H4 and H1. Two agreeing timeframes set BULLISH or BEARISH; otherwise SIDEWAYS. With nothing read, the trend is UNKNOWN.

**Daily change.** Measured from the previous UTC daily close using H1 candles, not from page load. Without H1 candles there is no change figure.

**Volatility.** H1 ATR(14) against the median true range: ≥ 1.3× is HIGH, ≤ 0.7× is LOW, otherwise MODERATE.

**Market data LIVE.** The stream is connected and at least half of the public feeds ticked within 60 s.

**Top Opportunities.** A reading is listed only if all of these hold:
- the engine says BUY or SELL, and the market is not daily-only;
- the entry, stop and TP1 are present and on the correct sides;
- reward-to-risk to TP1 is at least 1;
- the reading is at most 15 minutes old;
- the reading's lease has not expired;
- no high-impact release is inside its stand-aside window.

The entry zone is the entry ± 10% of the stop distance. Every excluded reading is listed with its reason.

**Matrix cell.**
- BULLISH or BEARISH: the analyzer trend, unless the engine vote opposes it.
- CONFLICT (amber): the trend and the engine vote point opposite ways.
- NEUTRAL: consolidation.

**Sentiment.** This is calculated technical sentiment, not positioning, order-flow or COT data.
- Bullish / bearish / neutral: the share of the group's D1, H4 and H1 cells.
- Trend strength: mean |bias| / 5.
- H1 momentum: up when RSI > 55 and the MACD histogram > 0; down when RSI < 45 and the histogram < 0.

**Risk Monitor.** Points per factor:

| Factor | Rule |
|---|---|
| Event proximity | Inside a stand-aside window (30 min either side of a high-impact release) +3; within 3 h +1 |
| Volatility | HIGH on ≥ 50% of read markets +2; on ≥ 25% +1 |
| Unusual movement | Live price > 2× H1 ATR from the last H1 close, or last H1 range > 3× ATR: 1–2 markets +1; 3 or more +2 |
| Spread | Average spread > 25% of H1 ATR +1 (only where bid/ask exist) |
| Signal conflicts | D1 and H1 opposed on ≥ 40% of markets with both read +1 |
| Data quality | Current H1 analysis on < 50% of markets with a provider +2; < 80% +1 |
| Liquidity | FX weekend or no main session open +1 |

Bands: LOW 0–1, MODERATE 2–3, HIGH 4–5, EXTREME 6 or more. With fewer than 3 H1 analyses the class is **INSUFFICIENT DATA**. A calendar that did not load is reported as *proximity unknown*, never as "no releases".

**Briefing.** A side leads with at least 3 markets and at least 1.5× the other side. Volatility is High when ≥ 40% of read markets are HIGH, and Low when ≥ 50% are LOW.

**Sessions.** Hours follow each city's local clock through the browser's time-zone database, so daylight-saving changes move them automatically in EAT. Session volatility is the mean H1 range / ATR of the session's markets: ≥ 1.2 HIGH, ≤ 0.8 LOW. It needs at least 5 samples.

**Calendar.** The provider does not publish actual values in this feed, so Actual reads "—". News is linked to markets only through the currencies and assets a headline names (`headlineConcerns`). No price direction is inferred from headline wording.

## Chart

- Bars are closed candles only. The live price is a separate dashed line, labelled with its tick time.
- The price scale covers the candles (plus Bollinger when it is on). Level lines are drawn only when in range, and overlays outside the scale are clipped to the price pane.
- The trendline follows the analysis trend direction and joins the two latest swing lows (uptrend) or highs (downtrend).
- **W1** is not analysed by the engine. Weekly bars are built from finished daily candles (Monday 00:00 UTC weeks); the open week is not drawn.
- The ATR pane and W1 indicators use `src/command/indicators.ts`. Its formulas equal the engine's (`server/lib/indicators.js`), and a test checks that.

## System Health

Every status is observed by the page itself: a timed request, a socket state or a verified snapshot. Nothing is shown as connected unless it answered. Analysis and execution are reported separately.

| Component | Rule |
|---|---|
| WebSocket | OPERATIONAL with a tick within 30 s; an open socket without ticks is DEGRADED |
| Candles | DEGRADED when failures exceed successes, or no success in 10 min |
| Signal engine | DEGRADED when the last scan is more than 5 min old |
| AI analysis | OPERATIONAL with at least 3 H1 analyses |
| Backend API / Database / Sniper | Timed `/api/health` and `/api/sniper/signals/status`. A 503 or error is DOWN with the error shown. On the website the PC-only services are NOT AVAILABLE and are not probed |
| Sniper | DEGRADED when its cycle is more than 15 min old |
| Exness / MT5 | OPERATIONAL only when the broker snapshot says CONNECTED |
| Order execution | DISABLED while the release policy says execution is unavailable |

## Network use

- The Command Centre runs its own 60 s cycle. The engine scan keeps its own 90 s throttle.
- The first cycle starts 2 s after the view is shown, so passing through the page opens nothing. The cycle stops when the view is left.
- Timeframe analyses start only after the first engine scan has completed. D1, H4 and H1 are read for every market with a provider; M30, M15 and M5 only for the matrix markets. Index CFDs and the oil markets are never requested on the web.
- At most 2 analyses run at once. Each series is requested once and cached until the next candle of its timeframe closes (plus 20 s), for at most 15 minutes. A failed read is retried after 90 s.
- The calendar is read through the page's shared calendar loader (at most every 10 minutes).
- **Headlines are lazy.** They load only when the Headlines panel scrolls into view, or when *Load headlines* is pressed. Until then the panel says *Headlines not loaded yet*.

Settings (selected chart market and timeframe, indicators and filters; the search text is not kept) are stored in localStorage under `shelricktech-command-centre-v1` and validated on load. Favourites are the app's existing pinned markets.

## Files

**Frontend (new).** All in `src/command/`:
- `types.ts`, `universe.ts`, `sessions.ts`, `indicators.ts`, `model.ts`, `health.ts`, `store.ts`, `styles.ts`
- `CommandApp.tsx`, `mount.tsx`
- `components/{ui,Header,Kpis,Watchlist,Chart,Intelligence,Monitors}.tsx`

**Frontend (changed).**
- `src/main.js`: `ensureCommandCentre` mounts the terminal and supplies its deps (live quotes, engine readings, shared analyses, calendar, news, broker snapshot, probes). The old `renderCommandMarkets` list is removed.
- `index.html`: `#commandCentreRoot`. The best-pick, provider and portfolio blocks sit in `#commandLegacy` and are adopted into the terminal while it is mounted.
- `tsconfig.json`: includes `src/command`.

**Backend.** No backend, API, auth, database, broker or environment changes.

**Tests.**
- New: `tests/platform/command-centre-terminal.test.mjs` (universe, indicator parity, weekly bars, sessions across DST, rules, health, the mounted terminal and its network discipline).
- Updated for the React overview: `tests/platform/command-centre.test.mjs` and `tests/smoke.mjs`.
- `docs/verification/rollback-november30/source-manifest.json` re-pinned for `src/main.js` and `index.html`.

## Deployment

1. Install and type-check: `npm ci && npm run typecheck`
2. Build: `npm run build` (commit `dist/` and the refreshed `bridge/` page).
3. Test: `npm test`
4. **PC app.** Install the refreshed `FREDRICK_AURUM_LOCAL_UPDATE.zip`, then open http://127.0.0.1:8788/app → Command Centre.
5. **Render.** Unchanged (`npm ci && npm run build`).

## Repair pass (2026-12-25)

Full evidence: `docs/MARKET_COMMAND_CENTRE_REPAIR_AUDIT.md`. Summary:

- The integrity panel heading is now **SYSTEM INTEGRITY & ACCESS CONTROLS** (was
  "MARKET EXECUTION"); Database health is reported on the panel itself, with its own
  last-successful-check time, from the same timed `/api/sniper/signals/status` probe
  the System Health page uses.
- The watchlist carries an explicit per-market **Data** status — LIVE, STALE,
  UNAVAILABLE, UNSUPPORTED, PROVIDER_ERROR or LOADING — derived only from observed
  facts (provider presence on this surface, core timeframe analyses, live tick).
  Hover shows the source, tick age and last H1 close behind it.
- **H2** is a selectable chart timeframe (7200 s) alongside M1–D1 and W1, wherever
  the provider serves it; the selected chart timeframe is queued ahead of background
  analyses each cycle.
- Top Opportunities now also reject readings timestamped in the future.
- Chart Desk ATR uses the canonical Wilder seed (first value at index 14); both
  indicator implementations are parity-tested against `server/lib/indicators.js`.
- The legacy additive renderer (`src/commandcentre.js`) is no longer invoked by the
  app; the React centre is the single Market Command Centre renderer.
