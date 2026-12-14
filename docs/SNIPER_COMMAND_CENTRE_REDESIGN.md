# Sniper Command Centre redesign

> **Superseded (14 Dec 2026):** the Sniper Entry interface described here was replaced by the single read-only Sniper Entry dashboard. Modules and tests named below that were removed are listed in [`SNIPER_ENTRY_REDESIGN.md`](SNIPER_ENTRY_REDESIGN.md). This file is kept as a historical record.

## Scope and boundaries

Content build **`bf8ab3d06d3f3`**. This is a local source/package redesign on the fixed session branch `arena/a3c9e72d-shelrickteck-analysis`, based on checkout HEAD `f92af2688ce6`. It is **not** a deployment, a Windows installation, broker acceptance, or trading activation. The separate branch requested for this task cannot be created in this session; the required existing branch is retained. Prior uncommitted repair work has been preserved rather than reset.

Before implementation, `origin/main` was fetched (observed `3462d45`), open PRs were inspected, and the existing routes, scanner, market-data adapters, diagnostics, identity validation and chart renderer were reviewed. Initial working-tree status was recorded outside Git; a pre-edit source copy and tracked patch are in ignored `.arena/sniper-command-before/`. The original desktop screenshot is preserved as `docs/screenshots/sniper-command-centre/before-desktop.png`. No private databases, credentials, settings, histories, journals, logs or terminal configuration were edited.

## Before / after

| Before | After |
|---|---|
| Separate read-a-market card, legacy selected-detail card and duplicate broker-hub analysis trigger | One selected instrument and one visible analysis action/assessment |
| Shared account bar plus global status plus Sniper status cards | One command-centre header and authoritative status strip; expanded detail only in collapsed diagnostics |
| Execution-deck hierarchy with connection cards and legacy settings dominating the page | Chart-centred desktop workspace: watchlist / candles / assessment |
| Long supplemental indicator text | Six keyboard-accessible intelligence tabs |
| Market selection scattered across legacy controls | Searchable persisted watchlist; one source of selection for read-only analysis |
| Small-screen legacy cards | Single-column layout, prominent WAIT/BUY/SELL assessment, scanner drawer, contained chart |

Obsolete compatibility DOM children remain hidden, while the intact original analysis root carries the single visible original action, so existing initialization, saved settings, safeguards and regression checks are not broken. They are not a second visible workflow. Execution groups are still disabled and backend policy denial is unchanged. This redesign does not claim to have removed legacy application source code or migrated the whole application.

## Architecture

```text
Existing broker identity / public feed / API evidence
  ├─ systemStatus → allowlisted commandSystemModel → single status strip
  ├─ scanSignalsPreferred → mountSniperAnalysis → existing state.mktScan
  │                                         └─ commandAssessment → watchlist / right assessment
  ├─ verified local bridge history OR labelled Deriv public candle history
  │     └─ inspectSniperTimeframe → closed candles + shared indicators
  │           └─ commandChartEvidence → existing annotated canvas renderer
  └─ existing calendar cache (provider fetched time, not request time)
        └─ freshness checked news/calendar tab; never implied news clearance
```

### New components

- `src/snipercommandmodel.js`: pure view-model projections, supported watchlist normalization, independent freshness checks, conservative reference-plan validation and chart series. This module has no broker mutation interface.
- `src/snipercommand.js`: workspace composition, selection, chart request generations, tabs, drawer, local watchlist persistence, header-tool reparenting/restoration and display refresh. It uses the existing analysis controller rather than creating a second strategy.
- `src/snipercommand.css`: isolated institutional navy/gold design; desktop three columns, tablet two columns with full-width assessment, mobile stacked assessment/chart with watchlist drawer.

### Existing components reused / extended

