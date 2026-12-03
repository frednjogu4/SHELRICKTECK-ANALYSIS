# Shelricktech — system recheck and Gold pre-news alerts

## Verdict and scope

**The system cannot be certified fully operational for Deriv + Exness, REAL + DEMO.** The current release intentionally denies execution, automatic entry and automatic closure. This audit did not place any brokerage orders, use live funds, inspect account credentials, clear STOP, alter terminal settings, deploy, merge or push a release.

This report separates code behavior, offline/mocked acceptance, packaging parity, and owner/provider acceptance. It covers the requested modules through source review and the repository's broad automated suites; it is not a claim that every possible defect or production integration has been exhaustively discovered. A failed or unknown upstream is not replaced with fabricated prices, news, balances, fills or confidence percentages.

## 1. Requested module checklist

| Item | Result | Status and details |
|---|---|---|
| Deriv BUY/SELL — DEMO | ❌ Issue | **Blocked.** Release mutation gates remain closed. No actual proposal/buy/fill/close acceptance, account-ID routing, contract closeability or provider latency measurement. |
| Deriv BUY/SELL — REAL | ❌ Issue | **Blocked.** Same execution boundary; no live-money orders placed or certified. |
| Exness BUY/SELL — DEMO | ❌ Issue | **Blocked.** Requires the owner's verified Windows MT5 terminal/account/permissions. Bridge manual execution is disabled. Linux fake-adapter tests are not broker execution. |
| Exness BUY/SELL — REAL | ❌ Issue | **Blocked.** Independent bridge REAL lock remains in addition to release gates. Actual account routing, margin, symbol suffixes, volume and fill direction remain owner acceptance work. |
| Sniper find → enter → target $2/$3/$4/$5/$10 → close → re-enter until OFF | ❌ Issue | **Blocked/Pending.** Existing engines and risk tests do not prove the requested four broker/account combinations. Automatic entries/closures remain unavailable. No full broker lifecycle, live session P/L, FX conversion or close-before-re-entry acceptance. |
| Signal expiry/countdown/direction | ✅ Working locally | Immutable signal leases and real card/pre-order regression tests remain. Expired, missing-time, reversed or incomplete selected setups fail browser checks. This is not proof of send-time/provider enforcement on a live account. |
| Notification bell/unread/history/Entry Time | ⚠️ Fixed now | Null confidence no longer becomes 0%; generic success no longer implies BUY. Typed news records, full UTC Entry Time, release countdown, revisions and export are available. **History is still the latest 120 records on that device**, not unlimited or guaranteed synchronized across devices. |
| Dashboard redesign actually applied | ✅ Working in current build | The built page and PC page contain the TradingView-centered command dashboard and adjacent signal/status panels. **Public-site deployment and a user's cached/installed copy were not verified or updated by this audit.** A locally rebuilt artifact is not proof that the old public page changed. |
| Settings in one interface with no scrolling | ❌ Issue / partial fix | Category switching is implemented and controls/listeners are retained. A large category can still require vertical scrolling, especially on mobile. Literal zero-scroll access to every control is **not delivered**; controls are not hidden or cropped to fake compliance. |
| Dashboard direction + strength + timeframe | ✅ Working locally | Compact `SELL — 87% — M5` watch format. Score is technical strength, not a calibrated profit probability. Unknown data is not fabricated. Existing direction-only badges retain their established semantics. |
| TradingView on dashboard | ✅ Working DOM / ❌ live acceptance | Official external chart embeds and symbol/timeframe controls exist. Offline status is honest. A cross-origin iframe load cannot verify candles, freshness, account connectivity or an executable quote. Actual upstream availability is unverified here. |
| Account/status/balance/REAL-DEMO bar | ✅ UI present / ❌ full acceptance | Existing bar is visible; missing balances show unknown. MT5 freshness/identity/permission checks are independently represented. **Deriv status still relies on session/account state and locally stamped sync time rather than an independently verified live heartbeat**, and defaults unknown account-mode evidence toward REAL in the identity helper. Do not certify it as a fresh live broker connection. |
| Replace every Aurum reference | ❌ Issue / partial fix | Main presentation and npm metadata use Shelricktech; remaining analysis-only alert footers were updated now. Protocol/storage/global/schema/environment/binding identifiers, historical console references, server comments and archive/export filenames still contain legacy names. A complete migration is **pending**; blindly renaming them would risk breaking credentials/history/installations. |
| Cross-platform update/sync | ✅ Artifact parity / ❌ production/device acceptance | Web build, PC-served page and both Windows ZIPs are synchronized. Responsive Chromium is tested. No physical mobile/Windows installation, production rollout, cloud-account synchronization or cross-device delivery certification. Local notification history remains local. |

