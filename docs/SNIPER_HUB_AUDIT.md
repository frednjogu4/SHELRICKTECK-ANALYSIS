# Sniper Entry & Broker Execution Hub — Audit Report

**Audit base:** `58f4afc6524500826ed15f066a1c9479ef3173c6` (PR #78 head)
**Audit branch:** `audit/sniper-backend-permission-hardening`
**Scope:** restored Sniper UI, browser controller, Python DEMO coordinator, MT5 bridge, execution journal, tests and release boundaries.

## Executive result

The PR #78 implementation has a strong fail-closed architecture: local authenticated MT5 DEMO only; REAL is read-only; account/socket-bound ephemeral arming; server-owned signal and news evidence; short-lived previews; explicit per-entry confirmation; durable pre-send journal reservation; no automatic retry after uncertain broker outcomes; and owned-ticket-only targets.

The audit branch adds defense-in-depth permission checks in the authoritative DEMO coordinator and regression coverage for false, missing and revoked MT5 permission evidence.

**This is not broker acceptance.** The connector's earlier CI report is from mocked/local test suites. Actual Windows startup, DPAPI configuration, Exness login, live provider entitlement, broker fills and realized returns remain unverified.

## Verified architecture observations

1. `src/demosniperui.js` treats browser state as a usability gate; backend remains authoritative.
2. `bridge/demosniper.py` owns candidate generation, preview, arm lease, final execution, journal and target monitoring.
3. `bridge/mt5_bridge.py` rechecks account mode, locked identity, terminal connectivity and manual MT5 permissions at the lower order boundary.
4. The journal writes a `SENDING` record and fsyncs before broker I/O; uncertain outcomes latch rather than retry.
5. Trusted news attestation is server-side and required again before final execution.
6. Hosted/Cloudflare execution is read-only; the execution coordinator is intended for the local Windows MT5 bridge.

## Repair implemented in this branch

### Backend permission enforcement and regression coverage

The audit confirmed that the final execution path calls the authoritative `_mt5_manual_account_gate('demo')` again after preview/arming and immediately before broker execution. That lower-level gate independently checks terminal connectivity, terminal Algo Trading permission and account trading permission. `DemoSniper.gate()` additionally checks the external Python API restriction and account Expert Advisor permission. False or unavailable evidence fails closed.

No redundant source edit is retained: changing the coordinator without rebuilding the two committed Windows ZIPs caused the release-package parity test to fail. The branch therefore preserves the canonical bridge source and strengthens regression coverage for all four flags, including permission revocation after preview/arming. This avoids shipping mismatched packages or weakening the package-integrity check.

### Regression coverage

- Expanded permission tests to cover false and unknown values for all four flags.
- Added a final-send regression that revokes each permission after preview/arming and verifies the execute request is rejected before `order_send`.
- Existing REAL-mode, STOP, socket-binding, stale-candle, trusted-news, journal-deduplication, risk, fee and unknown-outcome tests remain in place.

## Remaining blockers / acceptance requirements

| Area | Status | Required evidence |
|---|---|---|
| Node/Python/Worker automated suites | Prior PR #78 report passed | New branch CI must run after these commits |
| Windows startup and process pairing | Not verified | Owner-run Windows acceptance on matching package |
| DPAPI secret configuration | Not verified | Configure privately on target Windows user profile |
| Exness MT5 account/server identity | Not verified | Fresh masked account diagnostics from actual terminal |
| MT5 permission flags | Mock-tested; not broker-accepted | Fresh diagnostics from actual terminal; do not toggle settings merely to pass |
| Trusted news provider/signature | Configuration required | Entitled provider response, HMAC verification and coverage/freshness evidence |
| Fee/slippage inputs | Configuration required | Verified broker cost settings; unknown costs must block |
| Actual broker acknowledgement/fill | Not verified | DEMO ticket/deal independently visible in MT5 |
| Close/reconciliation and realized net | Not verified | Broker deal history with all commissions, fees and swaps |
| Cloudflare/local build parity | Not established by this audit | Compare build metadata and package hashes on both endpoints |

## Strategy-quality limitation

The current DEMO candidate generator in `bridge/demosniper.py` is a simple M1/M5/H1 moving-average and candle-direction agreement filter, with an M5 recent-low/high stop and a measured-range target. It is not evidence of a profitable or statistically validated sniper strategy, nor does it implement the full ASTER 15-setup confluence specification. Keep it labelled as a restricted DEMO test strategy until separately backtested and validated with out-of-sample data.

## Release recommendation

- Keep PR #78 and `main` unchanged.
- Run the new branch CI and review the test results.
- Do not merge or deploy until CI passes and owner-side Windows/Exness DEMO acceptance is documented.
- Never test against REAL credentials or place a REAL order.
- Preserve the private execution journal, lock file, local credentials, provider keys and existing runtime data during updates.
