# Sniper Entry & Broker Execution Hub — continuous-loop implementation

> **Superseded (14 Dec 2026):** the Sniper Entry interface described here was replaced by the single read-only Sniper Entry dashboard. Modules and tests named below that were removed are listed in [`SNIPER_ENTRY_REDESIGN.md`](SNIPER_ENTRY_REDESIGN.md). This file is kept as a historical record.

## Delivery status: PARTIAL — live trading is not enabled

This change implements a server-side continuous-loop coordinator, durable intent storage, authenticated control/status endpoints and execution telemetry in the existing dashboard and Broker Execution Hub. It does **not** register production Deriv or MT5 adapters, lift the analysis-only release, change terminal settings, clear STOP, deploy, or place trades. Do not use its simulated test results as broker acceptance.

The requested four-account hands-free trading capability is **not delivered end-to-end**. Production still denies start requests. This document supersedes the previous audit only for the new coordinator/API/panel work; the outstanding broker/provider/installation limitations in `SYSTEM_AUDIT_AND_PRE_NEWS.md` still apply. Previous verification counts describe that earlier source snapshot, not this change.

## Implemented flow

`OFF → SCANNING → ENTERING → MONITORING → CLOSING → SETTLING → SCANNING`

Errors lead to `PAUSED` or `RECONCILE_REQUIRED`, not a blind retry. A future approved server adapter can run the entire cycle without per-trade browser confirmation; the existing DEMO manual-confirmation workflow is not silently repurposed.

1. Bind a session to an explicit broker (`deriv` or `mt5`), authoritative account ID and explicit `demo`/`real` mode. No default REAL, inferred identity, alternate broker, or account switching.
2. Require a complete adapter-owned eligible-market catalogue. Scan every symbol and require one result per symbol; do not call a rotating subset “all markets.” Closed/unavailable/WAIT results may be represented, but are not candidates.
3. Rank fresh eligible BUY/SELL setups by technical strength. Ties resolve deterministically by symbol. Require a complete price/SL/TP plan, positive side-correct risk and reward:risk of at least 2. Strength is not a calibrated probability or a promise of an optimal entry.
4. Refresh the winning plan and require unchanged symbol, direction, signal identity and strength. Recheck independent risk/news/account permissions before sending. If it changes, pause and require a fresh scan; do not flip BUY to SELL within the pending intent.
5. Persist the exact intent **before** entry. Accept a fill only if broker/account/environment, intent, symbol, direction, price, position ID and times match. A timeout, malformed result or partial result remains unresolved and blocks all re-entry.
6. Monitor only the loop-owned position from fresh authoritative broker evidence. Require verified USD net P/L including costs. No inferred FX conversion, gross-as-net substitution or frontend mark-to-market is accepted.
7. At or above the configured target ($2/$3/$4/$5/$10 or a positive custom target), request a position-ID-bound close only when the broker says it is closeable. The adapter must independently recheck the target and permissions immediately before send. An explicit verified no-send target/closeability response resumes monitoring; an uncertain response never retries automatically.
8. A close acknowledgment is insufficient for re-entry. Require final broker history (deal ID, realized net profit, exit price/time) **and** a separately re-read complete flat-account snapshot. Broker SL/TP/expiry closures follow the same final-history path.
9. Record the cycle from final realized P/L, not the trigger value. Immediately re-scan the entire eligible catalogue in the same iteration. Re-enter the same market only if it still wins with a fresh unused signal; otherwise choose the new best. Do not reuse a consumed signal ID on the same old evidence.
10. Continue under the configured session cycle/loss caps and independent broker daily/exposure/risk limits. This is not an unbounded safety-override loop. The coordinator currently defaults to ten cycles and allows at most 200 per session. It does not guarantee uninterrupted entries until OFF.

## OFF, STOP and recovery

- `stop()` revokes locally before waiting for any network call. It cancels scheduled iterations and invalidates in-flight analysis/authorization work. No further coordinator entry or target-close request is sent.
- An order already submitted cannot be unsent. A late valid acknowledgment is preserved, but cannot authorize a new cycle. OFF with an open position or uncertain request requires reconciliation.
- OFF does not close existing positions, cancel pending broker orders, remove SL/TP or terminate broker-side contract expiry. Broker-side protective orders remain in force.
- The independent API emergency kill switch also stops this coordinator. Execution authorization checks STOP both before and after an asynchronous independent risk decision.
- A process restart **never** silently re-arms, even if the last snapshot looked successful. There is no automatic retry or browser override for unknown outcomes.
- Automated reconciliation/recovery and an owner-approved resume workflow are **not implemented**. Do not edit a journal or delete an ownership marker just to resume. Review broker orders/deals/positions, reconcile outcomes and back up private records first.
- A hung provider call keeps the coordinator single-flight; OFF still revokes future sends. Adapters must implement bounded I/O deadlines and final send-time authorization, since a transport cannot assume that aborting a socket cancels a broker operation.