### Evidence for execution blockers

- `server/lib/release_policy.json`: `ANALYSIS_ONLY`; `executionAvailable`, `automaticEntries`, `automaticClosures` and `realExecution` are false.
- Browser, Express and Worker retain independent release guards. Cloudflare does not implement the local broker/MT5 execution backend.
- `bridge/mt5_bridge.py`: `MT5_MANUAL_ORDER_EXECUTION_ENABLED = False` and `REAL_EXECUTION_DISABLED = True`.
- The two owner Windows MT5 integration tests are explicitly skipped without their secured owner environment. No mock pass is upgraded to live acceptance.
- Real broker order latency, direction inversion and exact account routing cannot be measured from denied/mocked requests. Their status is **not verified**, not zero latency or a claimed successful fill.

## 2. New feature: Gold Pre-News Position Advisor

Implemented in `src/prenews.js`, mounted in the **dashboard**, **News**, and **Gold** views by `src/main.js`.

### What is implemented

- Event name, source-read time, exact scheduled release time in the **device's local IANA timezone**, live countdown, currency and affected mapped markets (including XAU/USD, EUR/USD, USD/JPY and US indices for USD events).
- High/Medium/Low impact as published by the schedule; a separate risk label. **No invented percentage confidence.** Direction confidence is explicitly **unavailable / uncalibrated**.
- Pre-news advisor: **WAIT**, with reasoning, source freshness and high-impact volatility warnings. The shared UI stand-aside policy is 30 minutes before and 30 after high-impact releases. This is a display advisory, not a new broker authorization or a change to every existing broker news-policy check.
- Explicit **conditional post-release scenarios**, not forecasts of unpublished numbers. For example: if a USD release is USD-positive versus consensus and yields/USD confirm, watch Gold/EUR-USD downside and USD-JPY upside; the opposite scenario is also shown. Employment, jobless claims, revisions, policy language and safe-haven exceptions are explained. No simple "higher always means BUY" rule is applied.
- Fresh, complete price-based technical context is shown separately from news scenarios, retaining its original direction, source and generation time. Stale, daily, invalid or missing readings become UNKNOWN. No attractive older signal is substituted for a newer invalid one.
- Published consensus and previous figures when available, including legitimate numeric zero; **actual results are labeled not verified by this feed**. No surprise calculation is made from absent actuals.
- High-impact alerts at the current applicable 30/15/5-minute milestone; Medium at five minutes. A tab that wakes after missing a narrow milestone can catch up while the event is still upcoming. Low-impact events are displayed but not pushed automatically.
- Revised alerts when schedule/consensus/technical state changes, with a one-minute same-milestone throttle and persisted dedupe state. Ticking seconds and unchanged source refetches do not create predictions or notification spam.
- Earlier notification revisions remain in local history as **SUPERSEDED**, instead of rewriting their original direction/body/Entry Time. News is typed `NEWS_ALERT`, direction WAIT, and never becomes an executable `ENTRY_SIGNAL` candidate. Alerts expire at release; post-release panels remain an advisory, not a new trade order.
- Source freshness gate: unavailable, missing-time, future-dated or over-45-minute-old schedules suppress automatic pre-news alerts. Legacy Gold alerts are now covered by this gate too. A recent fetch means a recent schedule read, **not** verified actual results or agreement among providers.
- Expanding scenarios stays open while countdowns tick; text is rendered safely instead of interpreting provider/event HTML. Distinct same-title events at separate times are not silently collapsed.
- Browser/system notifications still require permission. Automatic scheduling requires the app to remain open; background throttling may delay checks. No new always-on background/push service is claimed. Existing WhatsApp dispatch respects its existing auto-share setting; actual delivery was not tested.

