# SHELRICKTECK-ANALYSIS: whole-system analysis

**Analysed:** `main` at `d4b020c` (after PR #220), 30 Dec 2026. Re-checked on `7fa107a` (after PR #222, which adds a volume block to the analyzer). The findings and simulation results are unchanged, and line numbers refer to `7fa107a`.
**Method:** I read the code, ran the real engine and tools, measured the repository and git history, and ran the full verification suite earlier the same day. Every claim below has a file, line or command behind it.
**Limits:** the sandbox cannot reach Deriv, Yahoo or MetaTrader 5, so live-feed behaviour on your PC was not observed directly. The signal-rate figures come from synthetic markets and should be checked against real history (see R4).

---

## 1. Short answer

The software is in good health: tests pass, types check, there are no known vulnerabilities and no secrets in the repo. It doesn't *work well* for four main reasons:

1. **The signal rules cancel each other out**, so the analyzer says WAIT about 95–98% of the time. It says WAIT *more* often in strong trends.
2. **Intraday signals depend on one free data feed (Deriv) with no fallback.** Fallback code exists but nothing calls it. Indices get daily data only, and the "Analyze" route returns a 502 error for them.
3. **The same job is built many times over:** 10 Deriv connections, 6 Yahoo fetchers, 2 provider systems and 15 symbol lists. So different screens can show different answers.
4. **The structure makes every change slow and risky:**
   - an 11,000-line `main.js`;
   - tests that check source text rather than behaviour;
   - build files and 9 MB ZIPs committed to git, so almost every PR conflicts;
   - a rollback manifest that must be updated whenever `index.html` changes.

---

## 2. What is healthy

| Check | Result |
|---|---|
| Full test suite (`npm test`, 30 Dec) | 3,619 tests · 3,612 pass · 0 fail · 7 skipped |
| Worker tests / Python bridge tests | 15/15 · 549 OK |
| TypeScript (`tsc --noEmit`) | 0 errors |
| `npm audit` (production dependencies) | 0 vulnerabilities |
| Secrets committed to git | none found |
| Local server network exposure | binds `127.0.0.1` by default (`server/server.js:123`) |
| Analysis-only locks, risk gate, emergency STOP | present and tested |

---

## 3. Why it is not working well (most important first)

### 3.1 The signal engine almost never gives a signal (core problem)

I ran the real engine (`runDeterministicAnalysis` → `localDecision`, the same code the scanner uses) on 800 synthetic EUR/USD-like markets. They had about 0.6% daily volatility and were built from one consistent 1-minute price path. Script: `reports/gate-rate-sim.mjs`.

| Market | BUY/SELL given | Timeframes agreed | Main reasons for WAIT |
|---|---|---|---|
| No trend | 11 / 200 (5.5%) | 147 / 200 | overextended 100, RR < 1.5 80, timeframe conflict 69 |
| Trend 0.2%/day | 11 / 200 (5.5%) | 144 / 200 | overextended 91, RR 82, conflict 66 |
| Trend 0.5%/day | 6 / 200 (3%) | 140 / 200 | overextended 99, RR 71, conflict 66 |
| Trend 1.0%/day | 4 / 200 (2%) | 141 / 200 | overextended 110, RR 57, conflict 45 |

The timeframes agree about 70% of the time, but the signal gates (`server/lib/signalgates.js`) then block almost everything:
- **Extension gate:** blocks a BUY when price is more than **1.5 × ATR** above the **15-minute EMA200** (`extensionAtr: 1.5`, line 37). That EMA covers about 50 hours, so in any real trend price sits well beyond 1.5 ATR from it. The trend logic says "go" and this filter says "too late". The stronger the trend, the more it blocks.
- **Reward:risk gate (RR ≥ 1.5):** in a ranging market, the target is the opposite edge of the 15-minute range. Near the edges, RR comes out low or even 0.00.
- **Structure gate:** when it labels the market RANGING, a BUY near the top or a SELL near the bottom is rejected (WRONG_EDGE), and so is anything in the middle 50% (MID_RANGE).
- **Overall effect:** the gates mix a trend-following idea with mean-reversion filters, so it is very hard to satisfy all of them at once.

This is why the Signals and Scanner screens show WAIT nearly all the time. It is a design and calibration problem, not a data or connection bug.

### 3.2 Market data: one free feed, unused fallbacks, a 502 bug for indices

- **Single feed:** all intraday signals (`/api/signals/analyze`, `/api/signals/scan`, `server/app.js:518` and `:765`) get candles only from `dataFeed.fetchCandles`, which is the keyless Deriv public WebSocket. If Deriv is slow, throttled or down, every signal fails together.
- **Unused fallback:** `fetchCandlesUnified()` (`server/lib/derivfeed.js:228`) is documented as "ONE entry point for every consumer", with fallback to MT5, TradingView and keyed providers. **It has no callers outside the tests.**
- **Indices return 502 from Analyze (confirmed bug):**
  - Deriv has no codes for `US30`, `US100`, `GER40`, `UK100` or `USOIL` (I checked by running `isDerivSupported`).
  - `/api/signals/scan` has a special daily-Yahoo branch for them (`app.js:805`). `/api/signals/analyze` doesn't, so it throws "no live feed" and returns **502 live_data_unavailable** (`app.js:566–571`).
- **Indices never get intraday signals** without the MT5 bridge. The scan returns `DAILY_CONTEXT_ONLY`, always WAIT and never tradeable (`app.js:819–827`).
- **The same key goes by two names:**
  - `server/lib/marketdata/service.js:70` and `providers/twelvedata.js:43` read `TWELVE_DATA_API_KEY`.
  - `server/lib/marketproviders.js:350` reads `TWELVEDATA_API_KEY`.
  - `.env.example` lists both (lines 107 and 137), so setting one enables only half the system.
- **Gaps:** there is no exchange-holiday calendar, and `US500` is not mapped to any source.

### 3.3 Duplicated plumbing means screens can disagree

| Concern | How many separate implementations |
|---|---|
| Code opening a Deriv WebSocket | 10: `server/app.js`, `derivconn`, `derivfeed`, `derivsocket`, `v2/data`, `src/derivws`, `src/marketdata`, `src/patterns`, `cloudflare/worker`, `cloudflare/sniper-monitor` |
| Code fetching Yahoo charts | 6: `app.js` ×2, `scanfeed`, `marketdata/providers/yahoo`, `marketproviders`, `worker` |
| Provider systems | 2: `server/lib/marketproviders.js` and `server/lib/marketdata/*` (PR #210 and #219) |
| Hard-coded symbol lists | 15 files. Names also differ: `NAS100` / `US100` / `NASDAQ`, `SPX500` / `US500` |
| Polling timers (`setInterval`) in the browser | 87 (36 in `main.js`) |

Each copy has its own caching, timeouts and symbol mapping. Two screens looking at the same market can show different prices, freshness or answers. The duplicate connections also use up the free providers' rate limits faster.

### 3.4 The hosted (Cloudflare) site is a smaller app with the same screens

- The dashboard calls **25 endpoints the Worker doesn't serve** and gets 404. Examples: `/api/patterns/*`, `/api/orb/*`, `/api/paper-replay`, `/api/sniper/simulation`, `/api/operating-mode`, `/api/system/updates`, `/api/news/expectations`.
- At least 4 of those panels (`src/patterns.js`, `orbintelligence.js`, `paperreplaypanel.js`, `snipersimulationpanel.js`) have no hosted-mode check, so online they just show errors.
- The Worker scan makes **12 symbols × 4 Deriv requests = 48 of Cloudflare's 50-subrequest limit** (`cloudflare/worker.js:34`). A single retry can push it over.
- The Cloudflare staging deploy still needs `CLOUDFLARE_ACCOUNT_ID`.

### 3.5 Monolith and repair churn

- `src/main.js` is **10,973 lines** and was changed in **176 commits**. `index.html` (4,050 lines) changed in 126. Most changes therefore touch the same two files.
- **Repair churn:** 736 commits since 9 Nov, with 124 commit messages about fixing, repairing, restoring or reverting. There are **76 audit, gap, repair or recovery documents**, and **44 report files sit at the repo root**. The project has been in repeated "repair the repair" cycles.
- **Rollback baseline:** the dashboard was restored to a 30 Nov baseline. The 10,704-line rollback manifest has to be updated, with a declared adaptation, whenever `index.html`, `src/main.js` or `src/hostedscan.js` changes. Otherwise tests fail.

### 3.6 Tests check text instead of behaviour

- **490 assertions in 75 test files** read source code as text and match it with regexes.
- That's why harmless edits break tests. For example, `src/signalanalyzer.js` must not contain the words `method:` or `body:`, even in a comment.
- The full suite takes **about 30 minutes**, so changes have a slow feedback loop.
- Meanwhile, the signal-quality problem in 3.1 is **not covered by any test**. Everything passes while the main feature hardly ever gives a signal.

### 3.7 Build files and ZIPs in git

- `dist/` (a 4 MB single HTML file, saved twice under two names), `bridge/app.html` and two 9.4 MB update ZIPs are committed.
- **43 of the last 60 merged PRs** changed the ZIPs. Any two open PRs therefore conflict. PR #220 had to be re-merged twice for this reason.
- The page is 1.27 MB gzipped, which is heavy on a phone.

---

## 4. Recommendations

All of these are incremental. They keep the existing modules, branding, data and safety locks, including REAL automation behind its typed phrase, caps and STOP. Nothing below adds order placement.

### A. Fix now (small, low-risk PRs)

| # | Change | Fixes |
|---|---|---|
| R1 | Give `/api/signals/analyze` the same daily-Yahoo index branch as the scan, so indices get an honest `DAILY_CONTEXT_ONLY` reading instead of a 502 | 3.2 index 502 |
| R2 | Read the Twelve Data key under both names (alias) and document a single name in `.env.example`. Map `US500` | 3.2 key mismatch |
| R3 | Route signal candles through the existing `fetchCandlesUnified`: Deriv → MT5 bridge (when on your PC) → Twelve Data (with a key) → "unavailable". Each series comes whole from one provider; histories are never mixed | 3.2 single point of failure |
| R4 | **Measure, then recalibrate the gates.** Replay real candles (Twelve Data history or an MT5 export) through the engine and record, per gate, how often it blocks and what happened next. Then test candidates such as extension measured against EMA50 or H1 ATR, or 2.5–3 × ATR, and ATR-based targets in trending structure. Show "near-miss" reasons in the UI. Don't loosen blindly. | 3.1 always WAIT |

### B. Next (medium)

| # | Change | Fixes |
|---|---|---|
| R5 | One symbol registry on the server (`/api/market/instruments`) that every screen reads. Remove the 15 local lists one at a time | 3.3 |
| R6 | Expose a capabilities list from `/api/platform/status` and hide panels the hosted site can't serve. Cap the Worker scan at 10 symbols (40 requests) | 3.4 |
| R7 | Add an exchange-holiday calendar to the existing market-hours module | 3.2 |
| R8 | Merge the two provider systems into `server/lib/marketdata/*`, with the old one calling the new one, and send all Deriv and Yahoo access through it | 3.3 |

### C. Structural (planned, one piece at a time)

| # | Change | Fixes |
|---|---|---|
| R9 | Stop committing `dist/`, `bridge/app.html` and the ZIPs. Build them in CI on a release tag and attach the ZIPs to a GitHub Release for the updater to download | 3.7 conflicts |
| R10 | Split `main.js` by view, one view per PR, following the existing `src/*/store.ts` pattern. No redesign | 3.5 |
| R11 | Whenever a file is touched, replace its source-text assertions with behaviour tests. Split the suite into a fast PR suite (under 5 minutes) and a nightly full run | 3.6 |
| R12 | Accept current `main` as the new baseline and retire the November 30 rollback manifest requirement | 3.5 |
| R13 | Move the 76 audit and report files to `docs/archive/`, and keep one `STATUS.md` plus a changelog | 3.5 |

### Suggested order

R1 + R2 (one PR) → R3 → R4 (needs real candles: a Twelve Data key or an MT5 CSV export) → R6 → R5 / R8 → R9 → the rest.

---

## 5. Reproduce

```bash
node reports/gate-rate-sim.mjs                     # signal-rate simulation (3.1)
node -e "import('./server/lib/symbols.js').then(m=>console.log(['US30','US100','GER40'].map(s=>s+':'+m.isDerivSupported(s))))"   # 3.2
grep -rn "fetchCandlesUnified" server --include=*.js | grep -v tests      # 3.2: no callers
grep -rnE "TWELVE_?DATA_API_KEY" server .env.example                       # 3.2: two key names
```
