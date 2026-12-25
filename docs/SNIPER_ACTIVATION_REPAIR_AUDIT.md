# Sniper activation & DEMO status repair — audit report

Date: 2026-12-25. Scope: the Sniper ON/OFF control for the analysis scanner (the
durable backend signal worker) and its DEMO-mode status reporting. ANALYSIS_ONLY
preserved throughout: no broker execution, no automatic entries/closures, no
real-money path added or enabled.

## Root causes found

The backend toggle lives in `src/snipersignalpanel.js` ("Continuous signal
service"), driving `POST /api/sniper/signals/config {enabled}` (revision-guarded,
`If-Match`) against the durable worker in `server/lib/snipersignalworker.js`.
Audit of the full path (panel → SSE/REST → API → worker → store) found:

1. **The panel was never mounted anywhere in the app.** `mountSniperSignalPanel`
   had no caller outside its own unit test — so there was no working backend
   ON/OFF control in Sniper Entry at all. Switching anything on in the UI could
   not reach the durable worker's `enabled` config.
2. **Toggle enablement was gated on the SSE stream.** `paintConfig` disabled the
   toggle unless the event stream was CONNECTED. Any stream failure (service
   restarting, stream limit, hosted surface) left the button permanently at
   "Scanner unavailable" even when the REST config/status endpoints were healthy.
3. **A failed save bricked the toggle.** `save()` disabled both buttons up front
   and the `catch` path never re-enabled them (no `paintConfig`), and the request
   had no timeout — one error or one hung request disabled the control until reload.
4. **The label reported frontend assumption, not backend state.** Text was derived
   from `config.enabled` alone ("Pause/Resume backend scanning"), ignoring the
   worker's actual phase (`PAUSED`, `STANDBY`, `CLOCK_UNSAFE`, storage failure,
   stale cycle). There were no STARTING/STOPPING/ERROR states, and no confirmation
   step after a successful POST — the UI assumed the worker had changed state.
5. **`wake()` could drop an activation.** Enabling via config calls
   `worker.wake()`, but `schedule(0)` no-ops while a tick is running or a provider
   read is pending; the next attempt then waited a full `intervalMs`.

What was already correct (audited, kept): worker `start()` is launch-once
(duplicate starts are no-ops); ticks are single-flight with store fencing;
`enabled:false` persists in the SQLite settings revision and stops all reads
(phase `OFF`); the worker reads Deriv public candles with no bridge/account
dependency (`server/snipersignalruntime.js`); the config endpoint is
revision-guarded (409 on conflict) and mounted behind the local auth/CSRF
boundary; SSE reconnect uses bounded exponential backoff (1s→30s).

## Fixes implemented

- **Mounted the panel** in Sniper Entry's System Health card
  (`#sniperSignalPanelRoot` in `index.html`, mounted from `src/sniperdashboard.js`
  on first start when the surface is not hosted, disposed with the dashboard).
  PC app: fully functional. Hosted web surfaces: not mounted (service is PC-local;
  the health card already explains this), so no dead control appears there.
- **Derived backend state machine** in the panel —
  `OFF / STARTING / RUNNING / PAUSED / ERROR / STOPPING` — computed from the last
  verified worker status (phase, reason, cycle, last completed cycle) plus config:
  `RUNNING` only while the worker observably cycles (phase `SCANNING`, or `WAITING`
  with a non-stale last cycle); `ERROR` for clock-unsafe/storage/lease-loss or a
  stale worker (no completed cycle within max(15 min, 6×interval)); `PAUSED` for
  standby/draining/reconfigured. The toggle label always shows the state word
  (`Sniper scanner: RUNNING — switch OFF`, …) and `data-state` carries it for tests.
- **REST status fallback:** `GET /api/sniper/signals/status` seeds and refreshes
  state even when SSE is down (shape-validated), so page refresh always restores
  the real backend state (acceptance 3). The toggle is enabled whenever config is
  known; only an actual save disables it.
- **Reliable save:** in-flight guard (duplicate clicks send one request), 15 s
  timeout, structured failure message (`Scanner deactivation failed
  (SIGNAL_CONFIGURATION_CONFLICT · HTTP 409). Status unchanged…`), buttons always
  re-enabled with the label still reflecting verified backend state. After a
  successful enable, bounded confirmation polling (0.8–3.2 s backoff, ~8 s total)
  watches the worker phase: the button shows `STARTING…` until the backend
  observably cycles (`RUNNING`) or reports `ERROR` — never assumed (acceptance 8).
- **Worker `wake()` fix:** activation requested during an active tick/pending read
  is remembered (`wakeAtNext`) and runs immediately after, instead of waiting a
  full interval.
- **DEMO labelling:** the panel header now states plainly that this is DEMO
  analysis mode — projected BUY/SELL reference levels with simulated outcomes
  (closed-candle TP/stop observations), no broker orders, no claimed account
  profit, independent of any MT5 bridge/identity (acceptance 5).

## Acceptance (§5) evidence

1. ON activates: panel test STARTING→RUNNING confirmation; server test
   disabled→configure(enabled)+`wake()`→real cycle completes.
2. OFF stops: server test asserts zero provider reads and phase `OFF` while
   disabled; panel STOPPING→OFF test.
3. Refresh restores backend truth: snapshot config + REST `/status` seed;
   REST-fallback test (SSE 503, toggle driven by status).
4. No duplicates: double/triple-click test asserts exactly one POST; worker
   `start()` launch-once asserted server-side.
5. DEMO independent of bridge: worker runtime uses only the public candle
   fetcher; panel deps contain no bridge/account input (by construction,
   asserted in report review).
6. Accurate errors: 409 structured-error test (code + HTTP shown, state unchanged).
7. Multiple markets: existing worker test scans every enabled
   symbol×timeframe; panel coverage line reports checked scopes.
8. Never fake RUNNING: stale-worker ERROR test; STARTING-before-first-cycle test.

## Tests executed

- `tests/platform/sniper-durable-stream.test.mjs` — 15/15 (5 new activation tests)
- `server/tests/sniper-durable-signals.test.mjs` — 42/42 (new activation test)
- `sniper-dashboard` + `platform-repair` + readonly suites — 57/57 (dashboard
  read-only test allowlist extended for the panel's GET snapshot/events — still
  GET-only, still no order path)
- `sniper-entry-acceptance` + `sniper-desk` — 35/35
- Smoke 387/387 · `tsc` clean · production build OK (generated files reverted)

## Remaining limitations

- The browser Scanner tab's Start/Pause/Stop (per-tab, in-page analysis) is a
  separate control from this backend toggle; both are now honest about their
  state, but they are not unified into one switch.
- If the first provider cycle after activation takes longer than the ~8 s
  confirmation window, the toggle stays `STARTING…` with the live worker
  phase/reason shown beneath it until the next status/SSE update resolves it.
- On hosted web surfaces the durable service does not exist; the panel is not
  mounted there and the health card reports the database as PC-local (unchanged).
- Live Deriv reads from the owner's PC could not be exercised in this sandbox
  (egress blocked); activation logic is covered by injected-fake tests end to end.
