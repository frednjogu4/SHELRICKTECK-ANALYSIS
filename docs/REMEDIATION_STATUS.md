> Latest scope: **PAPER ONLY; no actual broker orders, including DEMO.** See [System re-audit report](SYSTEM_REAUDIT_REPORT.md) and [pre-edit implementation inventory](SYSTEM_IMPLEMENTATION_INVENTORY.md). Status: **PARTIAL / NOT ACCEPTED / RELEASE BLOCKED**. Earlier DEMO-execution mission/results below are historical and do not authorize trading or deployment.

# Remediation acceptance report

> **Superseded (14 Dec 2026):** the Sniper Entry interface described here was replaced by the single read-only Sniper Entry dashboard. Modules and tests named below that were removed are listed in [`SNIPER_ENTRY_REDESIGN.md`](SNIPER_ENTRY_REDESIGN.md). This file is kept as a historical record.

> **Subsequent DEMO-only request:** [DEMO_ISOLATION_REVIEW.md](DEMO_ISOLATION_REVIEW.md) contains the newer changes and acceptance results. Counts and build identities below are historical. Execution release remains closed pending backend/broker acceptance.

**PARTIAL — RELEASE BLOCKED. DEMO and REAL remain READ_ONLY / ANALYSIS_ONLY.**

This is a continuation report, not enterprise certification. Source changes, fixture tests, offline browser tests, build/package parity and a Worker dry-run do **not** establish native Windows recovery, real database recovery, provider availability, GitHub CI or a deployed staging release.

## Preservation and release identity

- Work remains on `arena/a3c9e72d-shelrickteck-analysis`; no branch switch, reset, history rewrite, commit, push, merge or deployment performed in this remediation.
- HEAD remains `b914e2fbec81a2fcf9dc1566d4dbd203ee4a7f17`. The local build contains uncommitted changes; its `git` field is a base-commit reference, **not a committed/deployed-source attestation**.
- Canonical MAIN build: `be3a9ea0685b8`; V2 build: `v2-239fc9164247b786`.
- Four protected owner-store byte hashes match the baseline. No owner database was opened, migrated, replaced, restored or used by a test. Hash comparison is not recovery acceptance.
- `verification/remediation/final-source-inventory.json` records the tested source inventory and protected-store comparison. Build files use repository-derived timestamps; test logs also contain sandbox clock timestamps. Those timestamps are not assertions about the user's local date.
- Both canonical ZIPs were refreshed and checked against repository sources; no installed owner package was replaced.

## Original twelve failures

Unchanged reproduction: Node 22.22.3 and Node 24.22.3 each ran the original five files with **31 tests: 19 passed, 12 failed**. Exact original names, source locations, errors and complete stacks are retained in `verification/remediation/node{22,24}-before.txt`. Locations below refer to that original reproduction.

| # | Original test / location in `tests/platform/` | Root cause and correction | Final focused result, Node22 / Node24 |
|---|---|---|---|
| 1 | `mt5-ticket-sizing.test.mjs:50` — manual market/pending rejects $1 locally | Extracted VM omitted imported `assertExecutionAvailable`. Supply explicit test-only stub for in-memory algorithm coverage; real guard remains unchanged. | PASS / PASS |
| 2 | `mt5-ticket-sizing.test.mjs:63` — explicit broker-valid lots override USD | Same missing fixture dependency; all original sizing assertions retained. | PASS / PASS |
| 3 | `mt5-ticket-sizing.test.mjs:70` — single-flight and changed ticket | Same missing dependency; original race/no-send assertions retained. | PASS / PASS |
| 4 | `mt5-ticket-sizing.test.mjs:79` — preview/send lots and minimum guard | Same dependency; original fake-preview consistency assertions retained. Not actual send acceptance. | PASS / PASS |
| 5 | `mt5-ticket-sizing.test.mjs:104` — mismatched preview/confirmation edits | Same dependency; mismatch/no-send assertions retained. | PASS / PASS |
| 6 | `restored-demo-adapter.test.mjs:27` — fresh account/permissions/masked identity | Fixture dereferences absent `#sniperDemoAcknowledgeRestart`; later assertions require old DEMO arming/preview authority. Fresh masked MT5 diagnostics repaired separately; execution adapter intentionally not restored. | **FAIL / FAIL — unresolved contract conflict** |
| 7 | `restored-demo-adapter.test.mjs:41` — REAL read-only and stale account | Same fixture fails before reaching assertions. Real/demo read-only presentation and fresh identity have separate coverage; old suite is retained, not relabelled green. | **FAIL / FAIL** |
| 8 | `restored-demo-adapter.test.mjs:49` — owner restart acknowledgement | Absent legacy acknowledgement control; test also expects a local emergency latch to clear in the restarted case. No STOP reset/rebinding authority restored. | **FAIL / FAIL** |
| 9 | `signallease-command.test.mjs:68` — manual WAIT/reversal/offline/expiry recheck | Lost selected lease/incomplete recheck handling; immutable linked reference, permanent revocation, async selection and source/time validation repaired in `src/main.js`/`signallease.js`. Fixture's valid response now carries current time rather than unrelated fixed future time. All original assertions retained; explicit future rejection added separately. | PASS / PASS |
| 10 | `signallease-command.test.mjs:83` — card locks SELL and blocks expired/reversed | Card handler failed to attach immutable direction-bound lease. Guarded click and periodic refresh retain original direction, expiry, confidence and identity; never re-enable revoked history. | PASS / PASS |
| 11 | `sniper-candidates.test.mjs:72` — closed forex then mocked next candidate | Extracted VM omitted release guard. Test-only stub restores isolated algorithm coverage; added separate real-guard zero-send regression. No production guard removal. | PASS / PASS |
| 12 | `sniper-sizing.test.mjs:45` — mode-specific sizing explanation | Missing expected initializer boundary caused extracted VM syntax failure. Restore named idempotent **read-only** composition boundary, not the old execution controller. | PASS / PASS |

