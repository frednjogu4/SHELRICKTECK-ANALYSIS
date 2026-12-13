# System re-audit and controlled remediation

> **Continuation acceptance update:** See [REMEDIATION_STATUS.md](REMEDIATION_STATUS.md) for the original-twelve issue table, final-source evidence and explicit blockers. Earlier counts/build identities below are historical, not final acceptance. Nine original failures now pass; three legacy DEMO adapter tests remain failing. Both DEMO and REAL stay READ_ONLY / ANALYSIS_ONLY; no commit/push/deployment.


## Stage 1 — authority, repository references and audit-before-code

Both DEMO and REAL broker accounts remain READ-ONLY. ANALYSIS_ONLY stays binding. Paper simulation is not broker DEMO and grants no broker permission. No owner-data migration, installed-app replacement, broker order/modify/close, STOP reset, production change or unverified deployment is authorized.

The platform-managed branch is fixed at `arena/a3c9e72d-shelrickteck-analysis`; cannot create/switch to the requested rebuild/remediation branch in this session. All edits stay here. Other branches/PRs are inspected only, not merged/deleted/rewritten. Prior committed and dirty work is preserved. Snapshot of prospective edited sources and original risk engines: `.arena/reaudit-before/source.tar`.

Verified `origin/main` is `b87ad655630206e192936b67fe8c07ca5d5e4cc9`. Current local HEAD is `b914e2fbec81a2fcf9dc1566d4dbd203ee4a7f17`, diverged by5local/26main commits (many main merge/upload commits), plus preserved dirty repairs. The reference rebuild branch is0ahead/2behind main, no branch-only file delta according to GitHub compare. It does not contain a new branch-only rebuild to integrate. No dirty-tree merge, stash, branch switch, force push or history rewrite performed. GitHub fetch updated remote references only; source files unchanged.

Actions run48192154116 is on that main SHA. Node22 and24 fail at build/test/dry-run; install and dependency audit pass; dist parity is skipped downstream. Python3.11/3.13 pass. Run metadata saved in `docs/verification/reaudit/actions-run.json`. Attempted log download failed because the signed logs endpoint is outside allowed network access (`results-receiver.actions.githubusercontent.com`, EOF). Do not claim remote traces were read: reproduce locally and keep remote-log access as a blocker. Latest preceding local full gate:1828tests/1784pass/43fail/1skip, with16of the original59failed cases already repaired and9new tests. These local changes were not included in the merged PR.

## Reproductions before edits

- `hosted-scan-before.txt`:63pass/6fail. All six exact failures are provider-provenance naming: actual `AURUM cloud` versus canonical `Shelricktech cloud`. Candle computations, cache and outage assertions reach the expected error state, but inconsistent diagnostic names break UI/source contracts. Fix source labels, not provider data or tests.
- `security-news-before.txt`:10pass/4fail. Credential forms incorrectly disable password-manager semantics; tokens must remain autocomplete-off and broker passwords must not be app-persisted. News rescheduling fails to supersede a prior event; notification dispatcher references an unavailable helper in extracted integration contract; generic informational success notifications fabricate BUY direction/zero confidence. Root-cause code review precedes fixes below.
- Whole canonical hosted-main tests will be reproduced unchanged next; no test expectations will be weakened or skipped.

## Prioritized repair plan

P0 preserve ANALYSIS_ONLY and both-account mutation denial, private runtime hashes and all previous work. Review upstream differences before synchronization. Keep failing builds off staging; do not merge unfinished PRs.

P1 independently reproduce and repair user-visible data/provenance and notification-contract defects; add behavioral security regressions. Correct credential form semantics without secret storage or new broker authority. Keep daily index context separate from intraday analysis. Preserve source identities and exact reversible historical amendments. Re-run targeted safety and unchanged existing tests.

P1 audit source/dependency ownership, persistent stores/migrations, CI/deployment and all relevant active branches. Inventory is not semantic verification. Never delete overlapping engines before numerical and behavioral equivalence tests. Document canonical versus legacy/experimental responsibilities.

P2 next failure clusters: hosted-main integration, restored identity/STOP/read-only presentation, linked signals and sizing. No order submission will be enabled merely to satisfy an older mutation-oriented fixture; such conflicts must be explained and resolved without weakening release restrictions.

