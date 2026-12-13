# Architecture, duplicate and security review register

Status: **PARTIAL / RELEASE BLOCKED**. This register distinguishes inspected source from verified runtime behavior. Both DEMO and REAL remain read-only. No owner database, installation, broker or cloud project was modified.

## Ownership and consolidation map

Machine-readable census: `verification/reaudit/inventory.json` enumerates relevant source/test/config files with hashes, role, lines and relative-reference edges. It excludes generated/dependency/private trees. Regex references are not a full resolver and a listed module is not semantically certified.

| Domain | Canonical entry / dependencies | Legacy or parallel boundary |
|---|---|---|
| Main dashboard/navigation | `index.html`, `src/main.js`, `platformworkspace.js`, `platformcontract.js` | Main remains a large integration monolith; modular source alone does not prove mounted UI. Missing broker-hub analysis DOM is a reproduced integration defect. |
| Market feeds/history | `marketdata.js`, `derivhistory.js`, `hostedscan.js`; server `derivfeed.js`, `candlevalidation.js`, Worker read-only handlers | Quote ticks are not OHLC. Public Deriv and Yahoo index daily context are not Exness executable prices or intraday substitutes. |
| Scanner/analyzer | Main scanner, `server/lib/analyzer.js`, hosted fallback; `server/snipersignalruntime.js` | Several analysis façades remain. Compare freshness/source/closed-candle behavior before consolidating; do not remove legacy engine based on names alone. |
| Institutional Command Centre | `src/snipercommand.js`, `snipercommandmodel.js`, `sniperanalysisui.js`, autoscan/overview/chart/signal/paper panels | Extracted module tests are not proof that restored main imports/mounts the modules. This mismatch explains several null DOM fixtures and needs application wiring, not execution changes. |
| V2 independent research | `server/v2/server.js`, `runtime.js`, market-analysis/contract/planner, `public/v2/` | Seven-frame genuine-market read model is distinct from six-frame synthetic simulator/config/risk. V2 is opt-in, not owner-installation replacement. |
| Charts / ProScalper | `tradingview.js`, annotated charts, `server/lib/proscalper.js` | TradingView iframe load is not authenticated data. Offline/failure must remain visibly unavailable. Test fixtures do not establish live widget connectivity. |
| Portfolio / journal | Server store, bridge read-only snapshots, V2 SQLite event journal; cloud sync | App history is not independently confirmed broker history; no cross-currency or simulation/broker metric merging. Private existing stores unchanged. |
| Risk / supervisor | See `UNIFIED_RISK_CONTRACT.md` | Legacy gross-RR and exposure helpers are not sufficient protected eligibility; readiness/signoff never authorizes execution. |
| Authentication / settings | Local session/Origin/CSRF gates, Supabase Auth + per-user RLS, browser-managed credential fields | Local capability/bootstrap is not enterprise identity/RBAC. Token fields autocomplete-off; passwords never embedded or persisted by added changes. |
| Build / packaging | `build-all.mjs`, postbuild, PC parity, explicit package refresh | Workspace ZIP parity is not native Windows installation/updater acceptance. No owner-installed package replaced. |
| CI / Worker | Node22/24 verification + Python matrix, `deploy-cloudflare-staging.yml`, `staging-safety.mjs` | Failed verify stops later dry-run/Worker workflow stages. Run those independently for diagnosis, not as waiver. External Workers Builds mappings remain unverified. |

### Exact duplicate decisions

Census found three exact groups: bridge/server news policies, bridge/server release policies, public/server V2 config. These are cross-runtime distribution copies, **retain and verify parity**, not arbitrary files to delete. Semantically similar engines are NOT exact duplicates; no numerical equivalence or deprecation approval is implied. Historical sources remain archived/reversible through the rollback manifest. No destructive cleanup.

### Branch/PR inventory

`verification/reaudit/branches.json`: 53 GitHub comparisons against audited main:36behind,16diverged,1identical. Read-only compare, no rebases/resets/deletions/merges. API file lists may truncate at300files. Reference rebuild branch:0ahead/2behind, no branch-only files reported. Main/local divergence and preserved dirty repairs preclude a safe blind synchronization. Existing open-PR metadata is retained; no unfinished PR merged.

## Security and persistence findings

