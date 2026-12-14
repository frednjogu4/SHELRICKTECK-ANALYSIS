# Local manual Exness execution (local-manual-v1)

**Status:** code-complete and tested with a fake MT5 module only. It has **not** been
verified against a real Exness terminal. A fake fill shows the bridge wiring and the
refusals work. It does not prove that real orders work.

## What the owner authorized (14 December 2026)

> "granted for any *manual* execution"

These choices were confirmed in the app:

| Item | Decision |
|---|---|
| Accounts | Exness DEMO and REAL |
| Actions | Open market orders with stop-loss and take-profit from the ticket, and close open positions |
| Not included | Pending orders, cancelling pending orders, changing SL/TP, one-click, Sniper or other automatic entries and closures |
| Where | Only the PC-local app at `http://127.0.0.1:8788/app`, talking to the local MT5 bridge. Cloudflare staging and Render stay read-only |
| Hard caps | At most 0.10 lots per order. At most 1% of equity at risk at the stop, including cost reserves. New orders stop after a 3% realized loss in one day |
| Confirmation | Every order needs a fresh bridge preview and an explicit confirmation. Every close is confirmed |

## How it is enforced

The bridge enforces all of this. The browser only hides controls and is not trusted.

- `bridge/manual_execution_policy.json` turns on the local manual path.
  - Any malformed or widened file fails closed.
  - Caps above 0.10 lots, 1% risk or 3% daily loss cannot be loaded.
  - Turning on pending orders, modifications, automation or one-click also fails closed.
- The bridge marks a request as coming from the local app only when both hold:
  - the peer is loopback (`127.0.0.1` or `::1`);
  - the `Origin` is `http://127.0.0.1:8788` or `http://localhost:8788`.

  The marker is an internal object that client JSON cannot produce. This applies to all
  three transports: WebSocket 8787, WebSocket 8788 and HTTP `POST /bridge`.
- `_release_guard` admits only `preview_order`, `order` and `close` on this path. For each request it:
  - requires the local-app marker, `confirmed: true`, and a preview id for orders;
  - refuses `direct`, `demo_daily_loss_override`, `net_target_usd` and Sniper intents;
  - checks that the client-selected REAL/DEMO mode equals the mode MT5 reports.
- The existing protected-entry checks still apply:
  - fresh quote;
  - required SL and TP;
  - known fees (`AURUM_MT5_ROUND_TRIP_FEE_PER_LOT`);
  - spread no more than 20% of the stop distance;
  - net reward:risk of at least 2.0;
  - margin no more than 80% of free margin;
  - **one open position or pending entry per account**;
  - a single `order_send` with no retry, and an uncertain-outcome latch.
- Everything else stays closed:
  - `RELEASE_POLICY` (both copies), with mode `ANALYSIS_ONLY`;
  - `ACCOUNT_MODE_ONLY`;
  - `AUTOMATION_REPAIR_LOCK`;
  - the `manual_*` coordinator;
  - `place_pending`, `cancel_pending`, `management_*`, `sniper_*`;
  - "close all" in the UI.

## Ticket SL/TP auto-fill

The order ticket fills Stop-loss, Take-profit 1 and Take-profit 2 automatically when a market is chosen or BUY/SELL is switched:

- **Confirmed setup matching the chosen side:** the analysis levels are used, as before. On Exness the note warns when TP1 is under 2R, because the bridge needs at least 2.0 net reward:risk.
- **No confirmed setup, an expired reading, or a reading for the other side:** a *risk template* for the side you chose (`src/levelstemplate.js`). The stop is 1.5 × the ATR the analysis used, TP1 is 2.5R and TP2 is 4R. They are measured from the fresh Exness quote (ask for BUY, bid for SELL), or from the live price if there is no fresh quote. The note says it is a template and not a signal.
- **No verifiable ATR** (feed error, market paused or closed): the fields are cleared and the note asks you to enter SL/TP yourself.
- **Levels you typed are never replaced.** Use the note's link to go back to auto-fill.
- **The ticket follows the chart.** When a newer reading for the chart's market arrives from any panel, the ticket updates. If its own request fails (busy or unreachable), it uses the fresh reading the chart already shows and tries again after 30 seconds.
- **BUY / SELL prices** show the fresh Exness ask and bid when the bridge has a quote; otherwise they show the live public price.

### Scan limit on the PC
The PC server allows 12 scan requests a minute per remote client. The PC app reaches it through the local bridge (a loopback peer) and gets its own allowance of 120 a minute (`LOCAL_SCAN_RATE_PER_MIN`), and requests already on their way are shared. Going over the old limit was what blanked the Markets table ("NO DATA · source: unavailable") and left the ticket empty. Remote peers, including Render, keep 12 a minute.

The template never picks a direction and never sends anything. The bridge preview still applies the lot, risk, daily-loss, spread and cost checks, and every order still needs your confirmation.

## Setup on the PC

1. Install the refreshed local update ZIP and restart the bridge.
2. Set `AURUM_MT5_ROUND_TRIP_FEE_PER_LOT` for your account. Use an explicit `0` only if
   the account is verified commission-free. Entries stay blocked while fees are unknown.
3. Open `http://127.0.0.1:8788/app` and connect with your Exness account.
4. **Test on DEMO first.** Place one 0.01-lot market order with SL and TP. Check it in
   MetaTrader 5, then close it from the app. Only then use REAL.

The broker's response is the only evidence that an order executed. An alert or a
confirmation click is not.
