# Sniper Command Centre redesign — evidence

Date: 25 Dec 2026 (user timezone, UTC). Branch: `arena/0a741368-shelrickteck-analysis`.
Status: implemented in the working tree, **not committed, not deployed**. Live broker
execution remains disabled everywhere below. This file supersedes the older historical
`SNIPER_COMMAND_CENTRE_REDESIGN.md` (a different, earlier redesign) as current evidence.

## What changed

- The automation page is now a React workspace (`src/snipercommand/{mount.tsx,ui.tsx,store.ts,scanner.ts,performance.ts,styles.ts}`),
  mounted at `#sniperCommandRoot`, which precedes the legacy `#sniperDashboard`.
  Modules: Overview, Market Scanner, AI Signal Analysis, Multi-Timeframe Confirmation,
  Signal Details, Risk Management, Position Size Calculator, Trading Cost Configuration,
  Manual Analysis Centre, Paper Execution Centre, Signal History, Performance Analytics,
  Market Data Health.
- Fail-closed page wiring (`src/main.js`):
  - `syncSniperDesk` mounts/starts **only** the Command Centre on `automation`. If it cannot
    start, the page shows a safe error; the legacy broker scanner/desk are never shown as a
    fallback (`ensureSniperScanner()?.show()` / `ensureSniperDesk()?.show()` removed there).
  - `initializeRestoredDemoSniper()` returns without mounting the legacy dashboard or strength
    matrix when `#sniperCommandRoot` is present (or a command controller exists), so the old
    shell cannot duplicate the redesigned workspace. Legacy lifecycle lines that other tests
    splice on are unchanged.
  - `automation` metadata now reads "Sniper Command Centre · multi-market signals and
    independent paper simulation; live execution disabled", and `automation` is excluded from
    `EXEC_PANEL_VIEWS` (no broker execution-panel button on this page).
  - When the command mount succeeds, `#view-automation[data-sniper-command]` hides
    `#sniperDashboard` via injected CSS.
- Independent scanner (`src/snipercommand/scanner.ts`): reuses the existing `decide()` engine
  and shared analysis; 3 market workers / 4 requests, per symbol+timeframe in-flight dedupe,
  20 s timeout that releases the request slot and ignores late settlements, per-instrument
  failure diagnostics, eight-frame detail loading, and `allowLastClose:false` (no last-close
  entries). Read-only broker quotes are refreshed at start, at every scan and on the 5 s tick,
  and `liveQuote(display)` exposes the same broker-first, freshness-gated quote to the store.
- Quote/cost/risk/paper rules are shared pure functions in `server/lib/snipercommand.js`
  (used by browser, Express and the Worker):
  - `commandQuote`: 15 s freshness cap; accepts ms (`at`/`time_msc`) and second (`time`)
    timestamps; future timestamps fail; declared `STALE`/`DELAYED`/`CLOSED` fail;
    crossed/missing pairs are `UNAVAILABLE`; stale prices are withheld (`price:null`).
  - `validateCommandCosts`: spread, slippage, commission **and** other costs must all be
    explicit numbers, plus `acknowledged:true`. An omitted field is never treated as zero.
  - `commandRisk`: risk percentage 0.01–5, lot size rounded **down** to the step, fixed costs
    (commission + other) and price costs (spread + 2×slippage) included; below-minimum size is
    refused rather than rounded up.
  - `validateCommandPaper`: rejects `WAIT`, invalid levels, bad size/expiry (1–720 h), missing
    or stale quote, unconfirmed costs, and market entries deviating >0.2% from the live quote.
- API: stateless `GET /api/sniper/command/health` and `POST /api/sniper/command/validate`
  (`server/snipercommandapi.js`, mounted in `server/app.js`; same routes in the Cloudflare
  Worker; allowlisted in `server/lib/hostedguard.js`). Both report
  `mode:'ANALYSIS_ONLY', executionEnabled:false`; validation performs no broker calls and
  writes no state (422 on invalid, 400 on unknown kind).
