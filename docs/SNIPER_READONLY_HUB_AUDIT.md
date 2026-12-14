# Sniper Hub read-only audit and repair

> **Superseded (14 Dec 2026):** the Sniper Entry interface described here was replaced by the single read-only Sniper Entry dashboard. Modules and tests named below that were removed are listed in [`SNIPER_ENTRY_REDESIGN.md`](SNIPER_ENTRY_REDESIGN.md). This file is kept as a historical record.

## Scope and delivery status

This repair is analysis-only for REAL and DEMO. No broker was contacted for a login, order, preview, position amendment/closure, pending-order mutation, or permission/terminal change. No production settings, secrets, account binding or emergency STOP were changed. Node network-guard tests and mocked Python/Chromium evidence are not Windows/broker acceptance.

**Working build:** `b7953b2ed599e`. Final frozen-source full verification passed, exit 0. Owner Windows and deployed-cloud acceptance remain unverified. The two canonical update ZIPs must match this build. The previous Google Drive download is the **previous identity-recovery package**, not this repair; it has not been overwritten.

### Branch and baseline inspection

- Current fixed Arena branch: `arena/a3c9e72d-shelrickteck-analysis`.
- Session base: `0ff4de7a1f6b6cd6dd4a448ee502bb7dc254fd78`.
- HEAD at audit: `f92af2688ce6` (working changes are not committed or pushed).
- Fetched/read `origin/main`: `3462d454d3cdaac41e9990007549d48dbc99ba0d`.
- `origin/main:bridge/pwa/build.json`: build `b59ef8e166f33`, source `4e6809a91c75`. This matches the upstream banner in the screenshots; the banner is not proof of the page currently installed on Windows.
- Open PRs inspected before editing: #81 (identity diagnostics to main), #79 (backend permission hardening to this session branch), #42, #38, #37, #33, #29, #28, #26 and #9. No PR was changed, merged or closed.
- This session cannot create/switch branches. The requested separate branch was therefore not created; work stays on its fixed branch. No merge/deploy approval was inferred.
- Extensive earlier dirty/untracked work was present. Initial status: `/tmp/sniper-audit-initial-status.txt`. Pre-edit tracked binary patch and selected source copies: `.arena/sniper-readonly-audit-before/` (scratch backup, not a durable owner-data backup). Existing private runtime data were not inspected, reset or bundled.

## 1. Screenshot root causes

