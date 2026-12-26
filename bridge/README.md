# AURUM ↔ Exness MT5 local bridge — manual REAL/DEMO orders

This bridge runs on the Windows PC that has the official Exness MetaTrader 5 terminal. It gives the local AURUM app access to account details, positions, quotes, verified symbols, and candle history. It can also create a short-lived order preview and send one **manually confirmed** market order on a broker-verified REAL or DEMO account, subject to local risk checks. Every order requires explicit authorization; Sniper entries and automatic profit closures are repair-locked OFF. Deliberate manual exits/cancels remain available under their existing guards. No connection to an account has been made from this workspace, and this guide does not authorize any trade.

The bridge is PC-local: credentials are entered into the local app and passed to the local MT5 terminal, not to a cloud market-data route. LAN access is OFF by default. An owner may explicitly configure private-LAN access with binding, a token and exact trusted origins (see below); it shares the same single account and exact server as the PC connection. No cloud relay is used.

## Requirements

- Windows with the official Exness MT5 terminal installed.
- Python 3.8–3.13 (the MetaTrader5 Python connector does not currently support newer Python versions).
- The exact Exness MT5 server shown for this account in the Exness Personal Area. Do not guess or use a server name copied from another broker/account.

## Setup

1. Extract the bridge ZIP; do not run the batch file from inside the ZIP viewer.
2. Keep the Exness MT5 desktop terminal open. If the bridge's automatic terminal selection does not pick the Exness installation, edit `SETUP_AND_RUN.bat` and set `AURUM_MT5_PATH` to the full local path of that Exness `terminal64.exe`.
3. Run `SETUP_AND_RUN.bat` once. It installs the Python requirements, creates/reuses the local bridge token, starts the bridge, creates the desktop app shortcut, and installs a per-user Windows Startup shortcut.
4. The Startup shortcut launches the bridge minimized and opens `http://127.0.0.1:8788/app` at each Windows sign-in. The desktop shortcut also starts/reuses the bridge and opens the app if you close it. Keep the bridge folder in the same location after setup. Exness MT5 must be installed for MT5 data. When it is open but not logged in, **Connect** has it log in with the account number, password and exact server entered in the app; the bridge never stores your MT5 password.
5. On this PC, the app page is `http://127.0.0.1:8788/app`, but the **Bridge URL** field is the WebSocket endpoint `ws://127.0.0.1:8787` (not `http://...:8788`). Both services now bind `127.0.0.1` by default. Opening app.html from disk is not an authenticated API origin; use `/app`.
6. Use **Test bridge** or connect. A successful connection must report the exact server and an MT5 company identity containing Exness. A different account/server or unverified broker identity is refused. A verified REAL or DEMO account may use the manual order path only after a separate risk preview and explicit confirmation. To disable automatic startup, run `REMOVE_AUTO_START.bat`; it does not delete the local token or stop a running bridge.

## Same account on PC and phone

The bridge keeps the first successfully verified Exness account number and server in memory for its lifetime. A second client (such as a phone) must use that same account and exact server; attempting to switch accounts is refused. If you intentionally need to change identity, disconnect clients and restart the bridge first. Do not start a second bridge against the same terminal.

For owner-approved private-LAN access, explicitly set `AURUM_BRIDGE_ALLOW_LAN=1`, select `AURUM_BRIDGE_HOST`, keep a strong bridge token configured, and set `AURUM_BRIDGE_ALLOWED_ORIGINS` to the exact scheme/host/port of the PC-served page. Merely being on a private IP no longer grants an origin permission. Enter the locally stored token from `bridge_token.txt` in the app. LAN mode is NOT verified by this audit. Do not port-forward the bridge or expose it to the public internet. A phone's `127.0.0.1` refers to the phone itself, not the PC.

## Manual REAL/DEMO scope and safety

