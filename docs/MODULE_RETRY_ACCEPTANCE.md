# Retry repair: Sniper Entry and Broker Hub

## Delivery and scope

This is a second, independently reproduced repair on existing PR **#78**, not a recommendation-only review. Runtime commit: **`ad5fcece9ce25c1535408610258854fb9c0d570a`**. Generated frontend/package delivery is a separate follow-up commit so the build can identify its committed runtime source.

**Safety remains unchanged:** automatic Sniper entries, session arming and automatic position management are OFF. No real credentials, broker connection, account switch, trade, close, cancel, queue, retry, permission change, risk-threshold change, security bypass, main merge or manual deployment was performed. Tests use mocked brokers/providers. Python test logs mentioning fills are mocked test fixtures, not real trades.

## Independent recheck of the previous delivery

- Started at PR head `0cc2b4d7c3a659a6bbb4513e1209fcf62fa439bd`. PR remained OPEN on `arena/a3c9e72d-shelrickteck-analysis`.
- Git contained no conflict markers/unmerged entries; previous runtime and artifact commits were present. Previous head's Node 22, Node 24, Python 3.11, Python 3.13 and Workers branch-preview checks were all SUCCESS. Passing CI did not establish correct button behavior or Windows connectivity.
- Read the actual app entry, module HTML, listeners/selectors, bridge protocol, evidence projection, shared broker state and existing real-app tests. Booted the bundled real app in jsdom and Chromium with mock WebSocket responses and blocked external provider requests.
- `docs/verification/module-retry/reproduction-before.txt` and `before-browser.json` record new failures in that head. `before-*.png` are captures from the prior runtime, not fabricated UI illustrations.
- The first stale-view attempt raced the initial read-only scan and did not reproduce it. Waiting for that scan to settle before inserting a fresh mock setup reproduced it in both jsdom and Chromium. The recorded successful reproduction and regression tests include that settling step. No claim is based on the unsuccessful attempt.
- The owner's `http://127.0.0.1:8788/app` and local Windows logs remain inaccessible from this sandbox. No owner-PC failure cause is asserted.

## Confirmed root causes and fixes

| Actual defect / evidence | Root cause | Implemented repair |
| --- | --- | --- |
| Successful mocked MT5 card click: authenticated status but **Connect bridge** button | Connection handler's `finally` restored its old text after `connUI()` painted the authenticated state; prior tests used a connect helper that bypassed the real button | `src/main.js`: final label comes from authoritative `connUI()`. Regression clicks actual MT5 and Deriv card buttons through connection and disconnect. |
| Fresh setup initially shows levels; after clock advances 301 seconds, old levels and alert table remain with monitoring stopped | Validity was checked only when rendering; the idle UI timer did not revalidate displayed setup detail/alerts | `src/main.js`: the existing two-second UI timer revalidates selected detail and alert tables without starting scans or trading. Expired levels become **WAIT**, no current levels. The protected 300-second limit is unchanged. |
| Disconnect clears selected detail but leaves the previous setup table visible | `clearMt5AuthView()` purged MT5 scans and repainted detail/list, not the two alert targets | `src/main.js`: repaint alert targets immediately; purge MT5-labelled records whether their source field is `source` or `data_source`. Fresh-before-disconnect regression verifies table removal. |
| Connection doctor marked an unrelated protocol response as a working socket / accepted token | Probe accepted every matched-ID reply except `type:error` | `src/bridge.js`: require `pong`, `auth_ok` or `logged` for the corresponding probe. Wrong ping and wrong auth response tests now fail closed. HTTP status alone is not MT5 auth; unexpected HTTP payload is not dumped into diagnostics. |
| Snapshot/permission failures lacked the connector's specific reason | Catch blocks discarded the error | `src/main.js`, `src/moduleevidence.js`, `index.html`: show bounded, redacted message text in persistent read-only status areas; never dump the payload. Clear on successful refresh/new connection/disconnect, retain epoch protection against late old-account failure. |
| Deriv PAT session card showed UNKNOWN account although PAT schema supplied identity | Projection read `loginid` only, but PAT schema uses `account_id` / `accountId` | `src/moduleevidence.js`: accept the established PAT identity fields, apply masking. Actual mocked PAT-card click verifies `••••5678`, never raw account ID in its connection status. |

Doctor wording also no longer declares VPN/antivirus interception, a stopped bridge window or HTTPS blocking proven from a browser transport failure. Connection-only testing still passes **null broker credentials** to the doctor. Authentication, health, identity and permissions remain separate.

## Files and reproducible evidence

Runtime files: `src/main.js`, `src/bridge.js`, `src/moduleevidence.js`, `index.html`.

Regression files: `tests/platform/modules-repair.test.mjs`, `tests/platform/mt5-connection-errors.test.mjs`, `tests/smoke.mjs`. The old smoke literal requiring an asserted interceptor cause was corrected to require independently reported HTTP evidence without that unsupported attribution.

Browser tooling: `scripts/audit-module-retry.mjs` runs the actual source bundle with a clearly test-only state fixture/mock socket. `scripts/audit-dashboard.mjs` runs the canonical built distribution at four widths and now accepts `AUDIT_EVIDENCE_DIR` to preserve the prior repair's evidence.