### What is deliberately not claimed

There is no validated model, calibration dataset, authenticated real-time actual-results feed, independent USD/yield confirmation feed or multi-provider event reconciliation in this patch. Therefore it **does not reliably tell you to BUY or SELL before a release**, and does not manufacture an 87% news prediction to satisfy a display request. A pre-release market order can lose immediately through gaps, spread expansion or reversal; conditional scenarios are not entry instructions. Unsupported event models explicitly say unknown.

## 3. Source audit

| Requested source | Actual implementation/evidence | Status |
|---|---|---|
| ForexFactory | Existing public `faireconomy.media` weekly schedule, parsed defensively. Local route now matches Worker's weekly schedule and original source-fetch timestamp contract. | **Fixed code / live availability unverified.** Public endpoint can fail or change. |
| TradingView calendar/chart | Official independent iframe widgets. The app cannot read a cross-origin iframe as an authenticated machine-readable event/technical feed. | **Display-only; machine-readable ingestion Pending.** |
| Yahoo Finance | Existing public daily index-data fallback, not a verified precise economic-release/actuals feed for this advisor. | **News-calendar/actuals integration Pending.** Daily context is not called live intraday execution data. |
| Investing.com | Existing RSS headline source, not proof of a live event consensus/actual-results API. | **Headline adapter present; release-data ingestion Pending.** |
| FXStreet / CNBC | Existing named public RSS adapters. | **Headline adapters present; live upstream delivery unverified.** |
| Multiple-source agreement / prediction confidence | Not implemented or calibrated. | **Pending**, no agreement or percentage fabricated. |

This sandbox's outbound access is limited to development/package hosts, not the named market/news providers or an owner's MT5 installation. The browser tests explicitly block external requests. No live-provider health conclusion is inferred from fixture responses, a stale prior screenshot or an iframe load. Calendar caching is not tick-by-tick news: the PC reuses a read for ten minutes; the Worker/page also have their existing cache cadence. A time-sensitive actual-release service remains separate work.

## 4. Issue register