- Account balance/equity/free-margin, open positions, quotes, symbol catalogue, and M1/M5/H1 history come from the local MT5 terminal. The app's REAL/DEMO execution preview and send path also run through this local bridge, not the cloud risk API.
- The bridge requires the requested REAL/DEMO mode to exactly match MT5's verified trade mode, the already authenticated Exness account/server identity, a connected terminal with trade permission, and a USD account. Missing or unverifiable account mode, quote, broker spec, position, daily-history, sizing, or margin data blocks the action.
- A fresh preview is held by the bridge for 30 seconds. The app requires a manual confirmation; before its single send attempt the bridge rechecks account, quote movement, size, stop/target, estimated risk, margin, and open positions. A repeated intent replays its cached reply instead of sending again. An uncertain/partial/pending result halts further app orders until the user inspects MT5 positions/history and restarts the bridge after understanding the outcome. There is no automatic retry.
- Current protected limits apply to REAL and DEMO orders: at most one account-wide position OR pending entry, no more than 0.25% cost-reserved estimated stop risk, at least 1.5 net estimated reward/risk, at most 80% free margin, and a 1% current-equity threshold on UTC-day broker-reported realized losses. These are the existing PR76 protected limits, not newly increased settings. These are guards and estimates, not guaranteed maximum losses; floating losses, gaps, slippage, and external MT5 actions can change outcomes.
- Automated/Sniper entries and automatic net-target closes are disabled during repair. Deliberate manual exits/cancels retain their guards; MT5 itself remains the fallback for managing existing positions. No existing SL/TP was rewritten. REAL orders risk real money; stops, estimates, and bridge checks cannot guarantee a maximum loss.
- The bridge token is stored locally beside the batch file. Keep it private; do not paste it into chat or screenshots.

## Troubleshooting

See [MT5 secure logging and account-data redaction](SECURE_LOGGING.md) for diagnostic references, masked account data, startup log locations and the owner-private log policy. Never share `bridge_token.txt`, passwords or unredacted account details.

