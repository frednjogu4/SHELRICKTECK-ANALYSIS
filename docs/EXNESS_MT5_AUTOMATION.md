# Exness MT5 automatic trading (DEMO and REAL)

Owner-authorised on 16 Dec 2026. This is the **only** automated order path in the app.
Pro Scalper, Calculator Lab, paper automation, AI, charts and the legacy Sniper stay
analysis-only, and `bridge/release_policy.json` (ANALYSIS_ONLY) still governs them.

| Piece | File |
| --- | --- |
| Engine (signal intake, sizing, entries, exits, journal) | `bridge/autotrader.py` |
| Code-owned limits | `bridge/autotrade_policy.json` (`exness-autotrade-v1`) |
| Bridge wiring (`autotrade_status/log/enable/disable`, STOP, account gate) | `bridge/mt5_bridge.py` |
| Signal service (same engine as the TECHNICAL SIGNAL card) | `server/app.js` `POST /api/autotrade/signal`, `GET /api/autotrade/universe` |
| Panel (PC-local app, Manual Trading Centre view) | `src/autotradepanel.js`, `src/bridge.js` `autotradeCommand` |
| Journal (never committed or bundled) | `bridge/autotrade_journal.jsonl` |

> **Risk limits are owner-set since 18 Dec 2026** (risk per trade 0.1–5%, daily loss 1–80%, 0.10-lot cap fixed): see [OWNER_RISK_LIMITS.md](OWNER_RISK_LIMITS.md). Figures of 0.25% / 1% (automation) and 1% / 3% (manual) below are the defaults while not set.

## What it does

* **Signal**: the gold-card TECHNICAL SIGNAL: M1 / M5 / H1 with a 2-of-3 confirmation. The
  bridge reads the connected terminal's own candles. The local AURUM server then runs
  `closedCandleSets` -> `runDeterministicAnalysis` -> `localDecision`, which is the code behind
  the card. Only finished candles count. A reading belongs to one 5-minute close and is used
  at most once. Readings made before switch-on are never traded.
* **Markets**: every app market (`server/lib/symbols.js`) that the account resolves to exactly
  one visible MT5 symbol with `SYMBOL_TRADE_MODE_FULL` and a fresh quote. If several BUY/SELL
  readings arrive on the same close, the highest confidence wins. Confidence is an evidence
  measure, not a probability of profit.
* **Entry**: a market order at the executable side.
  * SL = the reading's stop. TP = TP2 (TP1 when there is no TP2).
  * A late entry is skipped: more than 0.25 R from the reading's entry
    (`entry_policy.json maxEntryDriftR`).
  * Also skipped: a spread over 20% of the stop distance, stops inside the broker stop level
    plus spread, or net reward/risk after costs below 2.0 (`entry_policy.json`).
* **Size**: planned loss = loss at the stop + spread + slippage reserve
  (`AURUM_MT5_QUALITY_SLIPPAGE_POINTS`) + round-trip fee (`AURUM_MT5_ROUND_TRIP_FEE_PER_LOT`).
  * The planned loss is capped at **0.25% of verified equity**. It is also capped at the room left
    under the daily limit.
  * Owner decision, 17 Dec 2026: the automation uses the canonical protected-entry limits
    (`entry_policy.json`: 0.25% per trade, 1% daily loss) instead of the earlier 2% / 5%.
    `load_policy` refuses any `autotrade_policy.json` looser than `entry_policy.json`.
  * With 0.25%, small accounts skip more readings: if the broker's minimum lot already risks
    more than 0.25% of equity at the reading's stop, the reading is skipped (never rounded up).
  * Lots are rounded **down** to the broker step. Below the broker minimum the reading is
    skipped; size is never rounded up.
  * Margin is capped at 80% of free margin.
* **Exposure**: **one position or pending order account-wide**. A manual position or pending
  order also blocks new automatic entries.
* **Daily limit**: the day starts at 00:00 UTC.
  * Day loss = realised broker P/L today (profit + commission + swap + fee) + floating P/L of
    open positions.
  * Limit = 1% of the day's starting balance.
  * Once the limit is reached, there are no new entries for the rest of the UTC day
    (`HALTED_DAILY`). An open position keeps its broker SL/TP and is still managed.
* **Exits**:
  * broker-side SL and TP;
  * a market close when a later reading for that market turns to the opposite direction;
  * the stop moves to the fill price once TP1 is reached (at most 3 attempts).

## Controls

* **ON**:
  * Only from the PC-local app (`http://127.0.0.1:8788/app`), with an authenticated Exness
    session.
  * Needs an explicit choice of DEMO or REAL. It must match the mode MT5 reports.
  * Type the phrase (`ENABLE DEMO AUTO TRADING` / `ENABLE REAL AUTO TRADING`), tick the risk
    acknowledgement and accept the confirm dialog.
  * The bridge then checks again:
    * no STOP latch;
    * no uncertain earlier outcome;
    * the journal is writable and verifiable;
    * the fee is configured;
    * USD account, `trade_allowed`, connected terminal and terminal `trade_allowed`;
    * MT5 `tradeapi_disabled == False` and account `trade_expert == True`;
    * no other process holds the journal lock.
