# Trading & Portfolio — centralized portfolio management centre

Request: 17 Dec 2026 "complete redesign — Trading & Portfolio". Branch `arena/a3c9e72d-shelrickteck-analysis`, base `4c1742e` (PR #121).

## What was built

One portfolio management centre under **Trading & Portfolio**. It has seven pages, shares one data layer and adds no new trading engine.

| # | Page (sidebar label) | View / deep link | Host |
|---|---|---|---|
| 1 | Portfolio Overview | `#/portfolio` | `div.pf-host[data-portfolio-page="overview"]` |
| 2 | Open Positions | `#/positions` | `…="positions"` |
| 3 | Orders | `#/pending` | `…="orders"` |
| 4 | Trade History | `#/history` | `…="history"` |
| 5 | Risk & Exposure | `#/risk` (new) | `…="risk"` |
| 6 | Performance Analytics | `#/analytics` (new) | `…="analytics"` |
| 7 | Account Management | `#/accounts` (new) | `…="accounts"` |
| – | Manual Trading (kept) | `#/trade` | the existing Manual Trading Centre |

Every page starts with the same context bar. It shows the DEMO/REAL badge, the broker, the masked account, the server, the currency, the sync state and one **Refresh from broker** button. All pages share the same cards, tables, empty/loading/error states and palette (`src/portfolio/styles.ts`, scoped to `.pf`; breakpoints at 1100 px and 640 px).

The earlier panels for Portfolio, Positions, Pending and History are **kept**, not deleted. Each one sits in a collapsed "Classic …" section (`details.pf-legacy`), so their functions remain available. These include the dynamic monetary-target close, the unified table, the journal and the account switcher. The old MT5 workstation toggle is also unchanged.

## Single sources (requirement I)

| Concern | The one owner | Notes |
|---|---|---|
| Account service | `PortfolioStore` scope ← `getActiveBrokerIdentity()` + `state.broker.account` | keyed by `authKey` (broker : binding key : environment) |
| Balance / equity source | the MT5 `account` reply, through `refreshMt5Snapshot` | never computed locally |
| Floating P/L | `engine.floatingOf` | open positions only; net = broker `net_profit` only when the bridge verifies the costs (`costs_verified`), otherwise N/A |
| Realized P/L | `engine.buildTrades` / `realizedSince` | Σ net of the **exit** deals per position (profit + commission + swap + fee); floating P/L is never included |
| Position repository | `PortfolioStore.positions` | `dedupeBy(ticket)` |
| Order repository | `PortfolioStore.pending` → `ordersOnly` | pending types 2–5 only; any ticket that is also an open position is excluded |
| History repository | `PortfolioStore.dealList` + `ended` (orders_history) | 90 days, at most 300 deals, `truncated` is flagged |
| Risk engine | `engine.riskReport` | money at the stop from the current price with the broker's tick size/value; unknown → N/A plus an alert, never estimated |
| Analytics engine | `engine.analyticsOf` | from closed trades only |
| Broker sync | `refreshMt5Snapshot` in `main.js` | the book has **no sync loop of its own** (`syncBroker: () => refreshMt5Snapshot(false)`) and is fed by `ingestPortfolioBook` |
| Execution | one shared `ManualStore` (`createManualStore`) | used by both the Manual Trading Centre and the portfolio pages |

The UI modules never import the bridge. All transport comes in through the injected deps in `main.js`, and a source test checks this.

## Data flow

```
refreshMt5Snapshot (existing 15 s loop, auth-guarded bridge)
  ├─ bridgeAccount / bridgePositions → state.broker.*      (existing panels, unchanged)
  └─ ingestPortfolioBook(epoch, positions) ─┐
       bridgePendingOrders (separate guarded read) ─→ PortfolioStore.ingest / ingestPending
PortfolioStore.loadHistory (60 s, on demand)  → bridgeDealsHistory(90) + bridgeOrdersHistory(90)
PortfolioStore.getSnapshot() → 7 React pages (useSyncExternalStore)
Management buttons [data-mtc-exec] → shared ManualStore: preview (no send) → explicit confirm ≤30 s → bridge → re-sync → verify in book
```

## Bridge changes (read-only, `bridge/mt5_bridge.py`)

- New `orders_history` handler. It is identity-locked (`_NEED_AUTH` / `_account_session_guard`), takes 1–90 days, returns the last 300 orders of types 2–5 (limit/stop only), and includes `journal_account_key` and `truncated`. It reads and never sends.
- `pending_orders` rows add `state` and `volume_initial`. The reply adds `journal_account_key`.
- The `account` reply adds `margin_so_call` / `margin_so_so` / `margin_so_mode`, which the margin-call and stop-out alerts use.
- `deals_history` keeps reason code 0 as `"0"` (CLIENT) instead of dropping it.
- No new send path. All existing blockers stay closed: `REAL_EXECUTION_DISABLED`, ANALYSIS_ONLY, `ACCOUNT_MODE_ONLY`, `MT5_MANUAL_ORDER_EXECUTION_ENABLED = False`, `_demo_auto_scope = False`. The local manual v2 caps are unchanged (0.10 lots, 1 % risk, 3 % daily, 1 position).

## Isolation (K3)

- A change of `authKey` (account, environment or broker) clears positions, orders, deals, trades, filters and caches before anything new is shown.
- Every list reply must carry the bound account's `journal_account_key`. A foreign or missing key rejects the whole list, and the page says so.
- A late reply that started under the previous account is discarded, by epoch and key.
- The binding key is never rendered. The account number shows only as `••••1234` (`maskAccount`).
- Deriv, hosted (Cloudflare) and disconnected sessions show why figures are N/A and have no management controls.

## Order and position lifecycle (K6, K7)

Order status follows MT5 `ORDER_STATE_*`:
- STARTED/PLACED → PENDING/ACCEPTED
- PARTIAL → PARTIALLY FILLED
- FILLED → FILLED, linked to the resulting position
- CANCELED → CANCELLED
- EXPIRED → EXPIRED
- REJECTED → REJECTED

An unknown code shows as UNKNOWN and is never guessed.

Positions go open → partially closed (a PARTIAL badge on History) → closed. The closing reason comes from the broker deal reason (SL, TP, stop-out, client, mobile, web, expert).

## Reconciliation (K8)

`engine.reconcile` checks the account snapshot against the lists:
- positions count
- pending count
- floating P/L, within the account-currency tolerance

The Overview shows "match" or the exact mismatch, and the Risk page raises a RECONCILE alert. A book older than 45 s raises STALE_BOOK.

## Legacy fix in this change

In the classic Trade History table, app and Deriv rows with no recorded costs now show **N/A** instead of an invented `$0.00` commission.

## Verification

| Check | Result |
|---|---|
| `tests/platform/trading-portfolio.test.mjs` (new) | **17 / 17 pass** — K1–K11 on broker-shaped replies, isolation and late-reply discard, hosted/Deriv/disconnected/failed states, all seven pages, management through the shared execution store (a double click sends one close request, then a re-sync), source-wiring checks |
| `tests/test_mt5_bridge_readonly.py` (+1 test) | orders_history lifecycle, pending state, margin levels, and the handler is read-only and auth-guarded |
| Full Node suite (`npm test`, smoke included) | 2455 tests · 2448 pass · **0 fail** · 7 skipped · smoke ALL GOOD |
| Python suite | 443 tests OK (2 skipped) |
| `tsc --noEmit` | 0 errors |
| `npm run build:all` | MAIN PASS · V2 PASS; update packages in sync |
| Browser walk of the built `dist` (24 views) | every view activates with the correct `aria-current`, 0 page errors, 0 horizontal overflow on desktop and 390 px mobile; the `#/history` deep link and Back work |

Fixture expectations that the tests verify against the broker-shaped records:
- floating +12.50, net +11.16
- realized today +4.93, month +2.95
- trades: #401 TP +18.72, #402 SL −20.70, #501 partial +4.93
- win rate 50 %, profit factor 0.90
- open risk known 22.00 plus 1 unmeasurable position (#502, no stop)

## Screenshots (`docs/screenshots/trading-portfolio/`)

- `tp-fixture-desktop-*.png` (7 pages) and `tp-fixture-mobile-overview.png`. These render the shipped components against the **test fixture** (simulated bridge replies), and each image carries a visible TEST FIXTURE banner. They are not live data.
- `tp-app-desktop-portfolio|risk|accounts.png` and `tp-app-sidebar.png` show the built app with **no broker connected**. Every figure is N/A, and nothing is invented.

## Not verified here / outstanding

- **Not yet verified against a real Exness terminal.** This sandbox has no MT5 terminal. The figures are proven against broker-shaped replies, and the bridge handlers are tested against a fake MT5 module. To verify, open the app on the PC with the bridge running, compare the Overview and History against the MT5 terminal's Trade and History tabs, and check that the Reconciliation line says "match".
- Server-side authorization for management stays in the existing bridge path: session guard, binding key, local-manual capability, a fresh no-send preview, and confirmation. This change did not add a new server API.
- The classic `#mt5PositionsBody` and `#unifiedOpenPosBody` tables still exist inside the collapsed classic sections. Merging them is left for a follow-up so the dynamic monetary-target close keeps working.
- Audit items from PR #121 are still open: D1 (status shown in several places), D2 (balance shown by the header strip and the Overview — both now read the same broker reply), S2 (signal engines), and A1 (risk wording 0.25 %/1 % versus the automation's 2 %/5 %), which awaits your decision.
