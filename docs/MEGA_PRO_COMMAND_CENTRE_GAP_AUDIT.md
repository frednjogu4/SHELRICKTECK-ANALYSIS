# MEGA PRO — Ultimate Sniper Command Centre: gap audit and phased plan

Date: 26 Dec 2026 · Base: `main` @ `d1ad05b` · Scope decided by the owner: **gap audit + phase 1 (trade setup
panel + backend risk gate)** in this PR, then one PR per later phase.

The prompt asks for 21 sections. This repository already holds most of the building blocks, spread across
several stacks. The work is to **integrate and consolidate**, not to build another dashboard. Each section
below is mapped to the modules that exist today and given a status:

| Status | Meaning |
|---|---|
| **DONE** | Exists, is wired into the PC-local app and is covered by tests. |
| **PARTIAL** | Exists, but is incomplete, duplicated, or not connected to the Sniper desk. |
| **MISSING** | Not in the repository. |
| **BLOCKED** | Needs something only the owner can supply (an account, a key, a deployment secret, a PC run) or an owner decision. The feature stays disabled and the blocker is named. |

## Owner decisions that override the prompt

- **REAL automation (`keep_real`, 26 Dec; first chosen as `auto_real` on 25 Dec).** The prompt says REAL
  must stay locked. On 26 Dec the owner chose to keep REAL automation available, under the existing gates:
  - the typed phrase `ENABLE REAL AUTO TRADING`, or `ENABLE SNIPER REAL AUTO` for the Sniper path;
  - the PC-local app only;
  - the risk and daily-loss caps, one position and broker SL/TP;
  - the emergency STOP latch;
  - automation is OFF after any bridge restart.

  Nothing in this PR switches REAL on, and nothing weakens these gates.
- **PC-only execution (`keep_pc`).** The hosted website and server stay read-only. Execution happens only
  through the PC-local bridge.
- **Merging.** Nothing is merged to `main` without the owner saying "merge". Nothing is deployed to
  production without approval.

## Section-by-section map

