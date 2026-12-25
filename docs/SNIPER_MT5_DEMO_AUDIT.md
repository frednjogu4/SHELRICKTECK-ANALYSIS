# SNIPER ↔ Exness MT5 (Windows) — implementation audit & delivery report

Date: 2026-12-25. Scope: the implementation task "Connect SNIPER to Exness MT5 Demo on Windows"
(§§1–17). Owner decisions taken before implementation:

- **Account policy:** DEMO-first with the existing gated REAL paths kept (per-order confirmation;
  automatic REAL only behind its own typed phrase). No hard demo-only lock that removes those paths.
- **Gateway shape:** the existing Python bridge (`bridge/mt5_bridge.py`) *is* the MetaTrader5
  gateway. No parallel `sniper-mt5-gateway/` service was created (spec §2: do not build a
  standalone trading application; preserve the existing application and database).
- **Staging:** Cloudflare staging stays **analysis-only**. The full
  MT5 → analysis → recommendation → approval → demo execution workflow runs in the PC-local app
  (`http://127.0.0.1:8788/app`). Connecting staging to execution would need a relay/tunnel and a
  separate security review; listed under Remaining issues.

Status words: **Implemented** = present in the repo today. **Added** = added by the change that
introduced this report. **Not run here** = requires the owner's Windows PC / MT5 terminal /
Exness demo account and cannot be executed in the Linux sandbox this was built in. Nothing below
claims a successful demo trade unless MT5 has confirmed it.

## 1. Repository audit (spec §1–§2)

The SNIPER application already contains a complete Windows MT5 gateway; the task was therefore
audit → gap-fill → verify, not a from-scratch build:

| Area | Existing implementation |
|---|---|
| Gateway process | `bridge/mt5_bridge.py` (≈4,400 lines) + `bridge/autotrader.py`, `manualexecution.py`, `ordermanagement.py`, `demosniper.py`, `marketmeta.py`, `accountsession.py`, `risklimits.py`, `ownerlimits.py`, `executionlifecycle.py`, `executionoutcome.py`, `supervisorgate.py`, `submissiongate.py` |
| Python deps | `bridge/requirements.txt` — official `MetaTrader5>=5.0.6231`, `websockets` |
| App serving | Bridge serves the app + token-authenticated API on `127.0.0.1:8788` (`/app`), trading socket on 8787, local Node API on `127.0.0.1:4100` |
| Analysis engines | JS: `src/sniperdesk/engine.ts` + `decision.ts` (house decision), `src/command/engines.ts`, shared `runDeterministicAnalysis`/`localDecision` (server), SMC/ICT playbooks (`server/lib/smc/`) |
| Database/results | Existing durable signal store, paper ledger, execution journals (`bridge/order_management_journal.jsonl`), portfolio book — preserved untouched by this work |

## 2. Windows installation (§3, §14)

Existing proven path, now also exposed under the spec's script names (§14):

- `bridge/install.ps1` — **Added.** Prerequisite checks (Python, Node, MT5 terminal location),
  then delegates to the existing `bridge/SETUP_AND_RUN.bat` (requirements, installation token,
  terminal-path prompt, desktop + sign-in Startup shortcuts). Never prompts for MT5 credentials.
- `bridge/start-gateway.ps1` — **Added.** Delegates to `bridge/AUTO_START.bat` (verified update
  launch check → MT5 if closed → API → bridge → app).
- `bridge/stop-gateway.ps1` — **Added.** Stops only this package's own processes on
  8788/8787/4100 matched by command line (`mt5_bridge.py` / `server/server.js`). Never stops the
  MT5 terminal, never touches positions/orders/STOP state.
- `bridge/health-check.ps1` — **Added.** Read-only loopback checks: `8788/ready`, `8788/build.json`,
  `4100/api/health`, terminal process presence (informational), token-file existence (contents
  never read). Exit 0 only when the bridge is ready.

Installation *results on the owner's PC* (§17.2) are **Not run here** — run `bridge\install.ps1`
once on Windows, then `bridge\health-check.ps1`.

## 3. MT5 connection & account verification (§4)

Implemented in the bridge; the terminal's own signed-in session is used (no password entry in the
app):

- Initialization with configurable terminal path (`bridge/terminal_path.txt`, set up by setup);
  `START_MT5_IF_CLOSED.ps1` starts the terminal only if closed.
- Health/identity: `bridge/mt5_bridge.py` `_account_environment()` maps
  `ACCOUNT_TRADE_MODE_DEMO/REAL` to `demo`/`real`; anything else is rejected. Order/account
  requests additionally require the selected mode to match the authenticated account
  (`MODE_MISMATCH` refusal) and an identity-locked account binding
  (`_locked_identity_error`, journal account key) — an account change mid-session blocks trading
  paths. This binding is the approved-identity allowlist: only the identity-verified snapshot
  recorded for this installation is eligible.