| Screenshot inconsistency | Source and cause | Repair |
|---|---|---|
| Global/mobile “New order” while execution unavailable | `index.html`: header, position view and mobile navigation were ordinary `data-goto="trade"` / `#mobOrderBtn` controls. `src/releasepolicy.js` protected send/confirm, but not these entry points. | Static `hidden`, `inert`, `disabled` on the named buttons; the release observer also guards dynamic trade navigation. No request is dispatched by these controls. |
| REAL account beside DEMO execution authorization/entry | `#sniperExecDeck` contained unconditional legacy DEMO markup. `createDemoSniperUI` disabled actual execution but did not remove the card from REAL/UNKNOWN presentation. | Stable DOM IDs are retained for compatibility, but DEMO authorization and execute controls are hidden/inert/disabled for this entire release. A common read-only notice replaces apparent capability. |
| “Resume Execution”, “Validate DEMO plan & sign off” despite analysis-only | `src/supervisorgate.js` was an independent STOP/permission inspector with review/release operations. Its vocabulary and availability were not bound to the read-only Hub presentation. | The Hub mounts an explicit read-only supervisor instance: only status verification is usable. Review/sign-off/release handlers return without invoking commands. The integration accepts only the bridge `status` command and GET-only diagnostic API paths. Existing STOP subsystem logic/tests remain intact; emergency STOP can still latch. |
| `API_STOP_STATE_UNVERIFIED` on an otherwise connected bridge | The main integration passed `api()` directly to a component expecting parsed JSON. `api()` returns an HTTP `Response`; `control.enabled` therefore remained undefined. This is a source-confirmed cause, not proof of the owner's actual STOP state. | `readOnlyDiagnosticRequest` checks HTTP success, parses JSON and projects an explicit boolean `enabled`. Unknown/malformed responses still fail closed; no STOP release request is sent. |
| Continuous loop OFF, target/cycle/profit controls still visible | `#sniperLoopPanel` and `#dashboardSniperLoopPanel` displayed coordinator telemetry and an OFF operation regardless of release. OFF is not an execution permission. | Both legacy loop cards are hidden/inert; the Hub does not mount or poll execution-loop panels in analysis-only mode. The summary states execution is unavailable rather than pretending OFF is an available trading session. Backend start rejection is retained. |
| DEMO auto-close, $2/$3/$4/$5/$10 presets, custom target and owned-ticket selector under REAL | Only the authorization checkbox was release-locked. Presets/input/selector were plain active DOM controls; their presence suggested a configurable feature even though sends were blocked. | Entire target card hidden/inert, descendants disabled; capture guards block synthetic input/change/click events. No target setting or ticket is changed. |
| Fixed MT5 lots, USD notional, concurrent positions/daily trades/profit/loss/drawdown/exposure/cooldown fields look active | Legacy settings grid mixed read-only scan preferences with execution sizing/risk preferences. Release visibility was not scoped to individual settings. | Execution-only fields are enclosed in a hidden/inert/disabled fieldset. Existing saved values are retained; market scope, minimum confluence and monitoring preferences remain accessible. The summary explicitly says stored execution settings are inactive. |
| “Backend request / intent details (DEMO)” visible under REAL | Evidence details were not mode/release-filtered. | Hidden/inert details retained only for stable internal DOM references. Public read-only diagnostic summary contains no raw request bodies. |
| Mode may appear verified merely because an old account object exists | `systemStatus()` originally returned `mode` without requiring its independently calculated `broker === CONNECTED` state. Some Deriv branches guessed REAL from missing/falsey fields or prefixes. | Mode is withheld on stale, failed, unknown or socket-only MT5 evidence. The active MT5 identity requires a fresh authenticated terminal snapshot. Deriv mode projection accepts explicit typed evidence, not login prefixes, missing values or an earlier inferred environment; identifiers are masked. The account-list renderer now labels unsupported types UNKNOWN, and Refresh balances no longer silently chooses the first account when the selected ID is absent. |
| Account changes can leave prior data/late analysis visible | Shared in-memory caches and asynchronous analysis were not uniformly invalidated by account scope. | Switching clears transient Sniper/MT5 display caches (not persisted records), introduces a scope/revision check for scan results, and scopes pending retrieval. Deriv account switching now waits for a fresh authorized account-list response and rejects unknown modes/superseded results. |
| “APPROVED UPDATE AVAILABLE” advertises old main over a local repair | `initUpstreamReleaseNotice()` treated a different opaque content ID as a newer approved release. A hash cannot establish ordering. | Notice now says “UPSTREAM BUILD DIFFERS”, explains recency is not proven and does not install anything automatically. Remote banner values use DOM `textContent`, not HTML interpolation. |
| BTC/USD shown as analysis available when MT5 symbol is missing | `scanSignalsPreferred()` intentionally falls back to public candles and labels provenance. A public analysis is not evidence that the terminal supports that symbol or can execute. | Keep labelled public analysis available. New diagnostics explicitly distinguish public fallback from verified MT5 symbol availability. No symbol mapping, broker suffix or execution support is invented. |

## 2. Files changed for this repair

Source modifications are incremental over the pre-existing working tree:

