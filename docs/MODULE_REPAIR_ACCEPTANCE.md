# Sniper Entry and Broker Hub — read-only repair acceptance

## Outcome and boundaries

Both modules were exercised using the actual bundled application with mocked MT5/Deriv/provider services. This is a functional repair, not a visual-only replacement. Navigation itself worked on the inspected PR head; the failures reproduced were inconsistent state, invalid evidence rendering, incomplete readiness and delivery mismatch.

**Automatic Sniper entries, session arming and automatic position management are disabled.** Readiness, quote retrieval, permission refresh and monitoring do not change terminal settings, log in automatically, switch accounts, or submit/close/cancel/queue/retry an order. Risk thresholds are unchanged. Manual execution features outside these modules retain their existing explicit safeguards; this update grants no trade authorization.

The owner's Windows bridge/terminal/account and the root cause of that PC's earlier connection refusal remain **NOT TESTED**. Screenshots and passing mocks cannot prove a real broker connection.

## PR and change-control inspection before edits

- Existing branch: `arena/a3c9e72d-shelrickteck-analysis`; existing **draft PR #78**, base `main`, inspected head `cd9135b859139efd9de7980cde14c01650918e3c`.
- Fetched `origin/main` and inspected the four PR-only commits: `680e7a0`, `6c58992`, `6198256`, `cd9135b`. Reused their connectivity formatter, credential-free doctor, permission/binding diagnostics, readiness, package tooling and offline browser audit.
- At inspection: Node 22 CI **FAILED**; Node 24 CI **PASSED**; Python 3.11 / 3.13 **PASSED**; Workers Builds reported success. The failed job was the build/test/dry-run step, not the dependency-audit step.
- The failed job's annotation said exit code 1. Detailed log retrieval through `gh run view --log-failed` failed because its signed results-receiver host was inaccessible. Its exact historical cause is **NOT VERIFIED**; this report does not claim to have identified or fixed that unknown CI failure. Current local regression results are recorded separately below.
- No competing branch or PR, main merge, production deployment, account switch or credential reset was performed. Pre-existing untracked `docs/screenshots/verification/` was preserved.

## Reproduction and exact root causes

Before modifying runtime files, an instrumented **test-only** build of the real `src/main.js` was booted in jsdom and the committed canonical dist was exercised in headless Chromium with external networking blocked. Instrumentation is confined to the test harness and is not shipped in the production bundle.

| Area | Reproduction / exact code cause | Repair |
| --- | --- | --- |
| Navigation | Both `automation` and `sniper` routes opened, with no startup exceptions in the baseline offline run. | Retained routes/DOM IDs; regression-tested initialization and interactions rather than inventing a route/import failure. |
| Broker disconnect contradiction | `clearMt5AuthView()` cleared broker/top-bar data but did not sync supervisor controls. After disconnect, `sniperSupDetail` still said connected to Exness DEMO. | Immediate supervisor/permission/binding repaint and readiness invalidation; both modules project authentication from the current broker account **and** live transport, not the stale transport's account object. |
| Stale Sniper prices | `renderSniperSelectedDetail()` tested only `r.error`; a one-hour-old BUY still displayed entry/SL/TP1. The live-score warning did not suppress the numeric levels. | Shared evidence validation requires fresh non-future candles, confirmed direction, recognized source, matching timeframe and finite direction-correct protection. Invalid results show UNKNOWN / WAIT / BLOCKED without current levels or setups. |
| Source comparison | Readiness preferred decorated `data_source` but compared it to an exact canonical source string. The local adapter emits `Exness MT5 local candles · <resolved symbol>`. | Validate canonical `source` first and accept only the documented source with its delimiter-bounded suffix. No MSN/TradingView/fallback authorization. |
| Incomplete readiness | The checklist had no individual quote/spec/spread/volume/margin/monetary-risk assessment and no per-flag permission explanation. | Added read-only quote retrieval and separate assessments. Unknown broker order-specific margin and monetary risk remain explicitly UNKNOWN, never inferred from balance or calendar rows. |
| Snapshot completeness / races | Account refresh requested account + positions but not pending-order enumeration; its catch could mark a new session failed after an old request rejected. A scanner completion could also cross account epochs. | Require account/positions/pending schemas and matching counts; unknown enumeration is not zero. Discard success **and failure** from old epochs. Clear/invalidate old Exness analysis and readiness on disconnect/account changes. |
| Readiness lifecycle | A prior checklist could remain visible after symbol/timeframe/permission/account changes. | Generation cancellation, account epoch checks, input-evidence fingerprint and 45s expiry; changed/stale/failed evidence requires a new read-only check. |
| Controls / policy | Prior PR head allowed session arming. This conflicts with this task's explicit automation-OFF requirement. | Disable the control statically and at runtime, reject programmatic arming events, restore the independent entry-path lock, and advertise no bridge arming capability. Auto-close remains independently locked. |
| Timeframe selection | No Sniper-specific timeframe control existed. | Added a clearly labeled **analysis timeframe filter**. It filters returned evidence; it does not pretend to request, compute or relabel an unavailable timeframe. |
| Delivery | Public staging returned `b13714746d9fd`; inspected branch package was `b180a65f15073`. The user's PC build was not established. | Canonical rebuild/package parity; visible page build, served build, source commit and mismatch state; existing network-first/no-store SW and mixed-build rejection preserved and tested. |
| `untrusted_host_or_origin` | A real local HTTP test reproduces 403 with `Sec-Fetch-Site: cross-site`; direct navigation with `Sec-Fetch-Site: none` returns build metadata. | Keep host/origin protections. HTTP rejection is separately classified. Instructions use direct address-bar navigation; no allowlist/security bypass was added. The exact headers from the owner's request remain NOT TESTED. |

