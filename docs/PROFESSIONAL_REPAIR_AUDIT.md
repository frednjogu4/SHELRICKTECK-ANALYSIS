# Professional redesign, repair and safe deployment — audit and scoped plan

## Access audit before implementation

Repository: `frednjogu4/SHELRICKTECK-ANALYSIS`; GitHub API confirms default branch `main`. Work stays on the existing separate Arena feature branch `arena/a3c9e72d-shelrickteck-analysis`; session rules prohibit creating/switching branches. Starting local HEAD `b914e2f`; remote PR #88 head `d8fefd556256615756fd7e4bf2b58650023bdb55`, draft/open. Local branch has five commits beyond that head plus preserved uncommitted guarded-order work. Nothing is merged or discarded.

Verified read access: repository metadata, PR/checks, Actions workflows/runs, environment metadata. Secret listing and branch-protection requests returned HTTP403; no assumption about secret availability or branch rules. Two environment names resemble credential material (values intentionally omitted). Do not reuse/probe them; owner should investigate privately, rotate if credentials were exposed, and rename via an approved process. No credential was added to files.

`wrangler whoami` reports **not authenticated**. Network policy allows GitHub/npm/PyPI hosts, not Cloudflare APIs/Workers. No live Worker ownership, runtime logs, deployment versions, database connectivity or remote health were verified. Configuration names `cloudflare-staging`; the existing workflow references `https://cloudflare-staging.frednjogu4.workers.dev`. These agree with the intended staging target but do not prove account ownership. No production configuration for `marble-arch-cx-test` was found in the inspected config/workflow/deployment documents. Production changes are blocked, not inferred from the name supplied in the request. Do not use a temporary preview account as a substitute.

Running Linux web/V2 processes exist, including an earlier isolated preview. No native Windows/MT5 process or broker session was verified. Do not terminate existing processes, open owner journals, reset STOP, alter permissions or place orders. Native Windows acceptance needs a separately authorized owner-side environment. User should provide protected environment access through GitHub/Cloudflare login or CI, never credentials in chat.

## Inspected architecture and workflow boundaries

- Main app: `src/`, `index.html`, Vite single-file build, `server/app.js` API modules, committed deployment assets and Windows bridge copies. Existing main-app integration tests have a substantial retained failure backlog; this is not an end-to-end green baseline.
- Independent local V2: `public/v2/{index.html,dashboard.js,style.css}`, `server/v2/{server.js,runtime.js,config.js,journal.js}` and seven-timeframe research read model. Public market data, synthetic model sessions and real broker DEMO are distinct. V2 mode is SIMULATION; no broker DEMO/REAL adapter is mounted. Existing shared preview capability/CSRF is not verified-human order authority.
- MT5: `bridge/mt5_bridge.py`, canonical release policy, manual account gate, durable emergency-stop state and separate DEMO management module. REAL code lock and release denial remain intact. Exact broker account/server/mode/permissions are mandatory; no user-interface mode selection may switch the native account.
- Pending guarded-order coordinator/review/tests are preserved from prior work, not newly claimed as completed native integration. Review -> verified per-order proof -> intent-before-send -> broker reconciliation/protection is dormant and unmounted. No automatic REAL management is authorized. Legacy tolerance-based order handling is not approved for the new REAL scope.
- Private journal/store state is excluded from Git/packages. No database migration is proposed. Exclusive journal ownership and append-only state are not a substitute for tested owner backup/restoration.
- Cloudflare Worker is a separate read-only runtime with public-data APIs and no native broker bridge. Wrangler assets point to `dist`; local V2 is deliberately excluded from main publication. No claim that redesigning local V2 redesigns the deployed main app.
- GitHub: CI Node22/24 and mocked Python3.11/3.13; full build/test/Worker/dry-run gate, advisory scan, pinned actions, staging deploy workflow with concurrency. Remote Node CI is failing. Existing external Workers Builds check succeeded while Actions failed: external auto-publishing is outside this workflow's control and must be gated/disabled by the owner before pushing.

## Confirmed findings and planned bounded repairs

