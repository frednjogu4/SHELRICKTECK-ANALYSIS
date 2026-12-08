# Sniper Command Centre V2 — implementation increment and acceptance report

## Overall verdict

**INCOMPLETE / NOT PRODUCTION-READY.** This is a working analysis/risk foundation integrated into the existing isolated V2 runtime, not the completed twelve-phase broker platform. The main dashboard was not switched, the owner PC was not updated, and no broker order or staging deployment occurred. The Windows rollback is superseded/paused by the new forward-rebuild request; its folder copies remain unverified.

The rebuild did not stop at a proposal or mockup: new modules run in the real local V2 API, journal and dashboard. Missing provider evidence produces WAIT, not demonstration prices. Passing fixture tests is not broker acceptance.

## 1. Initial system audit

Read **`SNIPER_REBUILD_AUDIT_AND_PLAN.md`**, written before runtime changes. It covers the 500-file tracked code/config inventory, architecture/branches/dependencies, routes, stores, Worker, native bridge, market providers, broker boundaries, emergency stops, CI/deployment, preservation and the ordered implementation plan. Actual source hashes and checks are retained under `verification/sniper-rebuild/`.

Starting commit: `d8fefd5`. Baseline isolated V2 tests: **94 passed**. Previous full default suite: **59 failures**. Private/runtime data was hashed locally without exposing its values; four original files remain unchanged.

## 2. Root causes and remaining legacy failures

- Owner PC kept serving build `b37fd4ede088c`; repository changes or fresh browser sessions never installed a new package there.
- Historical source, current backend and several Sniper coordinators coexist. The old restored shell lacks some later lifecycle/provider/MT5 controls and integrations.
- Public last-price history has no verified bid/ask. Historical index daily fallback is not intraday executable CFD evidence.
- Existing V2 simulation is synthetic, not Exness/Deriv DEMO. Broker identity/contract/reconciliation and secure cloud relay are not connected to V2.
- Origin/permission/release/STOP restrictions have distinct purposes; bypassing one cannot legitimately repair another.
- Owner original installation appears renamed; initial backup creation and later restarted services prevented a verified cold backup. No destructive replacement was attempted.

The new full run retains **exactly the same 59 failing test names** as the prior failure index (0 added / 0 removed names). That comparison does not prove every possible behavioral regression absent. `failures.json` records every current case and its file.

Current failing-file breakdown: app-shell 13, hosted-markets 12, hosted-scan 6, mt5-binding 1, mt5-ticket-sizing 5, pre-news 3, restored-demo-adapter 3, signallease-command 2, sniper-analysis-ui 1, sniper-candidates 1, sniper-command-centre 1, sniper-overview 1, sniper-readonly-presentation 4, sniper-readonly-repair 1, sniper-sizing 1, tradingview-status 4. These are not waived, skipped or deleted.

## 3. Implemented architecture

```text
Current isolated PublicFeed (read-only; missing verified bid/ask)
   -> market-contract: 9 instruments / 7 independent closed-candle timeframes
   -> technical: validated seeded indicators, historical levels and structure
   -> market-analysis: BUY / SELL / WAIT research evidence
   -> MarketDecisionBook: persist first complete candle decision before publication
   -> Runtime.marketStatus / authenticated GET /api/v2/market-analysis
   -> dashboard evidence table, seven-TF selection, explicit missing-data reasons

Server-owned evidence contract (tests use fake broker objects only)
   -> trade-plan: DEMO identity + STOP + news + financial/contract/margin/cost checks
   -> conservative tick-grid/lot-grid monetary planning
   -> PLAN ONLY (executionAuthorized=false)
   X no broker send route, adapter, management or release unlock
```

The synthetic session engine remains a visibly separate research tool. Public readings are never routed into it. The new read model does not accept a client-supplied signal/account/quote/"verified" flag through HTTP. Pure input validation is not source authentication; a trusted native adapter is still required.

Implemented mathematics: SMA-seeded EMA9/20/50/200; Wilder RSI14 and ATR14; MACD12/26/9 with an EMA of the actual MACD series; Bollinger20/2 population standard deviation; Parabolic SAR; 60-closed-bar Fibonacci **range** (not misrepresented as a confirmed swing); confirmed two-sided historical pivot levels; structural trend; breakout/retest; momentum; volatility; spread; all-seven-timeframe directional alignment. Confidence is ordinal rule coverage, not calibrated probability or measured trading accuracy.

