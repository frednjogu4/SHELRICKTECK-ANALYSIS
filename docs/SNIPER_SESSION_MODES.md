> Historical arming-only release evidence. Superseded for the new DEMO backend path by [DEMO_SNIPER_IMPLEMENTATION.md](DEMO_SNIPER_IMPLEMENTATION.md); historical PASS results below do not validate the newer implementation.

# Sniper session-mode configuration

This follow-up supersedes the earlier blanket frontend arming lock, **not** the backend REAL execution lock or automatic-close lock.

## Available configuration

- **DEMO MT5:** the local app offers explicit, per-tab arming only after fresh account, binding, snapshot, terminal/API/account-permission, fee-policy and daily-loss checks pass. Confirm the modal for the displayed masked DEMO account. Arming does not start scanning: start monitoring separately. Session authorization is never persisted or restored.
- **REAL MT5:** automation is forbidden. Select a fresh setup in Sniper Alerts, then use **Review selected setup manually (no order)** in Broker Hub. Review acknowledgement is account/setup-bound and expires after 30 seconds while the dialog is open. Cancellation, STOP, stale evidence or changed account/setup invalidates it. This is not an execution confirmation. Any actual REAL order must be separately reviewed and confirmed in MT5; app-side REAL execution remains blocked.
- **Deriv:** automated-entry permission evidence is not implemented. Authentication/read-only monitoring remains separate; this change does not arm Deriv automation or unlock REAL orders.
- **Automatic closes:** remain hard OFF for every account type. Broker-side SL/TP and independent manual management are not changed.

## Important: armed is not executable

Trusted server-side news verification is unavailable. The UI truthfully reports **ARMED · WAIT** on an eligible, confirmed DEMO session; both the supervisor and Python automated-entry gate continue to reject orders. No news evidence, risk thresholds, terminal permissions or emergency-stop checks were fabricated, changed or bypassed to obtain an ON label. This update therefore configures session arming/review, **not functioning broker automation**.

Auth-test startup deliberately cannot advertise arming capability. Do not switch launch modes or enable terminal permissions just to resolve connection errors. Hosted Cloudflare mode cannot arm. No broker credentials, terminal settings, account selections or deployed production environment are changed by this patch.

## Revocation

Reload, disconnect, stale/failed evidence, account/mode/binding changes and emergency STOP revoke DEMO authorization. STOP cannot be reset by this toggle or by acknowledging a review. Missing verified news/risk/fee/margin evidence remains a blocker even after arming. Review acknowledgements are not order payloads, queues or persistent authorizations.

## Verification

Tests use mocked local account/socket/provider data only. They cover positive DEMO confirmation, REAL refusal, account changes, STOP during confirmation, no persisted arming, stale/fallback/mismatched setup rejection, unchanged close locks and absence of order frames during arming/review. No live broker order is part of verification. Package/build stamps and CI results are recorded in the PR handoff.

## Tested release

- Runtime source: `d3163945222e`; frontend build `b36b30cd3abf6`; tested package commit `b62e332e0a232914acf2145ccf07e193cd1c91ef`.
- Full local Node 22: smoke **402 PASS**; Node suite **1146 PASS / 0 FAIL / 1 existing SKIP**, 1147 total. Focused session/review tests: **10 PASS** on both Node 22 and Node 24.
- Python **145 PASS**; Worker **14 PASS**; JS/Python syntax PASS; canonical dist/bridge/ZIP parity PASS. Initial Python package checks correctly rejected stale ZIPs before regeneration; they pass with this release.
- Chromium source regression and built-dist responsive audit at 1440/768/390/320 PASS, no JS errors. Browser audits use mocked/offline broker data; positive DEMO arming and REAL no-send review additionally use the actual app in jsdom.
- All five CI checks SUCCESS on tested package head: Node 22/24 full build/test/Worker/dry-run/dist comparison, Python 3.11/3.13 and Workers branch build. [CI run 46656682559](https://github.com/frednjogu4/SHELRICKTECK-ANALYSIS/actions/runs/46656682559). Later documentation/evidence-only commits do not change that tested runtime.
- No real account was connected/armed, no broker order was sent, no production merge/deployment or database operation was performed. Branch build success does not establish stable staging parity; staging remains unverified for this release.

[LOCAL verification ZIP](https://github.com/frednjogu4/SHELRICKTECK-ANALYSIS/raw/b62e332e0a232914acf2145ccf07e193cd1c91ef/FREDRICK_AURUM_LOCAL_UPDATE.zip) · [DEMO verification ZIP](https://github.com/frednjogu4/SHELRICKTECK-ANALYSIS/raw/b62e332e0a232914acf2145ccf07e193cd1c91ef/FREDRICK_AURUM_DEMO_UPDATE.zip)

SHA-256:

- LOCAL: `52b27bf13fbd3b6f8419e36d3a58e7a1029b77ca61e70b0e9c8b9f29e1bedfa7`
- DEMO: `6cfdab6e474df11c48fc7963ef6b61059cf97fd7f23f18b1a2461e79dd01d9ce`
