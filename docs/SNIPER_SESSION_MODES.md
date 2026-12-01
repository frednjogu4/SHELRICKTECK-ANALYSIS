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
