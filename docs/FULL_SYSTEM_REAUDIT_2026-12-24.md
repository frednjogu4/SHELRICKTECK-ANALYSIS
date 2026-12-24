# Full system re-audit, 24 December 2026

Date: 24 December 2026. Base: `main` at `5362a42007151113bd5e41d3678961689dc9ae62` (build `bf027725c0d7d`, version 1.0.0). Work branch: `arena/832af18d-shelrickteck-analysis`.

Evidence words used in all seven reports: **source** = read in the current code; **runtime** = observed while running it here (tests, real Chromium, the server process, or the live staging address); **not verified** = nobody has shown it yet.

## 1. Baseline

| Fact | Value | Evidence |
|---|---|---|
| Commit and build | `5362a42`, build `bf027725c0d7d` | runtime (git, `build.json`) |
| Last good CI on `main` | run 51567908117 | GitHub Actions |
| Last failed deployment | run 51569686549, "Deploy Cloudflare staging" | GitHub Actions |
| Railway | deployment 8818377573 reported "success" | GitHub only; the page itself cannot be opened from here |
| Cloudflare staging | serves build `bf027725c0d7d`, `deploymentSha: null` | runtime, read 24 Dec about 11:38 UTC |
| Tests on the unchanged base | see `TEST_RESULTS_CURRENT_BASELINE.md` | runtime |

A finished build is not a deployment, and a finished deployment is not a verified application. Details: `DEPLOYMENT_VERIFICATION_REPORT.md`.

## 2. Findings and their state

No P0 finding (exposed secret, an order path open on the website, data loss) was found.

| ID | Pri | Confirmed defect | Root cause | State |
|---|---|---|---|---|
| R-01 | P1 | A Railway copy started without `HOST` listens on `127.0.0.1`, so nothing outside its container can reach it | `server/server.js` recognised Render only | **Fixed**, 3 process tests |
| R-02 | P1 | GitHub staging workflow stops before publishing | the `CLOUDFLARE_ACCOUNT_ID` variable is missing | **Blocked, owner**: see the deployment report |
| R-03 | P1 | Broker, saved and restored values were put into page markup unescaped in the position, history, pending-order and automation tables; the shared escape function also left `'` through | string-built tables without `escHtml` | **Fixed**, 2 tests |
| R-04 | P1 | Chart history accepted repeated or out-of-order candles, which corrupts every indicator read from it | lenient `normalizeCandles` in the browser and the Worker | **Fixed**, the series is refused whole; 1 test covering both |
| R-05 | P2 | RSI showed 100 in a completely flat market | division by a zero average loss | **Fixed** (50), checked against TA-Lib |
| R-06 | P2 | The menu did not follow the fifteen areas; no single place for history or for health | grown page by page | **Fixed**, 2 new pages, one navigation table |
| R-07 | P2 | The status line said "Build UNKNOWN" on every page of a stamped build | the build ID was never passed in | **Fixed** |
| R-08 | P2 | Ten static capability cards stood above the market facts, asking the server every 10 s on every page | panel mounted in the Command Centre | **Fixed**: moved to System Health, asks only while that page is open |
| R-15 | P2 | On a phone, the Signal Analyzer review card grew past the screen edge after its log filled: the risk field and the "Review Ticket" button were cut off | the wide log table stretched the card | **Fixed**, found by pressing every control in a browser |
| R-09 | P2 | On a hosted Node copy (Railway, Render) the page's API reads answer 401 | the local-token boundary has no public read list | **Open, owner decision**: see the security report |
| R-10 | P2 | On a hosted Node copy all visitors share one request budget | limits count the socket address, which is the load balancer | **Open**, only matters once R-09 is decided |
| R-11 | P3 | `script-src 'unsafe-inline'`; the server's stricter policy is report-only | single-file build with inline scripts | **Open**, plan in the security report |
| R-12 | P3 | Server candle cache has no size limit | no eviction | **Open**: callers are authenticated and the catalogue is finite |
| R-13 | P3 | 19 of 77 API routes have no caller in the page; some modules are not reached from any entry point | older generations kept | **Kept**: not proven safe to remove, listed in `COMPONENT_OWNERSHIP_MAP.md` |
| R-14 | P3 | Cloud records of positions can be edited by their own user | old SQL policy (DB-01 in the December register) | **Open**: needs a separate, reviewed migration |

**Reputation:** already absent. A test now fails if a Reputation page, section or style returns.

**Execution:** unchanged by owner decision (24 Dec). The website is read-only; nothing about the PC app's orders was edited.

## 3. Blockers

1. `CLOUDFLARE_ACCOUNT_ID` (owner).
2. The Railway production page cannot be opened from this environment.
3. Windows, a real MT5 terminal and a real broker account are not available here.

## 4. Older reports

Older audit files are kept as written. Where they differ from this one, this one describes the current source.

| Earlier statement | Now |
|---|---|
| `REAUDIT_ARCHITECTURE_SECURITY_REGISTER.md` SEC-06: two unescaped error messages repaired | Correct, but four more tables had the same fault (R-03) |
| same, DEPLOY-01: Cloudflare mapping unknown | Known now: Cloudflare's own build publishes `main`; the GitHub workflow is the one that is blocked |
| same, DB-01: cloud records are user-editable | Still open (R-14) |
| `RENDER_PORT_TIMEOUT_REPORT.md`: public listener repaired | Correct for Render; Railway needed the same (R-01) |
| `server/app.js` comment "behind the Railway LB: req.ip = real client" | Not correct with `trust proxy` off (R-10) |

The remaining older reports were not re-verified line by line.
