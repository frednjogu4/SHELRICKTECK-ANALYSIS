# Enterprise architecture audit and prioritized remediation plan

## Authority, preservation and access

The latest directive requires **REAL read-only**, superseding earlier optional-REAL product scope. No native mutation, DEMO/REAL order, STOP reset or permission change is authorized for this audit. Current canonical ANALYSIS_ONLY release remains binding; the pending guarded-order prototype stays dormant/unmounted.

Work uses the existing separate Arena branch `arena/a3c9e72d-shelrickteck-analysis` (session disallows creating/switching branches). Main/history/tags remain untouched. Starting HEAD `b914e2fbec81a2fcf9dc1566d4dbd203ee4a7f17`; draft/open PR88 remote head remains `d8fefd556256615756fd7e4bf2b58650023bdb55`. Prior local uncommitted work and all tracked/untracked source were snapshotted under `.arena/enterprise-before/source.tar`; four recorded private/runtime hashes were checked unchanged before implementation. No owner store is opened for migration.

Verified GitHub repository/default branch/PR/Actions read access; default main. Previously checked branch protection/secret-list endpoints returned403. Cloudflare CLI was rechecked and is **not authenticated**; host policy prevents direct Cloudflare API/Worker access. Staging configuration agreement is not verified live ownership. Production target remains unverified. Native Windows/MT5/Exness/Deriv broker sessions are unavailable here. Existing Linux previews are not broker acceptance. Potential credential-like environment names previously reported still require private owner investigation; values are not copied or tested.

No push while full gates fail or external Workers Builds publication remains uncontrolled. No production deployment, no temporary Cloudflare substitute account, no tokens requested in chat.

## Audit method and coverage

`docs/verification/enterprise/module-inventory.json` enumerates **258 source files** across main frontend, Node API/libraries/pipeline/V2, MT5 Python bridge, Cloudflare, scripts, local V2 and workflows, with byte/line/hash metadata and filename-associated test hints. Excludes generated app copies, dependencies, runtime/private stores and historical logs. There are no exact-byte duplicate source groups in that enumeration. Similar-purpose modules are **not** thereby proven semantically identical. Filename test association is a heuristic, not coverage evidence. This is a full static module census plus targeted architecture/defect review—not a claim of semantic/security verification of every line or every integration.

Reviewed architecture contracts, boot/session flow, main overview/status, local request/session security, Worker routing, source identities, broker account/STOP/risk/reconciliation boundaries, scanner/data/indicator/AI/supervisor/journal/backtest paths, persistence/logger implementations, launchers/builds/workflows and retained failure receipts. Native, external-provider, cloud account/logs/DB/RBAC/production acceptance remains unverified.

## A–J platform capability and gap map

| Domain | Existing implementation / audited boundaries | Confirmed gap / remediation boundary |
|---|---|---|
| A Shared architecture | Canonical `index.html`+9,184-line `src/main.js`; Express `server/app.js`; separate smaller Worker; local V2; local session/capability security | No single versioned platform status contract across these surfaces; opaque runtime/source agreement. Implement shared allowlisted read model and connect **main app**, Express, Worker, V2. Do not invent central verified-human auth/RBAC. |
| B Market intelligence | `marketdata`, `marketstate`, `hostedscan`, server deterministic analyzer/forex/risk-intelligence, seven-TF research, indicators/closed-candle/news policies | Multiple indicator/freshness models; public ticks are not independent executable bid/ask; missing provider/OOS acceptance. Preserve existing calculations pending reference-vector tests, not consolidate by deleting code. |
| C Command centre / DEMO | Historical main view; independent synthetic V2; scanner signal APIs; pending exact-order prototype; native DEMO management boundary | Broker-confirmed DEMO adapter/position reconciliation not end-to-end accepted. Do not relabel synthetic model or reference signals as DEMO trades; no REAL send activation. |
| D Risk | Shared `bridge/entry_policy.json`; JS entry/risk gate; Python risklimits; signal/management STOP gates | Several projections/engines need consistency tests and migration plan. Readiness reporting will use canonical numeric policy and release denial, not create another execution approval engine. |
| E Supervisor | Deterministic `src/supervisor.js`; server pipeline agents/risk/boss; native supervisorgate; V2 readiness | Advisory confluence is not an autonomous AI authorization service. Add explicit shared advisory posture; broker auth/risk evidence and independent owner authority remain required. |
| F Analytics | Execution-quality journal, paper replay, durable signal SQLite, backtest/setups and strategy stats | Live linked fills/cost completeness/OOS results unavailable. Legacy JSON usage rows without `day` hit a Date/number mismatch. Fix non-destructive legacy reads and regressions; do not fabricate profitability. |
| G Broker connectivity | `bridge.js`, MT5 identity/permissions/connection modules; Python account gate; Deriv transport/proxy/PAT helpers | Duplicated transport/runtime paths require ownership consolidation; no native terminal available. Identify status independently of socket and retain fail-closed account/STOP/protection boundaries. |
| H Security | Local same-origin/token boundary; immutable release locks; structured logger; transient vault; Worker denial/rate limits | Not a production multi-user RBAC/encrypted cloud relay. Logger string redaction lacks credential families and bounded cyclic handling; harden without logging raw values. Environment-name exposure remains owner action. |
| I Infrastructure | Locked builds, CI, staging gates/SHA checker, private SQLite/JSON, Windows safe update/diagnostic scripts | Full suite remains failing; external Workers Builds can publish outside Actions. No cloud auth/ownership/Windows acceptance or production config. No commit/push/deploy claim until gates/access verified. |
| J User experience | Legacy main application is the actual deployed asset; newer isolated V2 design is not it | Scope must reach main overview. Add responsive read-only platform operations panel to **root entrypoint build**, freshness/error/loading states and explicit blocked/unverified capabilities. No replacement of working modules. |