- `index.html`: read-only Hub wording, static execution suppression, execution-only settings fieldset, allowlisted diagnostic summary; preserve market monitoring and emergency STOP.
- `src/releasepolicy.js`: expand defensive selectors to navigation, targets, position-target editors, dynamic close/cancel controls and legacy card descendants; capture click/input/change/submit; restore hidden/inert/disabled state when legacy painters run. Ignore unrelated chart/text/visibility mutations instead of repeatedly scanning the complete workspace; tampered execution attributes and inserted controls remain guarded. This is not a substitute for server authorization.
- `src/main.js`: read-only supervisor JSON adapter and command allowlist, account evidence validation and masking, asynchronous account-switch revalidation, transient display invalidation and late-result rejection, supplemental indicator reads, diagnostic health/runtime display, no execution-loop mount under the release lock, corrected connection notifications.
- `src/readonlydiagnostics.js` (new): pure, allowlisted runtime/account projection; exact GET-only JSON diagnostic adapter; explicit Deriv type projection; fresh MT5 identity predicate. No password/token/whole account/error object projection.
- `src/sniperindicatorproof.js` (new): read-only M1/M5/M15/H1/H4 closed-candle evidence, strict integrity/freshness/future checks, shared indicator calculations and explicit unavailable states.
- `src/sniperanalysisui.js`: display supplemental indicators/support/resistance/volume availability without changing shared signal scoring or authorization.
- `src/systemstatus.js`: withhold account mode until independently fresh/verified broker evidence exists.
- `src/supervisorgate.js`: opt-in read-only instance supports status only; no review/sign-off/release action; fixed diagnostic-error text instead of arbitrary backend messages in that instance. Other independently tested supervisor callers retain their existing contract.
- `src/buildinfo.js`: correct upstream hash comparison wording and render remote values safely.
- `server/app.js`: local `/api/health` now explicitly identifies runtime `local`; immutable release policy unchanged.
- `cloudflare/worker.js`: explicit 403 denial for unsupported execution-loop start/configure/target paths, instead of generic route-not-migrated 501. No trading capability added.
- `tests/platform/sniper-readonly-presentation.test.mjs` (new): 18 regression tests including actual DOM controls, state/identity matrix, synthetic-event rejection, safe diagnostic projection, API JSON adapter/STOP preservation, account-switch race handling, five timeframe indicator evidence and Node/Worker mutation refusal.
- `scripts/verify-sniper-readonly-audit-browser.mjs` (new): offline Chromium desktop/mobile/latched-browser-pause/saved-session checks with every provider/API/socket connection blocked. No account or market connection is simulated as a real success.
- `docs/screenshots/sniper-readonly-audit/`: screenshots and structured browser evidence.
- This report and `docs/audits/SNIPER_READONLY_HUB_VERIFICATION.json`: audit/verification evidence.
- Generated mirrors: `dist/`, `AURUM_Workspace.html`, `bridge/app.html`, `bridge/pwa/build.json`, `bridge/pwa/sw.js`, and both canonical ZIPs synchronized using the existing packaging tool.

No release-policy JSON, Windows bridge order handler, terminal permission, production adapter, database or private runtime file was changed by this turn. Existing changes in `bridge/mt5_bridge.py` and other dirty files predate this repair.

## 3. Before/after and mode acceptance

| State | New presentation | Execution authority |
|---|---|---|
| Fresh verified REAL | REAL read-only, analysis, diagnostic evidence, read-only retrieval when available; no DEMO authorization/target/entry controls | None |
| Fresh verified DEMO | DEMO read-only, same analysis/diagnostics; no entry, target, auto-close or loop controls | None |
| UNKNOWN / stale / failed identity | UNKNOWN; no account-mode inference or cached MT5 balances/mode in the shared status; public analysis remains accessible | None |
| Socket connected, no account identity | Socket fact may be CONNECTED; authentication/account remain UNKNOWN | None |
| Account switching | Clear transient display, wait for refreshed identity, reject old-scope asynchronous answers; retain stored data | None |
| STOP latched / browser paused | Keep STOP evidence independent; analysis works; no UI STOP release | None |
| Cloudflare | Explicit read-only cloud runtime, build ID, no claimed Windows MT5 access; unavailable dependencies remain labelled | None |

The actual page DOM is exercised in the three-mode regression matrix. These are synthetic state/unit fixtures, not owner account login tests. Saved-session Chromium acceptance uses an offline analysis-only session, not saved broker credentials.

## 4. Read-only analysis audit

