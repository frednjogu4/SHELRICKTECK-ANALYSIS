# Sniper Entry redesign: one read-only dashboard

Owner request (14 Dec 2026): "SYSTEM REDESIGN PROMPT — REPLACE THE EXISTING SNIPER ENTRY DASHBOARD".
The neon reference image was used for layout and tone only. Its sample prices, balances, "1-Click Entry"
control and countdown were **not** reproduced, as the written prompt requires.

Base: `main` at `91e8715`. Only the Sniper Entry screen and the components that belonged only to it were
replaced. No other page was redesigned.

## 1. Inventory before coding

| Item | Before | After |
|---|---|---|
| Route | `goto('automation')`, which is `#view-automation` (sidebar "Sniper Entry", Command Centre link, `data-goto="automation"`) | The same single route and the same single nav item. It now hosts `#sniperDashboard`. |
| Duplicate entry surfaces | Old execution deck (rules, sizing, profit target, DEMO-auto, review/execute) and read-only analysis card in the view. Unmounted command-centre, overview, auto-scan and loop-panel modules. | Removed. Exactly one Sniper Entry dashboard remains. |
| Shared dependencies kept | `server/lib/analyzer.js` (`analyzeTimeframe`), `scanSignalsPreferred` + `currentFallbackReading` (`src/hostedscan.js`), `historyCandles`, `/api/sniper/signals/*` (read endpoints), `/api/health`, `bridge.bridgeStatus()` + `accountPresentation` (`src/exnessaccount.js`), `api()`, release policy, emergency STOP | Unchanged and reused. |
| Connection cards, bot library, simulation/replay | Inside `#view-automation` | Moved unchanged to **Settings > Connections & tools** (`#settingsConnectionsTools`), a normal Settings category. The top-bar broker button and the dashboard link open it: `data-goto-section` now also selects the matching Settings category. |
| Manual Trading | Separate page | Unchanged. Local manual execution stays where it was, with its caps and confirmation. |

## 2. New components

- `src/sniperdashboardmodel.js` holds pure data validation and view models. It has no DOM, network or broker access.
  - `closedCandles` rejects the whole series on any malformed, unordered or future row and drops the forming candle.
  - `marketAnalysis` returns `AVAILABLE`, `STALE` or `UNAVAILABLE`. When unavailable it carries no price. EMA 200 is `null` (not estimated) when there are fewer than 200 candles.
  - `signalAnalysis` returns `WAIT`, `WATCH`, `ANALYSIS COMPLETE` or `DATA UNAVAILABLE`. Inconsistent levels are never shown, and confidence is shown only when it is in the 0–100 range.
  - `historyView` validates, de-duplicates and filters by instrument, date (UTC) and timeframe. Outcomes are labelled as price observations ("not a fill").
  - `accountView` shows identification, mode only when verified, connection, last verification and data source. It never shows balance, equity or leverage.
  - `healthView` summarizes app, API, database and market-data health.
- `src/sniperdashboard.js` is the controller.
  - It writes text with `textContent` only.
  - It runs one 1-second interval for the clock and signal age. Analysis refreshes every 60 s and history every 120 s.
  - Nothing is requested while the tab is hidden or the view is closed.
  - A generation guard discards superseded responses. `dispose()` runs on `pagehide`.
  - The selected instrument and timeframe are saved to local storage.
  - It makes `GET` requests only, to `/api/health`, `/api/sniper/signals/status` and `/api/sniper/signals/history`.
- Markup and scoped styles live in `index.html` (`#view-automation` and `.sd-*`).
  - Palette: `#0A0E16`, `#10151F`, `#141A26`, `#1A2130`, gold `#E0B45C`, green `#2ECC8F`, red `#F0616D`.
  - Breakpoints at 1180, 860 and 560 px. Motion is reduced when the user prefers it.
- Sections:
  - A: header with "SHELRICKTECK ANALYSIS", title, system status, UTC clock and profile menu.
  - B: the app sidebar, with in-page section shortcuts.
  - C: market analysis.
  - D: signal analysis.
  - E: refresh state, signal age and signals history with filters.
  - F: account information.
  - G: system health and error notifications.