P2 validate portable risk/data contracts and consistency vectors using fake test fixtures, not live broker state. Backup/restore tests must use isolated temporary databases and a verified restoration path before any owner migration. No fake backups or production recovery claims.

P3 run actual Node22/24, Python, main/V2, Worker, security, data, backtest and browser checks; synchronize canonical ZIPs; independently verify private hashes, artifacts and rollback provenance. Only validated reviewed work may be committed/pushed once external publication is gated. Cloudflare staging needs verified account/target/authentication, successful CI and post-deploy SHA/health/assets/log/auth evidence; production remains separately approval-controlled.

## Report structure

Findings, reasons, changes, executed tests and unresolved blockers will be appended by implementation stage. Completion requires all owner acceptance conditions, not just builds or documents. Existing native Windows, provider, database restoration, RBAC and cloud access gaps remain UNVERIFIED until actually tested.

## Isolated backup/restore implementation plan (before code)

No owner backup, live database connection or restoration will be claimed. Existing SQLite owner DB/WAL/SHM remains hash-protected; no migration is justified yet. Add an explicit-path cold-file backup/verification/restore utility and test it with temporary SQLite/JSON/journal fixtures only. It must require cold-snapshot confirmation, reject symlinks/path traversal/SQLite sidecars/changed source files, retain byte hashes, verify copied SQLite integrity and JSON/journal parsing, require an independently supplied manifest hash on verification/restore, use private permissions and never overwrite a destination. Interrupted output remains marked incomplete and must not be accepted as restored. No automatic database startup, credential import, intent replay, STOP reset or installed-app replacement. Checksums detect corruption, not source authenticity or true live quiescence. Operator must separately establish a cold source and keep the receipt privately. This is tooling evidence, not evidence of an owner backup/restoration.

### Follow-up hosted-main reproduction

The unchanged whole hosted-main baseline completed82tests/70pass/12fail after the shell timeout (child process continued; not rerun blindly). After initial provenance repairs:75pass/7fail. Three remaining Market State cases had already validated all timeframe/candle values and failed only the `AURUM API` provenance label. One Gold confidence case likewise fails only the older-server brand name. The silent-feed test stops before evaluating freshness because the public diagnostics omit `markets.busy`/`markets.started`; add actual bounded counters at the existing single-flight scan boundary, not fake readiness. Two broker-hub cases access absent historical UI controls and remain a separate integration repair, not permission to enable execution.

## Node22/24 gate and next root-cause increment (before edits)

Both full runners completed on the bfec4129faa2b build:1833tests/1809pass/23fail/1skip. Node22 `npm run verify` exited1 at tests, so its downstream Worker/dry-run were not reached; Node24 `npm test` also exited1. Independent V2 270/270, Worker14/14 and dry-run passed. Python250tests/2skipped passed. Smoke402passed. No waived failures.

Root causes: four read-only module suites cannot import `currentFallbackReading` from the restored hosted scanner; actual restored main has no analysis panel/mount although dedicated module exists; execution deck remains visibly advertised despite denial. Add a shared conservative freshness projection, mount the existing read-only analysis controller against genuine preferred scan data, and hide the unavailable execution configuration as inert/disabled compatibility markup. Do not add broker dispatch, arm, submit, STOP acknowledgement/reset or execution adapters. Historical mutation fixtures requiring an enabled release are not authority to implement those paths.

Browser retry with local Chromium libraries succeeded on the built root app:desktop1440/mobile390,42navigation checks,zero page errors or broker-mutation requests. Requests intercepted through the actual read-only Worker with provider outage; no live-provider or deployment claim. Initial launch error (missing libnspr4) retained; resolved via existing `/tmp/al2023/lib`, no system security changes. Four private store byte hashes match the preserved pre-enterprise baseline. New risk/architecture/security registers identify SQL append-only limitations, divergent legacy risk scopes and V2 nonloopback default; these are open findings, not completed consolidation.

## Implemented read-only repair increment

**FOUND / PROBLEM:** Restored `hostedscan.js` did not export the freshness projection imported by four existing read-only module suites; those entire files failed before running nested tests. Restored main also never mounted the existing analysis controller. Adding the export exposed a genuine browser transport defect: `normalizeCandles` coerced boolean prices and filtered corrupt rows before caching, unlike the strict canonical provider validator. Deriv account switching reused stored accounts immediately and guessed non-demo as REAL.

**CHANGED:**