| ID | Finding / evidence | Status / action |
|---|---|---|
| SEC-01 | Code-owned analysis-only release and independent server/bridge mutation denials exist | Preserve; continue actual-page/programmatic and backend no-send tests. No new execution layer is authorized. |
| SEC-02 | Restored hub copy advertises arming/automatic closures despite disabled release; missing analysis panel | PARTIAL REPAIR: actual read-only analysis now mounted and execution deck hidden/inert; complete legacy copy/Command Centre consolidation audit remains open. No AutoTrading changes or STOP clearing. |
| SEC-03 | `server/v2/server.js` startup binds0.0.0.0; dashboard bootstrap issues a local capability to navigation. Host allowlist permits local and preview domains, which is not strong network isolation | REPAIRED LOCAL BIND: loopback by default, strict port validation before journal creation; wildcard requires explicit `SNIPER_V2_HOST=0.0.0.0` plus `SNIPER_V2_PREVIEW=1`. Two binding regressions pass. Preview still needs isolation: local bootstrap is not enterprise RBAC. Do not start current owner journal merely to test. |
| SEC-04 | `bridge/mt5_bridge.py` defaults loopback and nonlocal binding requires explicit LAN opt-in/token; main API/website also default loopback | Inspected. Native OS firewall/TLS/LAN/Windows behavior UNVERIFIED. |
| SEC-05 | Cloud dependency audit reports0vulnerabilities on executed lockfile | PASS for this audit result only; not a secrets/penetration/security certification. |
| DB-01 | `0001_init.sql` comments say append-only but own-row UPDATE policies permit edits to positions/orders and portfolio financial fields | OPEN. Cloud user-editable records cannot be broker accounting/audit authority. Do not silently alter historical SQL or run migration against owner DB. Plan additive privilege separation and tamper-evident server journal with restore-first verification. |
| DB-02 | `0002_signals.sql` permits owner UPDATE; `0003_cloud_sync.sql` revokes UPDATE grants and permits SELECT/INSERT | Migration-order dependent. RLS ownership does not attest market/broker truth. Fresh and upgraded PostgreSQL/RLS tests not executed in this workspace. |
| DB-03 | Cloud historical schema has signup portfolio default10000 | Historical simulated bookkeeping, NOT actual balance. No fabricated-balance interpretation allowed. Do not rewrite owner rows. |
| DB-04 | No delete policy does not prevent account FK cascade or privileged service-role changes | Retention/export/account erasure/administrator controls require explicit design and restore tests; no immutable cloud history claim. |
| DB-05 | New verified cold-file backup/restore validates temp SQLite/JSON/JSONL snapshots, hashes, source changes, sidecars, symlinks and interrupted outputs |8temp-fixture tests passed. Never operated on owner stores. Operator must establish cold source, keep independent receipt, and verify target privately. Checksums != authenticity; POSIX modes != Windows ACL verification. |
| DATA-01 | Canonical hosted/server provenance labels and missing scanner diagnostics caused reproducible unchanged test failures | Repaired; five remaining hosted follow-up cases plus nested checks passed7/7. Full-suite result must be recorded separately. |
| UI-01 | Notifications treated generic success as BUY and missing confidence as0; news revision metadata not properly retained/superseded | Repaired and regression tested; no entry/SL/TP fabricated by news alerts. |
| DEPLOY-01 | Local staging config validates and guarded workflow requires passing checks/target/SHA; production/Workers Builds actual mappings unknown | BLOCKED. No push/deploy while uncontrolled auto-publication is unresolved; no production approval. |
| ACCEPT-01 | Native Windows, live providers, actual DB/RLS restore, enterprise RBAC/penetration and matching-SHA staging not exercised | UNVERIFIED, release blockers, not tests to skip for green. |

Further source audits must include validation/redaction at AI/export/upload/WebSocket boundaries, resource/rate limits and all data-provider outage paths. Existing security-focused test passes are evidence only for their cases, not closure of this enterprise-wide review.

## Continuation findings (final-source evidence in `verification/remediation/`)

- SEC-06: Two quote/order error-rendering `innerHTML` sinks embedded unescaped provider messages. Both now escape content; actual-assignment JSDOM regressions verify inert injection without invoking broker operations (`provider-error-rendering.test.mjs`). This is not a claim that every legacy sink is audited.
- RISK-06: Synthetic sizing could approve infinite units/loss for large finite equity. Deny nonfinite per-unit loss/reward/RR/units/planned loss and budget overflow. Both directions and protected boundaries regression-tested. Broker risk engines remain ununified.
- DATA-06: Main MT5 identity previously inferred connectivity and exposed an unmasked login; numeric coercion turned null/boolean evidence into money. It now requires current verified terminal/account/transport evidence, masks display ID, requires explicit currency and typed financials, and does not bind authority to a masked ID. Tests cover disconnect, stale/future timestamps and cloud mode. Legacy Deriv identity/coercion remains a separate open audit.
- LINK-06: Linked recheck timestamps were not validated. Missing/malformed/stale/future/regressed source times now permanently revoke the selected reference. Original expiry/confidence remain unchanged. UI preserves explicit context-only/incomplete labels.
- TEST-06: Six VM-extracted algorithm cases omitted their imported release guard. Test-only dependency stubs keep in-memory algorithm assertions intact; two additional cases inject the real guard and assert zero sends. The original signal recheck fixture now uses current source time rather than an unrelated fixed future date; a new regression explicitly rejects future times. No original assertions removed, skipped or relaxed.
- ACCEPT-06: Three legacy restored-DEMO tests are retained and failing: they require an absent restart-acknowledgement DOM node and DEMO arming adapter. Production remains analysis-only. New actual-page read-only adapter tests cover idempotency, STOP/settings preservation, no broker access and cancellation on page disposal. These passes do not relabel the old tests green.
- PRESERVE-06: Four protected owner-store byte hashes match the pre-edit baseline after source/build/package/test work. No owner DB opened, migrated or restored; this is preservation evidence, not actual recovery acceptance.

See `REMEDIATION_STATUS.md` for the exact original-issue register and final gate results. Scope gaps above remain blocking; neither a dependency audit nor offline browser pass closes the security review.