## Modules and integration

- `server/lib/sniperloop.js`: timer-driven state machine and strict adapter evidence contract.
- `server/lib/sniperloopjournal.js`: exclusive-process ownership marker, append-only snapshot writes, `fsync`, size/torn-write/corruption failures. No stale-lock takeover. Store under private `server/data/`; never package runtime records.
- `server/app.js`: authenticated `GET /api/sniper/loop`, `POST /api/sniper/loop/start`, `POST /api/sniper/loop/stop`. Existing local authentication/origin/rate-limit boundary applies. All responses are `no-store`. Start does not accept client-supplied release flags, signals or risk clearance. Stop remains available when execution is disabled.
- `src/sniperlooppanel.js`: telemetry mounted on the dashboard and the existing automation hub. Shows acknowledged symbol/direction/entry/time, current net P/L versus target, completed cycles/final session net, winning signal strength/timeframe and a conditional **next check** countdown—not a promised next entry. Missing/stale telemetry is visibly unknown. OFF failure is not represented as success; late GETs cannot overwrite a confirmed OFF.
- `src/main.js` and `index.html`: integrate the panels without redesigning the existing interface. Read-only signal monitoring remains distinct from the backend execution loop.

The server factory accepts **server-owned** `sniperLoopOptions` for integration tests and future approved adapters. It is not an environment/browser flag, public adapter-registration endpoint or production enablement switch. `app.locals.sniperLoop.dispose()` revokes scheduling for server lifecycle shutdown. This is a single-operator, single-owning-process service, not a multi-region scheduler. Multi-instance routing, remote-device authorization/revocation delivery and cloud failover are not implemented; a stop response from a different instance must not be treated as stopping an active owner. An integration that owns a disk journal must stop/dispose the loop and release journal ownership on clean shutdown; crash ownership must remain fail-closed.

### Required adapter surface

Register a map by exact `accountKey({broker, accountId, environment})`. Each adapter declares `contract: 'sniper-loop-v1'` and implements:

| Method | Required authoritative evidence |
|---|---|
| `context()` | Exact identity/mode, fresh timestamp, explicit permissions and STOP status, USD currency, complete open-position IDs and zero pending orders. Foreign exposure blocks new automation. |
| `catalogue()` | Complete set of eligible broker symbols with freshness. No guessed symbol/suffix mapping. |
| `scan({symbols})` | Complete results for exactly the requested catalogue, stable signal IDs, timestamps/expiry, strength, direction/timeframe and protected plan. |
| `prepare(candidate)` | Fresh winning signal plus actual quote, sizing/margin/cost/spread/market/news/risk validation. No changed-side substitution. |
| `enter(request)` | Idempotent exact intent send, final send-time independent gate, full account-bound fill acknowledgment. |
| `position({positionId,binding})` | Fresh exact-position state, verified USD net P/L/costs, broker closeability. |
| `close(request)` | Guarded idempotent exact-position close, final target recheck, explicit complete acknowledgment or verified no-send response. |
| `settlement({positionId,binding})` | Broker-confirmed final deal, realized net/costs/currency, exit price/time and verified flat evidence; `PENDING` does not count as settlement. |

In addition, supply an independent server-owned `authorize` decision for each ENTER/CLOSE and the fsynced journal. Raw provider exceptions are not copied into status/HTTP responses. A transport's mere availability, browser session, permission flag or a mocked callback is not authoritative proof of a connected trading account.

## Verification

Build **`b6505f9cf939d`** (version `1.0.0`, base Git stamp `e76d30f911ef`; uncommitted working-tree changes). Preview build metadata matches. The environment-generated build timestamp is not provider freshness evidence.

| Check | Observed result | Interpretation |
|---|---|---|
| New coordinator + HTTP + panel focused tests | **35/35 passed** | All fills/account modes are simulated adapters. |
| Final focused rerun including original PC bridge/package wrapper | **40/40 passed** | Includes the final credential-field projection: arbitrary client binding fields are not journaled. |
| Complete non-hosted server/app/platform partition, 127 files | **1,126 tests: 1,125 passed, 0 failed, 1 skipped** | Full final packaged rerun; external provider access blocked. A small subsequent server-only binding-field projection is covered by the final 40-test rerun. |
| Complete hosted-app regression run during implementation | **79 passed, 1 failed** | Live-chart four-timeframe rendering timed out waiting for its four sketches. **This suite is not all green.** |
| Unchanged failing chart test, rerun alone on final source | **1/1 passed** | Failure did not reproduce in isolation. Root cause/full-run timing reliability remain unresolved; do not erase the failed complete run or claim an overall clean suite. |
| Smoke | **402 passed**, `RESULT: ALL GOOD` | Offline app journey/contracts. |
| Python bridge/package checks | **181 run, 2 explicit owner-Windows skips, no failures** | Linux/fake-adapter coverage, not an actual MT5 terminal. Re-exercised by final PC wrapper. |
| Worker runtime | **14/14 passed** | Local runtime regression coverage. |
| Final Sniper built-page Chromium | **8 checks passed, 0 page errors** | Dashboard and Execution Hub; desktop 1440px/mobile 390px; fixture telemetry and unavailable backend; OFF acknowledgment; disabled production execution controls. |
| Gold/pre-news browser regression on this build | **16 checks passed, 0 page errors** | Offline schedule fixture plus unavailable case; no provider acceptance. |
| Artifact checks | **Passed** | 11 dist files, 9 mirrored PC files; both canonical Windows ZIPs synchronized, including new server modules. |
| Worker bundle dry-run | **Passed** | Packaging only; no deployment. |
| `git diff --check` | **Passed** | No test assertions weakened or errors suppressed. |