- Added `currentFallbackReading`: conservative unknown/stale/future/invalid-clock withholding, no historical object mutation, provider errors retained, daily context kept distinct and resumed-close withholding reused. No broker authority.
- Public WebSocket candle responses now run the canonical whole-series validator before cache admission. An invalid series is rejected, not repaired by dropping rows. Public standalone legacy normalization helper is retained for compatibility; transport boundary is strict. Malformed/empty remains the existing no-data error category.
- Actual main mounts `mountSniperAnalysis` with preferred genuine-provider scanning, bounded retryable UI and pagehide disposal; symbols come from the existing catalogue. One visible analysis action; older trigger retained hidden for compatibility. Unavailable execution deck is hidden/inert and independently disabled. Emergency STOP remains accessible. No arm/execute/close/STOP-release path added.
- Added shared conservative system-status projection. Deriv switching invalidates presentation, fetches fresh account evidence, requires explicit recognized account mode, checks contradictory flags and discards superseded/account-changed responses without changing saved account data. Missing/failed evidence stays pending, not REAL by default.
- Retained exact reversible historical manifest amendments for all changed restored/safety source files. Historical baseline hashes and earlier patch chain remain unchanged. No history rewritten.
- Added seven focused re-audit regressions overall, including typed confidence/news metadata/credential semantics and nested strict-timestamp/whole-browser-series vectors. Existing tracked tests are unchanged (`git diff --name-only -- tests` empty).
- Refreshed both workspace update ZIPs and PC assets to the current build; did not replace an owner's installation.

## Final executed verification for this increment

Main content ID **`bbbf9b77781cc`**; V2 **`v2-4b94007f9f382268`**. Local Git HEAD remains `b914e2fbec81a2fcf9dc1566d4dbd203ee4a7f17` with dirty repairs; content ID is NOT a newly committed/deployed SHA. Exact source/ZIP hashes: `verification/reaudit/artifact-hashes.json`.

| Gate | Actual result | Evidence |
|---|---|---|
| Node22.22.3 `npm run verify` | **1912tests /1899pass /12fail /1skip**, exit1 at tests; build and smoke402passed | `node22-repaired-full.txt` |
| Node24.22.3 `npm test` | **1912tests /1899pass /12fail /1skip**, exit1; same12failed case names | `node24-repaired-full.txt` |
| Re-audit first full run comparison |1833/1809pass/23fail/1skip →1912/1899pass/12fail/1skip;0new failed case names. Four formerly import-failing files now execute nested tests; denominators differ | `failures-before-readmodel.json`, `failures-final.json` |
| Hosted-main actual integration |All82hosted cases pass within each final full run, including silent-feed diagnostics, provenance and both mounted read-only hub cases | final full logs |
| Focused browser transport/read model/read-only safety + rollback |150/150pass | `readmodel-third.txt` |
| Actual-page mounted/typed-series follow-up |5/5pass | `mounted-analysis-final.txt` |
| Focused security/persistence/staging contracts |58/58pass | `security-final.txt` |
| V2 suite |270/270pass; unchanged V2 source additionally covered by both full runners | `v2.txt`, final full logs |
| Independent Worker + Wrangler dry-run, Node22 AND24 |14/14Worker each; dry-run exit0. **NOT deployment** | `node22-worker-dryrun-final.txt`, `node24-worker-dryrun.txt` |
| Python |250tests,2skipped,OK (248pass). MT5/websocket fakes only, no broker send | `python-final.txt` |
| New cold backup/restore fixtures |8/8pass, included in Python count; no owner backup/restore | `backup-restore.txt` |
| Dependency audit |0reported vulnerabilities | `dependency-audit.json` |
| Desktop/mobile Chromium |1440/390px,42navigation checks, retryable unavailable analysis and hidden/inert execution deck; zero page errors/broker mutation requests | `browser/results.json`, screenshots |
| Historical rollback source chain |3/3pass, exact baselines and prior amendments retained | `rollback-final.txt` |
| Dist / PC / two canonical ZIPs |parityPASS, source/artifact hash recheckPASS; no installation replacement | `dist-final.txt`, `packages-final.txt`, `packages-check-final.txt`, `artifact-hashes.json` |
| Four protected private SQLite/owner/sidecar files |all byte hashes unchanged after final full runs; no live DB open/restore | `private-preservation.json` |
| Staging configuration |static validationPASS; ownership/credentials/live mapping/SHAUNVERIFIED | `staging-config.txt` |