## Ten-category findings

1. **Broken functionality (confirmed):** `store.usageToday` passes `Date.parse(...)` (number) into `todayKey`, which calls Date methods; valid legacy rows with no `day` can throw. Reproduce using a temporary store; no owner file changes.
2. **Incomplete integrations (confirmed absence of acceptance):** native DEMO/order reconciliation, verified-human auth/RBAC, encrypted local-cloud relay, hosted private DB/continuous scanner, authenticated Cloudflare deployment, native Windows tests. Not represented as implemented.
3. **Duplication:** no exact-byte duplicates in the source census. Similar-purpose indicator engines, scanner generations, security/status projections, alternate website/API/bridge launchers are architectural overlap; semantic duplication remains a migration investigation, not permission to delete.
4. **Incorrect flows:** local API, Worker subset and synthetic V2 report divergent health/source models. New shared diagnostics must never elevate a public response or client flag into account/trade authority.
5. **Security:** logger string regex covers some provider formats but not all common credential families, and recursive object traversal is unbounded. Harden redaction/limits; test opaque sensitive fields and malicious object shapes. This is not certification of authentication or secret storage.
6. **Persistence:** valid legacy-date bug above; JSON debounce/single-process atomic writes and capped history are not a financial ledger or tested backup system. Add no migration, compaction or owner-data rewrite. Cross-process SQLite ownership and unknown-order recovery remain essential.
7. **Performance:** largest sources (9,184-line main, 3,444-line MT5 bridge, 1,302-line Express factory), multiple polling/scanning paths and repeated indicator calculations are hotspots **by structure**, not measured latency bottlenecks. New diagnostics must be bounded/non-overlapping and stop on disposal. Do not claim speedups without benchmarks.
8. **UI/UX:** published main app still lacks the newer local V2 workflow improvements. Implement additive main overview platform status with accessible loading/stale/unavailable labels, no invented prices/operational broker controls.
9. **Deployment:** known source-vs-published mismatch, missing Cloudflare authentication, failing Actions, uncontrolled external publishing, unverified production target. Latest staging-gate changes are local only. No deploy through failed gates.
10. **Tests:** broad unit/integration suite exists but 59 retained failed-case names span mismatched UI generations and real behavior. Some tests target absent newer DOM/test hooks, so a failed test is not by itself proof of a broker defect. Keep tests intact and classify causes; add regression tests for actual new boundaries/defects. Filename hints do not establish missing coverage.

## Prioritized implementation sequence (recorded before code changes)

**P0 safety/preservation:** retain all existing work/data, REAL read-only, no unverified execution/deploy. No history rewrite. Inventory/runtime/source backup and actual access checks above precede code.

**P1 verified cross-platform repairs in this increment:**
1. Reproduce/fix legacy usage-date crash without data migration; invalid unclassifiable rows fail closed, never silently waive budget history.
2. Reproduce/harden bounded secret redaction, preserving log shape and known callers; no raw opaque values or credential-like strings in logs.
3. Implement one versioned public-safe platform status contract shared by Express, Worker, V2 and main frontend. Separate process availability, content identity, deployment identity, missing evidence, canonical risk requirements, real-read-only policy and supervisor advisory posture. No new authentication/permissions authority.
4. Mount responsive institutional operations/readiness panel in root `src/main.js` entrypoint—not only Sniper/V2. Relative read-only requests with deadlines, no overlapping polls, stale withdrawal, page-disposal cleanup. Main built assets must actually include it. No broker/AI automatic actions or made-up market data.
5. Add behavioral regressions for contracts, authorization/mutation denial, main DOM integration, stale/disposal handling, risk-policy projections, persistence and redaction. Preserve exact rollback provenance using existing reversible amendment mechanism, original hashes and unchanged integrity tests.