| ID | Issue found | Status | Resolution / limitation |
|---|---|---|---|
| N01 | PC calendar omitted tomorrow/week events while the Worker supplied them. | **Fixed** | Local calendar now returns `week` using the same canonical parser as the Worker. Fixture contract test compares both hosts, including next-day events. |
| N02 | PC calendar lacked a true source-fetch timestamp. | **Fixed** | Added `fetched_at` at successful provider read; cached responses retain it instead of renewing freshness on response time. |
| N03 | Legacy scheduled/Gold alerts could act on a stale cached calendar. | **Fixed** | New freshness checks and legacy Gold alert gate suppress automatic alerts on unknown/stale schedules. Panels say unknown/stale. |
| N04 | Narrow old milestone windows could be missed after tab suspension. | **Fixed for new advisor** | Current applicable upcoming milestone can catch up; nothing pretends a past event was alerted in advance. |
| N05 | No structured revised pre-news advisor/history. | **Fixed** | Read-only event metadata, revision dedupe/throttle and preserved superseded records added. |
| N06 | Missing notification confidence became 0% through `Number(null)`. | **Fixed** | Missing/blank/boolean confidence remains null; valid scores bounded to 0–100. |
| N07 | Generic success notifications defaulted to BUY, including non-signal success. | **Fixed** | Default is INFO unless a direction is explicitly supplied. No success-color → trade-direction inference. |
| N08 | Legitimate numeric zero consensus/previous became missing. | **Fixed** | Parser distinguishes zero from absent/blank fields; regression test added. |
| N09 | A new calendar helper import initially violated server-folder-only packaging. | **Fixed** | Regression caught external import; canonical helper moved into `server/lib/news.js`, re-exported for Worker use. Self-contained PC server check retained and repaired, not removed. |
| N10 | Rebuilding advisor panels each second would close details and disturb interaction. | **Fixed** | Stable model rendering updates countdown spans without replacing unchanged details. |
| N11 | Same-name events on one day could be collapsed by event identity. | **Fixed for distinct current occurrences** | Distinct release times disambiguate simultaneous same-title schedule rows; exact duplicates dedupe. Provider-supplied durable event IDs and cancellation reconciliation remain **Pending**. |
| N12 | Gold analysis/news async tasks could complete after their original document/view was disposed and query a dead document or update a replacement view. | **Fixed and regression-tested locally** | Added explicit mounted-view/document ownership checks to Gold analysis, fallback, news and quote paths, releasing busy flags without stale DOM/data/notification effects. Six new deterministic disposal regressions reproduced six failures before the repair and passed six after it. |
| E01 | Execution unavailable for all four requested broker/account combinations. | **Blocked** | Code-owned guards and actual owner/broker acceptance absent. No safety gate bypassed to claim success. |
| E02 | Continuous monetary-target close/re-entry and live session P/L acceptance absent. | **Blocked/Pending** | Requires broker-specific closeability, account/currency binding, net fees, partial/unknown outcome reconciliation and verified flat state before re-entry. |
| E03 | Deriv bar uses session/local clock as connection evidence and infers REAL by default. | **Pending** | Must use authoritative explicit mode and timestamped independent health/account evidence before claiming live connected status. Independent execution guards remain. |
| U01 | Absolute no-scroll Settings requirement not met. | **Pending** | Category mode works, but large categories still need accessible vertical scrolling at smaller viewports. |
| U02 | Public deployment / installed stale-cache update not demonstrated. | **Pending/Blocked acceptance** | Current build/package parity checked. No deployment or user installation performed. Use build content ID to distinguish copies; do not clear private runtime data to fake an update. |
| U03 | Unlimited, cross-device notification history absent. | **Pending** | Current limit is 120 local records; export is available. Needs durable authenticated storage, migration/retention rules and actual cross-device acceptance. |
| U04 | Complete all-identifiers legacy-brand migration absent. | **Pending** | Main presentation updated; legacy runtime identifiers intentionally preserved until compatibility migration is implemented/tested. |
| P01 | News actual-results, calibrated probability and before-news BUY/SELL prediction absent. | **Pending/Blocked data/model acceptance** | Conditional scenarios/WAIT supplied instead of unsupported certainty. No universal direction can be promised from a calendar title/time. |
| P02 | Yahoo/TradingView/Investing precise multi-source release ingestion absent. | **Pending/Blocked provider acceptance** | Existing widgets, RSS and daily-data roles documented, not represented as implemented live actuals feeds. |
| P03 | Always-on alerts with the app closed absent. | **Pending** | Requires a secured scheduler/push backend, permission/device binding, delivery receipts and owner acceptance. |
| P04 | Physical Windows/mobile/MT5 and live provider tests not available. | **Blocked acceptance** | Offline Chromium and Linux/unit results have narrower scope. |

## 5. Verification and module coverage

Final verification of build **`bdd54f33f8070`**, version `1.0.0` (embedded Git base stamp `e76d30f911ef`; this working-tree delivery has not been committed, pushed or deployed):

| Verification | Observed result | Scope / limitation |
|---|---|---|
| Complete server/app/platform Node suites, split into two non-overlapping runs | **1,171 tests: 1,170 passed, 0 failed, 1 skipped** | 125-file partition: 1,090 passed / 1 skipped; full hosted-app file: 80 passed, clean exit and no post-teardown async failure. Network guard blocks external services. |
| Smoke checks | **402 passed** | Built page/source contracts, not live service acceptance. |
| Worker runtime | **14 passed** | Local Worker regression coverage. |
| Python bridge/package suites | **181 run, 2 explicitly skipped, no failures** | Two secured owner-Windows integration checks are unavailable here. |
| Final built-page Chromium check | **16 checks, 0 failures, 0 page errors** | Desktop 1440px and mobile 390px; explicitly labeled schedule fixtures plus unavailable-source case; dashboard/News/Gold, details persistence, horizontal overflow, disabled orders and bell Entry Time. External broker/provider access blocked. |
| Build and artifact validation | **Passed** | Production build; 11 dist files; 9 mirrored PC files; both canonical Windows update ZIPs match required repository members. Preview `/build.json` returned HTTP 200 with the same content ID. |
| Worker deployment dry-run | **Passed** | Bundle/assets/bindings packaged only; **no deployment**. |
| Dependency audit | **0 known vulnerabilities reported** | `npm audit` snapshot, not a security certification. |
| Whitespace/error checks | **`git diff --check` passed** | No waived test failure. |

