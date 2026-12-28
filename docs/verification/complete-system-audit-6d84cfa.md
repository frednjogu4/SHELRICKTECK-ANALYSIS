# SHELRICKTECK-ANALYSIS — complete system audit and controlled remediation

## Decision and boundary

- **Branch:** `arena/0a741368-shelrickteck-analysis`; branch status supplied by Arena: `pr_open`.
- **Branch point:** `56535d25e372ca7aa19a4dd4a5d0ad441288de5a`. **Audited baseline:** `6d84cfa298983677dff0d6d8cb5d36cd5a97dd98` (merged PR #195, supplemental EMA 20/50).
- **Result:** controlled source and regression fixes are present; the isolated checkout is rollback-green and builds. The dirty root checkout is **not** rollback-green because of preserved, pre-existing HELIX edits. This is not approval to deploy, replace an owner installation, or enable broker execution.
- **No audit commit, push, new PR, owner installation replacement, private-store restoration, broker mutation, or staging/production deployment was performed.** Existing root generated UI and ZIPs were preserved. The isolated copy was used for builds and package refreshes.
- **Release invariant:** `ANALYSIS_ONLY`; `executionAvailable`, `automaticEntries`, `automaticClosures` and `realExecution` remain false in the generic release policy. The separate owner-authorized PC-local manual configuration is retained; it is not a hosted capability. No signal, confidence, gate, entry, SL/TP, or broker permission logic was changed by this audit.

## Findings and controlled fixes

| ID | Finding / impact | Disposition and evidence |
|---|---|---|
| A01 — hosted/public boundary | The same Express app serves PC and hosted copies. A credential-free hosted request could reach a private local route; the public list and hosted mutation list also disagreed about local-session. | `server/lib/hostedguard.js` now explicitly enumerates credential-free public reads and analysis POSTs; `/api/local-session` is not an analysis POST. `server/lib/localsecurity.js` refuses hosted local sessions, protects private routes, and rejects cross-origin requests. Broker routes remain denied. `server/tests/hosted-public-api.test.mjs`, `server/tests/local-security.test.mjs`, `tests/platform/platform-repair.test.mjs`. |
| A02 — hosted technical-only/AI | Hosted `/api/news/expectations` was reachable even with configured or client AI keys; hosted status could report a nonzero AI budget, and headline copy advertised unavailable AI settings. | The handler returns `403 hosted_technical_only` before reading keys/storage/AI; hosted health and analysis report cap `0`, no engines, and no execution; the keyless headline note is honest. The UI now avoids the hosted Node news request, strips device AI headers from public hosts, and clearly explains that the feed is keyless and AI briefs are PC-local. The Worker’s pre-existing keyless diagnostic request remains covered; its failure is explained without advertising Settings. `server/app.js`, `src/main.js`, `tests/platform/app-shell.test.mjs`, `server/tests/hosted-public-api.test.mjs`. |
| A03 — rollback ledger drift | The baseline manifest had stale leading and later deltas: source, retained safety, and Worker/strategy paths did not all reverse to their declared historical pins. | `docs/verification/rollback-november30/source-manifest.json` declares 71 reversible snippets across 11 paths, preserves historical pins, and records the audit amendments separately. Inverse application to the baseline was verified; the isolated rollback test passes 3/3. The dirty root remains 2/3 because an unrelated pre-existing main-shell edit changed a declared patch context. |
| A04 — package/updater parity | The package refresh enumerated neither strategy modules nor their type declarations reliably; the Python, Node and Windows updater file lists could disagree. | `scripts/refresh_local_update_packages.py`, `scripts/local-updater.mjs`, `UPDATE_LOCAL_APP.bat` and `bridge/UPDATE_LOCAL_APP.ps1` now agree on `tsconfig.json` and `server/lib/{mastrategy,trendcore}.{js,d.ts}`. The standalone PowerShell payload matches the embedded BAT payload. Python package tests strengthen private-file exclusions, parity and Windows ZIP headers. Both isolated archives are in sync; root ZIPs remain byte-identical to their pre-audit backups. |
| A05 — bounded rate-limiter state | At 5,001 IPs the limiter cleared all active clients; a client could get a fresh allowance just because unrelated keys filled the map. | `server/lib/limits.js` prunes expired IPs, keeps at most 5,000 distinct keys, and refuses overflow without clearing active clients. Injectable time supports deterministic expiry tests. `server/tests/limits-dedupe.test.mjs`. |
| A06 — bounded candle feed | The server candle cache and pending queue were unbounded; a slow provider or many distinct requests could retain excessive state. | `server/lib/derivfeed.js` now caps cache at 160 entries (LRU) and pending requests at 64; deduplication and provider TTLs are unchanged. Overflow fails explicitly as `DERIV_QUEUE_FULL`. `server/tests/candelfeed.test.mjs`. |
| A07 — standalone candle validation | The standalone/file fallback accepted malformed OHLC, negative prices, null closes, and duplicate/unordered timestamps where the server already had a strict validator. | `src/marketdata.js` uses the shared `validatePublicCandles` boundary. Corrupt/empty series fail closed; valid data stays unchanged. `server/tests/derivpublicclient.test.mjs`. |
| A08 — PC pause test harness | The real-Express/no-bridge harness queued `/local-config`, so the PC pause test could intermittently miss its scan and fail with an empty `pcAsked` list. | `tests/platform/hosted-markets.test.mjs` immediately returns 404 for `/local-config` when real Express is used without a bridge. The standalone pause regression passes. The production PC bridge behavior was not changed. |

## Canonical ownership and duplicate decisions

| Area | Canonical owner / boundary | Decision |
|---|---|---|
| Dashboard/navigation | `index.html`, `src/main.js`, `src/platformworkspace.js`, `src/navmodel.js`; React Command Centre under `src/command/` | Keep the integration shell and modular owners; do not remove legacy modules merely because they are unreferenced. HELIX is pre-existing, untracked work and was not overwritten. |
| Market data | Browser `src/marketdata.js` / `src/derivhistory.js`; Node `server/lib/derivfeed.js`; shared `server/lib/candlevalidation.js`; Worker read-only handlers | Keep the runtime adapters; share strict validation. Public Deriv candles and ticks are not Exness executable prices. Yahoo daily index context is not intraday evidence. |
| Signals/strategy | `server/lib/analyzer.js`, `server/lib/mastrategy.js`, `src/marketstate.js`, `server/lib/indices.js`, `server/lib/snipersignalstrategy.js` | EMA 20/50 is supplemental: M5 primary; exact `maStrategies` retains `m1`, `m5`, `h1`, `m15`; index D1 remains separate. MEGA PRO `server/lib/trendcore.js` is distinct (its own 21/50 default); do not conflate it with the fixed supplemental 20/50 strategy. |
| Hosted runtime/API | `server/app.js`, `server/lib/hostedguard.js`, `server/lib/localsecurity.js`, `server/lib/platformcontract.js`; `cloudflare/worker.js` and `cloudflare/platform.js` | Node hosted and Worker are separate runtime adapters with shared pure contracts. Hosted is technical-only; private/broker routes stay unavailable. Local token/session behavior is not enterprise RBAC. |
| Broker and manual controls | `bridge/mt5_bridge.py`, bridge/manual and release policy files; `src/localmanual.js` | PC-only owner-authorized controls are retained unchanged. Generic `ANALYSIS_ONLY` and hosted denials remain. No broker credentials or order action were used. |
| Persistence | `server/lib/store.js`, `server/lib/snipersignalstore.js`, `bridge` journal modules, `server/hybrid` and `supabase` migrations | Keep existing stores and migration boundaries. Cloud RLS/ownership is not broker accounting authority; no owner DB was opened, migrated or restored. |
| Build and updates | `scripts/build-all.mjs`, `scripts/postbuild.mjs`, `scripts/local-updater.mjs`, `scripts/refresh_local_update_packages.py`, Windows BAT/PowerShell payloads | Keep the three updater entrypoints; synchronize the same package roots. ZIP parity is not native Windows installation acceptance. |
| Test and audit ownership | Node test groups under `server/tests`, `tests/platform`, `tests/v2`; Python bridge tests under `tests`; `scripts/audit-ui-browser.mjs` | Keep unit, HTTP, actual-page and offline-browser evidence separate. Tests with stubs do not certify live providers or broker behavior. |

## Verification and impact

| Check | Result / boundary |
|---|---|
| Isolated Node 24.24.0 full run, including the final UI guard | `3,374` tests: `3,367` passed, `0` failed, `7` skipped; smoke `387` passed. An earlier pre-UI-guard run was `3,369` tests, `3,362` passed, `0` failed, `7` skipped. |
| Node 22.22.3 full historical run | `3,341` tests: `3,330` passed, `4` failed, `7` skipped. The four failures were shell symlink dependency boundary, PC pause harness, updater source parity and Python ZIP parity; each has a focused fix and passing verification. This historical run is not represented as a clean post-fix Node 22 full run. |
| Focused isolated rollback/hosted/limits/scan/candle/updater/standalone | `49/49` passed (before the final main-shell guard); isolated rollback + hosted + local security + platform after the final guard: `32/32`. |
| Focused root hosted/API and root hosted/security/platform | `29/29` each at the hosted-news stage; latest hosted guard/session assertion is covered by the isolated `32/32` run. |
| UI news guard | Root `app-shell` targeted: `3/3`; the full `app-shell` run reported `50/50` (its log completed just after the shell tool window). The final isolated full suite includes it and passes. |
| Python 3.11.2 and 3.13.7 | Each: `545` tests, `2` skipped, `0` failures. The package-focused rerun after the final build is `8/8`. Python 3.13 was built locally; SSL/SQLite/zlib/bz2/lzma/hashlib/unittest import, but `_ctypes` is unavailable. Native Windows/MT5 acceptance is not inferred. |
| Typecheck / Worker / npm audit | Typecheck passed; Worker runtime `15/15`; `npm audit --audit-level=high`: `0` vulnerabilities (lockfile result, not a penetration test). |
| Builds / package parity | Isolated `npm run build:all`: MAIN and V2 PASS; MAIN revision `b67c7674e31ab`, V2 `v2-0aeea9d49d364e41`. Shell build `s2690f6e36bab8a0b`, 228 audited inputs. Both isolated ZIPs have `816` non-directory entries and pass `--check`. |
| Wrangler | `wrangler deploy --dry-run --config wrangler.jsonc` passed: 12 assets, 322.03 KiB / 88.99 KiB gzip. No deployment was performed. |
| Real Chromium | 26 views × desktop/mobile × synthetic fixture/offline = `104` states. No overflow, duplicate IDs, unnamed buttons, clipping, bad text, JS errors, or inactive navigation; worst stall `181 ms`. Eight offline states flag static wording only: “LIVE EXECUTION DISABLED,” “LIVE QUOTE · SELECTED ONLY,” “SNIPER DESK · LIVE TERMINAL” / “A · LIVE MARKET OVERVIEW,” and the explanatory “LIVE ≤ 15 s, DELAYED ≤ 2 min.” No fabricated market data was observed. The final targeted News run passed `4/4` states, worst stall `17 ms`. |
| Root dirty rollback | Standalone `2/3`: `src/main.js: missing declared patch`. The five pre-existing HELIX main-shell hunks are preserved exactly; root generated HTML/PWA diffs are unchanged; the two root ZIPs are byte-identical to their pre-audit backups. The isolated clean checkout plus audit edits passes rollback `3/3`. |

### Preservation and non-actions

- The audit recorded SHA-256 hashes for `1,595` tracked source files and `16` private runtime artifacts before edits. At the latest read-only recheck, `12/16` private hashes matched; four changed (three signal SQLite artifacts and updater state) while a pre-existing root `node server/server.js` process was still running. No private contents were inspected or revealed; no private file was deliberately edited, restored, or replaced. The four drifted files must not be treated as immutable or restored from hashes.
- The root working tree was already dirty: `src/helix/`, `tests/platform/helix-dashboard.test.mjs`, `index.html`, `bridge/app.html`, `bridge/pwa/*`, `dist/*`, and both root ZIPs. The root generated diffs and ZIP hashes remain unchanged. The pre-existing `src/main.js` hunks were compared to the backup and all five are preserved; only separate audit hunks were added.
- The initial dirty rollback manifest was backed up before HEAD was restored and reversible audit/EMA amendments were added. It was not silently merged. Backups and browser evidence are under ignored `.arena/audit-6d84cfa/`; no large artifact was added to Git.
- No owner installation replacement, broker action, private-store migration/restore, cloud database operation, or staging/production deployment was authorized or performed. No live provider, real broker account, native Windows installation or cloud deployment was tested.

### Residual release blockers / follow-up

1. **Root dirty rollback:** preserve HELIX; do not overwrite it to obtain a green rollback. Reconcile its declared rollback context explicitly in a separate authorized change if root rollback must be green.
2. **Native Windows and live integration:** the updater was tested in temporary copies and ZIP parity was verified; native Windows installation, MT5 terminal/account verification, live providers, and matching-SHA staging are unverified. No deployment is approved by a dry-run.
3. **Cloud persistence and identity:** PostgreSQL RLS, restore/backup acceptance, enterprise RBAC and tamper-evident accounting remain separate design/acceptance work. Existing cloud records are not broker truth; no migration was run.
4. **Static offline wording:** the browser audit exits nonzero for the eight wording hits above. They are static labels or explanatory legend, not fabricated prices; changing branding/legend is an explicit UX decision, not hidden as a test waiver.
5. **CI evidence:** GitHub CI run `51959742988` was reported failed for all four jobs; the downloaded GitHub log was truncated/EOF, so its exact remote cause is not asserted. Local Node/Python/Worker evidence is recorded separately and does not override CI.

## Reproduction and evidence

Run from an isolated checkout; do not use the owner installation as a test target:

```sh
npm run typecheck
npm run build:all
npm test
npm run test:worker
npm exec -- wrangler deploy --dry-run --config wrangler.jsonc
python3 -m unittest discover -s tests -p 'test_*.py'
python3 scripts/refresh_local_update_packages.py --check
node --import ./scripts/test-network-guard.mjs --test tests/platform/november30-rollback.test.mjs server/tests/hosted-public-api.test.mjs server/tests/local-security.test.mjs tests/platform/platform-repair.test.mjs
```

- Reversible ledger: `docs/verification/rollback-november30/source-manifest.json`.
- Browser evidence: `.arena/audit-6d84cfa/browser/report.json` (104 states); `.arena/audit-6d84cfa/browser-news-final/report.json` (four final News states). Screenshots are adjacent to each report.
- Pre-existing preservation evidence and isolated ZIPs: `.arena/audit-6d84cfa/` (ignored; no private contents included in this report).
- Prior ownership/security context: `docs/COMPONENT_OWNERSHIP_MAP.md`, `docs/REAUDIT_ARCHITECTURE_SECURITY_REGISTER.md`, `docs/ROLLBACK_NOVEMBER_30.md` and `SUPPORTED_ARCHITECTURE.md`.