Incomplete, stale, future, malformed, discontinuous, unbound or conflicting evidence produces WAIT. Session/calendar gap normalization is not implemented; discontinuities conservatively block instead of being fabricated. Unsupported broker aliases are not guessed. First complete candle decisions persist; revised evidence or expired canonical directional plans cannot be repainted or silently renewed by fresh quotes.

## 4. Files added / modified / removed

Full machine-readable list: `verification/sniper-rebuild/changed-files.json` (relative to `d8fefd5`, including retained evidence).

### New production-source modules

- `server/v2/market-contract.js`: instrument/timeframe/freshness/provenance/OHLC contract.
- `server/v2/technical.js`: pure technical calculations.
- `server/v2/market-analysis.js`: evidenced plans and durable first-decision book.
- `server/v2/trade-plan.js`: exact DEMO identity, account/cost/margin/spec/STOP/news and protected monetary risk planning.
- `public/v2/evidence-panel.js`: text-only safe research projection and stale/unavailable withdrawal.
- `scripts/windows-rollback-check.cjs`: standalone read-only diagnostic from the preceding PC troubleshooting request; no process termination or writes to app/private data.

### Modified integration/build artifacts

- `server/v2/runtime.js`, `server/v2/server.js`: read-only evaluation/status/GET route integration. Release and execution engine are unchanged.
- `public/v2/{index.html,dashboard.js,style.css,build.json}`: evidence table, M30/all-seven selection, timeout/disconnect handling, explicit permanent REAL read-only messaging and independent release manifest.
- `docs/verification/rollback-november30/source-manifest.json`: explicit reversible runtime/API amendments; original historical safety hashes are not silently rewritten. Existing restoration guards still pass.
- Both canonical update ZIPs: synchronized new source and current policy, **not certified as installation-ready**. Unaccepted generated `dist/v2/` is still excluded from main publication.

### Tests and documentation added

- `tests/v2/market-core.test.mjs`, `market-fixture.mjs`, `trade-plan.test.mjs`, `market-readmodel.test.mjs` (77 additional V2 tests).
- `tests/platform/windows-rollback-check.test.mjs` (12 diagnostic tests).
- Audit, this report, source inventory, before/after/full-run/interrupted receipts, failure comparison and desktop/mobile screenshots/results under `docs/verification/`.

**No files deleted in this increment.** Legacy code, private stores, installed software and existing tests are retained. This is not yet the final legacy/default-module replacement.

## 5. Broker integration status

| Integration | Actual state |
| --- | --- |
| Exness MT5 read-only in existing bridge | Code retained; no native terminal reached here |
| V2 Exness DEMO transport | **NOT IMPLEMENTED/CONNECTED**; new planner only |
| Deriv DEMO transport | **NOT IMPLEMENTED/CONNECTED**; unknown/options products rejected rather than given fictitious MT5 SL/TP |
| Broker account/server/mode acceptance | UNVERIFIED; negative cases tested with fakes |
| REAL orders/amendments/cancel/close | Existing release denial and bridge REAL code lock retained; no new REAL transport |

Plan success is explicitly `executionAuthorized:false`. Existing release-level DEMO mutation denial remains until durable send/reconciliation and owner acceptance exist. No shared flag is flipped. No credential or token was requested, printed, committed or sent to a cloud service.

## 6. Market data status

Nine requested instruments and seven frames are now represented. Only the existing four-symbol public reader is actually wired. It lacks independent bid/ask; all requested instruments correctly display WAIT without full evidence. Missing M30/symbol mappings/candles are explicit reasons, not synthetic replacements.

**No genuine provider stream was verified in this environment.** Outbound provider/MT5/Cloudflare access is unavailable under the host allowlist. Browser checks used the actual local runtime with no provider configured, not mocked successful prices. Generated fixtures are test data only. No genuine price history or provider uptime claim is made.

## 7. DEMO execution evidence

**No real DEMO order was submitted or confirmed.** Tests cover the planner's success/denial paths using explicitly fake account/spec/quote/margin objects, including REAL/unknown mode, exact server/login mismatch, stale data, STOP, missing news/costs/margin, broker tick grid, minimum-lot budget, reserved risk, open+pending exposure, daily loss and consecutive losses.

Existing simulation/durable-intent tests remain, but do not satisfy DEMO submission, reconnect, partial fills, requotes or live idempotency acceptance. Those require a native broker adapter and owner-authorized DEMO environment. No claim of two-second fills, profitability or reliable target execution is made.

