# Sniper Entry — desk (DEMO + REAL) and market execution (technical report)

Owner request: 17 Dec 2026 (MASTER PROMPT, Sniper Entry rebuild). This file covers what was built,
how it is wired, what was tested and what still needs a live Exness DEMO run.

> **Risk limits are owner-set since 18 Dec 2026** (risk per trade 0.1–5%, daily loss 1–80%, 0.10-lot cap fixed): see [OWNER_RISK_LIMITS.md](OWNER_RISK_LIMITS.md). Figures of 0.25% / 1% (automation) and 1% / 3% (manual) below are the defaults while not set.

## 1. Summary

The Sniper Entry page (`#view-automation`) now opens with the **Sniper DEMO desk**
(`src/sniperdesk/`). It is a universal, multi-market screen for:

- broker discovery,
- the house BUY/SELL/WAIT decision,
- DEMO execution, either AUTO or MANUAL.

It adds **no new signal engine and no new order path**. Every part reuses a service that
already exists and is already tested:

| Need | Existing service reused |
|---|---|
| Account, balance, equity, free margin, server, DEMO/REAL | the verified MT5 account snapshot (`refreshMt5Snapshot`, `accountFrom`) |
| Instrument specs, permissions, quotes, spread | bridge `quotes` (`handle_quote`). It returns volume min/max/step, contract size, tick size/value, stop and freeze levels, trade mode, filling mode, digits and point |
| Broker symbol list and search | bridge `symbols` / `search`. Symbols resolve through `resolve_symbol`: exact names first, then a unique decorated match; ambiguous names fail closed |
| Signal | **house decision S1**, `gold-card-technical-mtf-v1`: `runDeterministicAnalysis` + `localDecision` on closed Exness M1/M5/H1 candles. This is the reading the Exness automation trades |
| Evidence (D1/H4/H1/M15/M5/M1) | the shared timeframe analysis (`sharedAnalysis`, `buildAnalysis` + `analyzeTimeframe`), or the broker's own candles for symbols outside the catalogue |
| AUTO execution | `bridge/autotrader.py`, the validated automation pipeline (#120), started with `origin: 'sniper'`. DEMO, and REAL after its own typed phrase (18 Dec) |
| MANUAL DEMO execution | the app's single execution store (`src/manual/store.ts`): bridge preview, then explicit confirm, then book verification |

The old analysis dashboard stays below the desk, unchanged. It was not removed before the
replacement was verified on a live broker.

## 2. Safety model

- **REAL on this desk: manual orders only, each with its own confirmation** (owner decision, 18 Dec 2026; this replaces the 17 Dec "REAL read-only" rule).
  - The account mode is shown in the top bar (`DEMO` / `REAL · REAL MONEY` / `UNVERIFIED`), in the *Manual DEMO / Manual REAL* and *Auto DEMO / Auto REAL* buttons, and in the *Review DEMO / REAL order* label.
  - With a REAL account, *Review* runs the same local checks and the same no-send broker preview as DEMO. The order is sent only after the operator ticks **"I confirm this REAL order with real money"** and presses **Confirm REAL order**. The signal and the account mode are re-checked immediately before submit; if the account is no longer the REAL account the order was reviewed on, nothing is sent.
  - The REAL order goes through the single execution store (`stageSignal(plan, 'real')`) and the bridge's local manual policy (`bridge/manual_execution_policy.json`: per-order confirmation, PC-local app only, caps unchanged). No global blocker was opened.
  - **Automatic Sniper execution on REAL (owner authorisation, 18 Dec 2026, later the same day)** — same safeguards as REAL automation:
    - switched ON only in the PC-local app, after a real-money dialog and the typed phrase **`ENABLE SNIPER REAL AUTO`** (policy `confirmPhrases.sniper_real`; the generic `ENABLE REAL AUTO TRADING` phrase does not start Sniper REAL);
    - 0.25% risk per trade, 1% daily loss stop (the Sniper controls can only tighten them), one position account-wide, broker SL/TP on every order;
    - the STOP button / bridge emergency STOP latches it OFF; a bridge restart always leaves it OFF;
    - the desk shows a red *Sniper AUTO is ON for the REAL account — real money* banner while it runs, with the OFF switch.
  - Nothing switches DEMO to REAL. `stageSignal` refuses a mode that differs from the verified account (`ACCOUNT_MODE_MISMATCH`; `stageDemoSignal` still answers `REAL_ACCOUNT_READ_ONLY` on a REAL login). A DEMO request on a REAL login is refused by the account gate (`ACCOUNT_REJECTED`).
- **Never from WAIT or incomplete analysis.** `buildSignal` returns WAIT in each of these cases:
  - the house engine says WAIT or reports an error;
  - the reading comes from another engine;
  - entry, stop or target is missing, or a level is on the wrong side;
  - the reading is older than 6 min;
  - D1 and H4 trends both oppose the direction (M1 never overrides the higher timeframes);
  - no D1/H4 analysis is available.
- **H3** is shown as *NOT SERVED*. The feeds serve no real 3-hour candles, and H3 is never synthesised.
- **Opening the screen sends nothing.** Manual orders need **Review** (a bridge no-send preview), then **Confirm**.
- **Revalidation:**
  - **Review** refreshes the account, re-runs the house engine and re-reads the broker quote.
  - **Confirm** re-runs the house engine again. If the direction changed, the preview is closed and nothing is sent.
- **Free margin, not balance.** The broker preview's `order_calc_margin` must fit inside `margin_free`, or the preview is closed.
- **No upsizing.**
  - Volume = risk ÷ loss per lot, floored to the broker step and capped at the broker maximum.
  - A volume below the broker minimum is refused, never rounded up.
  - Spare free margin never changes the size.
- **No simulated confirmations.** The status vocabulary follows broker evidence:
  - `ORDER ACCEPTED` means MT5 returned retcode 10009.
  - `POSITION OPENED` is shown only after the position is found in the MT5 book. That is `POSITION_VERIFIED` in the automation journal, or the execution store's book check.
  - An unknown outcome is `EXECUTION FAILED`. It is never retried, and the bridge blocks new orders until it is reconciled.
- **Risk:**
  - Sniper DEMO uses the canonical 0.25% per trade and 1% daily loss.
  - The DEMO controls can only **tighten** those limits. The bridge rejects anything looser: `SETTINGS_RISK_ABOVE_POLICY`, `SETTINGS_DAILY_LOSS_ABOVE_POLICY`.
  - One position account-wide.

### Status vocabulary

`SCANNING`, `ANALYZING`, `SIGNAL DETECTED`, `WAITING FOR CONFIRMATION`, `VALIDATING ACCOUNT`,
`VALIDATING MARGIN`, `READY FOR DEMO EXECUTION`, `ORDER SUBMITTED`, `ORDER ACCEPTED`,
`ORDER REJECTED`, `POSITION OPENED`, `EXECUTION FAILED`.

The desk adds three states: `BLOCKED` (a pre-order check failed, with the exact code), `NO SIGNAL` and `IDLE`.

## 3. Discovery

**AUTO:**
1. Read the broker symbol list (count shown).
2. Resolve every app market on this account, with permissions (`trade_mode`), quote freshness and spread.
3. Run the house engine and D1/H4 evidence on each tradable, ticking market (two at a time).
4. Rank by tradable → live quote → directional fresh signal by confidence → spread/stop ratio.
5. Select the top signal.

Markets the account does not offer are listed as such. They are never assumed.

- *Enable auto discovery* repeats the scan every 5 min while the page is open.
- Auto DEMO execution scans in the bridge on every closed 5-minute candle.

**SPECIFIC:**
1. Search the broker's own symbol list. Prefixes and suffixes are supported: `XAUUSDm`, `XAUUSD.r`, `#US30`, `US30Cash`, `mEURUSD`.
2. Pick a symbol.
3. The desk shows the broker symbol, availability, bid/ask, spread, quote state, analysis status, signal status, the timeframe focus and the full broker specification.

Symbols outside the app catalogue are analysed from the broker's own candles. The order ticket covers the catalogue markets only, and the desk says so.

MT5 does not expose session hours through the Python API. Open/closed is inferred from tick age: no tick for 5 min means the market is treated as closed. The desk states this.

## 4. Execution

**MANUAL DEMO:**
1. Select a market.
2. Analyse it.
3. Run the local pre-order checks. Each one is listed with its exact reason:
   - local app;
   - account and DEMO;
   - emergency stop;
   - signal and freshness;
   - complete analysis;
   - instrument permission;
   - quote and market open;
   - spread;
   - SL/TP against the broker stop distance;
   - volume;
   - free margin;
   - position limit.
4. **Review DEMO order**:
   - the desk calls `stageDemoSignal` on the shared execution store, which puts the signal on the ticket at 0.25% risk;
   - the bridge returns a `order_preview` with the broker margin;
   - the desk checks that margin against free margin.
5. **Confirm DEMO order**: the desk revalidates, then the same `confirm()` path as every manual order sends it.
6. The actual broker response is shown. Executed and rejected orders appear in the execution log.

**AUTO (DEMO / REAL):**
- *Enable automatic DEMO execution* requires the PC-local app, a verified DEMO account and the typed phrase the bridge reports. It sends `autotrade_enable` with `origin: 'sniper'`.
- *Enable automatic REAL execution* requires the PC-local app, a verified REAL account, the real-money dialog and the typed phrase `ENABLE SNIPER REAL AUTO`. It sends `autotrade_enable` with `environment: 'real', origin: 'sniper'`.
- Controls go through the bridge command `autotrade_settings`. It needs the local app, applies to DEMO automation and to Sniper automation on REAL, is stored as a hash-chained `SETTINGS` journal event and survives a restart:
  - pause / resume scanning;
  - stop new entries;
  - max risk per position (≤ 0.25%);
  - max daily DEMO loss (≤ 1%);
  - max spread (points);
  - max trades per UTC day;
  - sessions (asia 00–08, london 07–16, newyork 12–21 UTC);
  - instruments;
  - **target profit per trade** (`take_profit`: `TP2` — the reading's TP2, or TP1 when it has none — or `TP1`): the broker take-profit placed on each order;
  - **after the target is hit** (`next_market`: `any` / `same` / `other`): once a trade has closed at its TP (or SL), the desk rescans on the next closed 5-minute candle and enters again on any market, only the same market, or only a different market. The last traded market is recovered from the journal after a restart.
- Fixed by policy: one position account-wide; MARKET orders with broker SL/TP.
- The pipeline (unchanged from #120):
  1. Fresh S1 reading on the closed candle.
  2. Candidate id = sha256(account binding, symbol, signal, candle), used once only.
  3. `trade_mode` FULL.
  4. Tick age.
  5. Late-entry drift.
  6. Stop distance.
  7. `order_calc_profit` sizing.
  8. Cost-aware plan.
  9. `order_calc_margin` ≤ free margin × fraction.
  10. `request_problem`.
  11. Exposure re-check under `_ORDER_LOCK`.
  12. Journal `ORDER_SENDING`.
  13. `order_send`.
  14. retcode → `ORDER_FILLED` (position verified in the book), `ORDER_REJECTED`, or `ORDER_UNKNOWN` (never retried; reconciled from MT5 after a restart).

**Existing REAL automation (#120): kept (owner decision, 17 Dec 2026).** REAL automation stays
available exactly as authorised on 16 Dec. It is never on by default; it starts only when the owner
switches it ON from the PC-local app with the typed phrase `ENABLE REAL AUTO TRADING`, on a REAL
login. It uses the same policy limits (0.25% per trade, 1% daily loss, one position, broker SL/TP),
the STOP latch, and it is always OFF after a restart. The Sniper desk does not control it, cannot
start it with the generic phrase, and says so when it is ON. Since 18 Dec the desk may send manual
REAL orders, each with its own confirmation, and run its own Sniper REAL automation with its own
phrase (section 2).

## 5. Phase 3D — one labelled house decision

- `src/command/engines.ts` is the engine registry.
  - Exactly one engine has `role: 'house'`: S1, `gold-card-technical-mtf-v1`.
  - Every other engine has `role: 'method'`: Strategy Builder / Strength Matrix, Market State, Pro Scalper, Paper, Intel, Sniper Alerts runtime, Chart Desk SMC, Supervisor.
- **Overview → Top Opportunities** carries the house label. Each opportunity card is tagged
  `House decision · S1`, and an *Engines* note lists the house decision and the method-specific views.
- The Sniper desk labels every signal with the engine id. Only S1 can lead to an order.
- Remaining for 3D: method-specific labels on each S2 page (Pro Scalper, Market State, Strategy Builder, Intel, Chart Desk).

## 6. Tests

All tests run against fake MT5 / fake bridge replies. No broker is contacted.

- **Python, `tests/test_sniper_demo.py` (20 tests):** the 17 requested cases plus control validation, tighter-risk sizing and REAL isolation of the controls.
- **Node, `tests/platform/sniper-desk.test.mjs` (19 tests):** engine (E1–E8), desk UI (D1–D8, D3b cancel) and the execution store hand-off (M1–M2).

Fake-broker replies observed in `tests/test_sniper_demo.py` (as printed by the test run):

| # | Case | Fake broker reply → result |
|---|---|---|
| 1 | DEMO connectivity | enable `origin=sniper` → `ON demo`, effective risk 0.25% / daily 1.0% |
| 2 | Multiple instruments | auto discovery over the catalogue (Node D2); the bridge universe comes from the app instruments |
| 3 | Specific scan | broker search `XAU` → `XAUEUR`, `XAUUSDm`; analysis of `XAUUSDm` (Node D7) |
| 4 | Auto discovery | ranked rows; unavailable markets listed (Node D2) |
| 5 | BUY | `order_send` BUY 1.66 lots SL 98.5 TP 104 → retcode **10009** |
| 6 | SELL | `order_send` SELL 1.66 lots SL 101.5 TP 96 → retcode **10009** |
| 7 | WAIT | no `order_send`; journal `SCAN` only |
| 8 | Insufficient margin | `order_calc_margin` 99999 vs free margin → `SKIPPED MARGIN`; desk: `MARGIN_INSUFFICIENT — 9500.00 required · 9000.00 free` |
| 9 | Invalid lot | `volume_min` 50 → `SKIPPED RISK_BELOW_BROKER_MIN_VOLUME` (never rounded up) |
| 10 | Excessive spread | 10 points vs limit 5 → `SKIPPED SPREAD_ABOVE_LIMIT` |
| 11 | Closed market | `trade_mode` 3 (close only) → scan `skipped_markets {US30: NOT_FULLY_TRADABLE}`; desk: no tick for 1 h → market treated as closed |
| 12 | Stale quote | tick 1 h old → `SKIPPED STALE_QUOTE` |
| 13 | Broker rejection | retcode **10019** "No money" → `ORDER_REJECTED`, sent once, never retried |
| 14 | Duplicate prevention | same reading / open position → 1 send; unique candidate ids |
| 15 | DEMO/REAL isolation + Sniper REAL | REAL + `origin=sniper` with the generic REAL phrase or a typo → `CONFIRM_PHRASE_REQUIRED`; non-local → `LOCAL_APP_REQUIRED`; DEMO request on REAL login → `ACCOUNT_REJECTED`; `ENABLE SNIPER REAL AUTO` → ON, 0.25% / 1%, `AURUM-AT-REAL-` order with SL/TP, one position, STOP and restart leave it OFF |
| 16 | Position sync | unknown outcome → after restart, reconciled to position #88 from the MT5 book |
| 17 | Restart recovery | after restart: automation OFF, Sniper controls restored from the journal |

## 7. Live DEMO verification (pending — owner action)

There is no MT5 terminal in the build sandbox. The workflow is **not** declared complete until it
has been run on the connected Exness DEMO account. Steps:

1. Update the PC app and bridge from this release. Open `http://127.0.0.1:8788/app`.
2. Connect the Exness **DEMO** account (Settings → Connections). Confirm the desk top bar shows `DEMO`, the server, balance, equity and free margin.
3. **Auto discovery:**
   1. Run the discovery scan.
   2. Check the broker symbol count and the per-market trade mode / quote / spread.
   3. Check that unavailable markets are listed as unavailable.
4. **Specific market:** search `XAUUSD`, `NAS100` and `GER40`. Check the suffixed broker names and the broker specification table.
5. **Manual DEMO:**
   1. Wait for a house BUY/SELL.
   2. Press **Review DEMO order** and check the preview: lots, SL/TP, broker margin vs free margin.
   3. Press **Confirm DEMO order**.
   4. Check the status goes `ORDER SUBMITTED` → `ORDER ACCEPTED` → `POSITION OPENED`, and that the position appears in MT5 with the same SL/TP.
6. **Auto DEMO:**
   1. Switch to *Auto DEMO* and enable it (typed phrase).
   2. Optionally set a tighter risk, sessions or a max spread.
   3. Watch the bridge journal rows: `SCAN`, `SKIPPED` reasons, `ORDER SENDING`, and `ORDER ACCEPTED` / `POSITION OPENED` with the broker retcode.
7. **Rejections:** set *Max spread* to 1 point and check `SPREAD_ABOVE_LIMIT`. Try a symbol outside the session or close-only, and check the reason.
8. Switch to a REAL login and check that the desk shows `REAL · REAL MONEY`, that *Review REAL order* leads to a REAL preview whose *Confirm REAL order* stays disabled until the REAL confirmation box is ticked, and that *Auto REAL* asks for the real-money dialog and `ENABLE SNIPER REAL AUTO`. Cancel instead of confirming unless you intend to trade real money.
9. **Market execution button:** open it from Chart / Signals / Market Scanner. Check BUY / SELL / WAIT, the auto-filled SL / TP for each side, the risk-sized lots, the warning when you pick the side against the signal, and that lots above 0.10 or above 1% risk are refused. Cancel instead of confirming on REAL unless you intend to trade.
10. **Session:** stay signed in for more than 15 minutes in the PC app and check the account stays VERIFIED; then log out / disconnect and check it is revoked.

## 8. Owner decisions

- **REAL automation (#120): DECIDED 17 Dec 2026 — keep as is.** The owner chose to keep the
  existing REAL automation (manual ON with the typed phrase, 0.25% / 1%, one position, STOP,
  OFF after restart). The Sniper desk does not control REAL automation.
- **Sniper desk REAL: DECIDED 18 Dec 2026 — manual REAL orders allowed**, each with its own explicit
  confirmation, exactly like the manual DEMO flow.
- **Sniper AUTO on REAL: DECIDED 18 Dec 2026 (later) — allowed with the REAL automation safeguards**:
  manual ON in the PC-local app with `ENABLE SNIPER REAL AUTO`, 0.25% risk, 1% daily stop, one
  position, broker SL/TP, STOP latch, OFF after restart.
- **Target profit: DECIDED 18 Dec 2026 — per trade.** Each trade closes at its TP; the desk then
  rescans and enters again on the same or a different market per the `next_market` setting. No daily
  profit target.
- **Market execution button in every analysis view: DECIDED 18 Dec 2026.** Lots prefilled from risk
  sizing (0.25%), editable up to 0.10 lots and 1% risk at the stop; Buy and Sell both allowed with a
  warning against the signal or on WAIT; SL / TP always auto-filled from the analysis and editable.
  Pro Scalper, Calculator Lab and Backtesting stay simulation-only (no button).
- **PC-local session: DECIDED 18 Dec 2026** — connected until logout, disconnect or PC shutdown (no
  fixed 15-minute end).
- **"Broker: Disconnected" fix (owner report, 20 Dec 2026).** These no longer end the PC-local session:
  - a background tab, or the MT5 window in front, for minutes;
  - one slow or dropped account read;
  - a short MT5 terminal reconnect to Exness.

  While a read is stale or failed, the top bar shows `Broker: Exness DEMO · re-verifying…` and orders
  stay blocked until a fresh read confirms the same account. No password is needed.

  These still end the session:
  - a different account, server, currency or mode;
  - 15 minutes without a confirmed read;
  - a bridge restart or a dropped socket (for example, the PC sleeping);
  - logout.

  The pill then reads `Disconnected — sign in again` or `Disconnected — not signed in`. Tests:
  `tests/platform/broker-session-resilience.test.mjs` and `test_exness_account_modes.py`.
- **Several positions at once (owner request, 21 Dec 2026).** Sniper AUTO (DEMO and Sniper REAL) has a
  control, *Max open positions (markets at once)*, from 1 to 10. The default is 1, which is the original
  rule. Raising it needs the typed phrase `SET POSITIONS <n>`; lowering it does not.
  With more than 1:
  - at most one position per market;
  - every open position counts toward the limit, manual ones too;
  - a pending order still blocks new entries;
  - each finished 5-minute candle fills the free slots with the best fresh signals.

  Each new entry is sized so that today's loss, plus the loss to every open stop, plus the new trade's
  planned loss, stays inside the daily loss stop. If every stop is hit together, the day still ends within
  the stop. An open position without a stop blocks new entries.

  The generic REAL automation and manual protected entries keep one position. Tests:
  `test_sniper_demo.py` 20–24 and `sniper-desk.test.mjs` D13.
- **Drop-down lists closing by themselves (owner report, 21 Dec 2026).** The desk redraws every few seconds.
  It now waits while a drop-down or a controls field is open, and redraws once that field closes.
  Test: `sniper-desk.test.mjs` D12.
- **Slow signals on Monday mornings (owner report, 21 Dec 2026).** After the weekend, the newest finished
  D1/H4 candles are Friday's. The age-only rule marked them STALE: H4 until the first Monday candle closed,
  and D1 all day. The higher-timeframe gate then turned every house BUY/SELL into WAIT. A timeframe is now
  STALE only when the feed itself has stopped, meaning no current (forming) candle. This is the same rule as
  the multi-timeframe model. Test: `signal-analyzer.test.mjs`.
- **Phase 3B.** The Chart Desk ATR seed choice is still pending.

## 9. Correction of 21 Dec 2026: selected-timeframe engine, multi-market scanner, several DEMO orders

**Root causes fixed**
- D1/H4 were mandatory. `engine.ts` turned any signal into WAIT ("analysis incomplete") when neither D1 nor H4 loaded. The selected timeframe now drives the analysis. Missing timing or context timeframes are listed as limitations and lower the model score; they do not block. Only missing, stale or too-short data on the selected timeframe gives `essentialMissing`.
- The modal showed the house reading, not its own analysis, and many N/A fields. `src/execpanel/panel.ts` now runs `decide()` (`src/sniperdesk/decision.ts`) on the selected timeframe plan. Every preview field states its value or exactly what is missing.
- The market drop-down closed:
  - A press inside the dialog that was released over the backdrop closed the modal. The backdrop now closes only when the press also started on it.
  - Background repaints rewrote the open `<select>`. A focused select is no longer repainted; it is refreshed on focusout.
- One trade only: the bridge capped every manual DEMO order at one open position. `bridge/mt5_bridge.py` now allows up to `demo_max_open_positions` (the owner's Sniper `max_positions`, 1–10). It still enforces one position per market, a stop-loss on every position, and combined risk within the daily stop. REAL stays at 1.

**Timeframe plan (`TF_PLAN`)**

| Selected | Supporting timeframes |
|---|---|
| M1 | M5 confirmation, M15 context |
| M5 | M15 confirmation, H1 context |
| M15 | M5 timing, H1 and H4 context |
| M30 | M5 timing, H1 and H4 context |
| H1 | M15 timing, H4 and D1 context |
| H4 | H1 timing, D1 context |
| D1 | H4 timing |

H3 is shown but disabled, because no provider serves real 3-hour candles and none are synthesised.

**Four models plus a central score (no double counting)**
- The four models:
  - EMA20/50/200 + RSI14
  - MACD + RSI (crossover, histogram, divergence)
  - ADX14 ±DI + Stochastic 14/3
  - Bollinger 20/2 (bands, bandwidth, breakout) + RSI
- Weights:
  - Trend and momentum: EMA 22, MACD 18, ADX 18, BB 12, RSI 10.
  - Structure 20 (BOS/CHoCH), with a liquidity sweep or rejection adding ±5.
  - When EMA and MACD agree, the weaker of the two counts half.
- Direction needs |score| ≥ 40 and an entry confirmation: structure agrees, or ADX ≥ 25 with no structure against.
- The result is WAIT on:
  - consolidation
  - a material conflict (indicators against structure)
  - too few candles
  - stale data
  - no reliable stop
  - R:R below the minimum (default 1:2, configurable 1–5)
- Confidence is a 0–100 **model score**, never a probability.

**Scanner (`src/sniperdesk/scanner.ts`, Sniper Entry page, sections A–H)**
- Markets: select one, several or all; save watchlists; scan on a selected timeframe; start, pause, resume and stop.
- Up to 3 markets are analysed in parallel, with a 25 s timeout per timeframe.
- Results table: instrument, direction, timeframe, model score, status, plus the analysis details.
- Order basket:
  - Pick several validated signals and review them one at a time.
  - Each order gets a fresh re-analysis, its own broker preview and its own explicit confirmation (DEMO only).
  - Idempotency keys are used. Rejected or cancelled orders never count as active.
  - Limits: max concurrent (capped by the bridge), per instrument, per session, max selected, aggregate risk, exposure.
- Risk settings are bounded and persisted in `localStorage` (`sniperScan.v1`):
  - starting capital
  - risk per position
  - daily loss % and weekly loss % (realised + open + costs; warns at 80 %, blocks at 100 %)
  - max concurrent positions
  - exposure
- Performance (`sniperScan.perf.v1`):
  - A signal is resolved only from later candles: target first = correct, stop first = incorrect, otherwise unresolved after 48 candles.
  - Accuracy is computed from resolved signals only.
  - Shows MAE/MFE and the R:R achieved, by instrument, timeframe and model.

**Tests:** `tests/platform/sniper-timeframe-scanner.test.mjs` (owner tests 1–12) and `tests/test_manual_demo_multi_positions.py`.

**Rollback:** revert the merge commit. The new scanner keys in `localStorage` are ignored by older builds. The bridge returns to one manual DEMO position at a time.

## 10. Workspace redesign (23 Nov 2026): one page, six tabs

The owner asked to redesign the whole Sniper Entry page as a tabbed workspace in the SHELRICKTECH palette.

**Layout**
- Header: brand, system status, an account pill (DEMO / REAL ACCOUNT / NO ACCOUNT), the clock, EMERGENCY STOP ALL and the profile menu.
- Status strip with six cells: account, open positions vs. the concurrent cap, daily loss vs. the limit (realised + open), scanner state, signal counts, DEMO orders. Values come from the scanner's `summary()`; unknown values say what is missing.
- Tabs:

| Tab | Contents |
|---|---|
| Overview | Controls, strength matrix, market analysis, signal analysis |
| Scanner | Scanner sections A–E |
| Orders & risk | Scanner sections F–H |
| Sniper desk | The desk |
| Performance | Scanner section P and the signals history |
| System | Account and system health |

**How it works**
- `src/sniperdesk/shell.ts` only toggles `hidden` on static panels and sets `data-se-tab`. CSS then shows the scanner's own sections for each tab.
- No module is re-mounted or redrawn, so open drop-downs, typed fields, running scans and pending reviews survive tab switches.
- The last tab is remembered (`sniperShell.tab`).
- Keyboard: arrow keys, Home and End.
- A section jump to a card on another tab opens that tab first.
- If the shell fails to start, every section stays visible.
- Workspace CSS uses plain selector lists, never `:is()`, `:where()` or `:has()`. Other pages' jsdom checks compute styles through this sheet.

**Tests:** `tests/platform/sniper-workspace.test.mjs`.