The unrelated legacy backtesting page has a duplicate `btTrades` ID; it is outside these modules and was not renamed in this change. Module DOM uniqueness is tested within the two repaired views.

## Implementation / files changed

- **`src/moduleevidence.js`**: pure shared signal-validation and broker-status projection, masked account presentation, allowlisted diagnostics serialization. It contains no authentication or trading calls.
- **`src/main.js`**: authoritative current-session projection in both modules, read-only broker refresh and quote-based readiness, pending completeness, generation/epoch/fingerprint invalidation, disconnected supervisor refresh, timeframe filtering, stale/invalid setup suppression, hard automation locks, visible build stamp. Existing connectivity doctor still passes null MT5 credentials.
- **`src/sniperreadiness.js`**: independent terminal/account/API flags; exact source/binding, account-wide exposure, quote age, contract/lot specs, spread/stop, sizing, equity/free margin, daily loss, order-specific margin, monetary risk and news assessments. Always `ready:false`, `entryAuthorized:false`, `autoCloseAuthorized:false`.
- **`src/bridge.js` / `src/mt5connection.js`**: explicit HTTP host/origin rejection and actionable wrong-server, identity-mismatch and authentication-rejection presentation. Credential no-replay and uncertain-order behavior retained. Account-ID masking no longer trusts arbitrary text beginning with masking characters.
- **`src/mt5permissions.js`**: every future-dated permission snapshot is UNKNOWN rather than accepted under a clock-skew allowance; flags remain independently read-only.
- **`src/buildinfo.js`**: visible metadata distinguishes the on-screen content ID from the service's build ID and only labels the source commit verified when those IDs agree. Canonical commit metadata still lives in `/build.json`; no nondeterministic commit text is added to the content hash.
- **`bridge/mt5_bridge.py`**: no arming capability in any mode; unknown/missing pending-order enumeration remains an error, never an empty successful list. Existing news/order/close safeguards remain.
- **`index.html`**: truthful disabled-automation descriptions, read-only broker refresh action, timeframe filter and visible build/status element; existing IDs/routes retained.
- **`tests/helpers/module-app.mjs`, `tests/platform/modules-repair.test.mjs`**: actual app integration harness, mocked services, forbidden-order accounting, navigation/DOM/control interactions, stale/unconfirmed evidence, permission restrictions, exact read-only readiness, missing pending orders and late-failure isolation.
- Existing Sniper, hosted-market, notification, binding, permission and bridge/page tests updated to current safe semantics/schemas. Historical unverified Sniper fallback confidence/level expectations were replaced with explicit withholding checks; independent confidence-model tests remain.
- **`scripts/audit-dashboard.mjs`**: real-dist browser checks at four widths, disabled automation assertions and module screenshots.
- **`START_HERE_LOCAL_PACKAGE.txt`, `LOCAL_UPDATE_NOTES.txt`**: safe full-extraction/current-build/auth-test instructions supersede historical arming notes.
- **Generated delivery**: matching `dist/index.html`, standalone HTML, `bridge/app.html`, build manifests, release-keyed SW copies and both Windows ZIPs.