- `docs/verification/module-retry/before-browser.json` versus `after-browser.json`: Connect bridge → Disconnect; expired levels true → false; leftover disconnect table true → false; browser exceptions **[]**.
- `after-broker-status.png`, `after-broker.png`: independent status evidence and corrected card button, using mock credentials only.
- `before-sniper.png`, `after-sniper.png`: previously rendered stale setup versus explicit WAIT/no levels.
- `responsive-broker.png`, `responsive-sniper.png` and `responsive*.json`: built-dist module navigation/readiness and width checks.
- Node actual-app tests additionally verify a fresh visible table is cleared on disconnect, specific read-only errors clear after recovery, no trading frames, and no mocked secret stored in localStorage.

The source audit script's `--before` option labels a capture of whatever source checkout is supplied; historical before captures committed here were made before the runtime changes. Run an old source revision to regenerate a true historical before capture. Do not relabel a current-source capture as the old runtime.

## Verification results

Final verification completed against the rebuilt canonical assets and refreshed ZIPs:

| Check | Result |
| --- | --- |
| `npm test` (full smoke + Node regression) | **402 smoke PASS; 1125 Node PASS / 1 SKIP / 0 FAIL of 1126** |
| Focused actual-app / connection-doctor regression | **20 PASS**, including actual local Deriv PAT card, no real credentials |
| `npm run test:worker` | **14 PASS**, real workerd, mocked providers |
| Final `python3 -m unittest discover -s tests -p 'test_*.py'` after repackaging | **142 PASS** |
| `AURUM_STAMP_HEAD=1 npm run build` | PASS; 61 modules, single-file frontend, canonical postbuild |
| Source-bundle Chromium reproduction after fix | PASS; corrected label, expiry, cleared table, exceptions **[]** |
| Built-dist Chromium audit | PASS at **1440 / 768 / 390 / 320 px**, no tested horizontal overflow, exceptions **[]**, automation controls disabled |
| `npx wrangler deploy --dry-run --config wrangler.jsonc` | PASS; **dry-run only**, no upload/deploy |
| Postbuild metadata / build info / PC package regression | **16 PASS** |
| `node scripts/pc-page.mjs --check` | PASS, **9** canonical local-page files equal dist |
| `node scripts/verify-dist.mjs` | PASS, **11** files |
| `python3 scripts/refresh_local_update_packages.py --check` | Both ZIPs in sync; private runtime paths excluded by existing packager/tests |
| Manifest, frontend marker and inlined retry JavaScript check | MATCH across dist, `bridge/app.html` and local manifest |
| `git diff --check` | PASS |

Honest initial failures: before package refresh, Python had one ZIP-parity failure; the first full Node run had that same nested Python parity failure (1124 PASS / 1 FAIL / 1 SKIP of 1126). There were no other failures in that run. A smoke assertion previously demanded an unsupported interceptor claim; it was updated as described above. Packages were rebuilt before the final full rerun. No production guard was loosened to make those tests pass.

## Build / package / stable staging parity

**New local build:** `b289f27d97f06`, source **`ad5fcece9ce2`** in both `dist/build.json` and `bridge/pwa/build.json`. The single-file frontend's content ID, inlined retry code, `bridge/app.html`, copied PWA assets and both ZIPs were checked. Source provenance intentionally points at the runtime commit, not the later artifact/report commit.

| Artifact | SHA-256 |
| --- | --- |
| `FREDRICK_AURUM_LOCAL_UPDATE.zip` | `fe2a94549c386ddd70803d02d69c1a9ee83e8d15a2157a3c6f74844d38c4d29f` |
| `FREDRICK_AURUM_DEMO_UPDATE.zip` | `342ca60e3c9c50ee9bcf084a2c9844a35e2eaed2810ec202d80512cbd6782c0b` |

**Stable staging was re-fetched separately:** <https://cloudflare-staging.frednjogu4.workers.dev/build.json> still reports **`b13714746d9fd` / `a5ece9d56d8f`**. It is **not this repaired build**. A successful PR branch preview is not evidence that the stable staging host changed. This work did not merge or manually deploy to staging or production. Stable hosted navigation on this new build is therefore **NOT VERIFIED**.

Use the full ZIP pinned to the final artifact delivery commit in the PR, not a main-only updater. `START_HERE_LOCAL_PACKAGE.txt` and `LOCAL_UPDATE_NOTES.txt` now identify the retry build and retain execution-disabled guidance.

## Outstanding owner-PC acceptance — NOT TESTED

1. Preserve local token/path/configuration/account data; extract the entire matching package, not ZIP preview. Stop competing old processes after inspecting any open positions.
2. Start **`bridge\START_MT5_AUTH_TEST.bat`** on the Windows trading PC. Keep the startup window open; do not change Algo Trading, external API, account or security permissions to clear a warning.
3. Type `http://127.0.0.1:8788/build.json` directly into a new tab, then `/app`; compare **b289f27d97f06 / ad5fcece9ce2**. Direct navigation and origin handling on this PC are unverified; security gates were not weakened.
4. Use **Test connection only** first. If it fails, retain only the first redacted diagnostic/startup failure. A browser timeout cannot identify the Windows cause.
5. Authenticate only if explicitly chosen by the owner, compare masked account/server identity locally, then use read-only account and permission refresh. Real MT5 startup, broker login, identity binding, terminal/account permissions and quote freshness are **NOT TESTED**, not PASS.
6. Navigate Broker Hub and Sniper monitoring; verify refresh, filters, selected detail, expiry and disconnect. Automatic entries/position management must stay OFF regardless of terminal flags. Missing trusted news/margin/risk evidence is not trading authorization.