| # | Section | Status | What exists | Gap |
|---|---|---|---|---|
| 1 | Dashboard redesign | PARTIAL | The Sniper desk: `src/sniperdesk/{shell,desk,scanner,livecentre}.ts`, plus `src/sniperwatch/host.ts`. Dark theme with green/red/gold tokens; responsive grid. The v2 UI (`public/v2/*`) is a separate, simulation-only page. | One consolidated layout (status bar, signal, setup, positions, journal). The v2 page duplicates panels. |
| 2 | Auto backend scanner | PARTIAL | The bridge scanner thread (`bridge/autotrader.py` `tick` / `_scan_and_enter`, every 5-minute close). The durable Sniper signal worker (`server/lib/snipersignalworker.js`, `snipersignalstore.js`, `server/snipersignalruntime.js`, `snipersignalapi.js`). The bridge WebSocket with stale-quote checks (`MT5_MAX_TICK_AGE_SECONDS`). | PR 2 (5-minute scan with SSE push) is awaiting the owner's go-ahead. No shared rate-limit budget across providers. |
| 3 | MTF M1–D1, no repaint | PARTIAL | `src/sniperdesk/decision.ts` uses the selected timeframe with timing / confirmation / context roles. `closedCandleSets` uses closed candles only, so it does not repaint. The bridge serves real H2. | H3 is not served; it is shown honestly as unavailable and must never be synthesised. Previous-day and session levels are not in the desk signal. |
| 4 | Indicators | PARTIAL | EMA 20/50/200, SMA 50/200, RSI, MACD, Bollinger Bands, ATR (`server/lib/analyzer.js`). ADX, Stochastic and VWAP (`server/lib/indicators.ext.js`, `intel/indicatorsuite.js`). BOS/CHoCH and sweeps (`src/strategy/structure.ts`). FVG and order blocks (`server/lib/smc/engine.js`, `orbsmc/*`). Fibonacci (`analyzer.js` `fibRetracement`). Correlated models are discounted (decision.ts counts RSI once and discounts the EMA/MACD overlap). | EMA 9/100 are absent from the desk. FVG / order blocks / supply-demand / patterns are not part of the desk decision. Baseline test `proscalper-engine` (ATR reference) fails on `main` (not ours). |
| 5 | Signal engine | PARTIAL | The house decision S1 `gold-card-technical-mtf-v1` (also traded by automation). The Sniper engine `sniper-tf-models-v1` with a 0–100 score that is labelled as not a probability. Signal gates (`server/lib/signalgates.js`) prefer WAIT. | There are two engines (house vs. Sniper): automation trades S1, the desk shows Sniper. One authoritative engine is phase 5 (section 17). |
| 6 | Seven AI roles | PARTIAL | `server/lib/sniperintelligence/{agents,graph,models,contract,workflow,service}.js`. Output is schema-validated (`contract.js`), and `executionAuthorized` is always false from agents. | Not surfaced in the desk. Model keys are owner-supplied (BLOCKED without keys). |
| 7 | Workflow pipeline | PARTIAL | `sniperintelligence/workflow.js`, `public/v2/workflow.js`. Desk status vocabulary: SCANNING → … → POSITION OPENED. | One pipeline view fed by the bridge journal. |
| 8 | **Trade setup panel** | **DONE in this PR** | `src/sniperdesk/tradesetup.ts` + the desk "Trade setup" card, plus bridge-evaluated setups in the AUTO pane. | — |
| 9 | Broker adapters | PARTIAL / BLOCKED | Exness/MT5 through the PC bridge (`bridge/mt5_bridge.py`). Deriv: read-only market data (`/api/markets/deriv*`). | Deriv execution is not implemented (BLOCKED: needs an owner decision and a Deriv token). The Exness REST API needs a verified account plus key/secret, and has no sentiment endpoint. |
| 10 | Execution modes | PARTIAL | ANALYSIS_ONLY (blocks the legacy `sniper_*` commands). DEMO and REAL (manual: each order confirmed; auto: typed phrase). SIM: v2 simulation (`server/v2/execution.js`) and the paper service. | One mode selector with ANALYSIS ONLY as the visible default. SIM is in a separate stack. |
| 11 | Risk | **PARTIAL → phase 1 closes the main gap** | `bridge/autotrade_policy.json` + `autotrader.py`: 0.25% per trade including costs, 1% daily, one position (Sniper DEMO up to 10 with `SET POSITIONS n`), net R:R ≥ 2, spread ≤ 20% of stop, margin ≤ 80% of free margin, slippage 20 points. Owner limits (`bridge/ownerlimits.py`). | **Consecutive-loss limit was missing in the execution authority. Added in this PR (max 3).** News block for automation: Sniper path fail-closed (`trusted_news.py`); `server/lib/automation.js` is fail-open by an earlier owner decision. Open question to the owner: make it fail-closed. |
| 12 | Order protection | DONE | Hash-chained, fsync'd journal. `ORDER_SENDING` pre-send record. Candidate-id idempotency. Unknown outcomes never retried (`_MT5_ORDER_UNCERTAIN`). Reconciliation from MT5 positions/deals. Persistent STOP (`bridge/emergency_stop.json`). | — |
| 13 | Positions monitor | PARTIAL | Desk "Active positions (broker book)" table; break-even at TP1; opposite-signal close. | Live P/L stream and per-position risk-to-stop. |
| 14 | News and calendar | PARTIAL | `server/lib/news.js` (RSS, FF calendar), `trustednews.js` + `bridge/trusted_news.py` (signed packets, fail-closed for Sniper), `newsintelapi.js`. | Calendar provider key (BLOCKED: owner supplies FMP / Twelve Data key). |
| 15 | Performance dashboard | MISSING / PARTIAL | Journal rows have `net_usd` from MT5 deals (`net_status` BROKER_DEALS or UNVERIFIED). Market Intelligence track #166/#167. | A dashboard separated into SIM / DEMO / REAL from **reconciled records only**. Phase 3 measured hit rate with a Wilson CI (PR 3). |
| 16 | Notifications | MISSING | — | Deduplicated notifications (fills, halts, STOP, unknown outcome). |
| 17 | Architecture consolidation | PARTIAL | — | There are **three risk engines**: `bridge/autotrader.py` (the execution authority), `server/lib/sniperintelligence/risk.js` (agent proposals) and `server/v2/risk.js` (simulation only). The bridge must remain the only execution authority. The JS engines should read the same policy values (`autotrade_policy.json`) and be labelled as advisory. |
| 18 | Deployment / status | BLOCKED | Release zips, rollback manifest, `scripts/refresh_local_update_packages.py`. | Staging deploy fails: `CLOUDFLARE_ACCOUNT_ID` is not set (owner). Version-parity display. |
| 19 | Security | PARTIAL | Local API token, loopback-only autotrade routes, masked accounts, secrets server-side, #191 diagnostics hardening. | `bridge/auto_bridge.py` exposes no-confirmation order/close endpoints on 127.0.0.1:8787 and collides with the bridge port. Owner decision pending: move or remove it. |
| 20 | Tests | PARTIAL | Python ~530 tests, Node suite. | Baseline failures on `main`: the README contract test, the november30 rollback tests (×2) and proscalper-engine (×2). They are not ours and will be fixed only if the owner agrees. |
| 21 | Deliverables | In progress | This document, the PR, the tests. | A security audit document and a production-blockers list (phase 6). |

## Phase 1 — delivered in this PR

### Backend risk gate: consecutive losses (`bridge/autotrader.py`)