## 8. SL/TP and automatic management evidence

Price/monetary stop/three-target calculations and directional/tick-grid checks pass unit tests. The actual broker has not received or confirmed these stops. **Broker-side SL/TP, partial/final deals, net P/L, trailing/break-even and DEMO STOP ALL are NOT VERIFIED/NOT IMPLEMENTED in the new path.**

Displayed TP targets are objectives, not confirmed fills. Existing synthetic TP1 tape remains explicitly synthetic; no modeled target counts as a broker close. Permanent REAL read-only scope is not unlocked by DEMO acceptance.

## 9. Security, risk and persistence audit

- Defaults remain <=0.25% entry / <=1% daily / one open-or-pending exposure / three-loss halt / net RR>=2. Settings may tighten but cannot loosen them.
- Entry/SL/TP, broker tick grid, volume grid, tick loss/profit monetary values, account currency, current price, spread/slippage/commission/swap reserve, margin estimate and notional ceiling are checked. Minimum lot never overrides monetary risk.
- Unknown account finances, permissions, reconciliation, STOP generation, news, costs/specs/margin block the planner. All evidence objects are still shape contracts, not authenticated broker attestations. Final current-volume broker profit/margin/order-check calculations, nonlinear margin, independent account guard and durable intent are required before any send.
- Existing local/bridge Origin/session/token and release guards are unchanged. The new route is behind existing V2 authentication and provides no financial command.
- Existing V2 bootstrap capability is not production RBAC. Cloud owner authentication, authenticated encrypted relay, per-user scoped authorization, session revocation/rate-limits and penetration/Windows testing remain blockers; do not expose this runtime as a broker service.
- Four existing ignored private/runtime files have unchanged SHA256. STOP files/ownership markers were not reset or stolen. Preview uses a new ignored `.arena/` journal only.
- Limited known credential/private-key signature scans of changed source, receipts and ZIP contents found zero candidates. This is not a proof that every possible secret is absent. No newly discovered exposure was identified by these checks.

### Database migration and backup plan

No schema migration or owner-store rewrite was performed. New research decisions use additive event types in the existing isolated journal schema. Before any future store migration: identify/stop all writers, private timestamped snapshot including sidecars/journals/STOP/config, hash verification, actual restoration drill into a separate private path, database integrity/schema/count checks, then owner acceptance. Migrations must be versioned, additive/transactional and dry-runnable. Code rollback must retain the newest STOP/intents/history and never replay orders. External DPAPI/browser data needs separate owner-local backup; the Linux workspace cannot certify it.

## 10. Actual test/build/deployment results

| Check | Actual result | Evidence |
| --- | --- | --- |
| Baseline isolated V2 | 94 pass | `v2-before.txt` |
| New isolated V2 after implementation | **171 pass / 0 fail / 0 skip** | `v2-after.txt` |
| Final main and V2 independent builds | PASS / PASS | beginning of `full-verify.txt` |
| Existing unchanged smoke | **402 pass** | `full-verify.txt` |
| Full default Node run | **1668 total / 1608 pass / 59 fail / 1 skip** | `full-verify.txt` |
| `npm run verify` overall | **FAIL, exit 1** | `full-verify.txt` |
| Failure-name comparison vs previous baseline | Same 59 names; 0 added/removed | `failures.json` |
| Python bridge discovery | 242 tests, OK, 2 existing skips | `python.txt` |
| Worker separately | 14 pass | `worker.txt` |
| Wrangler separately | dry-run PASS, no upload | `worker-dry-run.txt` |
| Final preservation/architecture/notice/diagnostic boundary tests | 20 pass | `final-boundary.txt` |
| npm audit high/critical gate | 0 vulnerabilities reported | `npm-audit.txt` |
| Actual local V2 browser desktop + mobile | 9 instrument rows each; seven-TF/M30 selection, all WAIT, unarmed, disconnect withdrawal, 0 page errors | `browser/results.json`, screenshots |
| Canonical ZIP source/policy/CRC parity | PASS; private/download/published-V2 artifacts excluded | `packages.txt`, `preservation.txt` |
| Owner Windows native MT5/launcher | **UNVERIFIED** | no owner run claimed |
| Live Cloudflare staging parity | **UNVERIFIED / NOT DEPLOYED** | no new deployment claimed |
| Measured out-of-sample market backtest | **NOT PERFORMED**; no audited real dataset/cost export available | fixture/backtest tests are not performance results |

