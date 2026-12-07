# OX ALPHA master upgrade — audit and connection-security increment

**Scope: local code/security increment only. Overall master upgrade: NOT_READY.**

This is not the finished ten-phase platform, an execution-enabled release, a deployment, or proof that an owner's MT5/Exness/Deriv login now works. The existing scanner, signals, history, navy/gold dashboard, settings and execution denials are retained. No second scanner or replacement project was introduced.

## Delivered in this increment

- Fresh source/deployment/runtime-boundary audit before application edits: [architecture, defects, error classification, phased plan and rollback](audits/MASTER_UPGRADE_AUDIT.md).
- Private pre-edit source/package backups and policy hashes under `.arena/master-upgrade-before/` (not shipped).
- Regression-first reproduction of Deriv authorization defects: the complete pre-fix synthetic run had **14 tests, 2 passing, 12 failing**, no cancellations. Evidence retained in `verification/master-deriv-initial-regression.txt`. The first harness run's unref-timer cancellations were corrected with test-only keepalive before the complete reproduction; existing tests/assertions were not altered.
- Corrected `authorized=true` on rejected/malformed/wrong-kind authorization frames. Only an internal pending authorize request can establish authenticated state; known account-mode mismatch rejects. Legacy successful replies missing `is_virtual` can establish **read-only authentication**, but expose `identityModeVerified:false`, and never grant any execution permission.
- Delayed account reads/subscription replay until authentication. Disconnect rejects pending reads immediately; stale socket callbacks cannot resurrect an old session, and stop remains stopped after pending-auth rejection.
- Prevented raw transport callers from bypassing the release's read-only restrictions, including mixed read/mutation payloads. `DERIV_TRADING_ENABLED=true` is no longer falsely reported as an effective trading capability. REAL's existing denial code is preserved; DEMO also stays disabled.
- Removed automatic credential forwarding to the unrelated unauthenticated public-feed fallback. Classic endpoint failure retries the configured endpoint with bounded backoff, not a promise that it is reachable.
- Suppressed authorization/token-echo frames from connection subscribers. Status/logs no longer print raw login IDs, custom endpoint credentials or arbitrary socket/provider-error text. This hardens this module's boundary; it is not an assertion that every legacy application log has been globally audited for personal data.
- Fixed numeric WebSocket request-ID correlation and returned explicit refusal when an open socket is not yet authorized to send a read.
- Synchronized both canonical update ZIPs; installation guidance explicitly distinguishes this backend-only patch from the unchanged UI build.

## Changed files (this increment, not all prior branch work)

| File | Purpose |
|---|---|
| `server/lib/derivconn.js` | Authorization validity/order, read-only transport guard, reconnect/pending lifecycle, safe health/log/publication |
| `server/derivproxy.js` | Numeric request correlation and explicit not-sent denial |
| `server/tests/derivconn-security.test.mjs` | New synthetic adversarial connection regressions |
| `server/tests/derivrelay-security.test.mjs` | New authenticated loopback WebSocket integration regressions |
| `START_HERE_LOCAL_PACKAGE.txt`, `LOCAL_UPDATE_NOTES.txt` | Backend-only patch boundaries and installation cautions |
| Both canonical `FREDRICK_AURUM_*_UPDATE.zip` | Corresponding updated source/tests/notes; no credentials/private runtime |
| `docs/audits/MASTER_UPGRADE_AUDIT.md` | Pre-edit audit, architecture diagram, source-proven vs unknown runtime causes |
| This document, `docs/audits/MASTER_UPGRADE_ACCEPTANCE.json`, `docs/verification/master-*` | Readiness, reproducible evidence, retained initial failures |

UI assets rebuild byte-identically as `b15c2a6899846`; no new dashboard capability is implied by this ID. It hashes frontend content, not loaded backend code. Identify this increment by source hashes/package SHA-256 in the acceptance manifest, not by that UI ID alone. No runtime migration, protected policy or trading-mode transition is needed.

## Verification and evidence

Machine-readable results: `audits/MASTER_UPGRADE_ACCEPTANCE.json`.

| Check | Result |
|---|---|
| Focused connection/proxy/relay regressions | 37 passed |
| All main Node suites (aggregate of `.mjs` run and separately discovered `.js` suite) | 1,438 tests: 1,437 passed, 1 skipped, 0 failed |
| Python regression | 234 tests: 232 passed, 2 skipped, 0 failed |
| Smoke checks | 402 passed |
| Worker runtime | 14 passed |
| New security tests executed from each actual extracted ZIP | 18 passed per ZIP |
| Build, ZIP parity/privacy, bridge/dist parity, diff check | Passed |
| Wrangler | Dry-run passed; no deploy |
| Protected policy hashes | 3/3 unchanged |