* **OFF**: always reachable, even without a session. It takes effect at once; an in-flight scan
  checks it again before its single send.
* **STOP**: the existing bridge emergency STOP (`emergency_stop.json`) also switches automation
  OFF, and keeps it OFF until the independent owner recovery.
* **Restart**: a bridge restart always starts OFF.
* **Automatic OFF**: when the account identity or mode changes. **Paused** (`BLOCKED`) while
  the account, exposure, daily P/L or an earlier order outcome cannot be verified.

Automation keeps running while the browser page is closed. Use OFF or STOP to end it.

### Sniper Entry DEMO controls (17 Dec 2026)

* The Sniper DEMO desk starts this same pipeline with `origin: 'sniper'`. The bridge refuses that
  origin on a REAL account (`SNIPER_DEMO_ONLY`).
* `autotrade_settings` (PC-local app only, DEMO only) can only **tighten** DEMO automation:
  * pause / resume scanning;
  * stop new entries;
  * risk per position ≤ policy (0.25%);
  * daily loss ≤ policy (1%);
  * max spread in points;
  * max trades per UTC day;
  * sessions (asia / london / newyork, UTC);
  * an instrument allow-list.
* Settings are hash-chained `SETTINGS` journal events, restored after a restart. A journalled
  value above today's policy falls back to the defaults.
* They never apply to REAL automation.
* See `docs/SNIPER_DEMO_DESK.md`.

### REAL automation — owner decision (17 Dec 2026)

* The owner chose to **keep** REAL automation as built in #120.
* It is never on by default. It is switched ON manually from the PC-local app with
  `ENABLE REAL AUTO TRADING`, on a REAL login.
* Same limits: 0.25% per trade, 1% daily loss, one position, broker SL/TP.
* STOP latch; always OFF after a restart.
* The Sniper desk cannot start it and remains REAL-read-only.

## Fail closed

* No order when a candle, reading, quote, cost, margin, exposure, daily P/L or account fact
  cannot be verified.
* An unknown order outcome is never retried:
  * the bridge-wide `_MT5_ORDER_UNCERTAIN` flag is set, so all app orders stop until a bridge
    restart;
  * after the restart, automation stays paused until MT5 positions or deals prove the outcome
    (a matching magic and comment).
* A journal write failure switches automation OFF. A journal that does not verify keeps it OFF.

## Journal

`bridge/autotrade_journal.jsonl` is append-only and fsync'd. Rows use schema
`aurum-autotrade-journal-v1`, a sequence number and a SHA-256 hash chain.

* **Events**:
  * ENABLED, DISABLED, AUTO_DISABLED, STOPPED, BLOCKED, RESUMED;
  * SCAN (one row per 5-minute close with every market's reading), SKIPPED (the reason code);
  * ORDER_SENDING (written **before** the send, with the full plan), ORDER_FILLED,
    ORDER_REJECTED, ORDER_UNKNOWN, RECONCILED;
  * BREAK_EVEN_MOVED / FAILED;
  * FLIP_CLOSE_SENDING / CLOSED / REJECTED / UNKNOWN;
  * CLOSED (net P/L from broker deals, or `UNVERIFIED`);
  * DAILY_LIMIT_HALT.
* **Protection**:
  * it is never edited or repaired;
  * the updater preserves it, and the release packages never include it;
  * if it reaches 50 MB, automation refuses to start. Archive it after review.

## Setup on the PC

1. Install the update and start everything with `START_ALL_LOCAL.bat`. Both the bridge and the
   local server must run, because the server computes the readings.
2. Set your account's real round-trip commission per lot once in the app (Sniper Entry → Execution →
   Trading cost, type `SET FEE <value>`; see `OWNER_TRADING_COST.md`), or start with
   `START_PROTECTED_LOCAL.bat`, which sets `AURUM_MT5_ROUND_TRIP_FEE_PER_LOT`.
   Use `0` only if the account is verified commission-free. Without it, automation refuses to
   start.
3. In MT5, enable **Algo Trading**.
4. Open `http://127.0.0.1:8788/app`, connect the Exness account, go to Manual Trading Centre,
   then **Show Exness MT5 automatic trading**.
5. Start on **DEMO**. Watch the journal over many sessions before you consider REAL.

## Tests

* `tests/test_autotrader.py`: policy caps, sizing, plan costs, ON/OFF/STOP, entries,
  one-position, daily halt and room, unverifiable evidence, unknown outcome and
  reconciliation, break-even, flip close, broker exits, identity change, journal chain and
  tampering, and the registry.
* `server/tests/autotrade-signal.test.mjs`: same engine as the card, stale candles, the local
  bridge only, the universe.
* `tests/platform/autotrade-panel.test.mjs`: the panel.

All of these use mock MT5 objects and mock candles. They do not prove behaviour against a
live Exness terminal. Verify it on a DEMO account first.