Final original-five-file run: **33 tests, 30 passed, 3 failed** on each Node version. The two added tests prove real release-policy rejection before any fake send. Logs: `node{22,24}-original-issues-final.txt`. Nine original failures now pass; the remaining three are release blockers. No original test/assertion removed, skipped or relaxed. Explicit VM dependency injection and valid-time fixture correction are test changes and are not represented as production execution acceptance.

## Additional verified findings and repairs

| Finding | Repair / regression evidence | Outcome |
|---|---|---|
| V2 default wildcard binding exposed a locally bootstrapped simulation API | `server/v2/server.js` defaults loopback; strict port validation before private journal creation; wildcard requires both explicit host and preview opt-in. `tests/v2/local-binding.test.mjs`. | Focused PASS; preview capability is not enterprise RBAC |
| Large finite synthetic account values approved infinite units/planned loss | `server/v2/risk.js` rejects nonfinite intermediates, units/loss and over-budget results; explicit `executionAuthorized:false` on pass/deny. `risk-overflow.test.mjs` covers both directions and protected boundaries. | Focused PASS; simulation only |
| Python position helper accepted malformed containers and coerced bool/string/float limits | `bridge/risklimits.py` accepts list/tuple evidence and exact integer requested limits only. `tests/test_risklimit_evidence.py`. | PASS; historical compatibility cap10 is **not** canonical cap1 |
| Two provider error messages reached HTML sinks unescaped | Escape both real assignments in `src/main.js`; regression evaluates the assignments in JSDOM without broker invocation. | PASS; not a full XSS certification |
| MT5 displayed identity could be unmasked, stale or falsely monetized | Require actual fresh verified transport/account evidence; mask display identifier, require explicit currency and finite typed monetary values; use independent account binding only if supplied. | PASS; legacy Deriv identity audit remains open |
| Recheck accepted missing/future/stale/regressed provider timestamps | Reject and permanently revoke reference; never renew original expiry/confidence. | PASS |
| Lease integration changed context-only/incomplete button labels | Preserve `No trade plan` / `INCOMPLETE` while retaining disabled/click guards. | Focused PASS; initial two full-run regressions recorded |

New `restored-readonly-adapter.test.mjs` exercises the actual-page initializer: idempotency, inert text rendering, read-only execution controls, unchanged STOP/settings, no broker transport access and cancellation/discard of late results on page disposal. It does not turn the three old adapter tests into passes.

## Final-source local gates

Evidence directory: `docs/verification/remediation/`. Counts overlap and must not be added together.

| Gate | Result / evidence |
|---|---|
| Node22/24 targeted remediation, original algorithm coverage, real release denial, identity, XSS, risk, rollback and read-only adapter | **49/49 PASS each**, `node{22,24}-targeted-final.txt` |
| Security/headers/auth/CSRF/relay/store preservation/staging/V2 API focused gate | **53/53 PASS**, `security-final.txt` |
| Python after final ZIP synchronization | **252 run, OK, 2 skipped**, `python-final-packaged.txt`; skips are not native Windows acceptance |
| Worker runtime | **14/14 PASS on Node22 and Node24**, `worker-final.txt`, `worker-node24-final.txt` |
| Worker dry-run | PASS, `worker-dry-run-final.txt`; explicitly no deployment |
| Dependency audit | **0 known vulnerabilities**, `dependency-audit-final.json` |
| MAIN + V2 build | PASS; final build output in `node22-final-source.txt` |
| Canonical ZIP parity | PASS, `packages-final.txt`; no owner installation changed |
| Chromium desktop/mobile | **2 cases / 42 navigation transitions / 0 page errors / 0 broker mutation requests**, `browser/results.json`; offline intercepted real Worker handlers, providers/sockets blocked. Four-pane device-offline fixture is not TradingView/provider availability acceptance. |
| Full final-source Node22 / Node24 | **Each: 1930 tests, 1926 passed, 3 failed, 1 skipped; exit 1.** Exact logs `node{22,24}-final-source.txt`. Only the three preserved legacy adapter cases fail. |
| Protected owner stores | **4/4 unchanged**, `final-source-inventory.json` |