**P2 acceptance backlog:** root-cause retained failures incrementally; normalize shared analysis/risk models with vectors; real owner-auth/RBAC/encrypted transport; privately backed/restored native DEMO acceptance; broker order/position/SLTP evidence; externally verified OOS analytics. Do not bulk-rewrite legacy modules for green tests.

**P3 release:** only after all applicable gates pass, inspect full diff/secrets/generated artifacts; focused commits to this branch; non-force push and remote SHA match; protected staging deployment and health/SHA/assets/log/auth/DB verification. Require production target ownership, approved main, verified prior version and explicit release approval. Access/gate failures leave changes preserved and deployment blocked.

## Database and rollback plan

No DB schema changes or owner backups/restores performed. Temporary test stores only. Existing four runtime/private files remain hash checked; owner stores/logs/credentials/STOP/journals are not rewritten. Before any future database work: cold private backup DB/WAL/SHM, settings, intents/history and STOP; verified separate restoration; explicit versioned migration and rollback preserving newest unknown intents with no replay. Source rollback reverts only reviewed code and rebuilds source packages, never installed data. Production rollback requires actual verified prior Worker/account/version, unavailable here.

## Deliverables and evidence boundaries

Module census above, this audit/plan, scoped main-and-runtime implementation, executed test receipts, final report and outstanding blocker register. Overall enterprise completion and broker/cloud verification cannot be claimed from offline fixtures or code existence. New report will distinguish implemented/tested, blocked and unverified A–J work. No successful synchronization or deployment claim when gates fail.

## Implementation follow-through (local source; release remains blocked)

The audit/plan above was written before this increment. Subsequent implementation:

- Reproduced and repaired legacy usage-date crash without rewriting historical data; invalid accounting dates fail closed.
- Reproduced and repaired supported free-text credential leakage and cyclic audit recursion; Node/Worker now share bounded output redaction.
- Added versioned read-only platform contract to existing-auth Express/V2 routes and public-safe Worker route. Trusted factories supply existing canonical policy; missing/invalid/loosened policy yields no numeric requirements. Content identity and deployment SHA remain distinct.
- Mounted ten-domain responsive operations panel in **canonical main root** with deadline, non-overlap, stale/error withdrawal and page-disposal cleanup. No broker authority, measured balance, production market fabrication or REAL execution.
- First full run exposed a new cross-boundary static policy import; removed it from the portable contract, added missing/invalid-policy regression and passed unchanged static package-import tests. Existing dynamic server policy-loader still requires bridge policy; canonical ZIPs contain it, but server-only/native installation acceptance is not established.
- Added 30 behavioral enterprise tests. Final targeted cross-platform run: 119 passed/1 existing skip/0 failed (120 total). V2 270 passed; Worker14 passed; Python242 run/OK/2 existing skips. Offline actual Chromium main-root desktop/mobile:42 navigation checks,0 page errors,0 broker mutations. Source build/package parity and Wrangler dry-run passed; not a deployment.

Completed full-suite totals, exact retained failures, final build IDs/hashes, private preservation and release decision are recorded in `docs/ENTERPRISE_DELIVERY_REPORT.md` and `docs/verification/enterprise/`. The initial full run was failing; no overall green gate is claimed. The ten-domain UI is a transparent diagnostic foundation, **not completion of all A–J capability gaps**. `docs/ENTERPRISE_BLOCKERS.md` keeps each acceptance and owner/access boundary open. No installed application or public staging site was replaced.


## Subsequent verified remediation

`docs/RELIABILITY_CONTINUATION.md` documents the next audit-before-edit/source-preserved increment: exact async host/document lifecycle guards, consolidated honest external-chart transport, retained timeframe and text-only symbol labels. Sixteen previous failing cases repaired;9 new regressions. Latest completed full gate1,828 total/1,784 pass/43 fail/1 existing skip. Remaining 43 cases are enumerated, not waived. No source authority, REAL execution, owner-data migration or deployment enabled. Latest main build `baaeee3c1b1cd`; local review only.