Receipt formatting: trailing spaces/CR only were normalized in new text logs for Git whitespace validation; byte-original versions are retained locally in ignored `.arena/raw-verification-logs/`. Failures and statuses were not removed.

The first full attempt was deliberately interrupted to harden planning input/tick-grid handling; `full-verify-interrupted.txt` is retained and explicitly not counted as a completed run. The completed full run above used the final implementation. Because verify stops at Node failure, Worker/dry-run results are separately executed checks, not a claimed successful verify chain. Skips are not acceptance evidence.

Main release remains `b3832a3a56162`; independent V2 content release is `v2-7acead7a43b7495d`. Manifest Git/time metadata identifies its recorded source baseline, not a deployment or broker attestation. Main UI was not replaced by the V2 prototype.

## 11. Outstanding blockers / twelve-phase status

| Phase | Status |
| --- | --- |
| 1 audit/plan | DONE for inventoried repository surfaces; external acceptance explicitly unverified |
| 2 safe rebuild | IN PROGRESS; modular isolated code added, original data preserved; final default replacement not done |
| 3 real-time engine | Contract/validation implemented; full verified provider/MT5 ingestion missing |
| 4 advanced signals | Indicator/evidence/closed-decision core implemented and tested; live/OOS methodology not accepted |
| 5 planning/risk | Pure DEMO planner implemented and tested; final broker-derived monetary/margin acceptance missing |
| 6 DEMO execution | BLOCKED / native adapter + durable lifecycle + owner acceptance required |
| 7 REAL safety | Existing locks retained and planner negatives verified; native owner acceptance outstanding |
| 8 management | NOT COMPLETE; broker-confirmed management/SLTP/trailing/STOP ALL required |
| 9 dashboard | Read-model integration works locally; requested full 15-page default replacement not delivered |
| 10 local/cloud | Existing separation retained; secure V2 authenticated relay/session deployment missing |
| 11 testing | New suites pass; full suite fails 59; native/staging/OOS evidence unavailable |
| 12 acceptance | NOT MET; do not merge, deploy or install as production |

Next implementation work is to resolve the retained legacy integration regressions without deleting coverage, finish the authenticated read-only MT5 evidence adapter, and introduce a disabled-by-default durable DEMO adapter with final account/STOP/risk revalidation and broker reconciliation. Deriv product capability validation and costed broker export tests precede any trading enablement. Actual DEMO submits need an explicitly agreed owner-local acceptance run, not this environment or screenshots.

## 12. Branch, commits and URLs

Fixed branch: `arena/a3c9e72d-shelrickteck-analysis`; main untouched. Focused local commits so far:

- `0afd5db`: read-only Windows diagnostic (prior troubleshooting request).
- `0ee48d0`: initial audit/inventory/plan and baseline checks.
- `0dd8a91`: market/technical/closed-decision/DEMO planning core and tests.
- `14da7bb`: actual isolated runtime/API/dashboard integration and tests.
- Subsequent evidence/package receipt commit: inspect `git log -1`.

**No push, merge or deployment of this increment.** Draft PR #88 still refers to earlier remotely pushed work until explicitly updated. Provider-managed Workers Builds previously produced a PR preview independent of failed Node CI; a push is withheld to avoid implying or causing an approved staging publication before acceptance.

Configured staging URL (from workflow, **not newly verified**): `https://cloudflare-staging.frednjogu4.workers.dev`. No new staging release URL is available. The Arena **Sniper V2 research preview — trading disabled** on port 4192 runs this isolated increment with no configured provider, no armed session and a new scratch journal; it is not the owner PC, Cloudflare staging or production.

## Independent reproduction (development checkout, not owner installation)

```sh
npm run test:v2
node --import ./scripts/test-network-guard.mjs --test tests/platform/windows-rollback-check.test.mjs tests/platform/november30-rollback.test.mjs
npm run verify
python3 -m unittest discover -s tests -p 'test_*.py'
npm run test:worker
npx wrangler deploy --dry-run --config wrangler.jsonc
python3 scripts/refresh_local_update_packages.py --check
```

`npm run verify` is expected to remain nonzero until the indexed 59 regressions are repaired. Do not skip the failing default suite, remove locks, reset STOP, weaken Origin/browser security or mistake a build/dry-run for a completed deployment.