- Sniper Hub continues to use `scanSignalsPreferred`, the same source selection used by scanner/alert paths and Signal Analyzer. Exness is attempted only locally; public fallback is labelled rather than impersonating the broker. Canonical `runDeterministicAnalysis`, `localDecision`, `closedCandleSets` and `currentFallbackReading` are unchanged.
- Existing deterministic signal confirmation remains the documented **M1/M5/H1** vote contract. This repair does **not** silently redefine the strategy to five votes.
- Existing standard fetches request 120 bars; EMA/SMA200 cannot honestly be computed from that alone. The Hub explicitly requests **260 supplemental bars** per M1/M5/M15/H1/H4 where its *same labelled provider* supports them, excludes forming bars, and calculates EMA20/50/200, SMA50/200, Wilder RSI, MACD, Bollinger Bands, ATR and levels through the shared pure indicator implementation.
- Supplemental M15/H4/long-period evidence is contextual and does not replace or fabricate the shared signal, alter alerts or confer execution authorization. Unsupported timeframe/provider, failed requests, stale/future/duplicate/nonmonotonic or invalid OHLC evidence result in UNAVAILABLE. Short history leaves long-period values null/unavailable.
- Positive source volume is described as provider volume (possibly tick volume); no exchange volume is claimed. Missing/nonpositive provider volume is explicitly unavailable. The existing shared integrity validator rejects malformed volume; it is not replaced with synthetic volume.
- The Hub shows symbol, actual source, requested/returned timeframe, last provider/closed-candle timestamp, analysis/WAIT/unavailable status and contextual indicators. Reference entry/SL/TP values remain **analysis references**, never a suggested executable order. WAIT does not publish a fabricated setup.
- Supplemental reads can fail or time out independently. Browser tests deliberately block every provider and confirm explicit UNAVAILABLE plus usable retry controls; successful mathematical evidence uses synthetic fixtures labelled as tests only.

## 5. Broker/runtime diagnostic boundaries

The new summary separates local/cloud runtime, page build, API connectivity, API analysis-only policy, API runtime agreement, bridge process/socket observation, authentication/account verification, server, mode, snapshot freshness, symbol availability, last provider candle, last analysis error code/time and STOP. Unknown fields say UNKNOWN; they do not inherit connected from the socket or invent a heartbeat.

Deriv authentication-response presence is reported separately from freshness. Only a fresh observed response and explicit mode may show its account type. No raw account identifier, password, token, request body or backend exception is copied into this summary. Exact MT5 server name is shown only from fresh verified evidence, as required; login IDs remain masked elsewhere.

`/api/health.build` is a service/boot identifier, not an interchangeable frontend content hash. Existing page `/build.json` comparison and PC byte-parity verification remain the build-drift mechanism. The upstream-main comparison is not deployment verification and is not permission to downgrade a newer local package.

## 6. Local versus Cloudflare comparison

| Surface | Observed evidence | Limitation |
|---|---|---|
| Local source/built HTML | Build `b7953b2ed599e`; verified dist and PC mirror checks | Not installed/run on owner's Windows machine here |
| Express API | Actual local test instance exposes `runtime: local`, ANALYSIS_ONLY, execution false; mutation requests rejected | No private owner API/session inspected |
| Windows MT5 bridge source | Registry-level mutation release guards, identity binding, read-only diagnostics and STOP persistence covered by mocked Python tests | No running owner terminal, permission flags, broker server or real account snapshot independently inspected |
| Worker source | `cloudflare-readonly`, ANALYSIS_ONLY, broker namespace denials; new loop mutation 403 regression | Does not access local MT5; no production settings/secrets touched |
| GitHub main manifest | `b59ef8e166f33`, git `4e6809a91c75`, read via fetched Git ref | Main is not this repair and is not evidence of currently deployed Cloudflare bytes |
| Live Cloudflare deployed manifest/health | **UNVERIFIED** | This sandbox's outbound-host policy does not permit contacting the staging host. No deployment performed. Owner must compare live `/build.json` and `/api/health` after an explicitly approved deployment |
| Update ZIPs | Refreshed from working source, compiled page and mirror | Installation and rollback remain owner-side manual acceptance |

## 7. Security findings and remaining risks