- **Policy.** New key `maxConsecutiveLosses: 3` in `bridge/autotrade_policy.json`, mirrored in
  `server/lib/autotrade_policy.json`.
  - `load_policy` accepts only an integer from 1 to 3 (`CANONICAL_MAX_CONSECUTIVE_LOSSES`). A lower value
    tightens the limit; a higher one is refused, so the limit can never be loosened.
  - If the key is absent, the canonical 3 applies.
- **Counting.** The gate counts per account binding, from the hash-chained journal (`_apply_streak`):
  - a `CLOSED` / `FLIP_CLOSED` with a net result below 0, proven by MT5 deals, adds 1;
  - a net result above 0 resets the count to 0;
  - a net result of exactly 0 changes nothing;
  - **an unproven close counts as a loss (fail closed)**: `net_status` UNVERIFIED, or an order that filled
    and closed before the bridge saw it (`RECONCILED FILLED_AND_CLOSED`). A figure that MT5 deals did not
    prove is never treated as a win.
- **Halt.** At the limit, `tick()` writes `LOSS_STREAK_HALT` (once per day) and sets state
  `HALTED_LOSS_STREAK`.
  - No new automatic entries are made until 00:00 UTC.
  - Open positions keep their broker SL/TP and are still managed.
  - `_enter` re-checks the gate immediately before sizing.
  - The halt is replayed from the journal after a restart.
  - The next UTC day starts a fresh count.
  - Risk per trade is unchanged; it is never raised to recover losses.
- **Scope.** The gate applies to every automation mode: generic DEMO, Sniper DEMO, REAL and Sniper REAL.
  Note that Sniper DEMO deliberately ignores the *daily* stop (an earlier owner decision), but it **does**
  obey this consecutive-loss gate, because the owner asked for it to be enforced on the backend. If the
  owner wants Sniper DEMO exempted, that is a one-line change.
- **Upgrade note.** Losses already in an existing journal count. A PC whose last three automatic trades
  lost (or were unproven) will be halted for the rest of the current UTC day after updating.

### Trade setup record (`bridge/autotrader.py`)

- **What is recorded.** Every candidate that `_enter` evaluates is recorded in memory (the last 12) and
  returned in `snapshot().automation.setups`. The fields are:
  - entry (market), SL, TP1, TP2, TP used;
  - gross and net R:R, and the minimum;
  - spread in points and spread as a share of the stop (with its limit);
  - ATR (M5) from the signal service: `/api/autotrade/signal` now returns `atr_m5`;
  - costs, split into spread, slippage reserve and commission;
  - lots, maximum loss including costs, risk %, risk cap;
  - margin against free margin (with its limit);
  - expiry (`candle_close + 600 s`, which is exactly the acceptance window of `_scan_and_enter`);
  - reasons (votes, gate verdict, model score labelled "not a probability");
  - the outcome and a rejection `{code, reason}`.
- **Where the figures come from.** All of them come from MT5 `order_calc_profit` / `order_calc_margin`.
  A figure that was not reached stays `null`.
- **Status reply.** `snapshot().automation` also reports `loss_streak` and `limits.max_consecutive_losses`.

### Trade setup panel (`src/sniperdesk/tradesetup.ts`, `desk.ts`)

- **Selected-market card.** A pure model, `buildTradeSetup`, feeds a "Trade setup" card in the existing
  Sniper desk, placed between the signal grid and monitoring. It shows: entry, SL, TP1, TP2, R:R, spread,
  ATR, costs, size, max loss, margin, expiry, reasons and rejection reasons.
  - Inputs: the desk signal, the broker spec, the local pre-order checks, the saved trading cost and the
    broker preview margin.
  - Margin is shown only after the broker preview.
  - A setup is never "valid" while the commission is unknown.
- **AUTO pane.** The AUTO pane shows the consecutive-loss gate and the last three setups the bridge
  actually evaluated (`setupFromBackend`), with the bridge's own rejection.
- **Safety of the module.** It has no network, DOM, order or random calls (this is tested). It never sends
  anything.
- **Related display fixes.**
  - `HALTED_LOSS_STREAK` is shown as BLOCKED.
  - The journal timeline now prints the broker-proven `net_usd` of closes (previously it looked for a
    `profit` field the bridge never writes).
- **Finding surfaced by the panel.** The desk's manual sizing (`preOrderChecks`) sizes on the loss to the
  stop only, so the maximum loss *including costs* can be slightly above the risk cap. The panel marks
  that row red and lists it as a rejection reason. The bridge preview and submit re-check the plan
  independently. Desk sizing now includes costs (phase 2).

### Tests

- **`tests/test_autotrader.py`, 5 new tests:**
  - the policy can only tighten;
  - 3 losses halt until UTC midnight, the halt is replayed after a restart, and size is unchanged the next day;
  - a win resets the count, and an unproven close counts as a loss;
  - a real broker-side loss counts;
  - setup fields and rejections.