- `src/main.js`: mounts the command centre, connects existing read-only analysis results and account-scope invalidation, supplies verified local history or explicitly public candles and calendar evidence, forwards the shared status projection.
- `src/annotatedchart.js`: existing candles/price axes/chart annotations retained; optional generic line-series and provider-volume rendering added without changing its existing call signature.
- `index.html`: includes the isolated stylesheet. Existing compatibility IDs are retained.
- Existing `sniperanalysisui`, `sniperindicatorproof`, `marketdata`, `readonlydiagnostics`, `systemstatus`, release policy and backend denials remain in use.
- Existing page/server build-manifest comparison and safe update-notice code remains active. `/api/health` build fields are not falsely compared with the content build: the local field is a process boot identifier and the Worker field is an adapter version, not the page content ID.

### Redesign-specific file inventory

New: `src/snipercommandmodel.js`, `src/snipercommand.js`, `src/snipercommand.css`, `tests/platform/sniper-command-centre.test.mjs`, `tests/browser/sniper-command-centre.mjs`, this report and `docs/screenshots/sniper-command-centre/`.

Edited for this redesign: `index.html`, `src/main.js`, `src/annotatedchart.js`. Generated/mirrored: root `AURUM_Workspace.html`, `dist/`, `bridge/app.html`, `bridge/pwa/build.json`, `bridge/pwa/sw.js`, and both canonical update ZIPs. The existing analysis controller was byte-compared to its pre-redesign backup and is unchanged.

Many other working-tree modifications predate this task and belong to the prior read-only/identity repair. They have not been discarded or represented as newly authored redesign work.

## Data contract and analytical limits

- M1, M5, M15, H1 and H4 are chart context. The **shared M1/M5/H1 assessment is unchanged**; changing the chart timeframe does not invent a new consensus signal.
- The complete supplied history is validated before the forming bar is excluded. Missing, malformed, stale and future histories have no candles, overlays or inferred prices displayed. No chart cache is written to local storage.
- EMA 20/50/200, SMA 50, Bollinger upper/middle/lower and S/R are optional chart layers. Wilder RSI, MACD, ATR, EMA/SMA including 200-period values, bands and available provider volume are presented in the intelligence area. An unavailable value remains an em dash with an explicit evidence-state notice.
- Volume is shown only when supplied. It may be tick volume, not exchange volume. No volume is fabricated for a provider that omits it.
- S/R and structure are mechanical candle-derived context, not evidence of institutional orders or guaranteed reactions. The reused renderer's OHLC pattern annotations are heuristics.
- The right-hand structure field is explicitly limited to fresh supplied swing-level context, not an unverified break-of-structure claim. Confluence is the existing reading's supplied numeric confidence, not a win probability. Ranking is explicitly `fresh evidence 30 + MTF alignment 0–40 + supplied confluence × 0.3`. Missing/stale readings are not ranked. Ranking is not a profit forecast or continuous scanner promise.
- Entry/stop/target references appear only for a fresh BUY/SELL reading with finite positive correctly ordered values and analytical RR ≥ 2. They are not executable orders, permission checks, cost checks, news clearance or broker sizing.
- There is no new headline feed. The news/calendar tab reuses supplied calendar evidence, checks the provider fetch timestamp and says when evidence is missing/stale. An empty schedule never means news risk is cleared.
- Watchlist selection/timeframe are saved under a **new** `aurum_sniper_command_v1` key. Existing `aurum_sniper_v2`, risk settings, STOP state and journal keys are not rewritten by the new component. Intentional empty watchlists remain empty.

## Local / Cloudflare comparison

| Capability | Local runtime | Cloudflare runtime |
|---|---|---|
| Workspace / chart UI | Same content build | Same source can be built and deployed after approval |
| MT5 verification | Only fresh explicit identity + connected local bridge evidence | Never claims access to the user's Windows terminal |
| Public market evidence | Labelled Deriv history when verified local MT5 is absent | Labelled public history where provider/browser access is available |
| Index CFDs | Require supported broker/local data; no invented Deriv mapping | Unavailable without supported data |
| Account mode | REAL / DEMO only from fresh explicit evidence; otherwise UNKNOWN | Public feed does not prove any account mode |
| API policy/runtime | Independently checked; mismatches visible | Independently checked; mismatches visible |
| Broker actions | Locked, including REAL and DEMO | Locked, including REAL and DEMO |
| Acceptance in this task | Offline browser and isolated automated tests | Offline host/runtime simulation only; deployed site not tested |

