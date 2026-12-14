# Reliability continuation — audit before source edits

> **Superseded (14 Dec 2026):** the Sniper Entry interface described here was replaced by the single read-only Sniper Entry dashboard. Modules and tests named below that were removed are listed in [`SNIPER_ENTRY_REDESIGN.md`](SNIPER_ENTRY_REDESIGN.md). This file is kept as a historical record.

## Scope and authority

Continue the whole-platform directive from enterprise audit/report, on the mandatory existing feature branch. Images are UX references only: no screenshot prices, P&L, confidence, claimed TP/BE or chart paths become live data. REAL read-only; no broker commands, permissions/STOP changes, owner-data writes or production publication.

Source snapshot before edits: `.arena/continuation-before/source.tar`. Previous full gate:1,819 tests/1759pass/59 fail/1 skip. Private runtime hashes recorded by enterprise increment remain the preservation baseline. No branch/history changes.

## Reproduced/chart source findings

Existing `tests/platform/tradingview-status.test.mjs`:4 fail/0 pass (`docs/verification/reliability/chart-before.txt`). Initial command used an incorrect test filename, retained in command history; correct file then run.

1. Frame has no CONNECTING/UNKNOWN/ERROR/UNAVAILABLE state; cross-origin load removes the notice despite no authenticated data evidence. Expected: frame transport load must never certify market/broker/source agreement.
2. Symbol switch/theme refresh lose selected interval. Expected: retain explicit selected timeframe.
3. Multi-pane header interpolates user symbol through innerHTML; unsupported-symbol XSS fixture creates4images. Expected: text-only labels, no fake chart. Symbol maps also use prototype-inheriting lookup and must accept own entries only.
4. Offline command frame becomes visible on load; error/timeout notices falsely assert independent feeds/orders remain active. Expected: honest network/unverified states with no claim about another feed.

## Lifecycle source findings and reproduction plan

Retained app-shell tests hold actual Gold chart/analysis/news and Market State requests across document close or exact host replacement. Source has no task-owner/document identity guards. `$` reads global document, unavailable after jsdom close; late completion mutates shared readings and finally renders/queues reload. Expected: no render, notification, timestamp, queued reload, later-timeframe request or stale state update after disposal. Single-flight busy flags must release even on disposal. These tests will be rerun unchanged before and after repair.

Implement a small reusable captured-host/document lease (no role, market or execution authority). Integrate only at these async ownership boundaries; do not replace calculations or brokers. Keep in-view error reporting and source provenance. Add direct lease and chart remount/prototype/state regressions; retain all existing tests unchanged.

## Verification/release plan

Run focused existing/new tests, unchanged historical-source integrity checks with exact reversible source amendments, full main/V2 builds, independent V2/Worker/Python/security-risk checks, package parity and private hashes. Re-run full gate; record actual failures, not a name-set waiver. Offline Chromium must exercise actual root-built navigation and chart unavailable states; not live TradingView/broker acceptance. No push/deploy through failed tests, unverified account access or uncontrolled external auto-publishing. New implementation does not claim completion of native DEMO/RBAC/analytics/cloud gaps.

## Implemented repairs

### 1. Shared async read ownership

New `src/viewlease.js` captures the **exact host, document and lifecycle generation** for an async read. It does not treat hidden views/tabs as disposed. Detach/replacement/document close and `pagehide` revoke old work. `pageshow` permits newly started work without reviving stale leases. A WeakMap installs one lifecycle listener pair per document, not one pair per request. No authentication, risk or execution authority is provided by this helper.

Integrated into Gold candle history, Gold analysis, Gold news and Market State timeframe reads in `src/main.js`. Checks run before new provider reads, after await boundaries, before shared state/render/notification/freshness updates and in completion cleanup. Disposed chart reloads are discarded, including an ownership check in the queued callback. Busy flags release after completion. Superseded Market State generations cannot clear a newer generation's busy state. Existing in-view error reporting remains intact.

