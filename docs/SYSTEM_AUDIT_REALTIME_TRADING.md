# System audit: dashboards, DEMO/REAL trading, real-time scanning and signal accuracy

Date: 2026-12-25. Audited commit: `7361919` (main after PR #178). This document only reports; it changes no code.

The owner asked for four things:

1. Analyse the whole system on every dashboard, mostly the DEMO and REAL account paths.
2. Enable DEMO and REAL for real-time trading. The owner chose **automatic trading on REAL as well**, and also
   asked how manual trading works.
3. Make market scanning automatic and real time. The owner chose **every 5 minutes, with live prices**.
4. Make signals "99% accurate". The owner chose **measure the real accuracy and add a strict high-confidence
   filter**.

The owner also chose to have this audit first, then one PR per fix.

All statements below come from the code at `7361919`, with file and line references. Nothing in this sandbox can
reach MT5, Exness or Windows, so **no order path has been verified on a real broker terminal**. They have been
tested with a simulated MT5 module only.

---

## 1. Short answers

| Request | What the code does today | What is missing |
| --- | --- | --- |
| Automatic trading on REAL | **Already built and switched on in policy.** `bridge/autotrade_policy.json` lists `"environments": ["demo", "real"]`. The panel offers DEMO or REAL. REAL needs the typed phrase `ENABLE REAL AUTO TRADING`; Sniper AUTO on REAL needs `ENABLE SNIPER REAL AUTO`. Details in §3. | Not yet proven on your real terminal. Your limits need confirming (§3.3). The app still shows "ANALYSIS ONLY" banners that contradict this PC path (§5, D1). |
| Manual trading on DEMO and REAL | **Already built** (`bridge/manual_execution_policy.json`, `local-manual-v2`): market and pending orders, SL/TP changes, partial and full close. PC-local app only, one confirmation per action. Steps in §4. | Not yet proven on your real terminal. |
| Real-time automatic scanning | Several scanners already run: live price stream, Sniper signals every 30 s, automation on every finished 5-minute candle. **The Market Intelligence scanner runs every 15 minutes** (§6). | Change Market Intelligence to every 5 minutes, re-reading a timeframe only when a new candle of it has closed, and push updates to open pages (PR 2). |
| 99% accurate signals | **No indicator set can guarantee 99%**, and none of the app's code measures live hit rates yet. The research module (`server/lib/intel/research.js`) and the Sniper backtest (`server/lib/sniperintelligence/backtest.js`) can measure the past. | Measure the real hit rate per market and signal type out of sample. Show it next to every signal. Add a strict filter so only signals whose measured precision is above your chosen level are shown, and optionally traded (PR 3). |

---

## 2. Dashboards (26 views in `index.html`)

* **"Orders"** means the page can send a broker request. Every such request goes through the PC bridge and is
  refused on the website and the hosted server.
* **"Read"** means it shows broker or market data only.

| View | Title | Data | Orders | Notes |
| --- | --- | --- | --- | --- |
| overview | Market Command Centre | scanner, account status | Read | |
| markets | Market Scanner (technical signal, all markets) | `/api/signals/scan`, Deriv/Yahoo | Read | the scanner uses the #147 gates (option 1 kept) |
| signals | Signal Analyzer | `server/lib/analyzer.js` | Read | |
| intelligence | AI / Market Intelligence | `/api/intel/*` | Read | read-only workspace (PR #172) on the engine from PRs #166/#167 |
| sniper | Sniper alerts | Sniper signal worker (30 s) | Read | the legacy `sniper_*` execution commands answer `RELEASE_EXECUTION_UNAVAILABLE` (§3.1) |
| automation | Sniper Entry | Sniper settings, autotrader | **Orders (PC)** through the autotrader with origin `sniper` | |
| trade | Manual Trading Centre | MT5 quotes/candles | **Orders (PC)**: manual v2 (§4) and the automatic trading panel (§3) | |
| positions / pending / history / portfolio / accounts | MT5 book, deals, account | bridge reads | Read here; management actions are on the Manual Trading page | |
| risk | Risk & Exposure | bridge, owner limits | Read; limit changes need a typed phrase | |
| gold | Gold / US Dollar | Deriv + MT5 | Read | |
| proscalper | Pro Scalper | Deriv | Read | not gated by the #147 gates (§5, D4) |
| watch | Watchlist | quotes | Read | not gated by the #147 gates (§5, D4) |
| backtest | Strategy Backtesting Lab | replay | Read | |
| state | Market State | Deriv | Read | |
| analytics | Performance Analytics | local records | Read | |
| records | Analysis History | local history | Read | |
| news | News | calendar sources | Read | |
| tv | Charting Centre | TradingView iframe | Read | the iframe loading proves nothing about its data |
| health / security / settings / learn | system pages | | Read | |

---

## 3. Automatic trading on DEMO and REAL (`bridge/autotrader.py`)

### 3.1 How it is switched on and what protects it

`autotrader.py` `enable()`, l.524–585, refuses unless **all** of the following hold:

* **Policy and location:**
  * the mode is in `autotrade_policy.json` `environments` (now `demo` and `real`);
  * the request comes from the **PC-local app** (`http://127.0.0.1:8788/app`).
* **Your confirmation:**
  * an explicit confirmation and a risk acknowledgement;
  * the exact typed phrase: `ENABLE DEMO AUTO TRADING`, `ENABLE REAL AUTO TRADING`, or
    `ENABLE SNIPER REAL AUTO`.
* **Bridge state:**
  * no emergency STOP latched;
  * not in authentication-test mode;
  * no previous order with an unknown outcome;
  * the automation journal is intact.
* **Account checks:**
  * the account's round-trip trading cost has been set;
  * the slippage reserve is valid;
  * the MT5 account passes the account gate (the mode MT5 reports must equal the chosen mode, plus identity,
    currency, terminal and permissions);
  * MT5 API trading permission is verified.

The automated path runs outside the release guard. `_release_guard` (`mt5_bridge.py` l.3075) wraps only
`_MUTATING_COMMANDS` (l.3033), and `autotrade_*` is not in that list. So the `ANALYSIS_ONLY` release policy does
not block it; the account gate admits automation through its own `automation=True` branch (l.1148–1158). This
matches the owner authorisations of 16 Dec (automation) and 18 Dec (Sniper AUTO on REAL), recorded in
`docs/EXNESS_MT5_AUTOMATION.md`.

### 3.2 What it does once ON

* **Signal and timing:**
  * The signal is the same as the TECHNICAL SIGNAL card: M1/M5/H1 closed candles, 2-of-3 confirmation, through
    the #147 gates. The M15 gate context comes from `POST /api/autotrade/signal`.
  * It acts on each finished 5-minute candle and uses each reading at most once.
  * Readings made before switch-on are never traded.
* **Every order:**
  * a market order with broker SL and TP;
  * size rounded **down** to the broker step;
  * skipped if below the broker minimum;
  * planned loss = stop + spread + slippage reserve + fee.
* **Exits:**
  * broker SL/TP;
  * close on the opposite signal;
  * stop moved to entry at TP1.
* **What switches it OFF:** an emergency STOP, the OFF button, or a bridge restart. Open positions keep their
  broker SL/TP.

### 3.3 Limits you must confirm before using REAL

| Limit | Default | Owner range (`bridge/ownerlimits.py`) | Where set |
| --- | --- | --- | --- |
| Risk per trade | 0.25% of equity | 0.1–5% (raising needs a typed phrase) | Risk / Sniper Entry pages |
| Daily loss stop | 1% | 1–80% | same |
| Lots per order | 0.10 maximum | fixed | code |
| Open positions | 1 | Sniper: 1–10 with the phrase `SET POSITIONS n`; the combined worst case stays inside the daily stop | Sniper Entry |
| Reward:risk | net ≥ 2.0 | fixed | `entry_policy.json` |
| Spread | ≤ 20% of the stop distance | fixed | same |
| Kill switch | emergency STOP button, persisted to `bridge/emergency_stop.json`; a restart does not clear it | — | every execution page |

**Expect few trades.** With the #147 gates kept as they are (option 1), most markets read WAIT, so automation
will rarely enter. That is the cost of accuracy over frequency, not a fault.

### 3.4 Not verified

There is no evidence in the repository of an automatic order on a real Exness terminal. Before using REAL, run
it on DEMO first, as in the checklist in §7.

---

## 4. Manual trading on DEMO and REAL: how to do it

Source: `docs/LOCAL_MANUAL_EXECUTION.md` and `bridge/manual_execution_policy.json`.

1. On the PC, start the app with the usual start shortcut. Open `http://127.0.0.1:8788/app`. MT5 must be running
   and signed in to the Exness account you want (DEMO or REAL).
2. Open **Manual Trading** (`view-trade`). Check that the connected account mode shown is the one you expect.
3. Choose the market from the watchlist and set the side.
4. Choose the order type: market, buy/sell limit or buy/sell stop. Then set the entry, the stop-loss (or
   *SL from 1.5 × ATR*), and the lots or a risk preset of 0.25–1%. Pick a target from the 2R/3R/4R ladder.
5. Click review. The bridge returns a fresh preview, valid for 30 seconds, showing:
   * the cost reserve, margin, the daily-loss check, net reward:risk ≥ 2, and the spread check;
   * whether you already have an open position.
6. Click **Confirm**. REAL also needs the extra tick-box.
7. The log shows `BROKER_CONFIRMED` only after the position actually appears in MT5, otherwise `UNVERIFIED`
   after 60 seconds.
8. Manage the position from the book: tighten SL/TP (a stop can only move toward profit), partial close, close,
   or cancel a pending order. Each action has its own preview and confirmation.

Hard limits: 0.10 lots per order, 1% risk, and no new orders after a 3% realised loss in one day. The bridge
enforces them; the browser cannot change them.

---

## 5. Defects and conflicts found

| # | Finding | Effect | Proposed fix |
| --- | --- | --- | --- |
| D1 | The app-wide release policy says `ANALYSIS_ONLY` / `realExecution: false`, and banners say so, while the PC autotrader and manual paths can trade DEMO and REAL. | Confusing: the screen says "no execution" while real orders are possible on the PC. | Show one execution status from the bridge on every page: *Manual: on (PC)* / *Automatic: OFF, or ON on DEMO/REAL* / *Website: read-only*. Display only; the policy files are not changed. |
| D2 | The Market Intelligence scanner re-reads all 8 timeframes of every market each scan, every 15 minutes. | At 5 minutes this would exceed the Deriv budget (120 requests/min) with a large registry. | Re-read a timeframe only when a new candle of it has closed since the last read, so 1D/4H/2H are read a few times a day. |
| D3 | No live hit-rate measurement exists for the signals that are shown or traded. | Nobody can tell how accurate a signal type really is. | PR 3 (§6.2). |
| D4 | Watchlist, Pro Scalper and Market Intelligence readings do not pass through the #147 gates (Signal Analyzer, Scanner and automation do). | A BUY/SELL there is not the same as a tradeable signal. | Label them "analysis reading, not a trade signal", or route them through the gates (owner choice). |
| D5 | Flaky test `tests/platform/deriv-history.test.mjs` "bars are validated by the same rule as the Cloudflare Worker": its extra candle is stamped with the current second and duplicates a minute-aligned candle at second :00 (about 1 run in 60). | CI fails occasionally (PR #168). | Give the extra candle a time that cannot clash. One test line. |
| D6 | The autotrader and the manual path have been verified only against a simulated MT5. | Unknown behaviour on a real terminal. | The DEMO-then-REAL checklist in §7. |

---

## 6. Plan (one PR each, in this order)

### 6.1 PR 2: real-time scanning every 5 minutes

* **Interval:** `INTEL_SCANNER_MINUTES` default changes from 15 to **5** on the PC. The hosted copy stays off.
* **Fewer requests (D2):** each timeframe is fetched only when a new candle of it has closed. 1M and 5M are
  fetched every scan; 15M every third; 1H every twelfth; and so on. Analyses are recomputed from cached closed
  candles.
* **Live updates:** an SSE stream `/api/intel/stream` pushes each finished analysis to open pages, so they
  update without a refresh. Live prices keep coming from the existing price stream.
* **Unchanged:** the Sniper signal worker (30 s) and the automation (each 5-minute close).
* **Tests:** the request budget per scan, no duplicate scans, a stale feed flagged, and stream delivery.

### 6.2 PR 3: measured accuracy and a strict high-confidence filter

* **Record outcomes:** every directional signal (Scanner, Signal Analyzer, Market Intelligence, automation
  readings) gets a recorded outcome after a fixed horizon, using later closed candles only: reached target,
  reached stop, or neither. Outcomes are stored per market, timeframe, signal type and confidence band.
* **Show the numbers:** precision (share of BUY/SELL signals that reached target before stop), sample size and a
  95% confidence interval, next to each signal: "*EUR/USD 1H BUY: 61% of 212 past signals (55–67%)*". With too
  few samples it says "*not enough history*".
* **Strict filter:** you choose a minimum measured precision (for example 70%) and a minimum sample size.
  * Signals below the bar are shown as WAIT with the reason `BELOW_MEASURED_PRECISION`.
  * Optionally the autotrader skips them too. That can only tighten entries, never loosen them.
* **Past data:** the walk-forward research (`intel/research.js`, chronological split, no look-ahead) seeds the
  numbers before live history builds up. Live results are always shown separately from backtests.
* **No promise:** a signal at 70% measured precision still loses about 3 times in 10. No filter reaches a
  guaranteed 99%; the app will show the real figure instead.

### 6.3 PR 4: one execution status everywhere (D1)

* **Status:** a bridge-reported status bar on every page: manual on/off, automation OFF or ON (DEMO or REAL),
  your current limits, and the STOP state.
* **REAL warning:** a red banner while automation is ON on REAL, with the OFF and STOP buttons.
* **Scope:** display only.

### 6.4 Small fixes

* D5: the flaky test fixture.
* D4: labelling, as the owner chooses.

---

## 7. Before switching automation ON on REAL: checklist

1. Update the PC app. Check that `/build.json` shows the merged commit.
2. In MT5, sign in to the **DEMO** account. In the app, set the trading cost for that account and check the risk
   limits (Risk page).
3. Switch automation ON for DEMO with the phrase `ENABLE DEMO AUTO TRADING`. Leave it running for at least a few
   days. Then compare every journal entry (Manual Trading → automatic trading → Journal) with MT5's history:
   same tickets, SL/TP attached, sizes within the limits.
4. Press **STOP** once and check that automation goes OFF and the STOP stays latched after a restart. Then do
   the owner recovery.
5. Only then sign in to **REAL**:
   * set that account's trading cost;
   * choose the risk per trade and the daily loss stop, starting at the defaults (0.25% / 1%);
   * switch ON with `ENABLE REAL AUTO TRADING`.
6. Watch the first REAL trades live. Pressing OFF or STOP, or restarting the bridge, stops new entries
   immediately; open positions keep their broker SL/TP.