No account stores, credentials, terminal permissions, origins, risk-policy constants or server order endpoints were changed.

## Readiness semantics

A PASS in one row is not execution approval. Missing signal data, future/stale/failed permission observations, missing exposure, unsupported symbol specifications or unknown source are not converted to passing defaults. Readiness sends only a **quote** on an already authenticated local transport; it never calls login, order preview, order, close, pending placement or cancellation.

Margin calculation and monetary stop-risk/net-reward evidence for the exact proposed size are not implemented as a broker-backed diagnostic calculation here. Those rows remain **UNKNOWN**. Limits remain 0.25% risk, 1% daily loss, net RR >= 1.5, spread/stop <= 0.20, drift <= 0.25R, margin <= 80% of free margin, quote age <= 60s, signal age <= 300s and one account-wide exposure. Trusted-news verification is absent and remains UNKNOWN. These conditions prevent readiness from being represented as order authorization.

## Before / after evidence

These screenshots are from the real canonical app, offline in the workspace, not the owner's MT5 PC. They demonstrate module rendering and disabled-automation states, not a broker fill or connection.

| Module | Before | After |
| --- | --- | --- |
| Broker Hub / readiness | [before-broker.png](verification/module-repair/before-broker.png) | [after-broker.png](verification/module-repair/after-broker.png) |
| Sniper scanner | [before-sniper.png](verification/module-repair/before-sniper.png) | [after-sniper.png](verification/module-repair/after-sniper.png) |

[Baseline reproduction trace](verification/module-repair/reproduction-before.txt) shows the connected-message contradiction and hour-old levels. [After trace](verification/module-repair/reproduction-after.txt) shows the same disconnected transport cannot be represented as authenticated and stale levels are withheld. The integration tests separately authenticate a mock transport and assert its subsequent disconnect repaint.

## Actual test commands and results

| Command / check | Result |
| --- | --- |
| `npm run build` (then `AURUM_STAMP_HEAD=1 npm run build` after committing runtime source) | PASS; local UI build `b24cf840cc651` |
| `npm test` | smoke **402 PASS**; Node **1,119 total / 1,118 PASS / 1 SKIP / 0 FAIL** |
| `npm run test:worker` | **14 PASS**, mocked providers / real workerd runtime |
| `WRANGLER_SEND_METRICS=false npm exec wrangler -- deploy --dry-run --config wrangler.jsonc` | PASS; **dry-run only** |
| `python3 -m unittest discover -s tests -p 'test_*.py'` | **142 PASS**, mocked MT5 and real loopback HTTP tests |
| `node --import ./scripts/test-network-guard.mjs --test tests/platform/modules-repair.test.mjs` | **7 PASS** after additional refresh/filter/late-response regression assertions |
| Focused hosted-market tests (`--test-name-pattern='Sniper alerts\|Exness connected\|Gold monitor on Exness\|one reading per finished 5-minute candle'`) | **9 PASS** |
| Offline Chromium audit (`CHROMIUM_PATH=/tmp/chromium node scripts/audit-dashboard.mjs`, runtime library paths configured) | PASS at **1440 / 768 / 390 / 320 px**; no runtime exceptions or horizontal overflow; no disconnected readiness bridge commands |
| `npm run verify:local` | PASS; **9** local files match canonical dist |
| `npm run verify:dist` | PASS; **11** files |
| `python3 scripts/refresh_local_update_packages.py --check` | Both ZIPs in sync |
| `node --test tests/platform/build-revision.test.mjs tests/platform/buildinfo.test.mjs tests/platform/pc-package.test.mjs` after final provenance/package refresh | **16 PASS** |
| `git diff --check` | PASS |

The first full regression pass exposed old tests expecting the previous connected-label wording, missing pending-order mock schemas, unverified fallback levels, old detail text and VM contexts without the new epoch. These were updated without loosening production guards; the full rerun above passed. A later targeted assertion initially counted a background read-only quote as a duplicate readiness quote; the test now identifies the selected-symbol read and separately forbids login and trading frames rather than asserting unrelated background polling cannot run.

