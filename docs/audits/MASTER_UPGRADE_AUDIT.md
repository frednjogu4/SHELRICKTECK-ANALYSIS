# Master upgrade — fresh architecture/security audit and phased readiness

## Audit boundary and baseline

This report precedes code changes for the master-upgrade increment. The existing repository is retained, not replaced. The fixed Arena branch `arena/a3c9e72d-shelrickteck-analysis` is already separate from main; no branch was created/switched/renamed. Prior dirty navigation/scanner/analysis changes and both canonical ZIPs were backed up under private `.arena/master-upgrade-before/` with SHA-256 manifests and the prior patch. No private runtime/credentials/production database was opened for modification or packaged.

Source HEAD: `2ff75c7`; GitHub main: `9e2396402bf94c448412940f97050656d3a22275` (PR85 merged). Arena's session metadata still says pr_open; GitHub's read-only PR status says PR85 merged. Neither establishes a new pushed PR for the current dirty changes. Main's latest CI run 47709255771 succeeded **for main**, not for these uncommitted changes.

Starting local UI build: `b15c2a6899846`; GitHub main's committed UI manifest: `b0f9f60c9484d`. Read-only sandbox `/build.json` checks on ports 4100/4180/4181/4182 expose the current UI ID, but do not attest process-loaded backend code, broker sessions or an owner Windows installation. No service was restarted for this audit. Owner Windows was last confirmed at an older build in earlier user evidence; its current state is unknown. Cloudflare's live provider host is outside this sandbox's permitted outbound destinations, so no fresh live-deployment parity assertion is made.

No real credentials are configured in this shell (presence checks only), no `.env` private files or `server/data` files are present in this checkout. This means **unconfigured sandbox**, not a finding that the owner's credentials/data do not exist. No passwords, full account IDs, private keys or token values were collected or printed.

## Reused architecture

```mermaid
flowchart LR
  PUB[Official public candle provider] --> FEED[Existing derivfeed + strict validation]
  FEED --> SCAN[Existing two-lane Node scanner / SQLite lease fencing]
  SCAN --> SIG[Versioned analytical signal strategy]
  IND[Existing analyzer / indicators / patterns / setups] --> SIG
  SIG --> DB[(Private SQLite signals + append-only events)]
  DB --> SSE[Authenticated snapshots / history / resumable SSE]
  SSE --> UI[Existing Sniper Command Centre]
  UI -. explicit read-only selection .-> MT5[Authenticated Windows MT5 bridge]
  MT5 --> MT5API[Official MetaTrader5 terminal API]
  UI -. not an execution grant .-> AUTH[Independent authorisation / risk / STOP]
  AUTH --> LOOP[Existing denied-by-default execution coordinator]
  LOOP -. no certified production adapter registered .-> BROKERS[Exness / Deriv execution]
```

The Node service, Python bridge and Cloudflare Worker have different capabilities. Cloudflare is a read-only public-data/static deployment with no SQLite background Node worker, terminal or private broker execution. Its dry-run cannot certify the Node service or local MT5. Render's current blueprint is free/sleeping/ephemeral with autoDeploy true: **not** sufficient for continuously durable acceptance; no billable host/disk was created and no deployment triggered.

Existing stores are the JSON AI/signal usage store, the standalone SQLite scanner (schema 1), private STOP files, financial JSONL intent/audit journals and browser settings/history. The v2 execution OpenAPI/checklist is a proposal, not 19 operational endpoints. No SQL migration framework or durable multi-principal execution store was found. The scanner's additive JSON payload evolution need not mutate/delete old signal rows.

## Confirmed gaps and priority defects

| ID | Evidence | Finding / consequence | Disposition |
|---|---|---|---|
| SEC-01 | `server/lib/derivconn.js:handleMessage` | A matching authorize **error** still enters the authorize branch and assigns `authorized=true`. This is false health, not successful broker authentication. | Reproduce with a new adversarial test, then fix fail-closed. |
| SEC-02 | same module `send/request/connect` | Account reads/subscriptions can be sent/replayed before successful authorize; a raw connection method checks DEMO identity for buy/sell but not complete independent trading authority. | Tighten this transport boundary; no activation or new trading capability. |
| SEC-03 | same module error/status logs | Successful authorization logs raw `loginid`; endpoint/socket error strings may carry private configuration/provider text. | Replace with allowlisted state/code/presence data. |
| CONN-01 | `derivconn.js` versus `derivfeed.js` | The legacy account connection fallback points at the public feed, while the public-feed adapter explicitly says authorize/account methods are unsupported. | Do not claim the public fallback is an authenticated account endpoint; keep credentials off it and keep reconnect bounded. |
| SIG-01 | `snipersignalstrategy.js` | Durable service has one versioned breakout strategy, two projected targets, no entry zone or configurable evidence-score threshold. Six-timeframe scans are independent, not automatic unanimous MTF trade confirmation. | Extend the existing strategy, not a duplicate engine; retain historical records and source attribution. |
| STRAT-01 | `analyzer.js`, `setups.js`, `patterns.js`, `proscalper.js` | Many requested indicators/strategies already exist, but are not an independently benchmarked/persisted strategy registry for the durable worker. Existing setups are separately opt-in. | Reuse later; no copied proprietary algorithms or claim of calibrated HWR. |
| BT-01 | `backtest.js`, `setupsBacktest.js` | Existing simulations differ by strategy, some use old 1.5R targets; no complete common commission/swap/contract/currency walk-forward evidence for the requested platform. | Do not present legacy metrics as validation of new scanner or broker profits. |
| EXEC-01 | release policies, `sniperloop.js`, `server/app.js` | Explicit release denial, no production loop adapter/independent authority registered. Binding v1 lacks the full broker/product/server/currency collision-resistant v2 contract. | Execution remains unavailable for DEMO/REAL; not a cache/STOP fix. |
| RISK-01 | `bridge/entry_policy.json` | Current protected limits 0.25% entry, 1% daily, RR>=2, one exposure. Requested 1% entry is less strict. | Preserve stricter effective limits; no silent risk increase. |
| AUTH-01 | `localsecurity.js`, bridge auth | Single local operator token/cookie model, not full RBAC/administrator/service-role authorisation. | Do not call token authentication REAL activation or fabricate an admin role. |
| DATA-01 | default runtime catalogue | 20 public-provider mappings supported, six stock-index CFDs lack the durable server MT5 adapter. US500 is not a verified discovered broker symbol (catalogue SPX500 naming differs). | No alias/suffix guessing or invented availability. |
| OPS-01 | workflows / Render / runtime manifests | Local source, GitHub main, served UI and live backend can differ; new source is unpushed; free hosting can sleep. | Distinguish build proof from process/provider acceptance. |
| OPS-02 | `derivconn.js` reconnect health | Legacy `reconnects` counter is initialized but not incremented. Attempt/backoff events exist, but the aggregate counter is not an accepted health metric. | Outstanding; do not certify complete connection-health telemetry from this increment. |
| SEC-04 | `DERIV_WS_URL` override | Custom configured endpoint origins are not independently allowlisted/attested. Removing automatic public fallback is not certification of every operator-supplied URL. | Outstanding configuration validation; use only an approved official account endpoint, no live token tests here. |