- The principal defect was misleading presentation, not evidence that release-protected orders were successfully being sent. Server/bridge guards remain necessary and independent.
- Click hiding alone is not authorization: capture-event blocks, immutable transport release guards, server mutations denial, authenticated local API boundary and bridge registry guards remain in place. Tampering with DOM/CSS does not grant broker execution.
- Analysis/identity verification never enables execution, clears STOP or changes terminal settings. STOP snapshot `true` remains true after the JSON adapter; unknown stays unknown.
- Runtime diagnostic fields are projected/sanitized; remote update-banner data are rendered as text. Existing session and correlation-ID mechanisms are retained, and rejected broker requests produce no fills/tickets. No secrets were added to bundles or packages.
- **Legacy data risk:** older app-local Deriv position/history records do not uniformly carry a broker account-binding key. This repair preserves them, and does not retroactively certify them as current-account broker evidence. Complete forensic migration/reconciliation of those legacy records remains outside the verified scope; inspect the broker platform for authoritative positions/history. Do not interpret an unbound local archive as account verification.
- **Device limitation:** no claim that the screenshots' local installation has been upgraded, that live quotes/candles are fresh, or that a REAL/DEMO account is connected. Those require owner-side read-only checks.
- **Backend STOP:** historical explicit owner-managed recovery APIs remain independently authorized in the codebase; the read-only Hub does not expose or invoke them. This repair does not remove the emergency-stop subsystem or change its state.
- Existing operator-owned settings, identity records and data are preserved. The default updater may still download GitHub main rather than this unmerged repair. Follow complete-package installation instructions; never replace private runtime files.

## 8. Verification and retained failures

- `npm ci`: passed; 182 packages added, 183 audited, **0 reported vulnerabilities**.
- New presentation regression file: **18 new tests passed** within the 25/25 combined observer/compatibility run, `/tmp/sniper-readonly-observer-focused.log`.
- Combined targeted run before final account-switch regression addition: **49/49 passed**, `/tmp/sniper-readonly-focused-final.log`; existing analysis/UI/supervisor/status/master regression tests unchanged.
- Full Python acceptance: **223 tests, 221 passed, 2 skipped**, `/tmp/sniper-readonly-python-final-lock.log`; mocked MT5 operations only. Mocked “DEMO fill” log text belongs to isolated legacy fixtures, not broker activity.
- Offline Chromium acceptance: **4 scenarios passed, 0 failed, 0 page errors**, `/tmp/sniper-readonly-browser-final-lock.log`; desktop, mobile, browser pause preserved, saved analysis session startup. Evidence: `docs/screenshots/sniper-readonly-audit/verification.json`.
- `npm run verify`: **PASSED, exit 0**, `/tmp/sniper-readonly-verify-frozen.log`: **402 smoke checks**, **1,303 Node tests / 1,302 passed / 0 failed / 1 skipped**, **14/14 Worker runtime tests**, and successful Wrangler deployment dry-run. No deployment occurred. Build, all existing tests, Worker runtime tests and Wrangler deployment **dry-run** only; no actual deploy permitted.
- Final delivery checks: both canonical ZIPs in sync; ZIP integrity passed; exact source/build byte parity and private-runtime-path exclusion passed; **11 dist files** and **9 PC mirror files** verified; `git diff --check` passed. Hashes are recorded in the structured audit.
- **Code/automated-verification outcome: PASS. Deployment/owner-device sign-off: pending manual verification.** Earlier failures below remain part of the audit; passing later does not retroactively erase them or certify all timing issues resolved.

Failures are not discarded:

1. First new presentation test run: **14 passed / 1 failed**, `/tmp/sniper-readonly-presentation.log`; unsupported Worker loop start returned 501 rather than explicit 403. Worker rejection was repaired, not the test expectation. Subsequent targeted run passed.
2. Initial full Python run: **3 failures**, `/tmp/sniper-readonly-python.log`; newly rebuilt page/source had not yet been refreshed into canonical ZIPs.
3. Intermediate Python recheck: **1 failure**, `/tmp/sniper-readonly-python-after-refresh.log`; further supervisor/diagnostic source edits again made ZIP source stale. Packages were refreshed again; final full Python passed.
4. Three earlier full Node verification attempts were **stopped/superseded** while additional root-cause fixes were completed (`/tmp/sniper-readonly-verify.log`, `/tmp/sniper-readonly-verify-final.log`, `/tmp/sniper-readonly-verify-acceptance.log`). They are not counted as passes. Final acceptance uses the final built source.
5. Historical earlier-task failures, including the intermittent Worker empty-scan 500-versus-400 failure in `/tmp/mt5-paper-verify.log`, remain recorded in earlier task reports. A later green run does not establish its root cause was fixed here.