Counts overlap; do not add focused tests to full-suite totals. Initial failed logs retained. `npm run verify` does not proceed to Worker/dry-run after tests fail; independent commands are diagnostic coverage, never a release waiver. Python log messages containing `REAL fill` are mocked scenarios, not actual broker operations. Browser tests intercept requests through the actual read-only Worker with unavailable providers, not live-market/deployment acceptance.

## Remaining12failures: root-cause register (all OPEN, none waived)

Full case names, locations, errors, source-log hashes and per-case categories: `verification/reaudit/failures-final.json`.

1. **Five manual ticket sizing/preview tests plus one actual Sniper-entry test:** VM-extracted functions reference the real `assertExecutionAvailable` guard, but their isolated contexts omit it (`ReferenceError`). Several expectations intentionally reach a mocked send/fill, incompatible with enabling those flows in this release. Keep production guards; next safe work is separate pure read-only planning contracts and dependency-complete fixtures, not removing authorization or exposing execution.
2. **Three restored-DEMO adapter tests:** setup accesses absent `sniperDemoAcknowledgeRestart` and expects an adapter which was not restored/mounted. It must not be reintroduced as an arming/STOP-reset mechanism. Missing historical UI integration remains an explicit unresolved conflict, not automatically passed.
3. **Two linked-signal defects:** manual analytical re-check still accepts a WAIT/reversal in the extracted integration, and signal-card selection lacks the expected direction-bound lease. These are real unresolved analytical-contract defects, not merely release-policy conflicts. Next repair must invalidate stale/reversed/empty links without adding a mutation handler.
4. **One sizing-guidance test:** slices source up to absent `initializeRestoredDemoSniper`, then parses unrelated functions as one expression (`Unexpected token function`). Actual production module/build parses successfully. Extract a stable pure guidance integration seam rather than inserting a fake adapter or weakening the assertion.

The pre-existing Node skip is the API risk-reservation lifecycle case: no order passes the order check, so no reservation can be made through the API. It is NOT reservation lifecycle acceptance. The two pre-existing Python skips are owner-Windows MT5 integration cases; no actual owner broker test was run. No skips were added to hide a failure. Platform-specific acceptance remains unverified.

## Consolidation / security / recovery / deployment verdict

Final inventory expanded to include root build/config/launchers: **444files,962heuristic dependency references,3exact duplicate groups**.53branch comparisons preserved:36behind/16diverged/1identical. These are a static census and read-only branch inventory, not a semantic certification. Shared policy/config distribution copies are intentionally retained; no engine/branch/history deletion. Rebuild comparison0ahead/2behind has no branch-only content to blindly merge. Local/main divergence remains5/26 plus dirty repairs.

`REAUDIT_ARCHITECTURE_SECURITY_REGISTER.md` and `UNIFIED_RISK_CONTRACT.md` document actual canonical/legacy/prototype boundaries and ununified risk checks. Legacy RR1/fixed-stake exemptions, cap10 helper, missing full loss-history/drawdown completeness and simulation-vs-broker numerical assumptions cannot be represented as one enterprise-certified gate. SQL own-row UPDATE permissions contradict historical append-only comments; service-role/cascade behavior also prevents an immutable-history claim. No cloud migration ran. `VERIFIED_COLD_BACKUP_RESTORE.md` describes the tested isolated utility and restore-first limitations.

**BLOCKED:**12failed Node cases; full canonical Command Centre mounting/consolidation, complete seven-frame feature/analytics/journal acceptance, unified risk vectors, exhaustive security/RBAC/secret/export/upload review, actual PostgreSQL/RLS migration+restore tests, native Windows/startup/updater/rollback, live provider/reconnect/outage semantics, real private recovery, actual cloud account/build mappings and matching-SHA staging/rollback remain incomplete or UNVERIFIED. The V2 local startup nonloopback default remains an open security finding. No production approval, push, commit, merge or deployment in this increment. Existing remote site is not claimed updated.

**Final verdict: PARTIAL / RELEASE BLOCKED / NOT ENTERPRISE-COMPLETE. DEMO AND REAL READ-ONLY, ANALYSIS_ONLY.** Both update ZIPs are workspace artifacts under this verdict, not approved production releases. Private data/STOP/uncertainty preserved; no owner process terminated.