## Reported error root-cause classification

| Reported symptom | Source-proven meaning | Owner-runtime cause / acceptance |
|---|---|---|
| EXECUTION UNAVAILABLE | `RELEASE_EXECUTION_UNAVAILABLE`; independent release/adapter/authority capability denial. | Confirmed design denial, never repaired by enabling a flag or clearing STOP. |
| Broker Disconnected | Can represent transport, heartbeat, provider failure or expired identity, independently of authentication. | Actual recent owner transport/heartbeat evidence missing. SEC-01 can misreport Deriv authorization and is a reproducible source defect, not proof of the owner's outage. |
| NO ACCOUNT | No verified/current account snapshot is available to that view/runtime. | Missing/stale/unconfigured/routing possibilities remain unproven without redacted owner evidence. |
| MT5 AUTH -6 | MT5 reports authentication rejection. Current bridge reuses initialized IPC, verifies terminal path, exact login/server and selected mode. | -6 alone cannot prove password/server/terminal/session root cause. No login/retry performed. |
| IDENTITY_BOUND | Existing bridge binding differs from requested account/server. | Safety denial; no automatic rebind, credential replay or identity switch. |
| EMERGENCY HALTED | Durable STOP/supervisor denial is separate from release availability and login. | Actual current latch/reason not collected. Never reset/delete to diagnose. |
| Exness session logout | May involve terminal session, token/codec, IPC or identity lifecycle. | No fresh owner session trace; do not claim a fixed codec or credentials are at fault. |
| Local/Cloudflare mismatch | Current local build and remote-main committed build differ; runtime capabilities also differ by design. | Source/artifact drift confirmed; actual live Cloudflare/owner Windows IDs still unverified. Cache refresh cannot install unpushed server code. |

## Implementation order and honest readiness

1. **Repository/code audit performed; external runtime audit incomplete** (Windows, live public provider, broker accounts, production configuration).
2. Architecture/defect report above; baseline backups recorded. Address proven authentication/publication defects first without enabling execution.
3. Reuse the existing durable scanner; no replacement polling engine.
4. Extend existing analytical signal contract with explained confidence/evidence score, entry zone and TP3; retain conservative ambiguity/expiry and no-fill semantics.
5. Multi-strategy orchestration, calibrated HWR, full cost-aware OOS/walk-forward suite: **not yet accepted**.
6. Existing persistent SSE dashboard/history preserved; master six-section consolidation/performance module remains incomplete.
7. Harden existing Deriv connection truthfulness/ordering; live Exness/Deriv authentication and server-side MT5 scanner adapter remain unaccepted.
8. Dedicated DEMO broker execution: **not performed**, no configured dedicated account/Windows terminal; fake-broker tests do not replace it.
9. Production isolated execution authority, RBAC, durable account-wide reservations/reconciliation and all requested risk dimensions remain incomplete. DEMO/REAL stay OFF.
10. Run full offline regressions, artifact parity and dry-run. No push/merge/manual/automatic deployment initiated. Final evidence/readiness recorded separately.

Overall master platform: **NOT_READY**. This increment is not a completed multi-broker automated trading system. Conditional later REAL release requires separate administrator/account-bound activation and successful dedicated DEMO acceptance; no live-money testing.

## Backup, update and rollback

Backups for intended source/package edits: `.arena/master-upgrade-before/`. These are sandbox code backups, not owner production-data backups. Before owner installation, privately back up the exact intended Windows installation, credentials/configs/history/STOP/journals and the scanner SQLite database/WAL/SHM consistently with services stopped. Do not inspect/share their contents.

Follow packaged `START_HERE_LOCAL_PACKAGE.txt`, explicit downloaded-ZIP override, target and dry-run; ordinary main updater cannot retrieve unmerged work. Restore previous **code** only for rollback; retain newer signal records, all financial journals and STOP. Never roll a private database/journal back over newer records to retry an action. No process/terminal permission or STOP change is part of rollback.
