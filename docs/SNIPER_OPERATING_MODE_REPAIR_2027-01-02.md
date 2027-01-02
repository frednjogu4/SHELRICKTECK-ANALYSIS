# SNIPER operating-mode repair — audit, root causes, fixes (2027-01-02)

**Scope of this change:** the operating-mode / demo-authorization conflict at the
heart of the master prompt (§2–§3), plus the directly coupled automation-status
consistency. Everything else in the master prompt was audited against the
existing code and classified honestly below; systems that already existed and
passed their tests were not rebuilt. No live-trading capability was added,
no risk limit was loosened, and automatic demo execution still requires
explicit arming — enabling MAIN OPERATING MODE never authorizes orders by itself.

---

## 1. Root causes found (all verified in code, then reproduced by tests)

1. **`demoBlocked` was a hardcoded constant, not a derivation.**
   `server/lib/operatingmode.js` computed
   `const demoBlocked = hosted ? 'HOSTED_READ_ONLY' : 'SIGNALS_ONLY'` — always
   non-empty. So `status().demoExecution` was permanently `BLOCKED` and
   `demoExecutionReason` permanently `SIGNALS_ONLY` (local), while the stored
   configuration defaults say `demoExecution: true`. Configuration, runtime
   status and UI therefore disagreed by construction.
2. **`executionGuard('DEMO')` could never pass.**
   After the kill-switch checks it unconditionally returned
   `'EXECUTION_DISABLED'` — it never evaluated configuration, broker
   verification, account binding, environment, freshness, or any arming state.
   The Node automation path (`app.js` `operatingGuard` →
   `executeAutomatedTrade`) therefore always threw, even for a fully verified
   bound demo account.
