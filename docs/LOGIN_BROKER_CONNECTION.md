# Login and broker connection: redesign of 18 Dec 2026

Owner request: the 18 Dec MASTER PROMPT (login / Exness and Deriv broker connection dashboard). These owner decisions came in through the 18 Dec questions:

- **Verification window: 4 minutes.**
- **After verification, stay connected** under the normal bridge session.
- **Cloudflare:** report its status honestly and point the user to the PC app.
- **Deriv:** real-money order submission stays disabled.
- **Sniper desk:** may send manual REAL orders, each with its own confirmation.

> **Risk limits are owner-set since 18 Dec 2026** (risk per trade 0.1–5%, daily loss 1–80%, 0.10-lot cap fixed): see [OWNER_RISK_LIMITS.md](OWNER_RISK_LIMITS.md). Figures of 0.25% / 1% (automation) and 1% / 3% (manual) below are the defaults while not set.

## 1. What changed

| Area | Before | Now |
|---|---|---|
| Layout | Brand panel with a forecast card ("Today's best market"), a daily quote and repeated broker text; a small connect form | **Left panel:** logo, title, welcome line, one-paragraph description, three security notes, and a line saying where the page is running. **Right panel:** a single connection card. |
| Brokers | `Deriv DISABLED` button (hard-coded `disabled`, Deriv pane `hidden inert`); the Deriv button label read *Deriv DISABLED* even after a connect | **EXNESS** and **DERIV** broker cards. Each has its own state: `CONNECT BROKER` → `VERIFYING…` → `CONNECTED · VERIFIED`, or `NOT CONNECTED` / `MODE MISMATCH` / `MODE UNVERIFIED` / `PC-LOCAL ONLY`. A broker is never shown as connected before it has verified. |
| Account mode | A `<select>` inside the Exness form | **DEMO / REAL radio group**, shared by both brokers. None is preselected. Changing the mode disconnects MT5 and clears the fields; nothing switches silently. |
| Consent | "read-only … (15 minutes)" checkbox | The owner's **EXNESS ACCOUNT VERIFICATION AUTHORIZATION** text, verbatim. It comes with a **4:00 countdown**, auto-expiry, a **Revoke** button, a status line and a **session audit log**. |
| Verify | A successful connect entered the workspace at once | Verifying shows the **verification result** first: account (masked), broker-reported mode, server, authentication, the three MT5 trading-permission flags, manual-order availability, instruments, balance, equity and free margin. **Continue to workspace** is enabled only when the selected broker has verified in the selected mode. |
| Status | Scattered text | **One compact status panel**: `LOCAL MT5 BRIDGE`, `CLOUD APPLICATION`, `MT5 TERMINAL`, `ACCOUNT AUTHENTICATION`, `LAST SYNCHRONIZATION`, plus a **Refresh** button that sends a health ping with no credentials. |
| Errors | Raw text | The safe error text, plus a **recovery step** for each bridge code (see section 4). |
| Cloudflare | Exness tab hidden; footer text | Exness card shows `PC-LOCAL ONLY`. The bridge row reads `NOT REACHABLE FROM CLOUD — open 127.0.0.1:8788/app on your PC`, the terminal row `NOT VISIBLE FROM CLOUD`, and Deriv is selected. There is no cloud-to-PC relay and no new network path. |
| Sniper desk | REAL read-only | Manual REAL orders are allowed, each with its own REAL confirmation box. Automatic Sniper execution stays DEMO only. See `docs/SNIPER_DEMO_DESK.md` §2. |

Removed from the sign-in screen: the forecast card (`#authBestBody`), the motivation quote (`#authMotivation`, `DESK_QUOTES`), the repeated "Deriv / financial transactions DISABLED" lines and the long technical paragraphs. The best-market panel is still shown in the workspace (`#ovBest`).

## 2. Flow

1. Open the page. Both cards read `CONNECT BROKER`.
   - On the PC-local app, a health ping with no credentials fills `LOCAL MT5 BRIDGE`.
2. Choose a broker.
3. Choose DEMO or REAL.
4. Enter the credentials:
   - **Exness:** account login, exact server, and the trading password (with a show/hide toggle).
   - **Deriv:** App ID and token (with a show/hide toggle).
5. **Exness only:** tick the authorization. The 4:00 window starts; Verify is refused when the window is missing, expired or revoked.
6. Verify. The bridge runs the existing checks: terminal, exact server, Exness company identity, mode equal to the selection, and session grant.
7. Read the result and the permissions, then press **Continue to workspace**.

When the window is used, the consent state becomes `USED`. From then on the bridge session applies (`bridge/accountsession.py`). **PC-local app (owner decision, 18 Dec):** it stays connected until you log out, disconnect, the account/identity changes, or the PC/bridge stops — there is no fixed 15-minute end; the window slides forward on every verified read and lapses only if the app stops talking to the bridge for 15 minutes. **Hosted / remote pages:** fixed 15 minutes. Disconnecting or revoking always ends it at once.

## 3. Rules kept