- If **Connect** answers `Cannot attach to MetaTrader 5: ...`, the words after the colon are the reason and the steps follow them; the message ends with the terminal that was tried. The bridge window prints the same text when it starts without MetaTrader 5. `(step terminal, code 1: Success)` comes from an `mt5_bridge.py` older than 13 November 2026 and hides the reason: replace the file and restart the bridge.
- If **Connect** answers that MetaTrader 5 `did not log in with the account number, password and server entered in the app`, look at the bottom-right corner of MetaTrader 5: a connection speed means it has logged in meanwhile (press Connect again), `Invalid account` means Exness did not accept the three, `No connection` means MetaTrader 5 cannot get through to Exness. An account name in the title bar alone does not prove the terminal is online; wait for connection bars/speed and updating Market Watch prices. Logging in inside MetaTrader 5 (File > Login to Trade Account) and pressing Connect afterwards works as well.
- The local launcher now saves the executable path of an already-running MT5 terminal. If several MT5 windows are open, select the Exness installation at the prompt; auto-start reuses a previously saved path only when it matches a running instance. If Windows cannot reveal the path or selection is skipped, set `AURUM_MT5_PATH` to the exact Exness `terminal64.exe` path in `SETUP_AND_RUN.bat`, then rerun setup.
- Use the MT5 trading password for manual REAL or DEMO orders. An investor/read-only password may connect for account viewing, but the bridge refuses order preview/send unless MT5 confirms trade permission and the selected REAL/DEMO mode. Automated entry stays blocked.
- If the app reports a server/company mismatch, stop. Do not try a different broker terminal as a fallback.
- MT5 symbol lookup prefers an exact name, then a unique broker prefix/suffix (such as `XAUUSDm` for the app's `XAUUSD`), or the sole visible Market Watch variant. If several variants remain visible it fails closed and lists the candidates; it never picks an arbitrary contract. The Gold monitor reads the connected MT5 catalogue and then requests candles/quotes using the exact discovered symbol.
- The broker's own minimum lot is exempt from the notional cap: when a request is below the minimum, the floor size is what previews and (after your explicit confirmation) sends — the preview and confirm dialog always show the real lots. Non-floor rounding above `max(amount × 1.5, equity × 10)` is still refused with the exposure and cap in the message. The 0.5% buffered stop-risk, 1.2 reward:risk and 80% free-margin guards remain the binding loss limits on any accepted size.
- The current Exness sizer should show MT5 equity and the broker's contract size, minimum/maximum volume, and exact step. If an Exness REAL/DEMO ticket still shows only a generic fixed-stake plan or `$0.00` risk budget, the local package/app tab is old or its account snapshot failed. Replace the whole package, close the **Fredrick AURUM Local API** and bridge windows, run `START_ALL_LOCAL.bat`, then press Ctrl+F5. Do not treat a stale or incomplete sizer as approval to place an order.
- If positions, quotes, symbols, or history are unavailable, the app should report unavailable and block dependent actions; it must not invent prices or symbols.
- If the app on this PC looks different from the website, the files in this folder are older than the website. `app.html` and the `pwa` folder are the page itself (a copy of the website's build, made by `npm run build`; do not edit them here). See "Bringing the PC app up to date" in the main `README.md`: replace the whole package folder, close the **Fredrick AURUM Local API** window, run `START_ALL_LOCAL.bat` again and reload the app (a plain reload is enough: the bridge revalidates `app.html`, and Settings -> Build & delivery shows which release is running).

Bundle name: `FREDRICK_EXNESS_BRIDGE.zip` (local Exness bridge; manually confirmed REAL/DEMO order path).


## Protected new entries (protected-entry-v1)

The local bridge now enforces the same cost/risk gate on market previews,
direct entries, final send-time checks and pending placements. No new order
may omit broker SL/TP. Existing positions, cancellation and manual closes are
not modified by this policy. App automation remains OFF until separately armed.

**Easiest (20 Dec 2026):** start normally with `START_ALL_LOCAL.bat`, connect the
Exness account, then save the cost once in the app: *Sniper Entry → Execution →
Trading cost*, typing `SET FEE <value>`. It is kept per account in the private
`bridge/owner_fees.jsonl` (never bundled); see `docs/OWNER_TRADING_COST.md`.

Alternatively, use `START_PROTECTED_LOCAL.bat` to supply your verified **round-trip fee per lot
in account USD** (this environment value wins over a saved one), including explicit `0` only for a commission-free account.
This non-secret estimate sets `AURUM_MT5_ROUND_TRIP_FEE_PER_LOT` for this process.
Normal setup may also inherit it from your local environment. Missing/negative/
nonfinite fees block entries; the app never silently assumes zero. The default
additional slippage reserve is 2 broker points, adjustable locally with
`AURUM_MT5_QUALITY_SLIPPAGE_POINTS`. These are estimates, not guaranteed costs;
slippage, gaps, variable fees and overnight swaps can exceed them. Broker-price
spread is conservatively reserved again rather than advertised as an exact fee.

Protected limits cannot be raised by the old DEMO override or direct-order path:
estimated stop risk ≤0.25% equity, realized daily loss <1% of current equity,
net estimated reward/risk ≥1.5, spread ≤20% of stop distance, one account-wide
open position OR pending entry. The gate blocks entries if exposure/history
cannot be verified. It does not silently resize lots or stretch targets.
Pending entries require broker-supported specified expiry and expire within
five minutes (earlier if the linked signal expires). Broker-triggered execution
is not an app-side revalidation at trigger time; gaps/stops can still slip.

Linked signals require connected Exness-candle analysis, original signal time,
matching direction, valid SL/TP and entry drift ≤0.25R. Fallback data stays
analysis-only for MT5 signal-linked execution. Manual-unattributed trades
require explicitly unchecking signal linking and still pass the broker gate.

The History page has a **local execution-quality journal** and CSV export.
It stores allowlisted confirmed app fills in this browser, not credentials;
account identity is salted/hashed in the bridge. Sync broker history to score
complete single-entry closed positions from raw deal cash flows. Partial,
scale-in, reversal, truncated and unknown-cost outcomes remain unverified.
A cleared browser, changed bridge secret, missing history or another device
will not magically recover attribution. Pending fills not returned as market
fills are not automatically attributed. Do not treat legacy execution-row
metrics or a small sample as strategy validation. Test DEMO first; no profit
is promised, and this change does not establish why previous trades lost.


## Automatic updates (PC-local app)

Updates are automatic when enabled in **Settings → System updates** (automatic
check, download and installation are on by default):

- The local API checks GitHub `main` on your schedule, downloads and verifies
  a CI-passed release, and stages it while the app is running.
- At every app start — including the Windows sign-in Startup shortcut
  (`AUTO_START.bat`) and `START_ALL_LOCAL.bat` — a verified launch check
  installs a staged or newer release before any service starts, then restarts
  the launcher so the new version is what runs. Files are never replaced under
  a running service, MT5 is never restarted, and a failed install rolls back
  to the previous build (full history in Settings → System updates).
- A per-user scheduled task (`Shelricktech-Safe-Updates-*`) keeps checks
  running while the app is closed; the launchers install it automatically if
  it is missing. Remove it any time with
  `scripts\INSTALL_AUTO_UPDATES.ps1 -Uninstall`.
- An already-open page notices the new served build and refreshes by itself
  when it is safe (never mid-edit or mid-order).
- If the check cannot reach GitHub, the current version simply starts as
  usual; nothing is changed.

## MT5 gateway scripts (Windows, SNIPER demo-first)

The bridge in this folder is the MetaTrader5 gateway for the PC-local app
(`http://127.0.0.1:8788/app`). PowerShell wrappers (loopback only, no
credential handling; the bridge uses the MT5 terminal's own signed-in
session):

- `install.ps1` — prerequisite checks, then the proven `SETUP_AND_RUN.bat`
  (requirements incl. the official `MetaTrader5` package, token, shortcuts).
- `start-gateway.ps1` — delegates to `AUTO_START.bat` (verified update check,
  MT5 if closed, local API, bridge, app page).
- `stop-gateway.ps1` — stops only this package's bridge/API processes on
  8788/8787/4100; never the MT5 terminal or any position.
- `health-check.ps1` — read-only loopback checks (bridge ready, served
  build, API health, terminal process, token-file existence).

Account policy is DEMO-first: the Sniper desk shows
`DEMO MODE ACTIVE · LIVE TRADING DISABLED · ACCOUNT VERIFIED` only for an
identity-verified demo snapshot, warns on REAL accounts (manual orders need
confirmation; automatic REAL needs its own typed phrase), and shows
`TRADING BLOCKED` when no account is verified. Full spec mapping:
`docs/SNIPER_MT5_DEMO_AUDIT.md`.

## Local API security update

The Express API now authenticates sensitive routes as well as the bridge proxy.
Packaged launchers pass the same installation token to both processes. Restart
both processes together after an update: a previously running API may have a
different token or lack the new middleware. A readiness/health response is not
a proof of sensitive-route authorization. Never print or share the token.

The browser on `127.0.0.1:8788` obtains the token from the same-origin loopback-only
`/local-config` route. Direct Node/Vite loopback pages use a same-origin HttpOnly,
SameSite=Strict session bootstrap. Foreign/opaque origins, wildcard CORS and
client-selected `x-aurum-user` identities are not accepted. Local HTTP bridge
commands require their installation token on every sensitive request; knowing
an HTTP session ID is not enough. WebSocket account operations still require
verified login on that socket.

The local API upstream must be loopback HTTP; redirects are not followed. Old
bridge-only packages that relied on a Railway API fallback must be replaced
with the complete local package rather than sending credentials to a fallback.
AI Settings keys are memory-only; prefer server environment secrets. Existing
plaintext AI key copies in localStorage are removed, not migrated elsewhere.

Full audit, acceptance blockers and test evidence: `docs/PLATFORM_AUDIT.md` in
the repository. Automated test success does not verify a Windows MT5 connection.

## Read-only permission diagnosis (no trading required)

A warning about **MT5 terminal trading permission** refers to the terminal's
Algo Trading/programmatic flag, not the application's automation toggle.
The Automation → Exness / MT5 broker card now shows terminal permission,
external Python API restriction, account trading/programmatic permissions,
broker connectivity, bound identity and observation freshness independently.
Missing evidence is UNKNOWN; cached/busy/failed evidence is not a current pass.
Use **Refresh permissions only** on an existing authenticated connection; that
button does not login, initialize MT5, change settings, or submit/retry an order.
It sends no bridge request while disconnected.

For owner-only verification with **all bridge execution disabled**, stop the
existing bridge first, start `START_MT5_AUTH_TEST.bat`, and authenticate explicitly
on your own PC if required. `verify_mt5_auth.py` prints allowlisted permission
fields after its existing consent/hidden-password procedure. Never share your
password or bridge token. Inspect local MT5 settings and broker/account access;
do not enable permissions simply to clear a warning. Terminal permission ON is
not authorization to trade and never enables application automation. Full
findings and limitations: `docs/MT5_PERMISSION_DIAGNOSTIC.md` in the repository.

## Bound-account mismatch and browser password manager

A bridge process keeps its first verified account/server binding until it exits.
Disconnecting or refreshing a browser does not release that binding. An
`IDENTITY_BOUND` reply now includes a masked bound-account suffix, bound server,
and separate account/server match indicators in the existing local auth UI.
These are authenticated local diagnostics; no full account id or password is
returned, no binding is cleared and no login retry is performed.

If you do not know which account is bound, compare the displayed suffix/server
with MT5 and the broker Personal Area locally. To keep it, use that exact pair
on all clients. Only if you intentionally need another identity: inspect/manage
existing positions in MT5 first, disconnect app clients, stop the old bridge,
then restart one bridge using `START_MT5_AUTH_TEST.bat` and explicitly authenticate.
Do not close positions just to clear a login error, bypass the identity guard,
or run competing bridges. Automation and automatic position management stay OFF.

### Inspect the binding before submitting an MT5 password

The updated sign-in page offers **Inspect bound identity (no MT5 login)**.
It uses an isolated private/local socket with the existing bridge-token check,
then requests diagnostics only. It does not send an account login/password,
change the current identity, initialize/restart MT5, clear STOP or authorize
trading. The displayed account is masked and must be compared locally with the
exact server; a matching suffix alone is not proof of the complete identity.
Missing/legacy diagnostic evidence remains UNKNOWN. No retry or rebind is automatic.

The optional sign-in bridge-token field is for the running installation's local
`bridge_token.txt`, never for your MT5 password. Keep it private. Inspection
adds no new credential-storage facility; the pre-existing local bootstrap/API
session-token cache remains unchanged. Explicit Connect may use that token through
the existing local token path. If the sign-in page has no inspection button,
verify its Page build and `/build.json` against the downloaded complete update
package. An old bridge serving another folder is not fixed by hard refresh.
REAL sign-in remains read-only, and a genuine different account/server binding
continues to be rejected. See `docs/MT5_REAL_IDENTITY_RECOVERY.md` in the repository
for recovery/verification scope; no owner account was switched by this repair.

The MT5 login fields now supply standard username/current-password autocomplete
hints. Chrome/Edge may offer password saving/autofill with your consent; the app
cannot guarantee or force a save prompt. On your own trusted PC you may manage
an entry for `http://127.0.0.1:8788` through your browser password manager if no
prompt appears. Verify the account, exact server and REAL/DEMO mode after autofill
and click Connect explicitly. Saving a password never authorizes execution.
No app-managed plaintext persistence or automatic credential submission was added.
The Forget app-saved details action does not delete browser password-manager
entries: remove those separately in browser settings. Do not use saving on a
shared PC or expose the local bridge publicly.