3. **`/api/automation/status` could never report entries available.**
   Its `available` flag required `operating.demoExecution === 'ENABLED'`
   (impossible per #1), and `automaticClosures` additionally required
   `services.automation.status === 'STARTED'` — impossible because
   `operatingmode.start()` never started the automation monitor; it recorded
   `DISABLED / SIGNALS_ONLY` unconditionally.
4. **No authorization lifecycle or arming concept existed.**
   There was no `CONFIGURED → CONNECTED → VERIFIED → ACCOUNT_BOUND → ARMED →
   READY` progression and no explicit demo-arming state anywhere in the
   operating-mode service, so there was nothing truthful to report between
   "configured" and "executing".
5. **`mode` was a hardcoded string** (`'SIGNALS_ONLY'`) in the status payload,
   independent of any runtime condition.

## 2. Fixes implemented

**`server/lib/operatingmode.js`**
- New `authorizationFor(cfg, kill)` evaluation implementing the lifecycle
  `CONFIGURED → CONNECTED → VERIFIED → ACCOUNT_BOUND → ARMED → READY`.
  `stage` names the first incomplete step; `reason` is its exact fail-closed
  code (`HOSTED_READ_ONLY`, `EMERGENCY_STOP`, `KILL_SWITCH_UNVERIFIED`,
  `MAIN_OPERATING_MODE_DISABLED`, `DEMO_EXECUTION_NOT_CONFIGURED`,
  `MT5_CONNECTION_NOT_CONFIGURED`, `MAIN_OPERATING_MODE_NOT_STARTED`,
  `MT5_NOT_CONNECTED`, `MT5_ACCOUNT_UNVERIFIED`, `ACCOUNT_NOT_BOUND`,
  `MT5_ACCOUNT_CHANGED`, `MT5_SERVER_MISMATCH`,
  `ACCOUNT_ENVIRONMENT_NOT_DEMO`, `DEMO_NOT_ARMED`; `null` only at READY).
- `status().demoExecution` / `demoExecutionReason` / `features.demoExecution`
  are now derived from that evaluation; the payload also carries
  `authorization {stage, ready, reason, armed, armedAt}`, an authoritative
  `operatingState` (`OFF / STARTING / RUNNING / DEGRADED / STOPPING / HALTED /
  ERROR`, mapped from the same evidence as `systemHealth`), and a derived
  `mode` (`DEMO_READY` at READY, otherwise `SIGNALS_ONLY`). The legacy
  `runtimeState` vocabulary is preserved unchanged for existing consumers.
- `executionGuard('DEMO')` now returns `null` **only** at READY (local,
  started, main+demo+MT5 configured, kill switch verified inactive, broker
  connected with ≤45 s-fresh trusted evidence, account explicitly bound by
  key/server, environment DEMO, explicitly armed). Every other case returns
  the exact reason. `LIVE`/`REAL` still return `LIVE_EXECUTION_LOCKED`
  before anything else.
- Explicit arming: `armDemo(confirmed)` requires `confirmed === true` and
  every step through ACCOUNT_BOUND (demo environment included). Arming is
  **in-memory only** — cleared by `stop()`/`halt()` (hence by STOP recovery
  and by any configure-restart) and never persisted, so a restart never
  silently re-arms. `disarmDemo()` clears it immediately.
- `start()` now actually starts the automation (position) monitor via
  `setService('automation', …, 'start')` when monitoring+exit are configured,
  instead of recording a permanent `DISABLED`. The monitor itself remains
  fail-closed (hosted/kill-switch refusals, verified-account quote checks,
  per-ticket close de-duplication) and only ever acts on trades this process
  opened through the gated execution path.

**`server/operatingmodeapi.js`** — `POST /api/operating-mode/arm`
(`{confirmed:true}` required; hosted → 403) and `POST /api/operating-mode/disarm`;
`armDemo`/`disarmDemo` exposed on `app.locals.operatingMode` alongside the
existing surface.

**`server/app.js`** — `/api/automation/status` additionally echoes
`demoExecutionReason`, `authorization` and `operatingState` from the same
service call. Availability logic is unchanged (still requires non-hosted,
STOP inactive, main+demo configured, and now genuinely-reachable READY).
This edit is folded into the existing declared rollback-manifest change
covering that handler (baseline untouched; `november30-rollback` 3/3).

**`src/command/components/OperatingMode.tsx`** — displays the authoritative
`operatingState` (legacy `runtimeState` as fallback), shows the exact demo
block reason + lifecycle stage in the Demo execution row, and treats
`DEMO_READY`/`READY`/`ARMED` as healthy tones. Arming is via the API above;
a dedicated Arm button in the panel is remaining work (see §5).

## 3. Audit classifications (master-prompt §16)

| Area | Classification | Evidence / notes |
| --- | --- | --- |
| §2/§3 Operating mode + demo authorization conflict | **FIXED AND VERIFIED** (unit/API level) | Root causes §1; lifecycle tests 13/13 in `server/tests/operating-mode.test.mjs`; hosted stays `HOSTED_READ_ONLY`, LIVE stays locked |
| §4 MT5 / Exness integration (bridge) | **FIXED BUT NOT VERIFIED AGAINST BROKER** | Bridge gates audited: `auto_bridge._account()` requires loopback + installation token + STOP check + live account-key re-derivation + environment match + REAL phrase; `_risk()` uses `order_calc_profit/margin` with real specs and history-deal daily P&L. No Windows/MT5 in this sandbox — owner verification on the PC pending (§5) |
| §3#6 Bypass audit (automatic paths vs central guard) | **FIXED AND VERIFIED** (code audit) | Node path: release gate → operating guard → verified account → bridge (token + re-verification). Bridge autotrade loop: `autotrade_policy.enabled` + confirm phrases (`ENABLE DEMO AUTO TRADING`); currently `enabled:false`. Manual centre: preview + per-order confirmation, `automaticEntries:false`. No unguarded `order_send` path found |
| §3#7 / §7 Risk policy consistency | **FIXED AND VERIFIED** (already aligned; no change needed) | `bridge/entry_policy.json` + `autotrade_policy.json` → `RISK_POLICY` (tightest wins): 0.25% risk, 1% daily loss, min net RR 1:2, spread/stop ≤ 0.20, entry drift ≤ 0.25R, free-margin ≤ 80%, quote age ≤ 60 s, signal age ≤ 300 s, max exposure 1 — exactly the mandated conservative demo policy |
| §5 Intelligence engine (SCOUT/TREND/BRAIN…) | **Existing; verified by existing suites** | 6-agent contract incl. market-structure (BOS/CHoCH/FVG/OB/premium-discount/displacement); operating status surfaces per-agent states. No rebuild performed |
| §6 HUNT continuous scanning | **PARTIALLY FIXED** | Scanner/sniper loop + durable signals worker exist with in-flight de-duplication and hosted stop routes; the operating-mode `hunt` feature flag now rides on the same authoritative status. A dedicated START/PAUSE/RESUME/STOP HUNT control surface beyond the existing scanner pause + loop endpoints is not implemented in this change |
| §8 Position sizing | **FIXED BUT NOT VERIFIED AGAINST BROKER** | Bridge validates volume against live MT5 symbol specs (`order_calc_*`); Node advisory engines are clamped to `RISK_POLICY`. Dashboard↔bridge lot equality can only be proven on the owner's MT5 |
| §9 Dashboard | **PARTIALLY FIXED** | Operating panel now shows authoritative operatingState + authorization stage/reason. Full blotter/performance surfaces exist in part elsewhere; no screens were removed, none were rebuilt here |
| §10 Execution modes | **PARTIALLY FIXED** | ANALYSIS default preserved; Node DEMO execution remains behind the separate release gate (`RELEASE_EXECUTION_UNAVAILABLE` in this release) **in addition to** the newly-functional operating guard — defense in depth, deliberately not bypassed. PAPER/simulation paths unchanged |
| §11 LIVE security | **FIXED AND VERIFIED** (unchanged protection) | `liveExecution:false` forced in store and service; guard returns `LIVE_EXECUTION_LOCKED` first; bridge REAL requires separate policy + phrase |
| §12 Emergency STOP | **FIXED AND VERIFIED** | STOP halts services, clears arming, blocks guard (`EMERGENCY_STOP`); recovery requires kill-switch verified off and does **not** restore arming; restart never re-arms (test-covered) |
| §13 Security/DB integrity | **Verified; no schema change** | No migration. Rollback manifest: one folded declared change for `server/app.js` (above); baselines untouched; `november30-rollback` 3/3. No secrets added anywhere |
| §15 Stage 3 Cloudflare staging | **BLOCKED (owner-side)** | Sandbox has no `wrangler` login; staging preview builds in CI, deploy needs owner's `wrangler login` + `npm run cf:deploy:staging` |
| §15 Stage 4 Windows MT5 demo | **BLOCKED (owner-side)** | Requires the owner's Windows PC with Exness MT5 DEMO. Nothing here claims a broker trade |

## 4. Test results (executed in sandbox, Node v22.22.3)

- `server/tests/operating-mode.test.mjs` — **13/13** (3 new: lifecycle
  reasons + arming + stale-evidence closure + STOP-disarm; restart-never-
  re-arms with binding persistence; REAL-environment bound account denied),
  plus updated expectations (automation monitor now really starts; bound-but-
  unarmed guard reason is the specific `DEMO_NOT_ARMED`, not the old blanket
  `EXECUTION_DISABLED`) and API arm-endpoint fail-closed checks.
- Full server suite (`npm run test:server`) — **1110 pass / 0 fail / 1 skip**.
- Platform: `pc-automation-integration` 6/6 · `operating-mode-dashboard` 4/4 ·
  `operating-stop-ui` 3/3 · `market-execution-status` 12/12 ·
  `command-centre-terminal` 18/18 · `november30-rollback` 3/3 ·
  `technical-signal-repair` 16/16 · `automation-release-gate` (server) 7/7.
- `hosted-markets` 85/86 locally — the single failure is the documented
  pre-existing pause-timing flake ("chart chosen right after a pause…",
  24 s `waitFor` timeout; reproduces on pre-change trees, passes on CI
  rerun). It was **not** weakened.
- Smoke `ALL GOOD` (387) · `tsc` clean · `npm run build` green (bridge stamps
  reverted afterwards, as usual).

Honesty note: passing tests prove the authorization logic against fake
brokers. They do **not** prove connectivity to Exness MT5 or that any demo
trade can be placed — that remains owner-PC verification (§5).

## 5. Remaining blockers + owner next steps

1. **Windows MT5 DEMO verification (owner PC):** start the bridge
   (`bridge/SETUP_AND_RUN.bat`, or `START_PROTECTED_LOCAL.bat`), log MT5 into
   the Exness **DEMO** account, open the app, and in the Operating panel
   confirm the observed account/server, then `Confirm account binding`.
   Status should then show the account as `DEMO` with authorization stage
   `ARMED`-pending (`DEMO_NOT_ARMED`).
2. **Arm explicitly (owner action, local app only):**
   `POST /api/operating-mode/arm` with `{"confirmed": true}` from the local
   authenticated session — or `app.locals.operatingMode.armDemo(true)` in a
   local script. Only then does the guard reach READY, and only while broker
   evidence stays fresh (≤45 s), MAIN mode is on, and STOP is verified off.
   `POST /api/operating-mode/disarm` (or STOP, or any restart) disarms.
3. **Node automation execute** additionally remains behind the release gate
   (`ANALYSIS_ONLY` release). Enabling it is a separate release decision —
   deliberately not flipped by this repair. Bridge-side demo automation
   remains gated by `bridge/autotrade_policy.json` (`enabled:false` + the
   `ENABLE DEMO AUTO TRADING` confirm phrase in the local app).
4. **Cloudflare staging deploy:** `wrangler login` then
   `npm run cf:deploy:staging`; hosted copies stay read-only by construction
   (`HOSTED_READ_ONLY` at every layer).
5. **Follow-ups not in this change:** Arm/Disarm button in the Operating
   panel; dedicated HUNT start/pause/resume/stop surface; blotter/performance
   completion (§9).

## 6. Files changed

- `server/lib/operatingmode.js` — authorization lifecycle, derived demo
  status, `operatingState`, explicit arm/disarm, real automation-monitor start
- `server/operatingmodeapi.js` — `/arm` + `/disarm` endpoints, locals surface
- `server/app.js` — automation/status echoes derived authorization (manifest-declared)
- `src/command/components/OperatingMode.tsx` — authoritative state + stage/reason display
- `server/tests/operating-mode.test.mjs` — updated expectations + 3 lifecycle tests
- `docs/verification/rollback-november30/source-manifest.json` — folded declared change for the `app.js` edit
- `docs/SNIPER_OPERATING_MODE_REPAIR_2027-01-02.md` — this report