- Retrieved/verified facts used across the app: login (masked), server, currency, balance,
  equity, free margin, leverage, trade permissions, demo/real status
  (`accountsession.py`, `exnessmt5evidence.py`, desk/command-centre panels).

Connection to the owner's actual terminal/account is **Not run here** (no Windows/MT5 in sandbox);
verify with `bridge/start-gateway.ps1` + `bridge/health-check.ps1` + the Sniper desk banner (§5 below).

## 4. Account-mode policy (§5) — DEMO-first, gated REAL preserved

Per the owner decision recorded above, the policy is:

- **DEMO is the default path.** The Sniper desk now shows the spec banner (§5 display) whenever a
  verified demo snapshot is present: `DEMO MODE ACTIVE · LIVE TRADING DISABLED · ACCOUNT VERIFIED`.
- A REAL snapshot shows `REAL ACCOUNT` with its gates stated; the demo banner never appears on a
  real account (pinned by test D6).
- Connected-but-unverified shows `TRADING BLOCKED · MT5 ACCOUNT IDENTITY NOT VERIFIED` with the
  reason — matching `canExecute()` (no verified environment ⇒ no order actions).
- REAL remains available only through the pre-existing gates: PC-local app only, fresh preview,
  per-order explicit confirmation, caps in `bridge/manual_execution_policy.json`
  (0.10 lots/order, 1% risk at stop, 3% daily-loss stop), and automatic REAL only behind its own
  typed phrases. Hosted/staging surfaces remain analysis-only (`server/lib/releasepolicy.js`,
  hosted guard) — there is no live execution endpoint on any hosted surface, and no frontend
  switch can widen the bridge's own checks (mode mismatch, identity lock, caps are backend-enforced).

## 5. Market data (§6)

Implemented in the bridge + desk/engine:

- Quotes (bid/ask/spread), candles (`mt5.copy_rates_from_pos`), history, symbol specs
  (`bridge/marketmeta.py`: tick size/value, contract size, volume min/max/step, sessions via
  broker data), dynamic broker symbol discovery with prefixes/suffixes
  (`matchBrokerSymbols`, bridge `symbols`/`search` — tested with `XAUUSDm`, `#US30`, `mEURUSD`, …).
- Freshness: quote states LIVE/DELAYED/STALE/UNAVAILABLE gate recommendations; stale or missing
  data produces WAIT/no-signal states instead of executable recommendations (engine tests E4/E6).
- Instruments are enable/disable-able through the existing watchlist/desk selection; the app
  catalogue maps to broker names dynamically rather than assuming standard names.

Live-feed verification against the owner's terminal is **Not run here**.

## 6. AI trade advisor (§7) and INPUT TO SNIPER (§8)

- Structured recommendations exist end-to-end: `DeskSignal` (`src/sniperdesk/engine.ts`) carries
  symbol, broker symbol, direction, entry zone/entry, SL, TP, R:R, confidence, per-timeframe
  evidence, reasons, invalidation text, timestamp/age/freshness — computed from closed candles by
  the house decision + selected-timeframe decision, never free-form text, and never bypassing the
  pre-order risk checks (`preOrderChecks`).
- **Added (§8):** when a BUY/SELL signal is present, the desk Signal card now shows an explicit
  **INPUT TO SNIPER** block populated from the recommendation (broker symbol, direction, entry,
  SL, TP, source engine, account DEMO/REAL/UNVERIFIED) with the rule stated on it: review the
  Execution card, then Review order; nothing is sent until explicit confirmation; stale/changed
  signals are revalidated before submit (existing D3 behaviour, pinned by tests).
- A recommendation for a *different* view to pre-select a symbol inside the desk remains partial:
  the desk selection is internal (discovery/search), while overview/watchlist handoffs target the
  legacy Sniper view. Listed under Remaining issues.

## 7. Position sizing (§9)

Broker-aware sizing is implemented with MT5 itself:

- `mt5.order_calc_profit` (loss/reward/spread/slippage legs) and `mt5.order_calc_margin` in
  `bridge/autotrader.py` and the bridge manual-preview path (`mt5_bridge.py` margin/profit calls).
- Volume is derived from risk only (never upsized by free margin), floored to the broker volume
  step, clamped to min/max; orders whose minimum volume would exceed the risk budget are rejected
  (engine/pre-order tests E5/E6). Caps: policy JSON + owner risk limits (Settings → Risk limits),
  emergency STOP, daily-loss stop.

## 8. Demo execution service (§10) and position management (§11)

Implemented as preview → explicit confirmation → reconciled broker state:

1. Verified account + mode match re-checked server-side before preview; instrument specs, fresh
   quote, spread, stops side, volume/step, margin and risk caps validated.
2. Bounded `mt5.order_check` validation exists (`ordermanagement.py` preview path; bridge DEMO
   validation endpoint) — a passed check is validation only, never represented as a fill.