Actual unchanged lifecycle regression: before0 pass/12 fail; after12 pass/0 fail, plus mounted-history-error case passes. Whole app-shell file now37 pass/1fail. The remaining guest case accesses absent `sniperDemoExecute`/shared-system DOM; this repair does not fabricate those controls or waive that failure.

### 2. Chart transport, source honesty and XSS

Replaced divergent single/command/watchlist frame observers with one owned transport observer. States: CONNECTING, UNKNOWN (transport loaded, **not verified data**), ERROR and UNAVAILABLE. Offline frame loads cannot reveal the chart. Deadlines and old handlers are cleaned on remount/pagehide; late detached/replaced frames cannot update the new surface. A frame may load an error document; it remains UNKNOWN rather than VERIFIED.

External chart source/freshness/agreement with signal data are explicitly UNVERIFIED. No chart fallback text asserts another feed or broker is active. Error notices say no substitute prices will be shown. Watchlist `live` flags no longer certify the external TradingView source. Symbol/theme remount preserves selected interval. All command-pane labels use textContent; symbol lookup ignores inherited map properties, preventing prototype names from creating fake widgets.

Existing4 chart tests now4 pass. Added9 regressions covering hidden ownership, host replacement/close, BFCache generations, inherited-symbol rejection, stale frame callbacks/timers, four-pane offline behavior, replaced/pagehidden frames and watchlist provenance/remount handling. No existing test was edited, removed or newly skipped.

### 3. Preservation, integration and package parity

Exact reversible follow-up adaptations for the two changed historical sources are recorded **before prior adaptations**, so reversal is last-change-first. Original historical hashes, prior patch bodies/order and retained backend safety amendments are unchanged. Unchanged historical integrity tests pass. Early amendment-helper attempts rejected ambiguous/context-order patches before writing the manifest; intermediate failed verification receipts are retained. The final contextual patches reconstruct the original historical bytes.

First combined release attempt stopped at400 smoke passes/2 failures because the newly consolidated error notice dropped existing wording requirements. Restored the meaningful user-facing text “TradingView chart did not load” and “no substitute prices” in the actual error notice, without changing tests or asserting feed success. All402 smoke checks then passed. Final source/build verification is separate below; initial failures are not concealed.

Main and V2 rebuild succeeded. Main content ID **`baaeee3c1b1cd`**; V2 **`v2-4b94007f9f382268`** (unchanged V2 content). Both canonical LOCAL/DEMO source-review ZIPs synchronized, including new viewlease module. They are **not native installation-certified and were not installed**. Eleven dist files and nine PC-page copies verified; limited credential/private-path scan and artifact hashes recorded in `artifacts.json`. These limited scans do not prove absence of every possible secret.

## Reference-image and chart-intelligence boundaries

The supplied images inform layout and evidence presentation, not a source of prices, returns, trade confirmations or proven strategies. No screenshot P&L/TP/BE/confidence/path/SMC annotation was copied into live results. Existing verified-candle rendering/indicator/MTF implementations are preserved; no proprietary indicator or unverified arrow path is being presented as working intelligence.

The requested **same verified signal/chart source** remains a separate acceptance requirement. External TradingView iframe contents cannot be authenticated by this app or read cross-origin. This increment removes false equivalence rather than claiming it implemented all candlestick/EMA/RSI/MACD/BOS/CHoCH/FVG/Fibonacci/bidask requirements. Existing source-backed annotated/signal charts are not proof of live provider agreement. No invented bid/ask, guaranteed return, risk-free BE claim or broker fill is introduced.

## Executed evidence (local, unless stated)

Receipts under `docs/verification/reliability/`:

| Check | Result | Receipt |
|---|---|---|
| Chart before repair | 0 pass/4 fail | `chart-before.txt` |
| Held async lifecycle before | 0 pass/12 fail | `lifecycle-before.txt` |
| Lifecycle after + mounted error | 13 pass | `lifecycle-after.txt` |
| Existing/new chart + direct leases | 13 pass | `chart-regression.txt` |
| Enterprise + chart + unchanged historical integrity | 46 pass | `integrity-focused.txt` |
| Entire app-shell file | 37 pass/1 retained fail | `app-shell-final.txt` |
| Risk/STOP/auth/store/package/metadata/staging | 86 pass/1 existing skip | `safety.txt` |
| V2 | 270 pass | `v2.txt` |
| Worker runtime | 14 pass | `worker.txt` |
| Python mocked bridge | 242 run/OK/2 existing skips | `python.txt` |
| Final builds | main/V2 PASS | `build-final.txt` |
| Independent smoke | 402 pass | `smoke-final.txt` |
| Dependency advisories | 0 reported | `dependency-audit.json` |
| Wrangler dry-run | PASS, no upload/publication | `dry-run.txt` |
| Root-built actual Chromium | desktop/mobile 42 navigation,0 page errors,0 known broker-mutation requests; four offline-event panes each | `browser.txt`, `browser/results.json`, screenshots |
| Package parity | both synchronized | `parity-final.txt` |
| Full release gate | **FAIL:1,828 total/1,784 pass/43 fail/1 existing skip; exit1** | `full-verify-final.txt`, `failures-final.json` |
| Owner runtime preservation | all 4 recorded hashes unchanged | `private-preservation.json` |

The actual Chromium harness intercepts same-origin requests into the **real Worker handler** and blocks external requests; it does not provide generated candle/price responses. Twenty-four external requests blocked in final run. Unconfigured fixture rate-limit bindings produce explicit unavailable responses, not claimed healthy providers. Four-pane device-offline behavior is exercised by an explicit navigator/event fixture: an initial CDP network-offline attempt left navigator.onLine=true in this Chromium environment and timed out (`browser-first.txt`, `browser-diagnostic.txt`). That fixture limitation was diagnosed rather than falsely reporting an actual network success. Final offline-event and navigation checks pass; screenshots show unavailable states, not fabricated charts. Python messages mentioning REAL fills are mocked fixtures, not orders.

## Deployment/access recheck

GitHub PR88 re-read: OPEN/draft, required branch remote head `d8fefd556256615756fd7e4bf2b58650023bdb55`; remote Node22/24 checks FAILURE, Python3.11/3.13 SUCCESS; external Workers Builds SUCCESS (`github-pr.json`). No new source commit/push/merge. Local base HEAD remains `b914e2fbec81a2fcf9dc1566d4dbd203ee4a7f17`; uncommitted build metadata base SHA does not identify a commit containing these changes.

Wrangler `whoami` recheck reports **not authenticated** (`cloudflare-auth.txt`). No temporary-account deployment followed the CLI suggestion. Staging ownership/account and deployed SHA remain unverified. External auto-publish must be controlled before push. No upload or deployment; **public staging remains unchanged**. Production `marble-arch-cx-test` unverified/not authorized, no publication or rollback attempted. Do not provide credentials in chat.

Existing outstanding native DEMO/reconciliation, verified-human RBAC/encrypted relay, owner backup/restoration, verified market/OOS analytics and production-access work remains tracked in `docs/ENTERPRISE_BLOCKERS.md`. REAL remains read-only; this is not whole-enterprise completion.

## Final full-suite outcome and next gate

**Final `npm run verify` completed with exit1:1,828 tests,1,784 passed,43 failed,1 existing skip.** Its smoke stage passed402 checks; main/V2 builds passed. The failing Node stage prevents the chained Worker/dry-run stages in that command; their independent passes are recorded separately, not described as a successful full gate.

Compared with the preceding1,819-test gate, **16 previously failing case names no longer fail**,9 new tests pass, and there are **0 additional failed-case names**. These outcomes support the targeted lifecycle/chart fixes, not proof of enterprise-wide correctness. All existing tests are unchanged. The full log and exact remaining case names/locations are retained in `failures-final.json`.