- **`tests/platform/trade-setup-panel.test.mjs`, 5 tests:**
  - fields and order;
  - N/A, never estimated;
  - rejection reasons;
  - bridge setups;
  - desk wiring and module purity.

## Phase 2 — risk consolidation (delivered; owner "yes to all", 26 Dec 2026)

- **One risk policy (`server/lib/riskpolicy.js`).** `RISK_POLICY` takes the tightest value from
  `bridge/entry_policy.json` and `bridge/autotrade_policy.json`: 0.25 % risk per trade, 1 % daily loss,
  1 position, 3 consecutive losses, net R:R ≥ 2, spread ≤ 20 % of the stop, margin ≤ 80 % of free margin,
  20 points of slippage. It uses JSON imports only, so the Worker can bundle it too.
  - `sniperintelligence/risk.js` clamps its config to the policy. Ceilings use min() and the R:R floor
    uses max(). Its stricter default of 2 consecutive losses is kept.
  - `server/v2/config.js` refuses a risk group looser than the policy (`PROTECTED_RISK`).
  - The bridge remains the only execution authority. The owner limits in the PC-local app (0.1–5 %,
    raising needs a typed phrase) are unchanged.
- **Cost-inclusive desk sizing (`src/sniperdesk/engine.ts`).** `preOrderChecks` now sizes on the loss to
  the stop **plus** spread and commission per lot, so the maximum loss including costs stays inside the
  risk cap. If the commission is unknown, the volume check says so. A size below the broker minimum is
  still refused and never rounded up. The phase 1 red flag on the trade setup panel stays as a safety net.
- **Fail-closed automation news check.**
  - Covers `server/lib/automation.js` and `server/app.js` (`/api/automation/execute`), plus the new
    `POST /api/autotrade/news`, which the bridge automation in `bridge/autotrader.py` uses.
  - Automation is blocked by a high-impact release for one of the market's currencies within 15 minutes
    either side.
  - It is also blocked when the calendar is missing, unreadable or older than 12 hours, or when a
    relevant event's time cannot be read.
  - The calendar is the server's own copy. A caller can report BLOCKED but can never clear the check.
  - The Sniper DEMO path (`_sniper_news`, signed attestation) was already fail-closed.
- **One read-only view.** Settings & Automation Centre → **Risk limits** lists every limit and where it
  is enforced. `GET /api/risk-policy` (PC app) returns the same view.
- **Tests:**
  - `tests/platform/one-risk-policy.test.mjs` (5 tests).
  - E5b in `sniper-desk.test.mjs`.
  - Fail-closed cases in `pc-automation-integration.test.mjs`.
  - The Risk-limits section in `paper-centres-ui.test.mjs`.
  - 2 news-gate tests in `tests/test_autotrader.py`.

## Later phases (one PR each, in this order)

1. ~~Phase 2: Risk consolidation~~ — delivered above.
2. **Phase 3: Scanner (PR 2).** A 5-minute backend scan with SSE push, stale detection and a shared
   provider rate budget.
3. **Phase 4: Performance.** Reconciled-only records, separated into SIM / DEMO / REAL, with a measured hit
   rate and a Wilson CI (PR 3). No accuracy claims without evidence.
4. **Phase 5: One signal engine.** Automation and desk use the same engine. Add EMA 9/100,
   previous-day / session levels, FVG / OB as scored evidence (correlation-discounted), and the AI roles
   surfaced read-only.
5. **Phase 6: Command-centre layout.**
   - Status bar with version parity and a REAL-auto banner (PR 4).
   - Positions monitor.
   - Deduplicated notifications.
   - Security audit document and production-blockers list.

## Production blockers (owner action needed)

| Blocker | Effect | Owner action |
|---|---|---|
| `CLOUDFLARE_ACCOUNT_ID` not set | Staging deploy fails | Add the repository secret. |
| No calendar / market-data key | News calendar and extra data stay disabled | Supply an FMP or Twelve Data key. |
| #185 PC procedure not run | IDENTITY_BOUND diagnosis is pending | Run `UPDATE_LOCAL_APP.bat` → `INSPECT_BRIDGES.bat` → LIVE Connect → Inspect bound identity, and paste the result. |
| `auto_bridge.py` on 8787 | Port collision; no-confirmation order endpoints | Decide: move or remove it. |
| Automation news check fail-open | Can trade through high-impact news when the calendar is unreadable | Decide: fail-closed (recommended). |
| #147 gate option 1 vs 2 | Conflicting records | Confirm which option. |
| Baseline failing tests on `main` | CI is red independent of this PR | Agree to a separate fix PR. |
| Deriv execution | Not implemented | Decide whether it is wanted, and supply a token. |
| AI model keys | The seven-role agents cannot run live | Supply keys (they stay server-side). |
