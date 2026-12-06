# Sniper repair increment — interim acceptance record

**Project acceptance: NOT READY / INCOMPLETE.** The requested twelve-phase execution system is not delivered by this increment. This record distinguishes repository-level fixes from broker, installed-Windows and production acceptance.

## 1. Original problems and root causes

See `SNIPER_REPAIR_PHASE1_FINDINGS.md` for the path/problem/root-cause/repair/test matrix and all 19 pending v2 operations.

Reproduced defects repaired here:

1. Offline service-worker fallback could read an older release cache. Release-scoped fallback now fails honestly if the active release has no cached shell.
2. Service-worker writes cloned responses after asynchronous cache opening and had no fetch-event lifetime ownership. Copies are now created synchronously and writes tracked by `waitUntil`.
3. MT5 history silently dropped corrupt rows and sorted the remainder. It now rejects malformed/non-finite/boolean OHLC or volume, duplicate/nonmonotonic/inexact epochs and invalid price envelopes as a whole series.
4. Chart history exceptions discarded useful source/error distinctions. A read-only transport boundary now propagates allowlisted codes and provenance without arbitrary provider text.
5. D1 was absent from supplemental frontend chart evidence despite existing bridge support. The same closed-bar/indicator checks now apply to D1.

**Not established:** that the global-cache defect caused the supplied Windows screenshot. The older visible build, running installation path, main-channel updater behavior and cached shell need owner-side evidence. No claim that genuine H4 broker history is now available.

## 2. Files changed in this repair increment

Application/source:

- `public/sw.js`: release-isolated cache reads, fetch-event lifetime and safe response cloning.
- `src/candlehealth.js` (new): read-only provider request boundary, account-change discard and safe diagnostic projection.
- `src/main.js`: Command Centre uses that boundary rather than embedding history routing without diagnostic context.
- `src/marketdata.js`: structured mapping/transport/timeout/history/provider error codes.
- `src/bridge.js`: structured disconnected-transport code; existing authorization/error transport remains intact.
- `src/sniperindicatorproof.js`: common six-timeframe map including D1; explicit history integrity/freshness codes.
- `src/snipercommand.js`: provider/timeframe/typed failure rendering, retaining no-price and no-execution semantics.
- `bridge/mt5_bridge.py`: whole-series historical evidence validation and typed read-only failure codes.

Tests/evidence:

- `tests/platform/service-worker-isolation.test.mjs` (new): six executable worker/cache regressions, including offline old/current cache coexistence and consumed-body/cache-quota failures.
- `tests/platform/candle-health.test.mjs` (new): eight isolated routing, sanitation, timeout, D1 and account-change cases.
- `tests/test_mt5_bridge_readonly.py`: adds three history cases with multiple H4/D1/corruption subcases; existing cases retained.
- `tests/platform/sniper-command-centre.test.mjs`: extends synthetic fixture to D1; staleness assertion now advances by at least three selected-timeframe intervals rather than a fixed interval shorter than one D1 candle. Existing validity/overlay/corruption assertions retained.
- `tests/pwaInstall.test.mjs`: replaces the assertion requiring the faulty global cache lookup with stricter assertions requiring release-scoped lookup and forbidding global cache reads. Behavioral regressions independently fail against the old worker.
- `tests/browser/sniper-reload-repair.mjs` (new) and `docs/verification/sniper-reload-repair-browser.json`: real built UI, six offline Chromium desktop/mobile cold-load/reload checks; synthetic browser settings, no broker data.
- `docs/audits/SNIPER_REPAIR_PHASE1_FINDINGS.md` and this record.

Generated artifacts refreshed after source changes: `dist/index.html`, `dist/AURUM_Workspace.html`, `dist/build.json`, `dist/sw.js`, `bridge/app.html`, `bridge/pwa/build.json`, `bridge/pwa/sw.js`, and both canonical update ZIPs. This refresh is necessary source/build/package parity, not an execution release.

The branch also contains extensive prior pending read-only redesign, diagnostics, safety and planning work. That inherited work is not represented as newly implemented v2 trading functionality. It is preserved rather than reset or silently discarded.

## 3. Actual test evidence

| Test performed | Actual result | Evidence / limitations |
|---|---|---|
| New service-worker cases against backed-up original worker | **Expected failure: 3 failed, 3 passed** | `/tmp/repair-increment-sw-before.log`; reproduces defects without a real browser/provider |
| New candle-health + worker cases | **14 passed** | `/tmp/repair-increment-new-node.log`; injected transports and in-memory caches only |
| Candle-health + worker + independent indicator-reference cases | **18 passed** | `/tmp/repair-increment-core-node.log`; synthetic numeric fixtures, not live analysis acceptance |
| Command Centre + read-only presentation targeted regressions | **47 passed** | `/tmp/repair-increment-chart-node.log`; includes D1 assertions |
| Fake-MT5 bridge read-only suite | **43 passed** | `/tmp/repair-increment-history-python.log`; all terminal/order methods are in-test stand-ins |
| PWA assertions + worker behavioral regressions | **12 passed** | `/tmp/sniper-repair-increment-pwa.log` |
| Offline built-UI desktop/mobile, three loads each | **6 checks passed; 0 page errors** | `../verification/sniper-reload-repair-browser.json`; one visible Command Centre, unchanged build, STOP/settings preserved, no overflow, execution denied, typed H4 failure. Does not exercise real Windows installation or live provider |
| Full Python suite on frozen build artifacts | **226 tests completed successfully; 2 skipped** | `/tmp/sniper-repair-increment-python-frozen.log`; skipped broker integration cases are unverified, not accepted |
| Final full Node/Worker/Wrangler run | **See final verification addendum below** | No passing full-run claim until process exits successfully |
| Package, PC-page, distribution checks | **Passed** | Both ZIPs synchronized; 9 bridge copies equal dist; 11 dist files verified |
| Protected policy hashes | **3 unchanged** | Server and bridge release policies plus protected entry policy unchanged |
| Private-path inventory | **0 violations** | No runtime `data/`, logs, credential files or `.env` files selected for versioning |
| `git diff --check` | **Passed before review handoff** | Does not replace functional acceptance |

