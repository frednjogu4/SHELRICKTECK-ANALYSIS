# Uncommitted work audit (working tree vs `main`): batches 1–2

Status: **batch 1 committed** (analysis/UI work, MT5 read-only session consent, tests repaired).
Everything that turns on automatic or live order entry is still left out. The release policy is
still `ANALYSIS_ONLY` (`executionAvailable:false`, `BROKER_SCOPE.financialTransactions:false`).
Exact exclusions are in `docs/uncommitted-batch1-exclude.txt`.

## Owner decisions (13 Dec)
- Commit in reviewed batches; fix the tests; leave out anything that enables automatic or live entry.
- **Deriv account connection stays.** The Exness-only / Deriv-disabled change is *not* shipped:
  `BROKER_SCOPE.derivConnectivity:true`, `/api/deriv` is not refused by the Worker or the PC server,
  and the Deriv login/PAT/status pane keeps working as on `main`. The Exness card labels Deriv a
  "SEPARATE CONNECTION".
- **Brand stays "Shelricktech".** The env var `SHELRICKTECK_RUNTIME` keeps its existing name.
- After CI on `main` is green: staging deploys automatically, and the local update ZIP is rebuilt for
  `UPDATE_LOCAL_APP.bat`. Order entry stays off.

## Groups
| Group | Key files | Batch 1 |
|---|---|---|
| Exness DEMO auto-entry | bridge/demoautoentry.py, src/exnessdemoauto.js, `_demo_auto_scope` + `sniper_auto_*` | **Excluded.** Stripped from bridge/mt5_bridge.py: no handlers, `_demo_auto_scope()` returns False, and `sniper_auto_*` is rejected. The `demoAutoCommand` client is removed from src/bridge.js |
| MT5 bridge hardening + read-only session consent | bridge/mt5_bridge.py (minus auto-entry), bridge/accountsession.py, src/bridge.js, src/main.js connect flow, src/exnessaccount.js | **Included, as one unit.** Errors keep provider text but redact account numbers and tokens. Mutating bridge commands hit `RELEASE_EXECUTION_UNAVAILABLE` first |
| Exness-only (Deriv disabled) | brokerscope `derivConnectivity:false`, `/api/deriv` 403s | **Not shipped** (owner decision). The Deriv-disabled UI branch is gated on the flag, which stays `true` |
| Rebrand to SHELRICKTECK | index.html, manifest, notify, server.js | **Not shipped** (owner decision) |
| Read-only platform models | platformcontract.js, executionmode.js, localexecution/* (offline simulation model, not mounted), viewlease.js, platformworkspace.js, hybridmonitor.js, exnessaccount.js | Included |
| Staging deploy safety | scripts/staging-safety.mjs, cloudflare/deployment.js, worker `/api/platform/status` | Included |
| Backup tool | scripts/verified_backup.py + test | Included |
| Hybrid cloud monitor / non-trading shell / Render | server/hybrid, server/shell, src/shell, render*.yaml, `npm start` → scripts/start.mjs, pg/pglite/yaml deps, .env.example | **Deferred** (changes how Render starts) |
| Dormant v2 manual orders | server/v2/manual-market-orders.js, public/v2/manual-order-review.js | **Excluded** (order code) |
| Cloud monitor | bridge/cloud_monitor.py | **Excluded** |
| Verification logs / cache | docs/verification/** (new), .cache/ | Not committed |

## Other changes made while assembling batch 1
- server/app.js: the `/api/signals/scan` Deriv result now names `source: 'Deriv public candles'`, the
  same field the hosted scan sets. Without it, the ticket autofill showed the levels as INCOMPLETE.
- src/demosniperui.js: fixed a duplicate `const c` declaration (a SyntaxError on `main` that broke
  every module importing it). The re-read after the confirmation dialog is now called `after`.
- src/main.js: `window.__aurumAppStarted=true;` is the last statement again.
- tests/smoke.mjs: analysis-only wording; consent step; bridge bundle `23-manual-foundation-readonly`;
  "1-click cannot be enabled"; scan mock uses `source`.
- Test fixtures updated to the read-only session contract (consent + verified session) and to
  shifted page clocks: feed-status, app-shell (reads release_policy.json), enterprise-platform,
  mt5-auth-service, mt5-identity-inspection, notification-sniper-signals (`ts`),
  order-management-client, hosted-markets (bridge clock, consent, `ts`, server scan `ts` shift, tick epoch
  on the page clock).
- Python tests accept `FINANCIAL_TRANSACTIONS_DISABLED` where the order path is now refused earlier.
- tests/platform/restored-demo-adapter.test.mjs: the 3 tests for the removed DEMO execution adapter
  are skipped with a reason, and a new test pins `initializeRestoredDemoSniper()` as read-only.

## Batch-1 verification (clean `origin/main` worktree + batch-1 files)
- `npm run build:all` PASS; smoke 402/402; Python 394 OK (2 skipped); Worker runtime 14/14;
  `wrangler deploy --dry-run` PASS; both update ZIPs refreshed, `--check` in sync, with no auto-entry or
  order modules inside.
- Full Node suite: 2020 tests, 2011 pass, 7 skipped; the 2 November 30 manifest failures (also on `main`, which had 65) are resolved by the re-pin below. tests/exness-account-modes.test.mjs: 5/5 clean reruns.

## November 30 rollback manifest: re-pinned (owner decision)
tests/platform/november30-rollback.test.mjs byte-pins ~30 files to
docs/verification/rollback-november30/source-manifest.json. Those files had already drifted on `main`
through reviewed, merged PRs, so the 2 tests failed there as well. The owner chose to re-pin them to the
reviewed `main`:
- 10 restored and 24 retained-safety entries carry the new hashes. Every earlier hash is kept on its
  entry (`previousSourceSha256s` / `previousSha256s` / `previousPins`).
- 5 declared patches whose text no longer exists were moved to `retiredAdaptations` / `retiredChanges`.
- The `repins` record names the main commit, the reason and the approval.
- Checked: one unreviewed edit to a pinned file makes the test fail again.

## Batch 2 (owner decisions: infrastructure as code only; docs only for shipped work)
- **Committed, dormant:** `server/hybrid/`, `server/shell/`, `src/shell/`, `scripts/start.mjs`,
  `scripts/start-hybrid.mjs`, `scripts/hybrid-db.mjs`, `scripts/build-shell.mjs`, `scripts/check-shell-db.mjs`,
  their tests, plus the `pg`, `@electric-sql/pglite` and `yaml` packages (`npm audit`: 0 vulnerabilities).
  Extra `npm run` scripts are added, but **`npm start` is unchanged** and nothing starts the new code.
- **Render unchanged:** `render.yaml` is untouched. The proposed paid blueprints, runbook and env template are in
  `docs/render-proposals/` (README explains). Tests read the proposals from there and also assert that the
  current `render.yaml` and `npm start` are unchanged.
- **Fix to batch 1:** batch 1 brought in a `server/server.js` guard that refused `npm start` whenever
  `RENDER` was set, which would stop the current Render service on its next deploy. It is removed, and a new
  test starts `server/server.js` with `RENDER=true` and checks `/healthz`. That test fails if the guard returns.
- **`.env.example`:** the Deriv section now matches the code (read-scope token; `DERIV_TRADING_ENABLED`
  cannot enable transactions). The brand is Shelricktech, and an untrue claim about Render tokens was dropped.
- **Docs committed:** 24 reports for work on `main`. Four have a status banner where they mention excluded
  parts or the Deriv-disabled decision that was reversed: EXNESS_ACCOUNT_MODES, LOCAL_MANUAL_EXECUTION_FOUNDATION,
  HYBRID_CLOUD_REPORT and HYBRID_CLOUD_AUDIT.
- **Docs not committed:** EXNESS_DEMO_AUTO_ENTRY, GUARDED_MANUAL_MARKET_ORDERS, REAL_EXECUTION_SAFETY_REVIEW,
  LOCAL_BROKER_EXECUTION_PROPOSAL, DEMO_ISOLATION_REVIEW (excluded features / unapproved proposals),
  RENDER_DEPLOYMENT_REPAIR (describes the launcher switch that was not applied), and all new
  `docs/verification/**` raw logs. Docs are point-in-time reports; some cite those uncommitted logs.
- Still excluded: everything in `docs/uncommitted-batch1-exclude.txt`.
