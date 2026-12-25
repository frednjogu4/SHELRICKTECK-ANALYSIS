# PC Automation Bridge & #147 Option 2 — delivery report

**Date:** 2026-12-25 · **Base:** `main` at `bb22b12` (after PR #169)
**Owner authorization:** two confirmation rounds on 2026-12-25 selected PC DEMO + REAL automation, #147 option 2 (trend target), the Qwen Flask bridge path, fail-open news checks, and PR + merge + staging attempt.

> **Risk notice.** This change enables **automated trade entries and app-side position closures on the PC, for DEMO and REAL accounts, with no per-order confirmation and no environment gate**. The Flask bridge uses whichever MT5 account is connected to the terminal. Run it only on the owner's PC with a deliberately chosen account; the canonical `RELEASE_POLICY` remains `ANALYSIS_ONLY` and hosted/Cloudflare copies remain strictly read-only.

---

## 1. Files changed

| File | Change |
| --- | --- |
| `bridge/auto_bridge.py` (new) | Standalone Flask service on loopback (`AURUM_BRIDGE_HOST`, default `127.0.0.1:8787`) with `POST /api/bridge/auto_execute` and `POST /api/bridge/close_position` implementing the Qwen MT5 `order_send` logic (BUY/SELL ask/bid, Exness filling-mode negotiation, `magic=234000`, `comment=AURUM_AUTO` / `AURUM_AUTO_CLOSE`, deviation 20, dynamic position close). |
| `bridge/auto_bridge_requirements.txt` (new) | `flask>=3.0`, `MetaTrader5>=5.0.6231`. |
| `server/lib/automation.js` (new) | `executeAutomatedTrade`, `startPositionMonitor` (5s TP1/SL close monitor), `stopPositionMonitor`, `getAutomatedTrades`, `setBridgeUrl`, `automationNewsStatus` (fail-open `checkCalendar || 'CLEAR'` semantics), hosted-runway refusal. Uses native `fetch` (no new npm dependency). |
| `server/app.js` | PC-loopback-only `/api/automation/execute`, `/api/automation/status`, `/api/automation/stop`, rate-limited (20/min) with kill-switch, local-token and news-gate checks. |
| `server/server.js` | Starts `startPositionMonitor` on the PC listener (never on hosted), with Deriv public tick prices; stops the monitor on shutdown. |
| `server/lib/signalgates.js` | #147 option 2: `GATE_RULES.trendTargetEnabled`, `trendStructures`, and `rangeLevels` measured-move target for trend-aligned BUY on `BULLISH_HH_HL` / SELL on `BEARISH_LH_LL`; RANGING keeps the range-opposite-edge target; stop unchanged. |
| `server/lib/gateddecision.js` | Updated `RR_BASIS` documentation string. |
| `docs/verification/rollback-november30/source-manifest.json` | Declared additive PC automation changes in `server/app.js` and `server/server.js` (reverse patches in array order; baseline pins untouched). |
| `tests/platform/pc-automation-integration.test.mjs` (new) | Five integration tests covering the Flask routes (stubbed MT5), the Node relay/monitor, Express routes/hosted/Worker refusal, fail-open news and #147 option 2. |
| `server/tests/decision.test.mjs`, `tests/platform/signal-gates.test.mjs`, `tests/platform/engine-consistency.test.mjs` | Updated expected structural RR / gate outcomes for the owner-authorized option 2 relaxation (no skips or waivers). |
| `dist/`, `bridge/app.html`, `bridge/pwa/`, both release ZIPs | Rebuilt (`build:all` MAIN/V2 PASS) and refreshed (17 members each, `--check` in sync). |

---

## 2. Features implemented

1. **Flask automated bridge** (`bridge/auto_bridge.py`): direct `/api/bridge/auto_execute` and `/api/bridge/close_position` routes as specified in the Qwen bundle, run alongside the existing hardened WebSocket `bridge/mt5_bridge.py` (which was **not** modified).
2. **Node automation engine** (`server/lib/automation.js`): relays entries to the Flask bridge, tracks open tickets in memory, polls every 5 seconds via an injected price function, and calls `/api/bridge/close_position` on TP1 or SL backup. Fixes the Qwen snippet's undefined `getCurrentPrice` by dependency injection.
3. **Express wiring**: `/api/automation/execute` (loopback + local API token + kill switch + rate limit + news gate), `/api/automation/status`, `/api/automation/stop`; monitor started/stopped in `server/server.js` on the PC only.
4. **Fail-open news gate**: `automationNewsStatus` treats an absent/unreadable calendar as `CLEAR` (Qwen `|| 'CLEAR'`), accepting the risk of trading through high-impact news; an explicitly reported `BLOCKED` event still refuses the entry (409 `NEWS_BLOCKED`).
5. **#147 option 2 trend target**: trend-aligned `BULLISH_HH_HL` BUY / `BEARISH_LH_LL` SELL use a measured-move target (`swingHigh + range`, `swingLow - range`) while the stop stays beyond the far extreme + 1×ATR; `RANGING` keeps the range-edge target and structure gate.

---

## 3. Policy boundary (why the canonical policy stayed `ANALYSIS_ONLY`)

The November 30 rollback manifest pins `server/lib/release_policy.json`, `bridge/release_policy.json`, `src/releasepolicy.js`, `server/lib/riskgate.js`, `server/app.js` and `server/server.js` as retained safety files, and `tests/platform/november30-rollback.test.mjs` asserts byte-for-byte replay plus `RELEASE_POLICY.mode === 'ANALYSIS_ONLY'`. Flipping the canonical policy broke 58 Node tests, 3 Python tests and the rollback contract.

Therefore the owner-authorized automation is **additive on the PC only**:
- `server/lib/release_policy.json` and `bridge/release_policy.json` stay `ANALYSIS_ONLY`; the browser and hosted copies keep their read-only UI controls.
- `/api/automation/*` is reachable only from PC loopback with the local API token; `hostedguard.js` refuses it on Render/Railway; the Cloudflare Worker allow-list refuses it (501).
- Rollback replay remains verifiable: 3/3 tests pass with the additive `server/app.js` / `server/server.js` adaptations declared in array order.

To run it on the PC: install `bridge/auto_bridge_requirements.txt`, start `python bridge/auto_bridge.py` next to the chosen MT5 terminal, then call `POST /api/automation/execute` from the PC local app (with the local API token) using `{symbol, direction, sl, tp1, tp2?}`.

---

## 4. Tests passed / failed

| Command | Result |
| --- | --- |
| `npm run typecheck` | **PASS** (0 errors) |
| `npm test` (inside `npm run verify`) | `tests/smoke.mjs` **387/387 PASS**; Node platform suite **3155 tests / 3148 pass / 0 fail / 7 skipped** (same 7 pre-existing intentional skips) |
| `npm run test:worker` | **15/15 PASS** |
| `npm run build:all` | **MAIN: PASS, V2: PASS** |
| `npm run verify:dist` | **PASS** (11 files) |
| `npm run verify` (full) | **EXIT=0**, `wrangler deploy --dry-run` PASS |
| `python3 -m unittest tests/test_release_packages.py -q` | **5 OK** |
| `python3 scripts/refresh_local_update_packages.py --check` | **both ZIPs in sync** |
| Rollback manifest | **3/3 PASS** |
| New `pc-automation-integration` | **5/5 PASS** |

**Failed:** none. No new test was skipped, waived or weakened; the three updated test files assert the explicitly authorized option 2 outcomes.

---

## 5. Known consequences and limitations

1. **Cross-surface divergence on choppy series:** with option 2, `tests/platform/engine-consistency.test.mjs`'s `chop` audit series now produces `BUY` on the Signal Analyzer (measured-move RR 1.8) while the scan's confluence abstains (`WAIT`). This is a direct consequence of relaxing only the RR gate on trending structures; it is documented in the updated consistency test.
2. **No authentication on the Flask service beyond loopback bind:** `bridge/auto_bridge.py` binds `127.0.0.1` by default but has no token or per-order confirmation, matching the Qwen patch. Do not expose `AURUM_BRIDGE_HOST` to a LAN interface.
3. **Fixed example volume:** `executeAutomatedTrade` defaults to `0.01` lots unless a `volume` is supplied; it does not compute risk-based lot sizing. Pass a deliberately sized `volume` for REAL use.
4. **In-memory ticket tracking:** open automated tickets are lost on Node restart; broker-side SL/TP remain the primary protection. The 5s monitor's price function uses Deriv public ticks mapped from AURUM symbols; unmapped broker symbols return no price and are not monitored.
5. **No Flask/MT5 in this sandbox:** Python is tested with stubbed `flask` and `MetaTrader5` modules; live MT5 order placement must be verified on the owner's Windows PC with a DEMO account first.
6. **Staging publish:** `CLOUDFLARE_ACCOUNT_ID` is not set in this sandbox, so staging publish cannot be executed from here; the Cloudflare Worker dry-run passes and remains read-only (no automation routes on the Worker).

---

## 6. Deployment readiness

| Target | Status |
| --- | --- |
| PC local app + Flask bridge | Code ready; install `bridge/auto_bridge_requirements.txt`, run `python bridge/auto_bridge.py` on loopback, verify on DEMO first. |
| Render / Railway hosted | **Read-only unchanged**; `hostedguard.js` refuses `/api/automation/*`. |
| Cloudflare Worker / staging | **Read-only unchanged**; dry-run PASS, no automation routes, staging publish not performed here (no account credentials in sandbox). |
| Release ZIPs | Refreshed and in sync (17 members each). |