Browser evidence: `docs/screenshots/pre-news-audit/verification.json` and nine PNG screenshots beside it. Reproduce with `scripts/verify-news-browser.mjs` against the built preview and separately installed Chromium dependencies. These images contain test-fixture news, not live economic releases. The final browser rerun used the lifecycle-repaired build.

The build metadata clock is an environment-generated stamp, not evidence of provider freshness or a verified wall-clock release time. Identify this delivery by its content ID and package parity.

Coverage groups: signal/math/closed candles/strength and specialist analysis; Deriv transports/symbols/proposals/risk gates; MT5 identity/permissions/sizing/protected-entry policies; STOP/risk/reservations/journals/reconciliation; Sniper candidate/target state machines; API/local authentication/rate limits/network guards; Worker runtime/news; dashboard/navigation/Settings/Gold/market state/TradingView; notifications/read state/history and new advisor; cloud/vault/storage preservation; build/PWA/local updater/PC packages; Python bridge/auth/news/execution-quality and Windows-specific acceptance boundaries. Automated simulations establish contracts, not actual service delivery, trading profit or execution authority.

### Red/green notes

The first broad run caught the new server-to-`cloudflare/` helper dependency, violating the server-folder-only distribution contract. The helper was moved into the self-contained server library and re-exported outward, with the original packaging test retained. An initial smoke assertion expected the old brand in a disclaimer; only that exact presentation expectation was migrated to Shelricktech. The first complete hosted-app run passed all 80 named assertions but **failed overall** because a late Gold callback queried a disposed document. That result was not counted as a pass. Six new deterministic real-task tests reproduced analysis/news completion after disposal/replacement (**6 failures before, 6 passes after**). Gold analysis, quote, news and fallback paths now check original document/view ownership after asynchronous work; busy flags are released without rendering, notifying or applying stale results to a replacement view. The complete hosted run was then rerun: **80/80 passed with a clean exit**, alongside the complete other partition. No global exception suppression or permanently pending response was used to hide the failure. No order/risk/freshness test or failure was waived to make the audit green.

## 6. Required owner acceptance before an operational claim

For **each** Deriv DEMO, Deriv REAL, Exness DEMO and Exness REAL combination, use the owner's secured installation—not credentials in chat—to verify explicit masked account identity/environment, permission scope, exact symbol mapping and quote age; BUY and SELL send acknowledgments with matching direction; broker-confirmed fill/position IDs; net target accounting in the correct currency; close acknowledgment and verified flat state before re-entry. Independently exercise STOP, stale/reversed/WAIT signals, disconnect/reconnect, account switches, pending/partial/unknown outcomes and no retry on unknown execution. Measure actual send-to-ack/fill/close latency there. Implement the missing automated lifecycle before disabling confirmations or enabling REAL.

Separately validate approved source access/licensing, release-time corrections/cancellations, actual-versus-consensus ingestion and out-of-sample direction calibration. Test device clocks/timezones and daylight saving, app-closed delivery, public build rollout and physical PC/mobile installation without clearing credentials, journals or STOP.

## Final requested summary

1. **Broken and fixed:** weekly PC calendar/fetch-time parity, freshness gating for pre-news alerts, missed-window catch-up, structured revision/history handling, null-as-zero confidence, generic success-as-BUY, numeric-zero consensus loss, the helper packaging regression, and late Gold callbacks touching disposed/replacement views. Dashboard/Settings/signal protections from the prior patch remain included and rechecked.
2. **Not fixed/certified and why:** live four-account execution and automatic close/re-entry, authoritative Deriv heartbeat/mode evidence, unlimited synchronized history, literal zero-scroll Settings, full legacy-identifier migration, public/device rollout, authenticated multi-provider actuals/calibrated predictions and app-closed delivery require the implementation/data/environment acceptance listed above.
3. **Confirmation requested:** **Not confirmed.** It would be incorrect to state that Deriv + Exness REAL + DEMO trading is fully operational across all platforms. The delivered advisor is read-only risk/scenario support, not a proven before-news profit predictor or an enabled execution engine.