6. First completed full verification: **exit 1**, 402 smoke passed; **1,302 Node tests / 1,294 passed / 7 failed / 1 skipped**, `/tmp/sniper-readonly-verify-release.log`. Worker tests and chained deployment dry-run were not reached. Six failures were source-extraction compatibility errors (`RELEASE_POLICY` or `verifiedMt5Account` absent from isolated legacy VM fixtures), repaired by making the active identity predicate self-contained and leaving the independently release-hidden legacy preference painter contract unchanged. No production control or backend gate was enabled. The seventh failure was a hosted live-chart fixture timeout; unchanged isolated test later passed (`/tmp/sniper-readonly-chart-isolated.log`), which does **not** establish its timing root cause was fixed.
7. Post-repair compatibility/new-regression run: **24/24 passed**, `/tmp/sniper-readonly-compatibility.log`. Final full verification is a separate run, not inferred from this isolated pass.

8. Second completed full run: **exit 1**, `/tmp/sniper-readonly-verify-verified.log`: 402 smoke passed; **1,303 Node tests / 1,299 passed / 3 failed / 1 skipped**. Failures were the live-chart and post-pause chart timing fixtures, plus nested Python package verification after observer source/test edits occurred during the run. This mixed-source run is retained, not counted as final acceptance. Worker/dry-run were not reached.
9. Observer investigation found a concrete unnecessary-work path: every unrelated hidden attribute/chart update invoked a full workspace selector scan. Source now filters observation records to actual execution controls/insertion. Added regression proves unrelated chart changes do not trigger scans and tampering still restores disabled/hidden/inert. **25/25** combined affected/new tests pass (`/tmp/sniper-readonly-observer-focused.log`); both original chart tests pass unchanged in isolation (`/tmp/sniper-readonly-chart-observer.log`). These passes do not erase the full-run failures. Source and packages were rebuilt/refreshed before the frozen-source full acceptance run.

No existing test was removed, skipped, weakened or rewritten to obtain a pass.

## 9. Manual acceptance still required

1. Back up the existing Windows installation and private runtime records. Inspect any positions/pending orders directly in MT5/Deriv; do not alter them as part of this test.
2. Install the **complete repaired ZIP** using `START_HERE_LOCAL_PACKAGE.txt`, preserving credentials, identity records, settings, journals, histories and STOP files. No installer was run here.
3. At `http://127.0.0.1:8788/app`, confirm Page build `b7953b2ed599e`; inspect `/build.json` and read-only API diagnostics. An upstream-main difference notice must not prompt an unreviewed downgrade.
4. With explicit owner-managed REAL and DEMO read-only logins separately, confirm mode/server/fresh snapshot, no New order/target/lot-sizing/loop controls and no misleading DEMO plan under REAL. Never auto-rebind or restart around a binding mismatch.
5. Disconnect/let evidence expire: UNKNOWN and unavailable must appear; old-account balance/analysis must not be treated as fresh. Test switching only if safe and permitted by the broker identity model.
6. Analyze an actually supported broker symbol and a public fallback market; compare reported timestamps and M1/M5/M15/H1/H4 availability. EMA200 requires 200 closed bars, unsupported frames must stay unavailable, no volume may be invented. Compare shared signal/WAIT with Signal Analyzer and Sniper Alerts using the same source/candle close.
7. Confirm owner STOP state is unchanged before/after read-only diagnostics; **do not press release/reset or enable trading**.
8. Cloudflare deployed manifest/runtime comparison is pending explicit deployment approval and network access. This report does not certify staging is updated.

**Release decision:** no merge, push, production deployment, live execution or Windows acceptance is authorized or claimed by this report.
