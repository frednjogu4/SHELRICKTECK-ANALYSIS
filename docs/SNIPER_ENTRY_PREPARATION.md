# Sniper Hub entry preparation and MSN context

## Authorization and result

The owner selected preparation of **DEMO and REAL automated-entry controls**,
explicitly without arming, trading, or bypassing missing broker/news/risk evidence.
They separately selected **MSN as an external market-context link**, not a signal
API. Auto-close was not authorized for enablement.

**Result: UI/readiness preparation PASS; automated-entry release remains BLOCKED.**
This is not a completed operational automation release. The Arm switch still
cannot be enabled while independent release prerequisites remain unverified.
No account was connected, no orders placed/retried/queued and no terminal setting
changed during this work. Automatic position management remains disabled.

## Root cause of the switches staying OFF

- `src/main.js` contains `AUTOMATION_REPAIR_LOCK = true` and
  `bridge/mt5_bridge.py` independently has `AUTOMATION_REPAIR_LOCK = True`.
- Entry and auto-close switches are explicitly disabled in the canonical HTML.
- Runtime arming, automated entry and target-close paths also fail closed.
- Previous Hub text nevertheless told the owner to toggle Arm to authorize
  execution, including on connected accounts. That was misleading: connecting,
  switching OFF/ON, or enabling MT5 terminal permission cannot remove a code-level
  repair lock. This was not evidence of a broken mouse switch or broker login.

Those guards were not removed solely to make a switch stay ON. A release still
needs independent account-wide reconciliation and trusted broker-matched signal,
news and pre-order risk authorization. Frontend flags, a public watchlist and
cached display snapshots are not such authority. The existing global locks and
risk thresholds are unchanged.

## What changed

- `src/sniperreadiness.js`: pure, read-only preparation checklist for local context,
  DEMO/REAL account scope, fresh account/permission snapshots, pending counts,
  broker-source signal metadata and protected policy/fee configuration. Missing,
  stale, future, restricted and mismatched evidence fails closed. Trusted news
  and independent release remain explicitly unverified, even if all observed
  display flags look permissive. Output is always `entryAuthorized: false`,
  `autoCloseAuthorized: false`, `ready: false` in this preparation-only build.
- `src/main.js`: active **Check entry readiness (no orders)** button and shortcut
  to the existing read-only monitoring view. No API call, scan timer, login,
  execution or authorization persistence in the readiness handler. Checking
  readiness does not lift an emergency halt. MT5 auth-view clearing invalidates
  preparation output. Results show their check time as a snapshot, not ongoing
  authorization.
- `index.html`: visible blocked/not-armed explanation instead of telling owners
  to arm an unreleased implementation. Existing entry/close locks retained.
  Auto-close is clearly separate from entry preparation. Existing monitoring
  has a working route: choose markets, then Start monitoring; it does not become
  automated trading while the lock is active.
- MSN link in the same Hub: opens
  https://www.msn.com/en-us/money/watchlist?id=a6qja2 in a separate tab with
  `noopener noreferrer`. Label says Dow Jones/watchlist context, not an
  authenticated broker feed, internal signal input or order authorization.
- `tests/platform/sniper-entry-preparation.test.mjs`: six tests for both account
  scopes, restrictions/staleness/disconnection, wrong/fallback/MSN sources,
  disabled execution controls, external-link isolation and the actual readiness
  click handler running without any execution/network dependencies.
- `scripts/audit-dashboard.mjs`,
  `docs/verification/sniper-entry-preparation.json`: offline Chromium exercises
  the checklist and monitoring shortcut at four viewport widths; asserts no
  bridge command, no arming, disabled auto-close, and no automatic monitoring
  start just from opening the view.
- Canonical dist, bridge/PWA copies and both update ZIPs synchronized.

## MSN boundary

The fetched URL identifies the Dow Jones index page, not a verified broker
execution feed. The fetched page has display quote, chart, news and at-close
content; this implementation copies none of its prices into the application.
No scraper, private/undocumented API, Microsoft-account session, credential
transfer, iframe, price polling or MSN-based signal generation was added.

MSN may be useful to compare market context externally. Index cash prices are
not automatically equivalent to a broker's US30 CFD, and a website's headlines
or percentages cannot establish a confirmed entry, economic-calendar clearance
or trading profitability. A future data integration needs supported access,
usage rights, exact instrument/provider/timeframe mapping, timestamped history,
freshness/closure handling and independent tests. None is inferred from this URL.

## Validation

- PASS: full `npm run verify`: smoke **402**, Node **1,099 passed / 1 skipped /
  0 failed** (1,100 total), Worker **14**, Wrangler **dry-run only**.
- PASS: focused preparation/readiness/auto-close Node suites **18 tests**.
- PASS: Python compileall and full mocked Python suite **139 tests**; repeated
  Python/package parity after updating the browser audit script also passed.
- PASS: offline Chromium **1440/768/390/320 px**, one Command Centre, 21 navigation
  items, no runtime exceptions/overflow, no bridge commands on readiness click,
  no entry or auto-close arming, monitoring shortcut opens without starting scans.
- PASS: local page/PWA **9-file parity**, **11-file dist** verification, both
  release ZIP parity checks and whitespace checks.
- NOT TESTED: owner's Windows installation, real broker account/terminal
  permissions, broker data, live execution or external MSN availability in the
  owner's browser. Fresh GitHub CI for this follow-up is not yet verified.
- BLOCKED: actual automated-entry enablement/release, independent account-wide
  reconciliation and trusted broker/news/risk authorization.
- NOT PERFORMED: auto-close enablement, production deployment, PR merge, broker
  login, orders or retries. No credentials/configuration/user data changed.

Build: `b1dcd7813b057`. Local scratch logs:
`/tmp/sniper-preparation-{build,focused,verify,python-final,browser}.log`.

## Use after installing this build locally

Open Sniper Entry & Broker Hub → **Check entry readiness (no orders)**. Resolve
only the observed owner-local blockers; do not treat this checklist as permission
to trade. **Open read-only signal monitoring** → select markets → **Start
monitoring** for analysis without orders. MSN opens separately for context.
The disabled execution switch remains an honest release blocker, not a promise
that connecting a broker alone will enable it.
