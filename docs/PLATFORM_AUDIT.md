# Platform audit, repairs and acceptance report

## Executive decision: BLOCKED for operational/production acceptance

The critical local security and missing-evidence defects identified below are repaired and regression-tested. **This is not a certification that the whole platform, a broker login, a strategy edge, or live execution is operational.** Automated entries and automatic profit closures are repair-locked OFF. No real credentials, broker orders, production merge, workflow dispatch or live deployment were used for this audit.

Work remains on the existing dedicated feature branch `arena/a3c9e72d-shelrickteck-analysis` and draft [PR #76](https://github.com/frednjogu4/SHELRICKTECK-ANALYSIS/pull/76). The session branch was retained rather than creating a competing branch. Recovery point: local tag `recovery-platform-audit-20261130T182505Z`, pointing to pre-audit `bcdd58d`. Pre-existing untracked `docs/screenshots/verification/` was not modified or committed. No store, broker configuration, position, history or user screenshot was deleted. The deliberate exception to persistence is obsolete plaintext AI-key storage, removed as requested; it is not copied into another persistent store.

### Repository evidence and non-duplication

- Fetched `origin/main`; observed head `ae099b2`, merging PR #75. It did **not** contain the two PR76 implementation commits at the start of this audit.
- Reviewed PR76: `c89ae2e` already hardened MT5 authentication/no-orders diagnostics; `bcdd58d` already introduced protected entries and the confirmed-fill journal. Those repairs were preserved, not reimplemented.
- New code/security repair commit: **`42e379521c83afaec1bef49a4f09916f94c0be60`**. A documentation/package follow-up accompanies this report.
- Reviewed CI matrix, staging workflow, dependency lock/install, Express app/server, Deriv adapters, Worker boundary, browser state/key/bridge/supervisor paths, Python HTTP/WebSocket bridge, Windows launchers, canonical build and ZIP refresh rules. Market-data conclusions combine source review and mocked tests, not live provider certification or a claim of line-by-line formal verification.

## Phase status

| Phase | Status | Evidence / remaining condition |
|---|---|---|
| 1. Repository/PR/workflow audit | PASS | Main/PR76 comparison, recovery point, source and package inventory; no main merge |
| 2. Critical local security | PASS for tested boundaries | Loopback defaults, exact CORS origins, authenticated API/WS relay, fixed operator identity, bounded HTTP request budgets, sanitized logs; owner LAN deployment NOT TESTED |
| 3. MT5 authentication | PASS mocked; Windows NOT TESTED | PR76 exact-value/identity and no-orders safeguards preserved; no access to owner's Windows terminal/broker evidence |
| 4. Risk engine | PASS repaired tri-state checks; end-to-end acceptance BLOCKED | Shared protected numeric policy, no missing P/L/positions-as-zero in generic gate; Supervisor now withholds approval on missing evidence. Trusted cross-component broker/news authorization remains incomplete; see blockers |
| 5. Execution capabilities | PASS repair interlocks; execution NOT TESTED | Sniper/automatic profit close OFF, backend target-close block, old Sniper-intent rejection, safe launcher defaults; manual exit/cancel interfaces retained |
| 6. Market data and quantitative validation | PASS mocked contracts; real-data validation NOT TESTED | Closed-candle/source/freshness and daily-index-context regressions pass; no real historical dataset, trade sample or live provider tests |
| 7. AI security | PASS tested storage/auth/budget controls | Server env preferred, tab-memory optional keys, conservative pre-charge, retries/output limits, safe error handling; real provider health/billing NOT TESTED |
| 8. Dashboard | PASS offline Chromium scope | Four requested widths, one Command Centre, 21 nav entries, repair toggles disabled, no runtime exceptions or document-width overflow |
| 9. Artifact parity | PASS build/ZIP/local mocked HTTP; owner local and live staging BLOCKED | Canonical artifacts synchronized; no claim this sandbox's loopback is the owner's Windows PC |
| 10. QA | PASS | Full local verify and GitHub Node22/24 + Python3.11/3.13 matrix, detailed below |
| 11. Delivery | PASS branch/recovery/draft PR/report | No merge/deploy; outstanding acceptance explicitly listed |

## Confirmed defects, causes and repairs

| ID | Confirmed defect / cause | Repair and verification |
|---|---|---|
| S01 | Express defaulted to wildcard CORS; a browser's location was treated as sufficient protection | Exact trusted scheme/host/port origins. Opaque/file/foreign origins and their preflights fail without a CORS grant. No wildcard fallback |
| S02 | Sensitive Express routes lacked a local authentication boundary | Middleware protects `/api/*` except public health and the tightly constrained session bootstrap; explicit installation-token or same-origin HttpOnly session required. Added the same checks before Deriv relay WebSocket upgrade |
| S03 | `x-aurum-user` selected server-side identity, allowing caller-controlled ledger/history partitions | Ignore it for authorization. Identity is the authenticated **single local operator**. Historical rows are preserved; old label-partitioned history is not reassigned through untrusted headers |
| S04 | Proxy trust allowed forwarded-IP assumptions; local servers defaulted to all interfaces | Express ignores forwarded IPs; local rate budgets use socket peers. Express, website, Vite and Python bridge default to loopback. Python LAN bind additionally needs explicit opt-in and a token |
| S05 | Python allowed broad private-network/file origins, wildcard HTTP CORS, empty-token API compatibility and loopback API bypass | Exact origin allowlist; origin/Host checks before threaded HTTP side effects; required API token even on loopback. Sensitive HTTP bridge commands require token on every call, not merely a known session ID. API redirects/non-loopback upstreams refused. Browser bootstrap remains same-origin loopback-only |
| S06 | Deriv logs/diagnostics retained secret prefixes; some provider errors could be reflected | Fully redact token/PAT/authorization/cookie/key fields, including nested objects. Deriv logging uses the common sanitizer. Raw provider errors and Python proxy query/path logging removed. Known error codes still give safe actionable messages |
| R01 | `Number(value ?? 0)` made missing open counts/P&L look safe; NaN P&L could pass | Strict typed finite evidence; unknown counts, P/L, account/margin/quote/protection/news block approval. Booleans/empty strings are not financial evidence. CFD RR alone cannot replace SL/TP |
| R02 | Pipeline inferred market-open from candle freshness; Supervisor marked missing margin/timestamps/news as passed | Removed that inference and optimistic defaults. Supervisor returns WAIT with UNKNOWN mandatory evidence, never fabricates a fresh quote timestamp. Disconnected top-bar counts use dashes; missing sync time is UNKNOWN |
| R03 | Protected numbers were duplicated across language boundaries | `bridge/entry_policy.json` is the shared protected policy for Python execution quality, Node risk checks and browser Supervisor defaults. Existing 0.25% / 1% / 1.5 / 20% / 80% protected limits were retained, not raised |
| E01 | Saved UI settings could re-enable automation during repairs; older clients could request guarded automatic closes | Hard frontend repair interlock and disabled controls; saved arming cleared on load. Python automatic net-target closes and known Sniper intent IDs are blocked. Existing SL/TP are not modified; deliberate manual exits/cancels remain guarded |
| E02 | Windows API runner defaulted unset mode/execution flags to REAL and enabled | Defaults are DEMO, Deriv trading OFF and browser execution OFF. Packaged launchers pass the shared local API token before starting Node |
| A01 | Long-lived AI keys persisted as plaintext browser localStorage | Remove legacy copies and use tab memory only. Prefer server environment keys. Worker still receives no AI keys from the hosted app |
| A02 | Paid news calls lacked a common reservation boundary; concurrent calls could spend the same remaining budget; one brief route used wrong Claude config fields | Shared synchronous, durable $0.50 per-call pre-charge before paid work; unknown/failed billing retains reserve. Known usage replaces it with a conservative estimate. Input/output bounds and no automatic Anthropic retries. Fix server-env Claude selection. Tests prove concurrent admission fails closed |
| D01 | Corrupt/unreadable store handling silently started empty, risking later overwrite | Abort loading with a generic recovery instruction, leaving original bytes unchanged. Tests cover malformed JSON and invalid shapes |
| P01 | ZIP tree scans could include installation secrets/user runtime files when refreshed on an owner's machine | Exclude bridge token/path/runtime files, environment files, logs, account data directories, databases, backups and caches. Existing unsafe members are rejected/removed by refresh. ZIP security/parity tests added |

### Local authentication design and compatibility

This is a **single-operator local API**, not a new multi-user internet authentication service. Do not deploy the Express service publicly and treat a local shared secret as Supabase/JWT authorization.

- On the packaged `http://127.0.0.1:8788/app`, the existing `/local-config` bootstrap only discloses the installation token to a same-origin loopback page. The browser supplies it to the bridge proxy, and the proxy supplies it to the local Node API. Both processes must restart together after updating.
- Direct Node/Vite loopback pages use `POST /api/local-session`: loopback socket, loopback Host, same-origin Fetch Metadata and matching Origin are required. The token stays in an HttpOnly, SameSite=Strict cookie; it is not put in a URL or browser localStorage.
- Cross-origin allowlisting does **not** authenticate a caller. An allowed origin still needs its token. `null`, `file://`, wildcard and arbitrary private-network origins do not qualify.
- The Deriv server relay requires trusted origin + authentication before upgrading. Python trading sockets retain their token/login-first connection gates. HTTP bridge transport retains no MT5 password after login; its separate installation token is cleared on disconnect/failure.
- Default local exposure is loopback. Owner-approved LAN use needs explicit configuration; it was not exercised here. Never port-forward these services. Do not send local tokens to remote API upstreams; old bridge-only Railway-fallback installations need the complete current package.
- Public health is intentionally available without authentication. It contains configuration/status, not a token or proof of successful provider authentication.

### AI budget limitations

The budget boundary is an application-side conservative admission/accounting control, **not an invoice guarantee**. It pre-charges the local ledger before sending; provider timeouts/unknown usage remain charged conservatively. Fixed output bounds and prompt-size limits constrain expected cost, but model price changes, nonstandard configured models and provider fees still require provider-side quotas. The file ledger assumes one local API process; it is not a distributed billing database. A configured engine is not a live health check. No paid provider call was made during QA. AI output never grants execution authorization or overrides Risk.

## MT5 authentication results

**PASS (mocked/source review):** retain account number as a string in browser transport and only convert at the MT5 binding boundary; preserve password characters exactly; require explicit REAL/DEMO and exact server; validate returned login/server/company/mode/terminal/connectivity; bounded response/connector timeouts; do not replay rejected/uncertain credentials via another transport; private bridge destinations and redirect refusal; no password persistence; owner-local no-orders verifier.

**NOT TESTED:** actual Windows connector attachment, exact owner terminal installation, Exness account authentication and broker-side permissions. The historical `-6` cause is **not established** and is not labelled “wrong password.” Mock success cannot resolve it. Run the existing `START_MT5_AUTH_TEST.bat` and `verify_mt5_auth.py` locally without sharing credentials. Test mode must continue to reject entry, close and cancel actions.

## Market/data/dashboard evidence

| Surface | Inspected evidence | Status |
|---|---|---|
| Deriv public/browser/server paths | Provider/source labels, WebSocket/feed errors, timestamp/closed-candle tests and explicit read-only Worker behavior | PASS mocked; live connectivity NOT TESTED |
| Exness quotes/candles | Broker source enforcement, freshness, terminal/account lock, final-send recheck, no fallback signal execution | PASS mocked; owner broker evidence BLOCKED |
| TradingView | Existing independent chart/news/calendar widgets retained; no claim these are MT5 quote or calendar-clearance evidence | Live widget rendering NOT TESTED (external traffic blocked during layout audit) |
| Gold Monitor / Scanner / Analyzer / MTF / Pro Scalper | Existing source/freshness/closed-candle/UNKNOWN evidence tests, no new provider substitution introduced | PASS mocked; real-data accuracy NOT TESTED |
| Yahoo index context | Daily directional context kept distinct from executable intraday signals; no order-ready confidence from daily zero-level cards | PASS mocked |
| Calendar / news | Missing/trustless news cannot approve generic Risk/Supervisor; headlines remain context, not execution authority | PASS negative checks; trusted execution-clearance integration BLOCKED |
| Backtesting / journal | No invented historical performance; journal excludes incomplete costs/history; prior partial-close fee repair retained | PASS mocked arithmetic/provenance; actual datasets and strategy expectancy NOT TESTED |
| Dashboard | Chromium 138, offline injected unavailable feed (not production replacement), 1440/768/390/320; one Command Centre, 21 navigation items, no horizontal document overflow or JS runtime exceptions | PASS stated scope |

Dashboard machine-readable evidence: [`verification/platform-layout.json`](verification/platform-layout.json). Reproduce with `CHROMIUM_PATH=<installed Chromium executable> node scripts/audit-dashboard.mjs`; platform-specific shared-library/font configuration may be required. It uses an isolated temporary profile, blocks external requests and writes scratch screenshots under ignored `.arena/`. It does not sign in to a broker. The mobile header is compact but tall at 320 px; no visual redesign was attempted. This audit did not certify every third-party widget, modal or authenticated account state at every width.

## QA results

Code commit tested: `42e3795`. Documentation/README/package-only follow-up does not change executable application code.

| Check | Result |
|---|---|
| `npm ci --no-fund` | PASS; locked install |
| `npm run build` | PASS |
| `npm test` (as part of full verify) | PASS: 402 smoke checks; 1,082 Node tests passed, 1 skipped, 0 failed (1,083 total) |
| `npm run test:worker` | PASS: 14 real workerd runtime tests |
| `npm run verify:dist` | PASS: 11 required dist files |
| `WRANGLER_SEND_METRICS=false npm run verify` | PASS: build + smoke/Node + Worker + deployment dry-run |
| Python compileall / unittest discovery | PASS: 128 tests, standard-library MT5 mocks; no terminal/broker calls |
| ZIP refresh `--check` | PASS both local and demo archives |
| `npm audit --audit-level=high` | PASS: 0 vulnerabilities reported |
| Whitespace diff check | PASS with `core.whitespace=cr-at-eol` for preserved Windows CRLF batch files |
| Node 22.22.3 local | PASS full verify |
| Node 24.22.3 local | PASS 43 focused security/risk/budget/store tests |
| GitHub Node22 + Node24 full matrix | PASS at `42e3795` |
| GitHub Python3.11 + Python3.13 matrix | PASS at `42e3795` |

Matrix evidence: [GitHub Actions run 46491830270](https://github.com/frednjogu4/SHELRICKTECK-ANALYSIS/actions/runs/46491830270), all four jobs completed successfully. Python3.13 Windows MT5 connector availability is not proved by Linux standard-library tests.

The one existing skipped test needs a successful authorized generic risk reservation; it must **not** be unskipped by fabricating broker/news evidence. During repairs, full runs exposed obsolete test assumptions (LAN/file origins, header-selected identity, masked token prefixes, missing-evidence approvals) and one test-header interoperability regression. Those failures were investigated and corrected; the final full verify passed. No controls were relaxed to turn it green. Algorithm regression fixtures explicitly bypass the repair interlock only inside isolated mocks; separate tests require the production lock to block work.

## Build, Windows package and delivery parity

Canonical UI Build ID: **`b00f809e0d790`**, equal across dist page/export, `bridge/app.html`, PWA build manifest and service-worker release key. Build metadata's Git field records the source revision at content-build time; it is not a claim that every later documentation commit changes the UI bytes. Shared execution policy remains `protected-entry-v1`. The bridge's legacy bundle marker is not a complete authentication/security version: use the pinned package commit plus Build ID and the advertised protected-entry capability, not the bundle label alone.

Rebuilt files:
- `FREDRICK_AURUM_LOCAL_UPDATE.zip`
- `FREDRICK_AURUM_DEMO_UPDATE.zip`

Archive SHA-256 after the README/package documentation refresh:

```
LOCAL 291e9535a2990e3c78ae3c829d098bfe31f9528e4e964ffc46ee533edc9c8263
DEMO  5c8784ce9d2c50d97c2ad6169e059d10bb466dfdef926f2c3a2f257ae533f3d0
```

**PASS:** sandbox's mocked Python HTTP server serves packaged page/assets byte-for-byte; canonical build/dist/PWA/ZIP equality. **BLOCKED:** owner `http://127.0.0.1:8788/app`—that address belongs to the owner's Windows computer, not this sandbox. **BLOCKED:** live `https://cloudflare-staging.frednjogu4.workers.dev/` publication/verification under the sandbox network restrictions and existing main-only deployment workflow. A successful dry-run or automatic branch build is not verification of that public URL. No workflow restriction was bypassed by a merge or manual deploy. Worker remains read-only; no MT5 credentials or execution endpoints were added.

## Changed-file map

- **Local security / transport:** `server/lib/localsecurity.js`, `server/app.js`, `server/server.js`, `server/websiteserver.js`, `server/derivproxy.js`, `bridge/localapiauth.py`, `bridge/mt5_bridge.py`, `src/localfetch.js`, `src/bridge.js`, `src/derivproxy.js`, `vite.config.js`.
- **Risk / repair interlocks:** `bridge/entry_policy.json`, `bridge/execution_quality.py`, `server/lib/entrypolicy.js`, `server/lib/riskgate.js`, `server/lib/pipeline/index.js`, `src/supervisor.js`, `src/main.js`, `index.html`, Windows API/bridge launchers.
- **AI / privacy / preservation:** `src/vault.js`, `server/lib/aibudget.js`, `server/lib/decision.js`, `server/lib/log.js`, `server/lib/derivpat.js`, `server/lib/store.js`, `.env.example`, ZIP refresh exclusions.
- **QA / delivery:** new security/budget/store/package/repair-lock tests, explicit authenticated mocked API client, adapted regression fixtures, offline dashboard audit script, `.gitignore`, audit evidence/report, README, canonical HTML/PWA/dist files and both ZIPs. See `git show --stat 42e3795` for the exact code-repair inventory.

## Outstanding blockers and owner-local acceptance steps

1. **BLOCKED — complete authoritative execution evidence.** Sharing numeric policy is not a completed broker/news attestation service. Generic HTTP Risk deliberately cannot approve browser-supplied broker facts. The Supervisor has no fully wired fresh broker-cost/news-clearance object and therefore withholds approval. The independent manual MT5 bridge still performs its protected broker risk checks, but does not itself fetch/attest a trusted economic-calendar clearance. Do not claim all Analyzer/Supervisor/Deriv/MT5 paths are one proven transaction-level authorization engine. Keep automation locked pending that integration/review.
2. **BLOCKED — Deriv reconciliation.** Legacy Deriv browser/PAT ledgers are process/app counters, not a certified account-wide reconciliation service. They must not be promoted to trusted MT5 account evidence. Deriv product economics differ from CFD stops; do not reuse CFD risk arithmetic blindly. Server execution defaults OFF. REAL forward execution/reconciliation is not accepted by this audit.
3. **NOT TESTED — owner Windows authentication.** Back up the existing installation/data/config, use the feature-branch package rather than assuming the main updater contains it, restart Node and bridge together, verify the local Build ID, then run the no-orders auth verifier with exact server/mode/path locally. Report only redacted diagnostic outcomes, never credentials. A mismatched or already-running old API must be restarted; health alone is insufficient.
4. **NOT TESTED — controlled DEMO lifecycle.** Only after separate owner authorization and missing-evidence integration: verify independent read-only snapshots, preview/no-send failures, deliberately authorized entry, partial/uncertain handling, pending expiry, manual exit and raw history reconciliation. No such broker test was performed here. Existing SL/TP remain in the broker; never widen/remove them to pass a gate.
5. **BLOCKED — actual loss diagnosis and strategy validation.** Supply a sanitized broker history/trade sample and reproducible real datasets before cost-aware out-of-sample/walk-forward/forward testing. Indicator agreement is not calibrated win probability, and a high win rate is not proof of positive expectancy. No profitability promise is made.
6. **BLOCKED — staging and owner-local parity.** Owner-approved deployment/access must verify both live build manifests, API capabilities, service-worker refresh, read-only route denial and lack of credential traffic. Do not merge PR76 simply to obtain deployment access. No production deployment is authorized by this report.
7. **NOT TESTED — LAN and paid-provider health.** Review firewall/origin/token configuration before any LAN use. Set provider-side monetary quotas; verify supported model tariffs. Do not expose the local API publicly. A real multi-user hosted backend requires a separate authenticated/authorized design, not a relaxed local middleware exception.

**Acceptance rule:** green automated tests establish the stated mocked/build/security contracts only. They do not establish successful broker authentication, live-data truth, reconciled accounts, safe live execution or profitability.
