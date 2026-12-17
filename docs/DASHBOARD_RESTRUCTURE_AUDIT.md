# Dashboard restructuring — Phase 1 audit and increment 1 delivery

Owner request of 17 Dec 2026 ("MASTER PROMPT: complete SHELRICKTECK-ANALYSIS dashboard
restructuring"). The brief asks for ten phases and says to work incrementally, back up,
verify each phase before the next, and not to call anything complete unless it is
implemented, connected and tested. This document is the **Phase 1 audit** plus the
record of **increment 1** (Phase 2 navigation, plus the defects found by the audit that
could be fixed safely). Everything else is listed under *Outstanding*, with what it would
take.

Baseline audited: `main` at `c156688` (after PR #120). Method: source inspection (file:line
references below), a real-Chromium tour of every page at 1440 px and 390 px
(`deliverables/restructure/before-*.png`), measurement scripts comparing every duplicated
indicator implementation on the same candles, and an automated route-by-route comparison
of every `/api/...` call in `src/` with the routes the servers actually serve.

---

## 1. Inventory: 21 pages before → 8 sections after

No page was removed or merged away. Each one keeps its view id, its page title (VIEW_META,
pinned by tests) and its controller. The section table lives in **`src/navmodel.js`**:
sidebar, breadcrumb, sub-navigation and deep links all come from it.

| Section (new) | Pages (view id) | Was under |
|---|---|---|
| Overview Dashboard | Command Centre (`overview`) | Command & Intelligence |
| Market Intelligence | Market Scanner (`markets`), Market State (`state`), Chart Command Centre (`tv`), Watchlist (`watch`) | Command & Intelligence; Research, Risk & Strategy |
| AI Analysis & Signals | Signal Analyzer (`signals`), Pro Scalper (`proscalper`) · cross-link: AI reports | Command & Intelligence; Research… |
| Sniper Trading | Sniper Entry (`automation`), Sniper Alerts (`sniper`) · cross-link: Signal Analyzer | Command & Intelligence; Research… |
| Trading & Portfolio | Manual Trading (`trade`), Pending Orders (`pending`), Open Positions (`positions`), Trade History (`history`), Portfolio (`portfolio`) · cross-link: Position sizing | Execution & Portfolio |
| Trading Tools | Calculator Lab (`learn`), Strategy Builder (`gold`), Backtesting (`backtest`) | Research, Risk & Strategy |
| Intelligence & Reports | AI Market Intelligence (`intelligence`), News & Economic Calendar (`news`) · cross-link: Performance (Trade History) | Research… |
| System Administration | Settings (`settings`), Security & Audit Logs (`security`) | System & Governance |

The Exness MT5 automatic-trading panel and the legacy MT5 workstation stay where PR #120
put them (Manual Trading, behind their toggles).

---

## 2. Findings

Severity: **H** wrong data or silent failure · **M** inconsistency or maintainability risk ·
**L** cosmetic or usability. Status: **FIXED** (this increment, tested) · **MEASURED**
(verified, no defect) · **OPEN** (see §4).

### 2.1 Duplicate functionality / repeated cards

| # | Finding | Evidence | Sev | Status |
|---|---|---|---|---|
| D1 | Status is shown 4 times on the Overview: the global status line (Build / Market / Socket / Broker / Permissions / STOP), the account bar (`#exnessAccountStatus`: BAL/EQ/FREE MGN…), the *Platform operations* panel (10 capability cards, `src/platformworkspace.js`, injected at the top of `#view-overview`) and the Command Centre header (Market data / AI engine / broker chips). | `before-desktop-overview.png`; `src/platformworkspace.js:6-20`; `index.html` `#view-overview` | M | OPEN |
| D2 | Balance/equity are rendered by several owners: account bar, Command Centre portfolio block (`#pfBalance`, `#pfEquity`…), Settings session line (`updateSessionInfo`, `src/main.js`), Portfolio view. They read the same `state.broker.account` / MT5 snapshot, so values agree, but layout and freshness labels differ. | `src/main.js` `updateSessionInfo`, `updateAccountTopBar`, `renderPortfolio` | M | OPEN |
| D3 | The 30 November rollback notice is global chrome and appears above every page. | `index.html` `#rollbackNotice` | L | OPEN (pinned by the rollback manifest; owner decision) |

### 2.2 Duplicate market data requests

| # | Finding | Evidence | Sev | Status |
|---|---|---|---|---|
| R1 | Candle history already has one shared client: `candleHistory` (`src/derivhistory.js`) with one socket, pacing, a per-minute budget, a per-key cache and **in-flight de-duplication**. Market State, Calculator Lab, Pro Scalper, Intel, Strategy matrix, Signal Analyzer and Sniper dashboard all go through `historyCandles()` → `candleHistory` / `/api/history/candles`. | `src/derivhistory.js:360-375`; `src/main.js` `historyCandles` and its 10+ callers | — | MEASURED (no duplicate polling of the same key) |
| R2 | Two fallbacks called **`/api/market/candles`, a route that exists on no server** (Express, Worker or bridge). They also read `.candles` from a `Response` object, so the fallback could never return data and failed silently. | former `src/main.js` `fetchMultiTimeframeCandles` and `runHistoricalStrategyBacktest` | H | **FIXED**: both now use `historyCandles(…, {browser:false})` → validated `/api/history/candles` |
| R3 | `src/main.js` runs 30 `setInterval` loops; most are view-gated (`state.view===…`) and the React centres stop their own timers when their page closes (`goto()` → `.stop()`). | `grep setInterval src/main.js` | L | MEASURED |

### 2.3 Duplicate calculations — indicator parity (measured)

EMA, RSI and ATR are implemented in six places: `server/lib/indicators.js` (reference),
`src/command/indicators.ts` (Command Centre, Strategy Builder), `src/chartdesk/indicators.ts`
(Chart Desk, Intel, Calculator Lab), `src/supervisor.js`, `src/signalanalyzermodel.js` (RSI)
and `src/marketstate.js` (ATR). Fed the same candles (three deterministic fixtures, 260–500
bars):

| Indicator | Result |
|---|---|
| EMA 20 / 50 / 200 | **Identical** in all implementations (whole series, 1e-9). |
| RSI 14 (Wilder) | **Identical** in all implementations (whole series). |
| ATR 14 | Identical in server, Command, Supervisor and Market State. **Chart Desk** uses the common charting seed (the first bar's high−low counts as a true range, so it starts one bar earlier): ~1% apart after 30 bars, ~0.1% after 60, <0.01% after 120, <1e-7 after 220 and identical from ~255. |

So the copies are duplicated code but **do not produce conflicting readings** at the history
lengths the app requests (120–600 bars). Status: MEASURED. `tests/platform/indicator-parity.test.mjs`
pins exact parity and the Chart Desk warm-up bound, so drift fails CI. Folding the copies into
one module is listed under §4 (B).

### 2.4 Conflicting signal generation

| # | Finding | Sev | Status |
|---|---|---|---|
| S1 | One **shared** reading already feeds most pages: `/api/signals/scan` → `server/lib/analyzer.js` `runDeterministicAnalysis` + `localDecision` → `state.mktScan`. It is consumed by Market Scanner, Command Centre, Watchlist, Signal Analyzer, Best Pick and the TECHNICAL SIGNAL cards. The Exness automation uses the same engine. | — | MEASURED |
| S2 | Independent engines with their own BUY/SELL/WAIT: Strategy Builder (`src/strategy/engine.ts`) and the Strength Matrix, Market State (`src/marketstate/analysis.ts`), Pro Scalper (`src/proscalper/engine.ts`, `server/lib/proscalper.js`), Paper automation (`src/paper/signals.ts`), Intel technical (`src/intel/technical.ts`), Sniper signal runtime (`server/snipersignalstrategy.js`), Chart Desk SMC, Supervisor. Each is a documented, different method or timeframe set, so they can disagree on the same symbol. They are not duplicates of one context. The house decision is now labelled (S1, `src/command/engines.ts`) on the Overview and the Sniper DEMO desk; per-page S2 labels remain. | M | IN PROGRESS (3D) |

### 2.5 Navigation

| # | Finding | Sev | Status |
|---|---|---|---|
| N1 | 21 flat items in 4 loosely named groups; related pages split across groups (e.g. Sniper Entry under *Command & Intelligence*, Sniper Alerts under *Research, Risk & Strategy*). | M | **FIXED**: 8 sections |
| N2 | **No URLs**: the address never changed, so refresh always returned to the Overview, pages could not be bookmarked or shared, and browser Back left the app. | M | **FIXED**: `#/view` deep links, Back/Forward |
| N3 | Sidebar label ≠ page title: "Risk Management" opened *Calculator Lab*; "Command Centre" vs *Market Command Centre*; "Market state" casing. | L | **FIXED** (labels; titles unchanged) |
| N4 | All 21 pages open with zero console errors at 1440 px and no horizontal overflow at 390 px. | — | MEASURED (before and after) |

### 2.6 Nonfunctional buttons

No dead navigation button was found (every nav button opens its page; see N4). The
repository's existing guards (`scripts/audit-dashboard.mjs`, smoke tests) already require
disabled repair toggles and refuse order-wording on analysis-only buttons. A complete
per-button click audit of all 21 pages is OPEN (§4 J).

### 2.7 Inconsistent account / risk information

| # | Finding | Sev | Status |
|---|---|---|---|
| A1 | The Platform operations panel shows "Canonical risk requirements: ≤0.25% per trade · ≤1% daily loss" (the analysis-release factory policy from `/api/platform/status`). The owner-authorised Exness automation (PR #120) uses 2% per trade / 5% daily. Both are correct for their own scope, but side by side they read as a contradiction. | M | RESOLVED 17 Dec 2026: owner chose 0.25% / 1%. The automation now uses the canonical `entry_policy.json` limits and cannot be configured looser. |
| A2 | DEMO/REAL isolation: positions are labelled with the active environment; the bridge refuses a mode mismatch. No mixing found. | — | MEASURED |

### 2.8 Orders vs positions vs history (Phase 5 baseline)

They are separate at the source: the bridge uses `mt5.orders_get` for pending orders,
`mt5.positions_get` for positions and `mt5.history_deals_get` for deals
(`bridge/mt5_bridge.py:1876, 1917, 2265`). The UI has three separate pages and tables. A
pending order is never shown as a position. **Gaps (OPEN):** the pending table has no expiry
or state column; the positions table merges commission + swap + fee into one column and has
no per-position margin; partial-fill and partial-close events have no dedicated lifecycle view.

### 2.9 Missing API integrations

An automated contract check (`tests/platform/api-contract.test.mjs`) compares all 55
`/api/...` paths called in `src/` with the routes of `server/` (including the routers
mounted at `/api/deriv` and the `/api/sniper/signals` base) and the Cloudflare Worker.
After the R2 fix, **every frontend call has a route**. The test keeps it that way.

### 2.10 Performance and security

| # | Finding | Sev | Status |
|---|---|---|---|
| P1 | Single-file build: `dist/index.html` is 3.2 MB (everything inlined, by design for the offline PC package and the PWA); `dist/AURUM_Workspace.html` is a byte-identical second copy. | M | OPEN (code-splitting would change the offline packaging contract) |
| P2 | `src/main.js` is ~9,800 lines with 137 `innerHTML` writes. Interpolations go through `escHtml` (279 uses), and the new navigation code builds DOM nodes and has a test refusing `innerHTML`. | M | OPEN (incremental extraction) |
| P3 | No secrets in the frontend; AI keys are kept out of localStorage on the hosted site (existing tests); broker credentials stay in the PC bridge. | — | MEASURED |

### 2.11 Design system

The current dark tokens (`--bg #070b12`, `--surface #0d131f`, `--border #22304a`,
`--brand #d8ab4e`, plus a refreshed set at `index.html:807`) are close to, but not exactly,
the brief's palette (`#0a0e16 / #10151f / #141a26 / #1a2130 / #e0b45c / #2ecc8f / #f0616d`).
There is also a light theme. Status: OPEN (branding tests pin colours; a token change
needs a dedicated, screenshot-verified increment).

---

## 3. Increment 1: what changed (implemented, connected, tested)

1. **`src/navmodel.js`** (new, pure): the eight sections, page labels, breadcrumb,
   sub-navigation items (own pages + labelled cross-links), `#/view` parsing (only known
   pages; a plain `#anchor` is never a route), and the remembered-collapse parser.
2. **Sidebar** (`index.html`): eight sections; each multi-page section has a header button
   (`aria-expanded`, `aria-controls`) that collapses it. The open page's section is always
   expanded and highlighted, and collapsed sections are remembered (`aurum_nav_collapsed`).
   All 21 page buttons keep their `class="nav-item" data-view="…"` contract.
3. **Breadcrumb** (`#topSection`) above the page title; **sub-navigation strip**
   (`#viewSubnav`) under the rollback notice. It is made of links, not action buttons;
   cross-links are dashed and say which section they open. On phones it scrolls sideways
   and centres the open page.
4. **Deep links**: every page has an address (`#/positions`, …). Opening one goes to that
   page after sign-in and wins over the Settings landing page. Back/Forward move between
   pages, and an unsaved-Settings refusal keeps the address on the open page.
5. **R2 fix**: the dead `/api/market/candles` fallbacks now use the validated history endpoint.
6. **New tests**: `navigation-sections.test.mjs` (8), three jsdom app tests in
   `app-shell.test.mjs` (all 21 pages tour with breadcrumb, sub-navigation and addresses;
   collapse rules; deep link + Back/Forward + non-route anchors),
   `indicator-parity.test.mjs` (10), `api-contract.test.mjs` (2).

Unchanged: every page title, controller, safety gate, release policy, account isolation,
the analysis-only modules, the Exness automation and its STOP, data stores and deployment
configuration.

Screenshots: `deliverables/restructure/before-*.png` and `after-*.png` (desktop overview,
sidebar, Open Positions, Calculator Lab, Signal Analyzer; mobile overview, menu, Open
Positions).

---

## 4. Outstanding (not done in this increment)

Each item needs its own verified increment. Most touch pinned engines or account data, so
the rule "audit before replacing, keep what works" applies.

| Phase | Item | What it would take |
|---|---|---|
| 3 A | Market Data Engine | **DONE (phase 3 increment 1).** Candles were already centralised (R1). `src/quotes.js` is now the one quote store: price, two-sided bid/ask, its own timestamp, source and freshness for each symbol, with one freshness rule (LIVE < 15 s, DELAYED < 5 min, STALE). The Deriv feed, the MT5 index poll and the Market State / Pro Scalper subscriptions write it. `commandQuote` reads it, so the Command Centre, Watchlist, Market State, Pro Scalper, Calculator Lab and Chart Desk do too. Live price cells (`[data-px]`) carry the quote's freshness and source, and are dimmed when DELAYED/STALE, including after the feed stops (5 s repaint). The two per-view quote maps and two copied freshness rules in main.js are removed. Remaining: `bySym[...].p` is still written for the legacy renderers (84 reads), and several modules keep their own deliberately reviewed tick thresholds (Chart Desk 15 s/60 s, Market State and Control Centre 15 s/120 s, Alerts 30 s, Paper 15 s). Aligning those to `quoteFreshness` needs a per-module review. |
| 3 B | Indicator engine | Fold the six copies into `server/lib/indicators.js` + a typed wrapper; parity test already in place to prove no output change (Chart Desk ATR seed decision needed). |
| 3 D | One "house" decision | **STARTED (Sniper rebuild PR).** `src/command/engines.ts` is the engine registry: exactly one `house` engine (S1, `gold-card-technical-mtf-v1`), every other engine `method`. The Overview's Top Opportunities carry the house label and an engine note; the Sniper DEMO desk labels every signal with its engine id and only S1 can lead to an order. Remaining: method-specific labels on each S2 page (Pro Scalper, Market State, Strategy Builder, Intel, Chart Desk). |
| 3 F–I | Account / order / position / history services | **Mostly DONE in PR #122.** `src/portfolio/store.ts` (`PortfolioStore`) is the one account / order / position / history book, keyed by account and timestamped, and fed by `refreshMt5Snapshot`. Remaining: the classic `#mt5PositionsBody` / `#unifiedOpenPosBody` tables (kept inside the collapsed classic sections) and the header strip still render from `state.broker` directly (D2). |
| 5 | Order lifecycle detail | Expiry/state columns, split commission/swap/fee, margin per position, partial fill/close events with signal → order → deal → position ids. |
| 6 | Unified Overview | Collapse D1 into one status strip + summary cards linking to the sections (A1 risk wording resolved in PR #123: 0.25% / 1%). |
| 7 | Universal instrument + timeframe selector | Shared context store (symbol + D1/H4/H3/H1/M15/M5/M1) persisted, with engines allowed to read extra TFs without changing it. H3 must stay real 3-hour candles. |
| 8 | Design tokens | Move to the brief's palette in one increment with branding-test and screenshot review. |
| 9–10 | Performance monitoring, per-button audit (J), broker connection tests on a real terminal | Need a running MT5 terminal and owner environment. |

Nothing above is claimed as done.