Browser evidence: `docs/screenshots/sniper-loop/verification.json` and six labeled fixture/unavailable screenshots. The final harness checks the automation hub actually visible, not just hidden DOM: its first run caught an incorrect view selector, which was corrected and rerun (8/8). The existing interface layout was retained.

The first non-hosted broad run caught stale Windows ZIPs (1,124 pass / 1 failure / 1 skip): the original Python package-parity test correctly rejected the old page and missing new modules. Both archives were regenerated and the **entire** 127-file partition rerun with zero failures. No package assertion was removed. The unrelated chart timeout in the complete hosted run remains recorded separately above.

Package SHA-256 after final refresh:

- `FREDRICK_AURUM_LOCAL_UPDATE.zip`: `86e0d4b8b50786e4833e98e096b111cf175a3e0a9dc8bbb494444d3f1811cf87`
- `FREDRICK_AURUM_DEMO_UPDATE.zip`: `4f6631edfae6d6fa69d7b05a5fe3cdb114fb9e83c6776ee9a768887a5e9e8500`

These are local artifact results. There is no production trading, physical-device or four-account broker certification.

The focused suite explicitly labels its four broker/environment permutations **simulated**. It covers SELL and BUY, repeated same-market entry and switching, every requested target, final-net accounting, exact account routing, direction changes, expiry, incomplete scans, stale/unknown permissions, single-flight scheduling, OFF races, unknown outcomes/no retries, non-resale contracts, settlement/flat barriers, session limits, disk failures/restart/ownership/corruption, HTTP authentication and production denial, stale UI, failed OFF, late-view responses and text-safe rendering.

Reproduce focused tests:

```sh
node --import ./scripts/test-network-guard.mjs --test server/tests/sniper-loop.test.mjs tests/platform/sniper-loop-panel.test.mjs
```

Offline Chromium harness: `scripts/verify-sniper-browser.mjs` (optional Puppeteer/Chromium dependencies). All external broker/feed/socket requests are blocked and screenshots visibly label telemetry as fixtures. Fixtures do not mean the engine placed orders.

## Requested acceptance matrix

| Requirement | Current result |
|---|---|
| All-catalogue best eligible signal selection | Implemented and simulated in coordinator; existing production browser scanner remains bounded/read-only. Live broker catalogue adapters absent. |
| Automatic BUY/SELL with no per-entry prompt | Implemented coordinator contract; **not enabled on connected production accounts**. Existing transports/bridge retain their locks/manual workflow. |
| Net-target close and repeated same/next-best entry | Implemented and simulated; requires closeability, final deal and flat state. **No actual broker acceptance.** |
| Exact $2/$3/$4/$5/$10 realized result | **Cannot promise.** Targets trigger guarded close requests. Gaps, spread, fees, liquidity and slippage change realized results; fixed-payout/non-resale contracts may be unable to hit/resell at a target. |
| ON/OFF | Coordinator start/stop API and OFF telemetry control implemented; production ON stays unavailable. No UI workaround bypasses release policy. |
| Active trade, progress, session counters and countdown | Panels implemented; real telemetry unavailable without live backend adapters. |
| Deriv DEMO / REAL | **Not verified / not enabled.** Needs authoritative identity/heartbeat, broker catalogue/quote/contract/resale/settlement adapters and secured account acceptance. |
| Exness DEMO / REAL | **Not verified / not enabled.** Needs Windows MT5 adapter, protected execution authorization, broker-specific symbols/fees/currency and secured owner terminal acceptance. |
| Web/mobile/local laptop | Built responsive UI and package parity only; **no deployed or physical-device continuous-execution acceptance**. Hosted Worker does not run a Windows terminal or this local loop backend. |

No order, credential change, terminal setting change, STOP reset, commit/push, merge or deployment was performed for this change.