## 3. Removed

`src/sniperanalysisui.js`, `src/snipercommand.js`, `src/snipercommand.css`, `src/snipercommandmodel.js`,
`src/sniperoverview.js`, `src/sniperautoscan.js`, `src/sniperlooppanel.js`. Their tests were removed too:
`tests/platform/{sniper-analysis-ui,sniper-command-centre,sniper-overview,sniper-auto-scan,sniper-loop-panel,restored-readonly-adapter}.test.mjs`,
`tests/browser/{sniper-command-centre,sniper-overview-rotation,sniper-auto-scanner,sniper-runtime-mode}.mjs`,
`scripts/verify-sniper-{analysis,readonly-audit,}-browser.mjs` (the last one is `scripts/verify-sniper-browser.mjs`). The 43 old deck element IDs were removed as well (0 remain in `index.html`).
These include `#sniperExecToggle`, `#sniperDemoExecute`, `#autoProfitCloseChk`, `#exnessDemoAutoEntry` and the rules and sizing inputs.
`#sniperStopAllBtn` (emergency STOP) is kept. The same paths were dropped from both checked-in update ZIPs.

Tests that asserted the old controls were *disabled* now assert they are *absent*. The engine logic those
tests cover, such as market scope, net-target handler and readiness, still lives in `src/main.js` and stays tested.

## 4. Read-only guarantees

- Static tests check:
  - no buy/sell/place/execute/close/modify button;
  - no `data-execution-action` or order hook;
  - no import of `bridge.js`, `localmanual.js` or `sniperengine.js`;
  - no `POST`/`PUT`/`PATCH`/`DELETE`, and no `/api/mt5|orders|trade|positions` path;
  - no `innerHTML`.
- Reference levels are labelled "Informational reference levels only — not an order …".
- The release policy, local manual execution policy, caps and hosted read-only policy were not changed.

## 5. Data preservation

No database, table, migration or stored record was touched. The dashboard reads history through the existing
`GET /api/sniper/signals/history` cursor API. A test runs the real durable store and worker and checks that every stored
record passes dashboard validation and that reading leaves the store byte-identical.

## 6. Verification

- `tests/platform/sniper-dashboard.test.mjs` (13 tests) covers the model, the mounted controller, polling and lifecycle, unavailable states, static read-only checks and the real store.
- Two tests in `hosted-markets.test.mjs` boot the full app:
  - with public candles, the hosted guest gets a FRESH or STALE analysis for EUR/USD;
  - with providers down, it shows DATA UNAVAILABLE and the refresh button stays retryable.
- Screenshots are in `docs/verification/sniper-entry-redesign/`. Pages are built with `vite preview`, and every `/api` call is intercepted.
  - `synthetic-*` use clearly bannered **synthetic preview data**. They are not market data.
  - `offline-*` answer every API call with HTTP 503.
  - Desktop 1440, tablet 820 and mobile 390 widths. No horizontal overflow and 0 page errors.
  - `*-settings-connections-tools.png` shows that the dashboard's "Manage connections in Settings" link opens Settings with only the moved Connections & tools category visible.
- november30 rollback manifest re-pinned (`src/main.js`, `index.html`). Earlier pins are kept.

## 7. Limitations

- Confidence is shown only as the existing method's 0–100 score. It is not a probability, and no new scoring was added.
- Account details come only from the local PC bridge's read-only verification. The hosted site always shows UNVERIFIED.
- Signals history needs the PC app's durable signal service. On the hosted site the panel explains this instead of showing rows.
- `src/main.js` still contains null-guarded bindings for the removed deck inputs, such as `syncSniperUiControls` and `readRulesFromInputs`. Automatic execution is still locked (`AUTOMATION_REPAIR_LOCK = true`). These bindings are now inert and can be removed in a later engine clean-up.
- `src/demosniperui.js`, `src/sniperindicatorproof.js`, `src/sniperread.js`, `src/snipersignalpanel.js` and `src/snipersignalstream.js` were already unmounted. They are kept because other tests still use them, and none is reachable from the app.
- The PC updater replaces files but does not delete them. Previously installed copies of the removed modules can stay on disk unused.