### Outstanding automated-failure register

| Existing test file | Remaining failed cases | Next acceptance boundary |
|---|---:|---|
| app-shell | 1 | Reconcile restored guest UI/control presence with current canonical main; do not enable execution to satisfy an assertion |
| hosted-markets | 12 | Actual current app feed fallback, stale/weekend/provider evidence and broker-hub analysis behavior |
| hosted-scan | 6 | Browser/cloud scanner fallback, explicit per-symbol unavailability and cache behavior |
| mt5-binding | 1 | Credential form/autocomplete semantics without storing or exposing broker passwords |
| mt5-ticket-sizing | 5 | Independent instrument/size/SLTP checks; maintain ANALYSIS_ONLY denial and REAL read-only |
| pre-news | 3 | Typed read-only news revisions/notifications/dedupe, never an order payload |
| restored-demo-adapter | 3 | Fresh identity/permissions, read-only restored interface and durable STOP behavior |
| signallease-command | 2 | Reject stale/reversed/WAIT/offline linked signals, including programmatic events |
| sniper-analysis-ui | 1 whole-file case | Actual current DOM/test-generation alignment; file may hide multiple assertions |
| sniper-candidates | 1 | Closed-market skip and subsequent candidate lifecycle without actual live-broker sends |
| sniper-command-centre | 1 whole-file case | Actual current DOM/test-generation alignment; preserve safety assertions |
| sniper-overview | 1 whole-file case | Actual current DOM/test-generation alignment; preserve source evidence |
| sniper-readonly-presentation | 4 | REAL/DEMO/unknown mutation-control denial and superseded account-switch responses |
| sniper-readonly-repair | 1 whole-file case | Actual current DOM/test-generation alignment with no mutation bypass |
| sniper-sizing | 1 | Honest mode-specific input state without rewriting saved sizes |

Counts are exact top-level runner failures, not an assertion that each is one unique defect or all have a common cause. The next engineering step is individual reproduction and implementation repair of these43 cases, not deleting them or silently redefining expected behavior. Native DEMO/identity/RBAC/market-data/backup/cloud acceptance remains separately blocked even after local unit tests pass.

### Release decision and owner actions

**NOT ENTERPRISE-COMPLETE. NO PUSH OR DEPLOYMENT.** Changes remain preserved on the mandated feature branch. Main content `baaeee3c1b1cd` and updated ZIPs are local review artifacts; public staging and installed applications were not changed. Four recorded private/runtime hashes remain identical. No historical source hash or old test was relaxed; no credential was requested; no database migration, broker order, STOP/terminal permission change, commit, push, merge or production action occurred.

Engineering must pass the retained gates and review the complete cumulative diff. Owner-controlled prerequisites remain: control external Workers Builds publishing, privately investigate credential-like environment names/rotate if active, restore protected configuration access, authenticate and verify the intended staging account/target, and provide an isolated authorized DEMO acceptance environment. Credentials belong only in protected account/environment/CI flows, never chat. Production requires approved main, verified prior version, successful staging and explicit approval. REAL remains read-only.

### Independent commands

```sh
node --import ./scripts/test-network-guard.mjs --test tests/platform/chart-lifecycle.test.mjs tests/platform/tradingview-status.test.mjs tests/platform/november30-rollback.test.mjs tests/platform/enterprise-platform.test.mjs
node --import ./scripts/test-network-guard.mjs --test tests/platform/app-shell.test.mjs
npm run test:v2
npm run test:worker
python3 -m unittest discover -s tests -p 'test_*.py'
npm run build:all
npm run verify:dist
npm run verify:local
python3 scripts/refresh_local_update_packages.py --check
npm audit --audit-level=high
npx wrangler deploy --dry-run --config wrangler.jsonc
npm run verify
```

These commands must not be pointed at owner data or live broker sessions as fixtures. Keep the network guard; do not treat dry-run/builds as deployment. Final report/artifact receipts are not an approval to install or publish.