- **MT5 password:** never stored in browser storage or logs. The field is cleared as soon as the attempt ends, whether it succeeded or failed.
- **Audit log:** in memory only. Keys named like credentials are dropped, and account numbers and tokens are masked.
- **Permissions:** shown only from a `CURRENT` bridge permission report. A stale or missing report reads `NOT VERIFIED`, never `ON`.
- **Deriv:** the account mode comes from the broker (`is_virtual` / login prefix). A Trade scope on a token is reported as a *scope*. `Financial transactions` always reads `DISABLED IN THIS RELEASE`; `BROKER_SCOPE.financialTransactions` is unchanged.
- **Unchanged:** the bridge, the release policy, `BROKER_SCOPE`, REAL automation (#120) and the global execution blockers.

### Status honesty fixes found while testing against the stand-in bridge

- **Bridge status after a new attempt.** Every new attempt first closes the previous session, and that close used to mark `LOCAL MT5 BRIDGE` as OFFLINE, even when the bridge itself had just answered (for example with `MODE_MISMATCH`). Now a closed session triggers a credential-free ping, and the row shows what that ping finds.
- **No duplicate error text.** On the sign-in card the failure text appears once, in the error box. The copy in `#mt5AuthResult` is still kept for the diagnostics.
- **Error wording.** The old closing line "REAL execution remains disabled…" was no longer accurate after #120 and the manual REAL decision. It now reads: "Authentication alone never sends or authorizes an order; every order needs its own explicit confirmation."
- **Consent timer.** After a successful verification the timer shows `USED` instead of `0:00`.
- **Stale restore notice.** "Reconnect Exness explicitly" is now cleared by a successful verification.
- **Hidden mode field.** The hidden mode `<select>` caused a 733 px horizontal scroll on desktop. It no longer does.

## 4. Recovery messages (`exnessRecovery`)

| Code / case | Recovery step |
|---|---|
| `BRIDGE_UNREACHABLE`, `BRIDGE_TRANSPORT_UNAVAILABLE` | Run START_ALL_LOCAL / `bridge\SETUP_AND_RUN.bat`, keep the window open. |
| `BRIDGE_PROTOCOL_ERROR` | Bridge version differs; restart it from the same package. |
| `AUTHORIZATION_FAILED`, `INVALID_LOGIN`, `PASSWORD_REQUIRED` | Check the account number and the trading password (the investor password is view-only). |
| `SERVER_MISMATCH`, `SERVER_REQUIRED` | Copy the exact server from the Exness Personal Area. |
| `TERMINAL_UNAVAILABLE`, `NETWORK_DISCONNECTED` | Open MT5, check it is logged in and connected. |
| `IDENTITY_BOUND`, `ACCOUNT_MISMATCH`, `BROKER_MISMATCH` | Bridge bound to another account / wrong terminal. |
| `SESSION_*` / mode mismatch | Tick the authorization again; choose the matching DEMO/REAL. |

## 5. Files

- `src/authconnect.js` — the pure model for consent windows, the audit log, broker cards, permissions, status rows, the Continue gate and recovery text. It has no network access and no order path.
- `index.html` — the `#authScreen` markup and its CSS, using the owner palette `#0a0e16 / #10151f / #141a26 / #1a2130 / #e0b45c / #2ecc8f / #f0616d`. All element IDs used elsewhere are kept.
- `src/main.js` — the sign-in controller:
  - the Exness and Deriv submit handlers verify first and Continue enters the workspace;
  - Cloudflare status is reported honestly;
  - sign-out resets the screen.
- `src/sniperdesk/{engine,desk}.ts` and `src/manual/store.ts` — manual REAL from the Sniper desk (`stageSignal`).

## 6. Tests

- `tests/platform/auth-connect.test.mjs` (25 tests) covers:
  - consent countdown, expiry, revoke and used state; verbatim wording;
  - audit masking;
  - the Exness card (idle, DEMO verified, REAL, mismatch, stale permissions, Cloudflare);
  - the Deriv card (mode, permissions, Trade scope never shown as enabled, mismatch);
  - status rows (PC, bridge offline, wrong version, Cloudflare);
  - the Continue gate and recovery text;
  - the markup (two panels, no forecast/quote, Deriv not hard-disabled, mode radios, consent block, labels and toggles, palette).
- `tests/platform/hosted-markets.test.mjs` adds 10 real-page sign-in tests with a broker-shaped stand-in for the bridge:
  - Exness DEMO verification and Continue;
  - REAL identification, and DEMO-on-REAL refused (never switched);
  - bad credentials, bad server, terminal disconnected;
  - bridge not running;
  - no login without consent, after expiry or after revoke;
  - revoke after verification disconnects, a mode change disconnects, and a refresh starts unverified;
  - Cloudflare status is honest.
- `tests/smoke.mjs` adds:
  - Deriv requires a mode;
  - Deriv authorization failure → `NOT CONNECTED`;
  - Deriv classic and PAT verification → verified card, permission rows, Continue.
- `tests/platform/sniper-desk.test.mjs` covers the REAL manual flow (D5, D5b, M3) and keeps auto on REAL refused.

## 7. Not verified here

The sandbox has no Windows, no MetaTrader 5 and no broker access. Every MT5 and Deriv check above runs against stand-ins with the same reply shapes as the real services. The live checks on the owner's PC are still open:

- Exness DEMO: `docs/SNIPER_DEMO_DESK.md` §7.
- A REAL login identifying as REAL.
- A Deriv token.

They are not reported as done.
