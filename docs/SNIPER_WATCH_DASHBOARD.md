# Sniper Watch dashboard (`http://127.0.0.1:8788/app#/watch`)

Renamed from "Sniper Entry dashboard" on 24 December 2026, so it is not mistaken for the Sniper Entry page. It has its own scoring and does not feed Sniper Entry. Nothing else changed.

PC app only. It sits above the Watchlist, which is unchanged. The dashboard file also opens on its own at `/watch.html` (DEMO only there).

## Files

| File | What it does |
|---|---|
| `bridge/watch.html` | The dashboard: one file, no frameworks |
| `server/ws_sniper.js` | Scans every market each 15 s and broadcasts on `/ws/sniper` |
| `server/execute.js` | `POST /api/execute`, trade limits, paper account, separate journals |
| `server/auto_updater.js` | Background timer for the existing verified updater |
| `server/lib/confluence.js`, `server/lib/scanfeed.js` | Score and market data |
| `bridge/sniperws.py` | Passes the socket from port 8788 to the local server |
| `src/sniperwatch/host.ts` | Connects the dashboard to the existing MT5 order review |
| `scripts/sniper-backtest.mjs` | Weekly backtest: `npm run sniper:backtest` |

## Score

Closed 5-minute candles. Maximum points: EMA 25, MACD 20, RSI 15, Bollinger 10, VWAP 10, S/R 10, ATR 5, volume 5. LONG from +70, SHORT from -70, otherwise WAIT. The score measures how many tools agree. It is not a chance of winning.

- Deriv publishes no volume, so VWAP and volume show `n/a` there and 85 is the highest possible score.
- On random prices without volume, about 1 reading in 28 still reaches 70 and about 1 in 110 reaches 80. With around 100 markets on screen, a few "hot setups" are therefore always chance. This is why the playbook asks for 80 and a higher-timeframe direction.
- Stock indices come from Yahoo and are delayed. They are scored and shown, but never become a signal.
- Oil and shares have no provider and are not scanned.

## DEMO and REAL

- **DEMO** is a paper account of 10,000 USD on this PC. It uses live prices and has no spread, slippage or swap. A trade closes at the stop, at TP2, or by hand.
- **REAL** never sends an order from the dashboard server. It opens the existing MT5 review: fresh bridge preview, tick-box, confirm. Every bridge limit still applies. The bridge needs at least 2 R after costs, so REAL orders use TP2 as the target. The lot size is limited by the risk per trade set in the bridge.
- Limits here, for each mode: 3 trades a day, 1 open position, stop after 2 losses. They cover this dashboard only, not trades placed elsewhere in the app or in MT5.
- Records: `server/data/sniper-exec/demo.jsonl`, `real.jsonl` and `signals.jsonl`. Updates never replace this folder.

## Automatic updates

Default: every 30 minutes, without any page open. An installation that already saved another schedule keeps it. The updater checks that the commit passed its tests, verifies SHA-256, backs up code and data, runs health checks and rolls back on failure. It does not replace files while the app is running: a verified update installs at the next start. The manual notice appears only when automatic updates are off or the last one failed.

## Daily workout

1. **Warm up.** Read the 4-hour and 1-hour trend. Write down the direction you accept today.
2. **Act only at 80% or more with at least 3 tools aligned,** in the warm-up direction.
3. **Risk 1% per trade, at most 3 trades a day.**
4. **After 2 losses, stop for the day.**
5. **Leave the stop and target alone** once the trade is on.
6. **Weekly:** compare expectancy per threshold in the journal with `npm run sniper:backtest`. Change a threshold only with at least 30 closed signals behind it.
7. **Try every change in DEMO first,** for at least 30 trades.
8. **Journal:** every signal is recorded automatically with its result, taken or skipped. Read the skipped ones too.

## Rollback

Revert the pull request. The journals stay in `server/data/sniper-exec/` and nothing else reads them. Set `AURUM_SNIPER_WATCH=false` to switch off the scan without a rollback.
