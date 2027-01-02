# SNIPER Trading System — Implementation Plan
## Reconciliation of MASTER IMPLEMENTATION PROMPT with SHELRICKTECK-ANALYSIS current state

**Prepared:** 2026-12-25
**Target repo:** `frednjogu4/SHELRICKTECK-ANALYSIS` (public)
**Proposed working branch:** `feature/sniper-engine` (created after GitHub plugin authorization)
**Status of this document:** PLAN ONLY — no code changed, nothing pushed, nothing verified.

---

## 1. Current repository baseline (from README, docs/archive/AUDIT_REPORT.md)

| Fact | Source |
|---|---|
| Release policy `ANALYSIS_ONLY`, `executionAvailable: false` | `server/lib/release_policy.json` |
| Active baseline: 30 Nov 2026 restoration, source commit `26f40a6b` | `docs/ROLLBACK_NOVEMBER_30.md` |
| Full Node gate currently RED: 1579 cases / 1519 pass / **59 fail** / 1 skip; `npm run verify` exits 1 | `docs/verification/pr-preparation/RESULTS.md` |
| Smoke: 402 pass. Python: 242 pass (2 skips). npm audit: 0 vulnerabilities. Wrangler dry-run: pass | audit report / verification docs |
| Exness/MT5 DEMO+REAL manual-execution request: **recorded, incomplete, disabled** | `docs/MT5_MANUAL_EXECUTION_READINESS.md` |
| Deriv: explicitly outside the recorded execution request | README / readiness doc |
| Canonical app: `index.html` + `src/main.js` → `dist/`; Express `server/server.js` (`:4100`); Worker `cloudflare/worker.js` | README |
| Sniper Entry is already a view inside the dashboard | README |
| V2 (`server/v2`, `public/v2`): under-evaluation research prototype, no broker capability may be introduced | AUDIT_REPORT A02 |
| `main` merges only after full acceptance; branch work only | README / AUDIT_REPORT |

## 2. Conflict register — decisions the OWNER must confirm before coding

