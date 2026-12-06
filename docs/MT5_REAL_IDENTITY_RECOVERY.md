# REAL account: read-only identity-binding recovery

## What the screenshot establishes

The page is served locally at port 8788 and displays `IDENTITY_BOUND`. The bridge is refusing the submitted account/server pair because it differs from the pair already bound to that bridge process. This is not evidence of a bad password, a stopped bridge, or a need to enable Algo Trading. The screenshot alone does not establish which account/server should be used. No full account number from the screenshot has been copied into source, logs or this report.

The screenshot's page build is `b59ef8e166f33`, older than the current repair package. Refreshing a page cannot update a bridge serving an old installation folder.

## What is repaired

- The actual MT5 sign-in page now has **Inspect bound identity (no MT5 login)** and a visible optional local bridge-token field.
- The inspector opens an isolated, private-destination WebSocket, authenticates only the local bridge token, then requests diagnostics. It sends **only** `auth` and `diagnostics` frames. It sends no MT5 login, password, server/account selection, order, restart, rebind or STOP request, and does not disconnect an existing account socket.
- Public browser origins, public/lookalike/credential-bearing destinations, missing tokens, malformed responses and token rejection fail closed. There is a bounded transport deadline and a bounded UI deadline, including hosted-runtime discovery. There is no automatic retry, HTTP replay or automatic account switch.
- Only an allowlisted masked binding is returned to the new view; unmasked account IDs, arbitrary diagnostics and backend error text are not displayed. HTML-like text is rendered as text. Unknown/legacy diagnostics remain UNKNOWN, not proof of an unbound or authenticated account.
- Changing token/URL/mode invalidates pending results; late results cannot replace the newer state. Errors release the button for an explicit retry.
- An explicitly entered sign-in bridge token may also be used for an owner-submitted Connect request through the existing token path. The inspector adds no credential-storage facility; the app’s pre-existing local bootstrap/API session-token cache is unchanged. It never stores the MT5 password. The new transient field is cleared with existing logout/forget/disconnect/mode-change actions. No new password persistence, remembered-account rebind or automatic login was added.
- Existing REAL read-only login remains supported for the exact matching identity and selected mode. The bridge identity guard and all execution/STOP protections are unchanged.

## On the owner's Windows PC

1. Inspect the existing MT5 account, server and position state locally. Do not submit/close/cancel orders or enable trading permissions just to clear this error.
2. Back up the installation privately and install the complete downloaded package using `START_HERE_LOCAL_PACKAGE.txt`. Preserve all databases, `.env`, settings, logs, credentials, STOP files, journals and lock files. The ordinary updater defaults to GitHub main and cannot fetch unpublished local repairs unless the downloaded ZIP is explicitly supplied as described there.
3. Verify the sign-in **Page build**, `/build.json` and downloaded package's `bridge/pwa/build.json` agree. Start only the intended installation; do not launch competing bridge copies or kill an unidentified process. Do not delete browser/site storage, binding guards or STOP files.
4. On the local MT5 sign-in page, click **Inspect bound identity (no MT5 login)**. If a bridge token is not already supplied locally, enter the token from that running installation's `bridge_token.txt` into the local form only. Do not share the token, password, `/local-config`, full account number or raw diagnostics.
5. Compare the displayed masked account suffix and exact server with MT5 and Exness Personal Area locally. A suffix alone cannot establish a full account match. To keep the existing binding, enter its matching full login and exact server, select **REAL**, and click Connect yourself. The app must not guess, copy a full identifier from diagnostics, convert DEMO/REAL, or retry credentials automatically.
6. If the bridge is intentionally bound to another identity, stop here and review account/position state. An owner-managed change requires disconnecting app clients and stopping the identified old bridge before starting one bridge for explicit authentication, preferably `bridge/START_MT5_AUTH_TEST.bat`. Browser disconnect alone does not release the process binding. This repair does not perform that change or clear any STOP. Restarting does not remove a durable STOP latch.
7. Successful identity authentication is **read-only**, not trading authorization. Verify masked identity, environment, account/history/position freshness and named diagnostics. Execution, automatic entries/closures and financial mutation controls remain disabled.

## Validation and limitations

- Focused browser-client / binding / existing authentication suites: **34 passed, 0 failed** (`/tmp/mt5-identity-focused.log`).
- Python mocked authentication/security suite: **29 passed, 0 failed** (`/tmp/mt5-identity-python-focused.log`). Added tests prove token-only pre-login inspection preserves binding/STOP/auth state and matching REAL login remains read-only while mismatches stay rejected. No actual broker login or financial operation occurred.
- Offline Chromium: **3 scenarios passed, 0 page errors**, desktop, mobile and rejected-token mobile. All actual API/network traffic was blocked; every WebSocket was a JavaScript mock. Only token auth + diagnostics were sent; a populated dummy broker-password field was not sent or changed; the app remained unauthenticated and execution remained locked. Evidence: `docs/screenshots/mt5-identity/` and `scripts/verify-mt5-identity-browser.mjs`.
- Full `npm run verify`: **passed, exit 0** (`/tmp/mt5-identity-verify.log`): production build, 402 smoke checks, **1,285 Node tests / 1,284 passed / 0 failed / 1 skipped**, **14/14 Worker tests**, and Wrangler deployment dry-run. No actual deployment occurred. Earlier task verification failures remain recorded in their original audit files; this does not establish a fix for the previously intermittent Worker issue.
- Full Python discovery: **223 tests / 221 passed / 2 skipped** (`/tmp/mt5-identity-python.log`), with mocked broker operations only.
- Distribution integrity: **11 files** passed. PC build mirrors: **9 files** passed. Both canonical update ZIPs are synchronized with source/build, and `git diff --check` passed.
- Final page/package build: **bef23df989a1b**. The owner must install the actual downloaded complete package; no installer or service restart was run here.
- Structured counts, browser evidence and package/source SHA-256 hashes: `docs/audits/MT5_REAL_IDENTITY_RECOVERY_VERIFICATION.json`.

No owner Windows terminal, live Exness connection, account identity change, permission change, STOP reset, installer/updater run, push, merge or deployment was performed. The source and pre-change diff were backed up under `.arena/mt5-identity-recovery-before/`; unrelated working-tree changes are preserved. This is a recovery/diagnostic repair, not a claim that the owner's REAL account is now connected.