3. Submit requires the single-use `preview_id` + client `intent_id`; duplicate submits replay the
   recorded outcome instead of sending twice (`manualexecution.py`); unknown dispatch outcomes are
   recorded as `DISPATCH_OUTCOME_UNKNOWN` and never blindly retried. Sends are serialized
   (`_ORDER_LOCK`).
4. Actual positions/orders/deals are read back from MT5 (portfolio/broker book); the journal
   records broker responses/tickets. No success is claimed from the HTTP response alone.
5. Position management: modify SL/TP, close, partial close, cancel pending — each through the same
   preview → confirm → reconcile flow (`ordermanagement.py`, Manual Trading Centre + desk).

Controlled end-to-end demo execution on the owner's terminal is **Not run here** by design in this
sandbox (no Windows/MT5/account). The mocked pipeline is covered by the Python suites below.

## 9. Gateway security (§12)

- Loopback bind only (127.0.0.1:8788/8787, API on 4100); token-authenticated sensitive routes
  (`_NEED_AUTH` set, installation token, loopback-peer + app-origin checks); rate limits in the
  Node API; audit journals (order-management journal, execution lifecycle/outcome records,
  hash-chained update/signal histories); secrets never sent to the frontend (masked account,
  token file contents never exposed; health script checks existence only).
- Kill switch: persistent emergency STOP (`bridge/emergency_stop.json`, `handle_emergency_stop`)
  plus supervisor gate; STOP halts new entries without closing existing broker positions.

## 10. Dashboard (§13)

- Sniper desk header tiles: broker/server, account mode, connection, balance, equity, free margin,
  data state — plus the new §5 lock banner (**Added**) and populated INPUT TO SNIPER block (**Added**).
- Market Command Centre shows broker/account facts read-only; portfolio views show the broker book,
  positions, orders and analytics from reconciled MT5 state.
- The Manual Trading Centre page is the broker workstation (`src/manual`): its account bar shows
  the verified mode — **DEMO** or **REAL** (or NO ACCOUNT with execution blocked until one is
  verified). It no longer mounts the paper-simulation workstation; paper records/automation remain
  only behind the Settings & Automation Centre.

## 11. Testing (§15) — what ran, what didn't

Ran in the sandbox for this change:

- `tests/platform/sniper-desk.test.mjs` — 31/31 (incl. new D6 banner/INPUT tests).
- `tests/platform/sniper-mt5-gateway-scripts.test.mjs` — 6/6 (new; pins script safety properties).
- Full smoke suite `tests/smoke.mjs` — 387 PASS. TypeScript `tsc` clean. Production build succeeds.

Existing automated coverage relied upon (not re-run wholesale here): 36 Python test files under
`tests/test_*.py` (account modes, manual execution v2, demo sniper pipeline, order management,
risk limits, supervisor gate, execution lifecycle/quality, …) using mocked MT5 modules; Node
platform suites for desk/scanner/execution panel.

**Not run here** (Windows/account-bound): actual `MetaTrader5` install, terminal attach,
live quote/candle pull, real demo `order_check`/`order_send`, and the §16 staging walkthrough.
One sandbox baseline note: the platform suite's "Python tests of the PC bridge pass" check already
fails in this Linux sandbox on the untouched tree (verified pre-existing); customers on Windows
should run `python -m pytest tests/` in `bridge/` context after `bridge\install.ps1`.

## 12. Deployment (§16) and connection instructions (§17.11)

1. On the Windows PC: close the app if running, then from the package folder run
   `powershell -ExecutionPolicy Bypass -File .\bridge\install.ps1` (once; safe to re-run).
2. Sign in to the **Exness demo** account inside MT5 (terminal's own login; never paste the
   password into SNIPER).
3. `powershell -ExecutionPolicy Bypass -File .\bridge\start-gateway.ps1`, then
   `bridge\health-check.ps1` — all PASS expected.
4. Open `http://127.0.0.1:8788/app#/automation` (Sniper Entry). Confirm the banner reads
   **DEMO MODE ACTIVE · LIVE TRADING DISABLED · ACCOUNT VERIFIED** before any demo order review.
5. Workflow: discovery/scan → recommendation populated (INPUT TO SNIPER) → Execution review
   (fresh preview) → explicit Confirm → broker ticket/position read-back in the broker book and
   journal. Staging (`workers.dev`) remains analysis-only by decision.

## Remaining issues

- Windows end-to-end verification (install → attach → demo quotes/candles → one owner-approved
  demo order lifecycle) still to be executed on the owner's PC; scripted via §14 wrappers above.
- Staging-to-execution relay (§16) intentionally not built (read-only decision); needs separate
  approval + threat review if ever wanted.
- Signal Analyzer → Sniper desk direct symbol prefill (§8 partial): desk selection is internal;
  overview/watchlist handoffs reach the legacy Sniper view. INPUT TO SNIPER population inside the
  desk is implemented.
- Sandbox Python baseline failure noted in §11 (pre-existing, Linux-only).