| # | Conflict | Resolution proposed (default if owner stays silent) |
|---|---|---|
| C1 | Master prompt wants an execution-capable engine (RISK/SIZE/EXIT/KILL/HUNT, paper trading, future live). Repo contract is `ANALYSIS_ONLY`; "existing legacy code is not permission to use it." | Build all new engine modules **gated behind the existing release-policy mechanism**. Default mode = ANALYSIS. Execution modules ship DISABLED (`executionAvailable: false` unchanged) until they pass the same acceptance discipline the repo already uses. This satisfies both the master prompt's own rule #10 and the repo contract. |
| C2 | Master prompt: "INSPECT → PLAN → IMPLEMENT → INTEGRATE → TEST → VERIFY → DEPLOY". Repo: `npm run verify` currently exits 1 (59 failures); repo rules forbid merge while red. | Phase 0 = fix the 59 failing Node cases first. No SNIPER feature work starts on a red gate. This matches master-prompt rule #16 (staging only after local testing). |
| C3 | Master prompt Phase 6 Mode 3 (LIVE) vs repo's pending Exness/MT5 manual request (itself blocked on durable intent recovery + owner-PC acceptance). | LIVE mode reuses the repo's existing PC-local MT5 manual-confirmation path as its ONLY execution transport. It stays inert until the recorded M01/M02 blockers clear and the owner explicitly authorizes. No new broker integrations are invented (master-prompt rule #6). Deriv remains out of scope. |
| C4 | Master prompt names the system "SNIPER"; repo already has "Sniper Entry" view and a SNIPER v2 research prototype. | SNIPER engine modules land under `server/lib/engine/` + `src/engine/`, surfaced through the existing Sniper Entry view. V2 prototype remains untouched (no broker capability added — AUDIT_REPORT A02 boundary). |
| C5 | Repo rule: no secrets in chat/source/logs; deployment auth is owner-side `npx wrangler login`. | All broker credentials stay in owner-local env / Worker secrets. Nothing credential-bearing is ever committed. |

## 3. Reuse / upgrade / replace map (master-prompt modules → repo components)

| SNIPER module (master prompt) | Existing repo asset | Action |
|---|---|---|
| SCOUT (market scanner) | Existing continuous scanner (local Node + SQLite) and browser scan in Sniper Entry | UPGRADE: add structure/breakout/liquidity detectors; keep duplicate + stale-signal rejection; extend to 7 timeframes |
| TREND (multi-TF intelligence) | Market-state definitions already use EMA 20/50/200, ADX 14, ATR 14 vs 200-candle percentile | UPGRADE: add EMA9/EMA20 crossover detail, RSI, MACD, volume; formalize multi-TF alignment scoring with data-quality checks (≥400 finished candles rule already exists) |
| RISK (risk engine) | Release-policy + STOP-binding hardening pattern from M01/M02 | NEW: centralized pre-trade validation module; enforced in `server/` (backend), not just UI |
| SIZE (position sizing) | None | NEW: instrument-spec-driven sizing (forex/metals/indices/commodities/stocks/crypto), margin checks |
| EXIT (trade management) | None (analysis-only app has no positions) | NEW: paper-trading position monitor with SL/TP/trailing/break-even; every exit recorded with reason + realized P&L |
| KILL SWITCH | STOP-lock pattern exists in release policy | NEW: server-enforced emergency state, independent of UI; blocks entries, preserves records, requires explicit re-authorization + cooldown |
| HUNT mode | Opportunity scanning ≈ existing scanner | NEW: configurable mode (conservative/balanced/aggressive) with 14-step pipeline; never auto-enables live trading |
| Dashboard (terminal) | Existing dashboard + Sniper Entry view | EXTEND: account overview, candlestick chart (current chart lib), signal matrix, process monitor, activity log, blotter, open positions; DOM panel only with a real order-book feed, else explicitly UNAVAILABLE |
| Signals page | Existing signals | EXTEND with statuses NEW→CONFIRMED→APPROVED→REJECTED→EXPIRED→EXECUTED→CANCELLED, expiration enforcement, performance tracking |
| State page | Existing state/health surfaces | EXTEND into operational control center; server-side authorization for sensitive changes |
| Paper trading | None | NEW: simulation ledger with realistic spread/fee/slippage; clearly labelled simulated |
| Analytics/reporting | Historical (UNVERIFIED) tables in README | NEW: computed only from persisted paper/live records — never from archived figures |
| Tests | Node suites + Python unittest + network-guard | EXTEND: per-module test files mirroring master prompt §13–14; financial calculations independently verified |

## 4. Phased execution plan (repo discipline applied)

- **Phase 0 — Unblock the gate (prerequisite).** Diagnose and fix the 59 failing Node cases recorded in `pr-preparation/RESULTS.md` without weakening/skipping tests. Evidence target: `npm run verify` green + Python 242 OK + smoke 402 pass.
- **Phase 1 — Engine core (analysis-only, no execution):** SCOUT, TREND, RISK, SIZE, EXIT, KILL SWITCH as server-side modules with full unit tests. RISK/SIZE/EXIT/KILL are inert until paper trading exists; kill-switch state machine + audit events built and tested now.
- **Phase 2 — Intelligence:** HUNT pipeline + 7-timeframe signal matrix + signal scoring/explanations.
- **Phase 3 — Terminal:** dashboard extensions (account overview, chart upgrades, process monitor, activity log, blotter, open positions, DOM w/ real feed or UNAVAILABLE label).
- **Phase 4 — Paper trading:** simulated execution, position monitoring, P&L, reporting/analytics.
- **Phase 5 — Security & verification:** RBAC on sensitive state, rate limiting, idempotency, financial-calculation verification suite.
- **Phase 6 — Staging:** owner-side `wrangler login`; `npm run cf:deploy:staging`; verify `/build.json`, `/api/health`, routing, gates (incl. kill switch, live-trading-disabled).
- **Phase 7 — LIVE readiness (gated, optional):** only via existing MT5 manual-confirmation transport after M01/M02 blockers clear + explicit owner authorization. Until then LIVE stays disabled and the UI says exactly why.

Every phase ends with: tests green, `git diff --check` clean, evidence file committed under `docs/verification/`.

## 5. Hard boundaries (carry into every commit)

1. `ANALYSIS_ONLY` / `executionAvailable: false` remains the default until explicit owner authorization + green gates.
2. Never bypass risk validation server-side; never activate live trading automatically.
3. No fabricated balances/performance; UNVERIFIED historical figures stay labelled historical.
4. No secrets in chat, source, logs, or browser storage; `.dev.vars`/tokens never committed.
5. Existing stores, journals, V2 prototype, and the Nov-30 baseline are preserved; no deletions to force green tests.
6. `main` untouched until full acceptance; all work on the feature branch.
7. Nothing claimed "working" without recorded evidence (master-prompt rule #18).

## 6. Immediate next actions (owner)

1. Authorize the GitHub plugin (OAuth) in this session so branch creation + pushes are possible.
2. Confirm or amend the C1–C4 resolutions above (especially C1 execution gating and C3 live-transport choice).
3. Decide Phase 0 entry: owner runs `npm run verify` on current main and attaches `RESULTS.md` output (or authorize read via plugin so failing test names can be pulled directly).