Initial full runs each had 1919 tests: 1913 passed, 5 failed, 1 skipped, including the two subsequent UI label repairs. A later intermediate Node24 run was explicitly stopped because source changed during the run; it is not acceptance evidence. First parallel Python run hit stale ZIPs while the build changed; all three package-parity failures were corrected by refreshing packages, then the complete Python suite was rerun successfully. Prior failed/incomplete logs are retained.

## Remaining acceptance and publication blockers

1. **Three preserved failing restored-DEMO tests.** Do not restore old arming, execution or restart acknowledgement to obtain green. A separately reviewed contract migration of these obsolete tests/UI semantics is required; this report does not silently rewrite their expectations.
2. **Unified analytical risk is incomplete.** Five engines are not semantically equivalent: legacy gross RR1/fixed-stake exceptions and cap10 compatibility differ from protected netRR2/cap1. Equity/day-start/drawdown, loss-history, pending/reserved exposure, broker economics and provenance need shared strict contracts and cross-runtime vectors before consumer migration. See `UNIFIED_RISK_CONTRACT.md`.
3. **Architecture/security review remains partial.** Large main integration monolith, parallel adapters, legacy credential/identity/coercion paths, network RBAC and provider freshness/timeout equivalence are not fully certified by focused tests. V2 seven-timeframe market research and synthetic simulation are distinct systems, not a unified proven-live Sniper product.
4. **Native Windows/MT5 recovery unavailable here.** Linux sandbox has no PowerShell/native Windows/owner terminal. Runtime startup, interruption, update/rollback, ACL/firewall and owner installation acceptance cannot be truthfully claimed. No installation replacement or owner process termination performed.
5. **Actual DB/RLS/backup/migration acceptance unavailable.** Temporary SQLite/JSON backup/restore fixtures pass; owner cold-state, independent receipt, isolated real restore, migrations/interrupted transactions and PostgreSQL/RLS tests are outstanding. No owner DB touched. Cloud append-only/RLS findings remain open.
6. **Cloudflare staging blocked.** No configured local Cloudflare token/account. Sanitized GitHub environment evidence shows zero required reviewers and no branch protection policy; development staging workflow intentionally refuses this. External Workers Builds mappings/auto-publication are not verified or controlled. No blind push to discover whether it publishes. Do not disable protection or request tokens in chat.
7. **No matching-SHA GitHub CI/deployment.** Latest branch run queried is failed on an older SHA (`current-branch-ci.json`); no CI exists for these uncommitted changes. `gh pr list` returned no currently open PR for the queried head despite the Arena-managed session status; no PR was opened, closed or merged to resolve that metadata discrepancy. Postdeploy health/assets/API/auth/DB/log/SHA/rollback checks have not run because nothing was deployed.

The requested all-gates-passed reviewed commit/push/staging step is therefore **not authorized by the achieved evidence**. No production changes were attempted. No commit URL or staging URL can honestly be supplied for these local repairs.

## Completed final-source regression outcome

Both complete Node runs finished with **1930 tests / 1926 passed / 3 failed / 1 skipped**. Both exit nonzero. The only failing test file is `tests/platform/restored-demo-adapter.test.mjs` at original lines27,41,49; the two context-only/incomplete UI regressions no longer fail. Node22 `npm run verify` passed its MAIN/V2 build and smoke stage, then correctly stopped on the nonzero test result; its later Worker/dry-run stages did not execute within that chain. Independent Worker tests passed on both Nodes, and the separately executed dry-run passed; those are diagnostic evidence, not a waiver of the failed verify gate.

Post-run comparison (`verification/remediation/preservation-final.json`) confirms **437 source files unchanged** from the recorded test-start inventory, and **4/4 protected store hashes unchanged**. `git diff --check` passed. Dist verification and PC-page byte parity passed (`dist-final.txt`, `local-page-final.txt`). Both ZIPs rechecked in sync after testing. No commit, push, deployment or merge followed these failed release gates.