Coverage combines the new integration suite with the existing auth/connection, permission, binding, sizing, supervisor, Worker security and Python tests: terminal flags ON/OFF; external API and account restrictions; wrong server/bound-account mismatch; stopped/refused/time-out/protocol failures; future/stale/failed permissions; unavailable account/positions/pending; disconnect/account changes; no stored MT5 credentials; no automatic entries/closes/order replay. No new real broker or provider credentials were used. Mocked algorithm tests may call fake order methods to validate old manual algorithms; **no real order was sent**.

## Local / staging parity and installation

### Local package (verified in workspace; owner's PC NOT TESTED)

- UI build: **`b24cf840cc651`**.
- Canonical source provenance recorded in this build: **`3714e41bf9e7`** (committed repair source). Delivery artifacts were rebuilt from this source commit; the artifact-only follow-up commit does not change frontend/bridge runtime source. This does not claim the owner's PC runs that build.
- Verify by directly typing **`http://127.0.0.1:8788/build.json`** and opening **`http://127.0.0.1:8788/app`**. Compare visible page and served IDs; stale/mixed builds are not authentication evidence.
- LOCAL ZIP SHA-256: `644c8537629c7a4302da254102e8af472bc03c2150fecce6b51562881c71017d`.
- DEMO ZIP SHA-256: `1664edeb4c93ac2a8777ec43f86a2662dbeee286b09d30f1ad138775b6c87b42`.
- Extract the whole package. Preserve local token/path/env/data files. Stop old competing services, then use **`bridge\START_MT5_AUTH_TEST.bat`** and keep its window open. This is the execution-disabled verification path.
- Origin rejection on a link opened from another website is reproduced and preserved. Type the address directly; do not disable security checks. If direct navigation also rejects, report only error code/host and a redacted startup line.
- Existing SW already uses network-first/no-store navigation and excludes bridge/API/build probes. No user storage reset was needed. Canonical asset/ZIP equality and mixed-build rejection were tested; cache-versus-old-folder on the owner's PC is NOT VERIFIED.
- Main-only `UPDATE_LOCAL_APP.bat` cannot deliver unmerged PR78 files; use this exact full ZIP until an approved merge.

### Public Cloudflare staging (separately observed, not redeployed)

- Verification URL: **https://cloudflare-staging.frednjogu4.workers.dev/build.json**.
- Observed build: **`b13714746d9fd`**, commit **`a5ece9d56d8f`**; **not the repaired local build**.
- Health URL: **https://cloudflare-staging.frednjogu4.workers.dev/api/health**.
- Observed `runtime: cloudflare-readonly`, `execution: false`, AI engines false, and `exness: PC-local only; no Exness data is sent to Cloudflare`.
- Current Worker source was independently tested with mocked providers in real workerd. Hosted account/trading routes remain disabled; Deriv hosted data is public/read-only; no Exness credentials or localhost bridge calls are sent through the Worker.
- Repaired UI on the public staging host, remote browser interactions, and a staging deployment of this content ID are **NOT TESTED / NOT DEPLOYED by this work**. No production deployment or main merge was performed. CI/Workers integration may separately generate branch previews after push; a build check is not proof that the public staging URL changed.

## Owner-PC acceptance still required

1. Install the matching full package without overwriting secrets/account stores; start a single auth-test bridge.
2. Verify build metadata via direct navigation. If refused or startup fails, retain the window and share only its first redacted error. Do not change passwords or terminal/network security to clear a diagnostic.
3. Use Test connection only. Then, only if intentionally chosen, authenticate locally with the exact broker server and compare the masked binding.
4. Verify permission ON/OFF, terminal connection, account mode, fresh account/positions/pending/quote evidence. Those real Windows conditions are **NOT TESTED**, not PASS.
5. Navigate both modules and check selection/filter/refresh/details/monitoring/readiness. Automation controls must remain disabled, regardless of permission flags.

PR **#78** is the delivery vehicle; no new PR is necessary. The acceptance limitation is explicit: these repairs improve and test read-only modules; they do not turn missing news, order-specific risk/margin evidence or unverified Windows conditions into trading permission.