The frozen main command initially enumerated `.mjs` files only; discovery review found the existing `cloudflare-worker.test.js` and ran all its 11 tests separately with the same guard and unchanged source. The aggregate above is not mislabeled as a single TAP process. No test was skipped or weakened to compensate.

[Private local update ZIP](https://drive.google.com/file/d/1Xo_x7Jy2d3kCyaZtuTBZLWm9xsuDvWWD/view?usp=drivesdk) — uploaded under the explicit name `SHELRICKTECH_MASTER_AUDIT_DERIV_AUTH_READONLY.zip`; one owner permission, no public/domain grant, verified after upload. SHA-256: `0ebbf57d684905e1d91dc40b8f2415cbf9f03f580960fc2144f30600d8363b50`.

Tests use synthetic provider/account fixtures or loopback servers. The Python suite's `DEMO fill` log lines are **mocked test data**, not actual dedicated DEMO acceptance. No external broker WebSocket, terminal login, financial action, AutoTrading change, STOP reset or rebind was performed.

The initial pipeline stopped at a correct package-parity check because the refresh tool defaults to check mode. That failure is retained in `verification/master-initial-package-parity.txt`; the orchestration was corrected to call `--refresh`, not to weaken the parity assertion.

No browser visual change was made. Existing browser scenario tests are included in the full Node regression; the prior scanner-specific packaged browser evidence remains historical, not a newly executed live-provider acceptance.

## Deployment and rollback

**No deployment/activation is authorized or performed here.** Do not simply restart an owner service or replace a running installation from this report.

For a separately approved local installation:

1. Confirm the exact installation directory and current UI/backend/package hashes; do not treat local sandbox ports as the owner's Windows runtime.
2. Privately back up that installation's code plus configuration/credentials, SQLite database with consistent sidecars, history, financial journals and STOP reason/time. None should be posted in chat or added to Git.
3. Use the supplied local ZIP override and dry-run described in `START_HERE_LOCAL_PACKAGE.txt`; main's updater cannot fetch unmerged branch work. Preserve all private files. Node >=22.13 is still required for the existing durable signal service.
4. Keep DEMO/REAL execution disabled. Confirm authenticated read-only health separately from permissions, engine capability and STOP. This patch does not create missing execution adapters/authorizations.
5. On regression, restore the previous backed-up **code/package**, not newer private signal/financial journals or STOP state. Never replay an uncertain financial intent. UI cache refresh alone is not a backend rollback.

Always-on scanner acceptance additionally requires the existing Node durable service, writable private persistent disk, configured supported feeds and a non-sleeping host. Cloudflare static/Worker hosting cannot substitute for the SQLite Node background worker or Windows MT5 terminal. No hosting purchase/disk/deploy was initiated.

## Outstanding master requirements

| Workstream | Status after this increment |
|---|---|
| Repository architecture/security audit | Source audit delivered; owner Windows/production/broker runtime audit pending |
| Automatic durable scanner | Existing previously tested service retained; no new live-feed or MT5-index acceptance |
| Signal contract | Existing closed-bar breakout/ATR strategy, two modeled targets retained; entry zones/TP3/configurable explained threshold and MTF orchestration pending |
| Independent multi-strategy engine / HWR | Existing modules identified for reuse; integration/calibration not complete, no probability claim |
| Comprehensive cost-aware backtests | Commission/swap/contract/OOS/walk-forward common evidence pending |
| Six-section master dashboard / analytics | Existing dashboard/history retained; requested complete consolidation pending |
| Broker identity/connectivity | Reproducible Deriv source defects fixed locally; actual owner Exness/MT5 -6, IDENTITY_BOUND, logout/heartbeat unknown |
| Execution isolation/authorisation/RBAC | No certified production adapter/authority; proposed v2 specification is not an implementation |
| Dedicated DEMO acceptance | Not performed; separately authorized account/product/terminal required |
| REAL | OFF, no live-money testing; protected 0.25% entry / 1% daily / RR>=2 limits unchanged |
| Production/deployment regression | Not performed; local offline results are not production readiness |

Next implementation work should extend the existing signal contract/strategy integration under these same denials, not bypass execution availability or silently promote historical simulation results into performance claims.
