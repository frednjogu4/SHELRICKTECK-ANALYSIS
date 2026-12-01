# Guarded Sniper session arming

## Scope and result

This update replaces the permanently disabled **Arm Sniper Execution** checkbox with a functional, explicit, account-scoped **session authorization** flow for verified Exness MT5 DEMO and REAL accounts. It does not arm an owner account during development, place orders, switch accounts, change terminal settings, or enable automatic closures.

**End-to-end automated execution is NOT complete.** No trusted server-side economic-news verifier is installed. The production supervisor receives `newsEvidenceTrusted: false`; the bridge independently rejects every `snp_` automated-entry intent with a specific missing-news explanation. Neither explicit session arming nor client-supplied news flags bypass that check. A successfully armed account therefore displays **ARMED / WAIT**, not entry approval. Implementing a genuine news-clearance contract remains separate work.

Deriv arming remains unsupported because equivalent broker-specific permission evidence has not been implemented; read-only monitoring remains available. Auto-close is independently locked OFF in the UI and bridge, and existing broker SL/TP remain unchanged.

## Implementation

- `src/sniperarming.js`: pure, fail-closed eligibility checks and an in-memory confirmation-generation controller. No broker calls or order APIs.
- Eligibility requires local context, an explicitly authenticated DEMO/REAL MT5 identity, updated normal-bridge capability/contract, opaque broker account binding, a complete fresh account-wide positions/pending snapshot, current independent identity/connection/terminal/API/account flags, protected-entry policy, configured verified fees, and finite broker equity, free margin and daily realized P/L. The protected 1% daily-loss cap cannot be bypassed.
- Auth-test mode, old bridge, hosted mode, missing/stale/future data and unsupported brokers produce a visible blocker rather than silently checking the switch.
- The actual toggle handler names the account and environment in an explicit confirmation, rechecks broker epoch/binding/evidence after the asynchronous confirmation, and only then authorizes the current tab and starts supervised scanning. Clicking the control does not itself submit an order.
- Reload/new tab cannot inherit authorization. Disconnect, account/server-binding change, stale/failed/restricted evidence or Emergency STOP revoke it. Recovery cannot silently re-arm. Stored preferences explicitly strip armed/authorization and auto-close fields.
- UI badges distinguish authorization from entry evidence; the readiness checklist is a diagnostic snapshot, not an arming command or continuing order authorization.
- Bridge login/account replies expose `sniper_arming_supported`, `guarded-sniper-v1` and the explicit absence of news verification. Auth-test capability is false. Frontend transport mapping and periodic account refresh retain these fields.
- Unknown pending-order enumeration now returns `null`, not a fabricated zero, preventing it from qualifying as a complete arming snapshot.
- The original manual-order protection, SL/TP, fee/risk policy, no-replay behavior, ambiguous-outcome handling and loopback/auth/origin restrictions remain in place. MSN remains external context only.

## Verification

Final files/packages were held stable during the successful full release check:

| Check | Result |
| --- | --- |
| Production Vite build, dist integrity | PASS; 11 dist files |
| Smoke | 402 PASS |
| Full Node suite | 1,116 total; 1,115 PASS, 1 SKIP, 0 FAIL |
| Focused Sniper/auth/permission/sizing/closure checks | 58 PASS |
| Worker runtime | 14 PASS |
| Python, mocked terminal/package tests | 141 PASS |
| Offline Chromium, 1440 / 768 / 390 / 320 px | PASS; no runtime exceptions or horizontal overflow |
| Browser disconnected toggle click | Remains OFF; control usable again; no bridge request |
| Bridge/local UI parity | PASS; 9 local files |
| Both ZIPs vs repository | PASS |
| Wrangler deployment dry-run | PASS; no deployment |
| `git diff --check` | PASS |

Tests cover DEMO/REAL eligibility, every independent blocker, auth-test/old bridge/hosted rejection, confirmation cancellation/errors, STOP and connection/account/binding changes during confirmation, stale evidence revocation, no implicit resume, authorization-free persistence, actual toggle-handler integration, actual supervisor rejection without trusted news, and backend refusal even when client news flags claim approval. Existing mocked dispatch tests isolate downstream order mechanics; they are not evidence of a production fill.

An earlier full run failed only because its nested package-parity test observed archives while they were being refreshed. After synchronizing and holding the packages stable, the full Node/Worker/smoke/dry-run sequence above passed. A first browser run completed assertions but hit a Chromium-profile cleanup race; the audit now waits for browser exit before removing its temporary profile, and the rerun passed.

No Windows/owner-PC, real login, broker connection, actual arming or order execution was tested. The previously reported local `ERR_CONNECTION_REFUSED` still requires startup evidence on the owner's PC; this feature update does not claim to fix that environmental failure.

## Package and installation

UI build: **`b180a65f15073`**.

- `FREDRICK_AURUM_LOCAL_UPDATE.zip` SHA-256: `733bdc9ec1861e74c6cee8866724ed6d81333541b27a402862c5e7703d7d8db0`
- `FREDRICK_AURUM_DEMO_UPDATE.zip` SHA-256: `9b0fae8113f28127c9ff11369e074684bcca53ff47e5ff4d93abc3e822d05099`

Use the complete ZIP, **Extract All**, preserve installation secrets/configuration/data, and stop competing old processes before starting the updated files. For connectivity verification, use `bridge\START_MT5_AUTH_TEST.bat`, keep its window open, and check `http://127.0.0.1:8788/build.json`. This diagnostic mode deliberately cannot arm or execute.

Normal mode (`START_ALL_LOCAL.bat`) retains existing guarded manual execution capability and must be an intentional owner choice, not a troubleshooting workaround. Only verified normal-mode accounts can request session arming; missing news still blocks all automated entries. Do not change passwords or weaken security to address connection refusal.

`START_HERE_LOCAL_PACKAGE.txt` and the first section of `LOCAL_UPDATE_NOTES.txt` supersede older locked-switch wording. The main-only updater cannot install unmerged working-branch changes. No merge or deployment is implied by this package.