## Evidence and verification

**Final automated verification PASSED on frozen build `bf8ab3d06d3f3`. This is not Windows, broker/provider, or deployed Cloudflare acceptance.**

| Final check | Result |
|---|---|
| `npm ci` | Pass; 182 packages, 0 reported vulnerabilities |
| `npm run build` | Pass; `bf8ab3d06d3f3` |
| `npm test` (executed by final `npm run verify`) | 402 smoke checks; 1,330 Node tests, 1,329 passed, 0 failed, 1 skipped |
| `npm run verify` | Exit 0; build + full test command + 14 Worker tests + Wrangler dry-run passed |
| Python | 223 run; 221 passed, 0 failed, 2 skipped |
| New focused UI/model tests | 27/27 passed |
| Chromium | 5 new scenarios + 4 existing read-only scenarios; 0 failures / page errors |
| Packaging / parity | Both ZIPs in sync, valid, 260 matching workspace members each; frozen hashes unchanged |
| Dist / local mirror / whitespace | 11 required dist files, 9 mirrored PC files, `git diff --check` passed |

Earlier failed/incomplete runs are retained below and in `docs/audits/SNIPER_COMMAND_CENTRE_VERIFICATION.json`; they are not relabelled as passes.

- `npm ci`: successful; 182 packages installed, 0 reported vulnerabilities. A dependency deprecation warning remains.
- Focused additions: **27/27 pass**, `/tmp/sniper-command-focused-compat.log`. Includes hidden-canvas lifecycle, last-known verified update retention, account-scope clearing, structure-proof expiry, scanner/timeframe/session and storage-denial cases.
- Initial browser harness: five layouts passed functional assertions but emitted five errors from the harness trying to access localStorage in sandboxed subframes. The harness now restricts its seeding to the top frame; rerun: **5 cases, 0 failed assertions, 0 page errors**, `/tmp/sniper-command-browser-final.log`.
- Legacy read-only Chromium harness rerun: four checks, zero failures/errors, `/tmp/sniper-command-legacy-browser.log`. Its screenshots were regenerated during this check; the explicitly saved original desktop image above is the before reference.
- Initial `npm test` failed before smoke execution because importing CSS through the JavaScript entry was incompatible with the existing esbuild smoke bundling contract. Fixed in application integration by including the stylesheet from HTML, not by weakening tests. Log retained: `/tmp/sniper-command-npm-test.log`.
- The subsequent standalone `npm test` run was **stopped, not passed**, after 23 observed failures caused by the new hidden/unmeasured chart accessing canvas during startup in DOM-only fixtures. Log: `/tmp/sniper-command-npm-test-css.log`. The source was corrected to defer canvas drawing until it has a measured width; a new regression covers startup and asynchronous refresh without canvas access. No existing assertions were removed or changed.
- An intermediate `npm run verify` was stopped before completion to finish the structure projection, last-known verified-update display and numeric indicator formatting. It had no recorded failed tests when stopped; **it is not counted as a pass**. Log: `/tmp/sniper-command-verify-lifecycle.log`.
- The first completed full redesign `npm run verify` **exited 1**: smoke 402 passed; Node 1,329 tests / 1,327 passed / 1 failed / 1 skipped. The unchanged `Sniper broker hub: unavailable providers produce a retryable result, not a frozen disabled button` test exposed a broken original root/button selector. Worker checks and Wrangler dry-run were not reached. Log: `/tmp/sniper-command-verify-release.log`. The original root is now moved intact into the single action slot, with obsolete children hidden. The original button remains its only visible action, with no proxy button. The existing failing test now passes unchanged (`/tmp/sniper-command-existing-compat.log`), with an additional compatibility regression.
- Final compatibility-preserving frozen-source verification **exited 0**, `/tmp/sniper-command-verify-compat.log`: 402 smoke checks; Node 1,330 / 1,329 passed / 0 failed / 1 skipped; 14 Worker tests passed; Wrangler dry-run passed. Application, test, built-page and both package hashes were compared before/after and are unchanged. No application/test/package edits were made during that run.
- Full Python suite on the final source: **223 tests run, 221 passed, 2 skipped**, `/tmp/sniper-command-python-compat.log`. Broker fills printed by isolated Python fixtures are mocked, not real terminal actions.
- Final command-centre Chromium: **5 cases, 0 failed assertions, 0 page errors**, `/tmp/sniper-command-browser-compat.log` and screenshot-directory `verification.json`.
- Existing read-only Chromium harness, unchanged and rerun with its output redirected to ignored scratch storage: **4 cases, 0 failures, 0 page errors**, `/tmp/sniper-command-legacy-browser-compat.log`.
- Final package preflight: both ZIPs in sync and valid; **260 source members per archive byte-identical** to the workspace, zero mismatches and zero prohibited private runtime members under the packager's exclusion policy. Dist: 11 required files; PC page: 9 mirrored files; `git diff --check`: pass. These checks are not deployment acceptance.