- Paper isolation: paper scenarios go through the existing independent paper ledger
  (`src/paper/hub.ts`/`ledger.ts`). `src/paper/config.ts` now preserves valid `otherCosts`
  **and** `acknowledged` through sanitisation. Verified broker account information is shown
  read-only (Health/Account) and is never merged into paper balances or performance;
  performance keeps durable signal observations, browser scanner history and explicitly
  cost-confirmed paper separate (historical paper without confirmed costs is excluded from
  the new costed metrics and left intact on disk).
- Store quote path (`src/snipercommand/store.ts`): broker LIVE quote with bid+ask first
  (via `scanner.liveQuote`), otherwise the global market quote, otherwise unavailable —
  the same 15 s gate in all cases.

## Verification (this working tree)

| Check | Result |
|---|---|
| `npm run typecheck` | pass |
| `node --check` on `src/main.js`, `server/lib/snipercommand.js`, `server/snipercommandapi.js`, `cloudflare/worker.js` | pass (no syntax errors) |
| New `tests/platform/sniper-command-centre.test.mjs` (quote gate, costs, risk maths, paper gate, API handlers, broker-quote→store incl. stale-not-promoted, paper config preservation, fail-closed wiring) | 11/11 pass |
| Focused batch: sniper-workspace, sniper-v2-terminal, restored-demo-adapter, paper-core, paper-centres-ui, command-centre ×3 | 94 pass, 1 fail, 3 skipped — the 1 failure (`paper-centres-ui` broker-workstation wiring) is byte-identical in the pre-redesign baseline copy |
| Sniper batch: readonly presentation/repair, dashboard, desk, live-heartbeat, strength-matrix, timeframe-scanner, candidates, sizing | 132 pass, 2 fail — both were stale assertions for the pre-redesign page (old AUTO metadata / unguarded legacy lifecycle); updated to the new contract and re-verified (see below) |
| Re-run: sniper-dashboard + sniper-strength-matrix + sniper-workspace + sniper-v2-terminal + restored-demo-adapter + sniper-command-centre | 71 pass, 0 fail, 3 skipped |
| `tests/platform/exec-panel.test.mjs` (full file, after updating the superseded `automation` approval assertion) | 17/17 pass |
| Hosted-guest automation regressions rewritten against the Command Centre (`hosted-markets.test.mjs`: guest analysis + honest-unavailable/retryable) | pass individually |
| `npm run test:worker` | 15/15 pass |
| `server/tests/hosted-public-api.test.mjs` + `sniper-intelligence-worker.test.mjs` | 9/9 pass |
| `npm run build` | pass — Vite 427 modules, single-file dist verified (11 files) |
| DOM smoke (scratch jsdom harness, not committed): mount Command Centre, start, settle | renders; host has `data-sniper-command="1"`; all 13 modules listed; `PAPER` present; no errors |
| `git diff --check` | clean |

Full platform suite (`node scripts/run-node-tests.mjs platform`) was run **before** the three
test-only assertion updates above: 2,140 tests, 2,128 pass, 9 fail, 3 skipped. Six of the nine
failures match the pre-existing baseline/prior-master logs exactly (chart chosen after a pause;
page-root/legacy-fallback wiring; broker-workstation paper default; two rollback-pin tests;
Python PC-bridge tests) and are not caused by this redesign. The other three were the superseded
legacy-dashboard assertions itemised above; each was updated and verified individually. A full
platform re-run after those test-only edits was not repeated.

## Boundaries and not verified

- No live broker, provider, model, bridge-hardware or production-database validation was
  performed; no production data was inspected or modified. Live execution stays disabled;
  the PC bridge is used read-only for quotes/account presentation only.
- Not deployed; nothing committed. The working tree also contains the separate, earlier
  uncommitted master signal-engine repair (143 dirty paths in total) — not everything in
  `git status` belongs to this redesign. Owner update ZIPs were not overwritten.
- Pre-existing baseline test failures remain as listed above; no test was weakened to pass —
  superseded assertions were replaced with equally strict assertions of the new contract.