### Retained failed/incomplete runs

- First `npm run verify` exceeded the caller's 180-second wait; its child continued. It ultimately completed the Node suite with **1346 tests, 1344 passed, 1 failed, 1 skipped**. The failure was the old PWA source assertion requiring global `caches.match('/app')`, not a broker check. Worker/dry-run steps did not run after that failure. Log: `/tmp/sniper-repair-increment-verify.log`.
- The first parallel full Python run overlapped `npm run verify` rebuilding/removing/replacing `dist/`. It reported **7 failures and 1 error** from comparing served/expected page bytes or reading a temporarily missing manifest. Log: `/tmp/sniper-repair-increment-python.log`. Repeating without a concurrent build passed all runnable cases; no test was skipped or weakened to suppress these failures.
- After the first successful build, invoking the package script with no refresh flag correctly reported the then-stale package members. The explicit `--refresh` operation updated 16 members per archive, then `--check` passed.

The temporary log paths are sandbox evidence, not a promise of permanent external log storage. This record and the browser result preserve the key outcomes. Existing earlier audit records are retained unchanged as history.

## 4. Endpoint, broker, strategy and risk acceptance

- **V2 endpoints implemented in this increment: 0 of 19.** Existing guarded legacy services remain; no success-shaped production mocks added.
- **Broker integrations newly completed or externally verified: none.** No terminal login, order_check, submit, close, modify/cancel, permission change or REAL order was performed.
- **H4:** error visibility and integrity paths repaired/tested with fake transport. Actual Windows/provider availability and the screenshot's cause remain unverified.
- **Signal engine:** existing deterministic M1/M5/H1 decision preserved; D1 is supplemental validated evidence. Full D1→H4→H1→M15→M5→M1 strategy, STRONG classes, all requested strategy features and execution plans remain pending.
- **Risk:** existing independent gates and protected risk limits remain unchanged. Unit/regression results are not acceptance of a new live risk integration.
- **Execution lifecycle / target closes:** no new production order, reconciliation or floating-profit target manager. Session-realized target versus account/position floating-close semantics need explicit separation and durable implementation.
- **Dashboard:** reload/cache and typed evidence improvements implemented; backend-execution-authoritative ten-section dashboard remains pending.
- **Database migrations:** none performed or required for these cache/history fixes. Existing records/private settings not overwritten. V2 ledger/storage migration remains pending.
- **CI/CD:** local verification only unless a review PR/check link is recorded separately. No remote CI success inferred from local results.
- **Deployment URL:** none. Sandbox preview on port 4182 is an analysis-only local preview, not production or access to the owner's Windows terminal.

## 5. Rollback and installed-build verification

1. Keep the intended owner's private configuration, databases, journals, logs and STOP state backed up privately. Do not run `git reset --hard` or delete a runtime directory to roll back.
2. For repository review rollback, revert the reviewed code changes as a unit, rebuild and resynchronize both canonical packages. Preserve existing dirty work when applying a partial rollback.
3. For Windows, reinstall only a previously owner-approved package into the intended installation using the private-data-preserving updater/backup procedure. Confirm which known process owns port 8788; do not automatically terminate an unidentified process or terminal.
4. Compare `/build.json` and the served HTML `aurum-build` meta to that installation's `bridge/pwa/build.json` and intended package. An internally matching older installation is still older; cache clearing cannot install newer source.
5. The updater defaults to **main**. Do not expect an unmerged review-branch build to survive replacing it with main; do not switch the updater channel or merge an incomplete execution service as a workaround.
6. Once the intended updated files are actually served, the existing `/fresh` recovery route may refresh only app worker/cache delivery state. It must not clear localStorage, databases, private account configuration or STOP. It is not an upgrade and does not repair provider history.
7. Recheck read-only data/protection status. Never auto-rearm a prior session, reset STOP/target history or remove native broker protection during rollback.

No merge or production deployment is authorized by this interim record. Outstanding execution phases remain release blockers.

## Final verification addendum

Final `npm run verify` exited **0**. Log: `/tmp/sniper-repair-increment-verify-final.log`; exit record: `/tmp/sniper-repair-increment-verify-final.exit`.

- Build **b0f9f60c9484d**, 79 transformed modules; nine bridge copies equal the built distribution.
- Smoke: **402 passed**.
- Node: **1346 tests, 1345 passed, 0 failed, 1 skipped**, 142 test files with outbound network blocked.
- Worker runtime: **14 passed, 0 failed**.
- Wrangler **dry-run passed; nothing deployed**.
- Documentation contract: **11 passed** and OpenAPI validation passed; not counted as execution endpoint implementation.
- LOCAL ZIP: 2,638,447 bytes; SHA-256 `6dbd23a3ba34f8a15af2b9f01f174c7bb809cf71cd41c09ed37fd4b470e41d38`.
- DEMO ZIP: 2,637,887 bytes; SHA-256 `1de3f6c934d107edcc73d9974f6f683b0d35840cc57585f9001be26eef4ebcb1`.

These results approve the local regression evidence for review, not execution enablement, broker verification, Windows installation acceptance or completion of the requested project. A draft review PR is appropriate; merge/deployment and remaining execution phases are not approved.