### Screenshots

All are under `docs/screenshots/sniper-command-centre/`:

- `before-desktop.png`: saved prior read-only hub.
- `desktop-local.png`, `tablet-local.png`, `mobile-local.png`: genuine missing-data UI with API/provider access blocked.
- `mobile-scanner-drawer.png`: mobile drawer interaction.
- `desktop-cloud-offline.png`: offline Cloudflare-host simulation; not a capture of the deployed service.
- `diagnostics-local.png`: expanded redacted diagnostics.
- `desktop-synthetic-fixture.png`: **synthetic UI test candles, visibly watermarked, not live market data**. Demonstrates canvas/overlays only; not a real recommendation, fill, account or provider observation.
- `verification.json`: machine-readable browser assertions and scope.

Browser reproduction requires external Puppeteer/Chromium test dependencies, not production app dependencies:

```sh
SHELRICKTECH_BROWSER_DEPS=/path/to/browser-test-deps \
SHELRICKTECH_BROWSER_URL=http://127.0.0.1:4181/ \
node tests/browser/sniper-command-centre.mjs
```

Build timestamps reflect the build environment clock and are not proof of provider time or a deployment. Candle timestamps come from the supplied market history; synthetic screenshots are explicitly marked.

## Delivery

- Private Windows package: [SHELRICKTECH_SNIPER_COMMAND_CENTRE_bf8ab3d06d3f3.zip](https://drive.google.com/file/d/151pLK8Z3MQiIH2IUMGKEyroBj7dLB55m/view?usp=drivesdk). This is the redesigned package, superseding the earlier repair-only download. Use the Google account connected to this conversation. Permissions were checked after upload: **one owner permission only; no public/domain/link-sharing permission**.
- Uploaded bytes: **2,632,166**. SHA-256: `5d4906ba4da724f3ec2ab035e33547e33241ba05bc8ee498c0661130766c43f7`.
- Both canonical repository ZIPs remain synchronized. The historical DEMO filename does **not** mean execution is enabled; it contains the same locked release policy.
- Branch: `arena/a3c9e72d-shelrickteck-analysis`; current HEAD: `f92af2688ce6`; redesign and prior repairs remain **uncommitted working-tree changes**. No commit, push, PR merge or deployment was performed.
- The live sandbox preview is a UI preview, not the user's Windows installation or evidence of a connected local broker/API.

## Remaining acceptance / recommendations

1. Owner must install the approved local package on Windows, then confirm the served `/build.json` and browser content agree. This sandbox cannot install on the user's `127.0.0.1`.
2. Validate actual broker candle symbol resolution and timeframe support on the intended installation using read-only history. Verify explicit REAL/DEMO identity and staleness without changing terminal permission flags.
3. Confirm public-provider reachability and calendar coverage on the user's browser/network. Missing providers should remain unavailable.
4. Obtain approval before any Cloudflare deployment. No deployment or production settings changes have been made.
5. Continue to keep broker authentication, STOP state, risk/news guards and execution authorization independent. This redesign grants none of them and does not introduce a production trading adapter.