| Priority | Finding and reproduction | Root cause / expected behavior | Planned repair and regression |
|---|---|---|---|
| P0 | Manual staging dispatch reaches deploy after install without `npm run verify` | Full verification only happens in the automatic CI path; every publish must require it | Rerun full verification/advisory/Python gates on selected SHA before any credentialed deploy; retain automatic successful-CI check |
| P0 | Post-deploy check compares only `/build.json.id`; asset manifest Git SHA can describe an older content-identical build | Content identity intentionally survives rebuild; it is not deployment commit identity | Add allowlisted full deployment SHA metadata independent of asset Git; verify SHA, ID, health, release denial, shell/assets and blocked broker routes using a bounded checker |
| P0 | Staging target string is used without a structured target/route safety validator | Future config drift could target another service/domain | Add tested fail-closed config validation; never synthesize production config or accept arbitrary deployment URLs |
| P1 | Existing workflow deploys only main; development branch automation absent | Scope does not implement requested reviewed-feature staging | Add same-repository branch selection, successful CI requirement for auto path, explicit opt-in and protected-environment review requirement for development branches; full gates still mandatory; no production workflow |
| P1 | V2 disconnect catch clears research panel but leaves old chart/signals/account/position presentation | Previous successful state remains visually plausible | Test actual dashboard transitions; clear stale projections, disable commands and mark position outcome unknown on transport loss |
| P1 | V2 sidebar claims “CLEAN BUILD”/“Protected by design” despite unresolved full-suite/native gates | Static marketing copy overstates release readiness | Replace with research/scope labels; add accessible seven-step workflow with distinct blocked/review-only states; no operational mock trade buttons |
| P2 | Main app has 59 retained failed test names and public feed cannot satisfy executable bid/ask/seven-frame requirements | Broad cross-generation UI/runtime debt and evidence gaps | Preserve evidence; separately reproduce/fix incrementally, not mass-rewrite or weaken tests for green |

Suspected/unverified: validity of credential-like environment names, live Cloudflare permissions, production target ownership, native bridge operation, actual broker costs/fills/SLTP and delivered alerts. None is represented as a verified defect/fix without evidence.

## Implementation scope / acceptance

This increment is bounded to staging-gate/metadata/checker repairs and additive local V2 workflow/state/accessibility repairs. It is not a full rewrite, a repair of all retained failures, a mounted live-order feature or production certification. Add targeted offline/mock regressions, run applicable builds, advisory scan, Python/Worker/V2/deployment tests and configuration dry-run. Keep failing receipts and distinguish current runs from prior results. No existing test is removed or skipped.

Do not commit, push or deploy incomplete/failing work as successful. No push until all required checks and external publishing controls are verified. GitHub synchronization will remain pending if gates fail. Branch state and private stores remain preserved.

## Data protection and rollback plan

Before source modifications, preserve the entire current tracked/untracked source diff in local `.arena` storage and record hashes of existing private runtime files without opening/migrating them. Existing owner databases, JSON stores, logs, credentials, emergency STOP and execution journals are never edited. No schema/migration/backup-restoration claim is made. Any future DB change requires owner-approved cold backup (DB + WAL/SHM + STOP/intents/config), verified restoration on a separate copy, versioned migration and rollback preserving newest intents/history with no replay.

Code rollback: revert only reviewed source changes on this feature branch, rebuild, recheck source packages and preserve all runtime data. No automated installed-app replacement. Cloud rollback requires verified prior deployed version/Worker/account and explicit owner action; no version is guessed and no production rollback is run.

Implementation details, actually executed checks and outstanding blockers will be recorded in the delivery report after execution.

## Execution follow-up

The bounded repairs and actual verification results are in `docs/PROFESSIONAL_REPAIR_DELIVERY.md`. Full verification retained all 59 previous failed-case names plus an undeclared Worker-metadata change caught by the existing rollback-integrity test. An exact reversible amendment was appended through the existing mechanism without changing historical baseline hashes or test code; integrity/staging rechecks passed 25/25. This is not a green full-suite rerun. No synchronization, deployment, production change, broker action or owner-data migration occurred.
