# Local broker execution — first approved offline implementation

## Status

**Offline foundation implemented and tested. REAL and broker DEMO execution remain DISABLED.** This is not the completed live feature and does not make the screenshots' UNVERIFIED cards verified. Nothing was mounted in the installed local app, connected to a broker/terminal, armed, pushed, merged or deployed. No order, profit-target close, terminal permission change or STOP reset occurred.

Approval was specifically **offline implementation and isolated tests only**, following `docs/LOCAL_BROKER_EXECUTION_PROPOSAL.md`. The owner Windows app at `http://127.0.0.1:8788/app` is not this sandbox's loopback service; its installed version/account state was not inspected or replaced.

Branch stays `arena/a3c9e72d-shelrickteck-analysis`; HEAD stays `91ce012e921c64ad4a025771f1ccc9c0058cf017`. Existing history, unpushed commits and dirty work are preserved. No existing runtime source, release policy, package manifest/lock or UI was modified in this increment.

## Added source and tests

| New file | Implementation |
| --- | --- |
| `server/lib/localexecution/evidence.js` | Pure, fixture-only Exness/MT5 and Deriv evidence normalizers, exact native-mode/account/server identities, permission fields, independently timestamped synthetic risk data, and seven-timeframe contract. No broker/terminal client imported. |
| `server/lib/localexecution/simulator.js` | Code-owned branded in-memory sender, no native transport injection. Models acknowledgment, rejection and uncertain outcomes. Duplicate dispatch is rejected. |
| `server/lib/localexecution/coordinator.js` | Offline-only account/session/action/expiry-bound grants, separate manual/Sniper/target-close capabilities, fresh dual reads and pre-send checks, reused journal interface, replay/concurrency protection, persistent STOP and fail-closed restart/uncertainty. |
| `server/tests/local-execution-offline.test.mjs` | 71 offline tests, including both broker labels, native REAL/DEMO mode labels and BUY/SELL directions, rejection/race/persistence matrices and production-policy checks. All fake IDs/accounts/products. |

Also added this report and evidence under `docs/verification/local-execution-offline/`. Prior execution audit and source backup are separate deliverables.

### Reused rather than replaced

- `server/lib/sniperloopjournal.js`: exclusive-owner private journal with fsync and torn/corrupt-write rejection, exercised only on temporary test paths.
- `server/lib/entrypolicy.js` / `bridge/entry_policy.json`: unchanged canonical entry thresholds.
- Existing release guards and coordinator tests are unchanged and pass alongside the new suite.

## What the offline model enforces

- Only `local-offline` runtime and the code-owned simulator are accepted. A fabricated adapter/native sender or a cloud/production runtime fails construction. There is no native sender registration path, HTTP/WS mount, scanner or scheduling loop here.
- Every normalizer input must explicitly be a synthetic fixture; all model accounts/instruments/quotes/signals carry simulation-only contracts. Outputs always say `executionAuthorized: false`; modeled acknowledgments say `brokerSubmitted: false`; `realizedBrokerPnl` remains null. REAL/DEMO are **fixture account-mode labels**, not evidence of transactions.
- MT5 mode comes from its modeled numeric native trade mode, not a caller environment label. Contest/unknown mode, wrong server/company or absent permission evidence reject. Deriv mode comes from modeled `is_virtual`; string/unknown values and absent trade scope reject. No token scopes are requested or altered. Provider balance is never substituted for equity/free margin.
- Explicit offline grants bind broker/account/server/mode, observed session, allowed action set and expiry (maximum 60 seconds). Default authority is absent. A manual grant does not arm Sniper. Grants are kept in memory only, not journaled. Revocation during awaited work prevents dispatch. Account/session/connection/permission changes invalidate prior grants, so reconnect cannot silently resume.
- Each operation re-reads the synthetic broker state twice. It rejects stale/future/crossed quotes, missing/WAIT/opposite/expired/incomplete signals, missing or contradictory closed-candle timeframes including M30, missing instrument/cost/margin facts, excessive spread/drift, size/step violations, other positions/pending orders, excessive modeled entry risk or net RR below 2.
- Entry limits reuse the unchanged 0.25% risk, 1% daily-loss, 0.2 spread/stop, 0.25 entry-drift-R, 80% free-margin and one-exposure thresholds, plus a three-loss entry halt. The daily loss base cannot grow above verified day-start equity because of later equity gains. No auto-increased size or daily-loss override exists.
- Profit-target closes require the exact owned modeled position, matching account/symbol/direction/quantity, fresh quote/signal/position evidence, closeability and verified comparable modeled net at or above target. A close side is derived opposite the owned position. Target closes are risk-reducing: they do not demand new entry margin or reject solely because an entry loss halt was reached; account margin evidence must still be complete/fresh, and STOP/permission/freshness/ownership checks still apply. **Protective/emergency broker exits are not implemented by this target-close model.**
- A fresh risk/authorization check runs again after journal persistence: fsync time or a concurrent authorization change must not silently make evidence stale before send. There is no await between that final check and the in-memory simulated dispatch.
- The intent is durably recorded before dispatch. Replayed IDs/concurrent clicks cannot create a second modeled send. In-memory modeled exposure also prevents a second entry even if an inconsistent simulated account snapshot says flat.
- Unknown/throwing outcomes and persistence failures halt progression. Restart with prior intent/exposure requires reconciliation; no automatic resume, force-clear or fabricated reconciliation result is provided. STOP is persistent with no clearing API in this model. This is single-send fail-closed modeling, **not proof of broker-side exactly-once delivery**.

## Native support matrix — do not infer live support

| Broker / mode | Offline normalization and coordinator tests | Native connection/submission/close |
| --- | --- | --- |
| Exness MT5 DEMO | PASS | NOT IMPLEMENTED OR VERIFIED by this increment; existing release remains blocked |
| Exness MT5 REAL | PASS with explicit REAL-labelled fixture | NOT IMPLEMENTED OR VERIFIED; REAL guard unchanged |
| Deriv DEMO | PASS with explicit synthetic risk/product evidence | NOT IMPLEMENTED OR VERIFIED; shared Deriv transport remains read-only |
| Deriv REAL | PASS with explicit REAL-labelled fixture | NOT IMPLEMENTED OR VERIFIED; shared Deriv transport remains read-only |

Only the invented **SIMULATED_LINEAR** instrument is accepted by this model. It is a test product, not a supported Deriv contract or native MT5 instrument. Native Deriv contracts are deliberately rejected: no MT5-style margin/SL/TP/spread/equity equivalence or early-sale capability is fabricated. Native permission, margin, fees, deal settlement, partial fills and position-flat confirmation require broker-specific implementation/verification before any release gate can be reconsidered.

The existing Sniper loop was not rewired to this model. The new model tests a separate Sniper authorization capability, but does not run automatic signals, grant live authority, schedule a background task, add one-click UI or turn on target monitoring. Actual evidence authenticity/closed candles/confluence are not independently established by fixture booleans.

## Actual test evidence

| Check | Result |
| --- | --- |
| New offline suite, Node 22.22.3 | **71/71 PASS**, 0 skipped |
| Same suite, Node 24.22.3 | **71/71 PASS**, 0 skipped |
| New suite plus existing release-policy / Sniper-loop suites, Node 22 | **105/105 PASS**, 0 skipped |
| Separate non-trading shell regression, isolated copy | **20/20 PASS**, 0 skipped |
| Non-trading build input graph | Still **227 inputs**; none imports `localexecution` |
| Genuine broker/Windows/provider/live order or close | **NOT RUN / NOT VERIFIED** |

Commands:

```sh
node --import ./scripts/test-network-guard.mjs --test server/tests/local-execution-offline.test.mjs
# Also run with the existing Node 24.22.3 binary.
node --import ./scripts/test-network-guard.mjs --test \
  server/tests/local-execution-offline.test.mjs \
  server/tests/release-policy.test.mjs server/tests/sniper-loop.test.mjs
npm run test:shell
```

Combined and shell regressions ran in the isolated source copy outside original owner data. Tests use fake broker snapshots, temporary private journals and the outbound network guard. No assertion was deleted, loosened or skipped. An earlier 66-case run and then 68-case run also passed while additional cases were added; final evidence records 71 cases. The suite includes the post-fsync freshness/revocation race, journal failure before/after modeled dispatch, unknown outcome restart, exact close quantity/ownership and loss-cap base behavior.

Evidence directory contains source/policy baseline and preservation results, test logs for each runtime/regression and non-trading input inventory. Initial audit source-copy setup issue and the separate 34-test baseline were disclosed in `docs/verification/local-broker-execution-audit/`.

## Preservation and unchanged production boundary

Created mode-0600 `downloads/local-execution-offline-before.tar` before implementation and verified isolated restoration/hash equality for nine source files. This is **not a production/owner database backup**. No owner journal or SQLite store was opened through its application API or migrated; four protected store hashes are unchanged. Existing source/UI/policies are unchanged relative to their recorded hashes. Test journals were generated under temporary directories only.

Unchanged guards still block release, REAL MT5 mutations and shared Deriv buy/sell transport. No Render administrative-shell code imports the new module. Cloudflare sources/policies/routes are not altered. No package dependency was added. No installed-app bundle/ZIP was replaced or published.

## Remaining work within and after the offline phase

1. **Offline phase is not complete native integration:** specify each broker's real supported product and account-proof contracts; implement/audit native request preparation and reconciliation under a transport-disabled test boundary, including partial fills, account/history gaps, fees, timestamp semantics, broker closeability and ambiguous receipts. The current modeled ACK is not a native fill/settlement guarantee.
2. Design owner-local authorization UI/API and actual proof provenance without accepting browser-declared account mode, margin, permissions or signal assertions. Keep default OFF and maintain hard separation from Cloudflare/Render. New live-capable adapter registration must not be added to this intentionally simulator-only factory.
3. Owner-environment read-only validation needs separate authorization and the actual installed build/native terminal/account identity, with credentials staying local. Do not use sandbox loopback as proof of the owner's PC state.
4. Any actual broker DEMO order/close requires a separate bounded test authorization for exact account/product/size/action. Broker DEMO is not paper simulation.
5. REAL release activation needs separate final review, native acceptance, explicit owner account/action grants, operational STOP/reconciliation/rollback checks, and deliberate local activation. No account may be auto-selected/rebound and no permission/STOP setting changed silently.

**Handoff: first offline foundation complete; live/manual/Sniper broker functionality remains unavailable. This report is not activation or deployment approval.**
