# Master Implementation Prompt — Repository Audit (Phase 1)

Date: 23 November 2026 (Nairobi). Base: `main` at `d1312f2` (after #149).
Scope: documents only. This phase changes no code, policy file, database or deployment setting.

Companion documents:

- [`MASTER_PROMPT_SECURITY_AUDIT.md`](MASTER_PROMPT_SECURITY_AUDIT.md): execution paths, hosted refusal, credentials, jobs.
- [`MASTER_PROMPT_ARCHITECTURE.md`](MASTER_PROMPT_ARCHITECTURE.md): current and target architecture diagrams.

Earlier inputs reused here: the 21 December system audit (`deliverables/audit/SYSTEM_AUDIT_2026-12-21.md` in the
owner's workspace), `docs/SIGNAL_GATES.md` (#147), `docs/SETTINGS_CONTROL_CENTRE.md`, `docs/LOCAL_MANUAL_EXECUTION.md`,
`docs/MT5_PAPER_SIMULATION.md`, `docs/ISOLATED_PAPER_REPLAY_REPAIR.md`, `docs/PROVIDER_CAPABILITIES_REVIEW.md` and
`docs/BACKUP_GOOGLE_DRIVE.md`.

## 1. Owner decisions that bound this plan

| Decision | Meaning for the work |
| --- | --- |
| `keep_pc` | PC-only execution the owner approved earlier stays: manual Exness orders/closes with a fresh preview and per-order confirmation (DEMO and REAL), DEMO AUTO and Sniper AUTO behind the #147 gates. The **website (Cloudflare) and the hosted server (Render) become strictly read-only**, enforced on the server with refusal tests. PC execution is not disabled. |
| `audit_first` | This documents-only PR first, then one phase per PR, merged only on the owner's "merge". |
| `fold_in` | Crowd sentiment (Myfxbook + IG, PC server only) becomes an evidence type in the signal engine, after news. |
| `auto_staging` | Staging deploys after each merge once `CLOUDFLARE_ACCOUNT_ID` is set. Production never deploys without approval. |
| Additive only | No table, column, file or setting is dropped or renamed. Production data (`server/data/*`, bridge journals, SQLite stores, Supabase tables) is preserved. |

## 2. Repository at a glance

| Area | Where | Notes |
| --- | --- | --- |
| Browser app | `src/` (101 entries; `src/main.js` 10,491 lines) | One single-file Vite build, served by the PC server, the Cloudflare Worker and Render. |
| PC / Render API | `server/app.js` via `server/server.js` | Express. On the PC it binds 127.0.0.1:8788; on Render it binds 0.0.0.0 (`render.yaml`). Same code on both. |
| v2 analysis server | `server/v2/` | `/api/v2/market-analysis`, `/api/v2/status`, own journal (SQLite). |
| Hosted Worker | `cloudflare/worker.js`, `news.js`, `platform.js` | Allowlist of 17 GET/POST analysis routes. `/api/deriv`, `/api/risk`, `/api/ctl` refused for every method. |
| Account shell | `server/shell/` | `/api/app/*` login, session, profile, settings, users, audit (Postgres via `pg`). |
| Hybrid monitor | `server/hybrid/` | `/api/hybrid/*` agent enrolment, snapshots, pairings, notifications (Postgres). |
| MT5 bridge (PC) | `bridge/mt5_bridge.py`, `autotrader.py`, `demosniper.py`, `ordermanagement.py` | WebSocket/HTTP on loopback; the only code that can send an order to Exness. |
| Policies | `bridge/*.json`, `server/lib/release_policy.json` | Release (`executionAvailable:false`), manual execution (v2, DEMO+REAL), autotrade, entry, news. |
| Supabase | `supabase/migrations/0001..0004` | Optional cloud sync: init, signals, cloud sync, watchlists. |
| Tests | 245 `*.test.mjs`, 35 Python `test_*.py` | Last full run (#149): 2,810 Node (0 failed), 511 Python OK. |

## 3. Surfaces named in the prompt and what feeds them today

| Surface (nav id) | Main module(s) | Decision source today | Uses the #147 gates directly? |
| --- | --- | --- | --- |
| Dashboard (`overview`) | `src/main.js`, `src/supervisor.js` | `/api/signals/analyze` → `server/lib/analyzer.js` → `gateddecision.js` | Yes |
| Market Scanner (`markets`) | `src/scanner/*` (`setupscore.ts`, `priceaction.ts`) | `/api/signals/scan` + own setup score | Server reading yes; setup score no |
| Signal Analyzer (`signals`) | `src/signalanalyzer.js`, `signalanalyzermodel.js`, `signalgates.js` | Own MTF model + shared gates | Yes |
| Watchlist (`watch`) | `src/watch/model.ts` → `src/command/model.ts` | Command-centre matrix cells | No (verify in Phase 3) |
| Pro Scalper (`proscalper`) | `src/proscalper/engine.ts`, `indicators.ts` | Own engine on Chart Desk indicators | No |
| Sniper Entry (`automation`) | `src/sniperdesk/decision.ts`, `engine.ts` | Own decision + shared gates | Yes |
| Sniper Alerts (`sniper`) | `src/sniperdashboard.js`, `server/snipersignalapi.js` | `server/snipersignalruntime.js` (SQLite) | Partly |
| AI Market Intelligence (`intelligence`) | `src/intel/*` (`technical.ts`, `reason.ts`) | Own technical workup | No |
| Market Analysis | `server/v2/market-analysis.js` + `src/marketstate/*` | v2 `technical.js` (Wilder) and Market State `analysis.ts` | No |
| Strategy Builder / Paper | `src/strategy/engine.ts`, `src/paper/signals.ts` | Own engines | No |

**Gap:** there are at least six independent decision engines. #147 unified the final BUY/SELL/WAIT gate for three
of them. There is no shared signal **record** (id, evidence, missing/conflicting evidence, invalidation, expiry), so a
card on one page cannot open "the same signal" in Signal Analyzer.

## 4. Market data services

| Provider | Module | Used by | Instruments |
| --- | --- | --- | --- |
| Deriv public WebSocket | `server/lib/derivfeed.js`, Worker `/api/markets/deriv*` | Server analysis, Worker, scanner | FX majors/crosses, XAU, XAG, BTC, ETH, synthetic indices |
| Exness via MT5 (PC) | `bridge/mt5_bridge.py` candles/quotes | PC app, autotrader (`/api/autotrade/signal`) | Whatever the account's MT5 offers |
| Yahoo Finance chart | `server/lib/indices.js` | Index daily context | NAS100 (`^NDX`), US30 (`^DJI`), SPX500 (`^GSPC`) |
| TradingView widgets | `src/` embeds | Chart display only | Display, never a data source for signals |

Instrument registry: `server/lib/symbols.js` `INSTRUMENTS` (26 symbols): EUR/USD, GBP/USD, USD/JPY, AUD/USD,
USD/CHF, USD/CAD, NZD/USD, EUR/JPY, GBP/JPY, EUR/GBP, XAU/USD, XAG/USD, BTC/USD, ETH/USD, US30, NAS100, SPX500,
US100, GER40, UK100 and six Deriv synthetics.

**Gaps against the prompt's market list:**

- **Oil** (WTI/Brent) and **Stocks** have no instrument entry or provider. Both need a verified provider before they
  are listed; until then they show "DATA UNAVAILABLE", never a fabricated quote.
- **US500** is named `SPX500` here; Phase 7 adds an alias, not a rename.
- **GER40** is listed but has no free-data source on the hosted path; it must show its real freshness.
- There is no single **market-data service** object: each surface fetches through its own helper. Phase 3 introduces
  one validated snapshot (`instrumentId`, provider, fetched-at, last closed candle per timeframe, freshness,
  completeness) that every section reads.
- Timeframes: the prompt needs 1D, 4H, 2H, 1H, 15M, 5M, 1M. **2H is not produced by any engine today** (`src/strategy`
  uses M5…D1; Deriv supports 2H granularity 7200). It must come from provider candles, never be synthesised from 1H
  without being labelled as such (a synthesised-H3 attempt was rejected earlier).

## 5. Indicators

| Indicator | Implementations found | Wilder where required? |
| --- | --- | --- |
| RSI | `server/lib/indicators.js` (reference), `asterevidence.js`, `src/chartdesk/indicators.ts`, `src/command/indicators.ts`, `src/signalanalyzermodel.js`, `server/v2/technical.js` (`wilderRSI`), **`server/v2/signals.js`** | All Wilder **except `server/v2/signals.js`** (simple sum over the last N changes) |
| ATR | `server/lib/indicators.js`, `src/chartdesk/indicators.ts` (`rma`), `src/command/indicators.ts`, `server/v2/technical.js` (`wilderATR`), **`server/v2/signals.js`** | All Wilder **except `server/v2/signals.js`** (simple mean of last N true ranges) |
| EMA / SMA | `server/lib/indicators.js`, Chart Desk, command | Yes (standard) |
| MACD | `server/lib/indicators.js` (needs 34 closes), Chart Desk, command | Signal line correct in the reference |
| Bollinger | reference, Chart Desk, command | — |
| ADX | `server/lib/indicators.ext.js` (Wilder), Chart Desk | Yes |
| Stochastic | Chart Desk; `src/signalanalyzermodel.js` | — (not in the server reference) |
| Parabolic SAR | Chart Desk, `server/v2/technical.js` | — (not in the server reference) |
| VWAP | `server/lib/indicators.ext.js` `sessionVwap`, Chart Desk | Needs real volume; FX tick volume must be labelled |
| Volume | Chart Desk `hasVolume`, `obv` | Must report "no volume" for FX feeds without it |

Findings:

- **IND-1:** `server/v2/signals.js` RSI/ATR are not Wilder. It feeds `server/v2/runtime.js` and `server/v2/backtest.js`.
  Phase 4 points it at the reference implementation (behaviour change will be documented and tested).
- **IND-2:** seven copies of RSI and five of ATR. Phase 4 makes `server/lib/indicators.js` (+ `.ext.js`) the single
  server reference and adds a cross-check test that every browser copy returns the same value on the same candles.
- **IND-3:** Stochastic and Parabolic SAR exist only in browser code; the server reference needs them for the engine.
- **IND-4:** no indicator reports its own warm-up requirement, timestamp, validity and contribution. Phase 4 adds
  `{value, interpretation, timeframe, candleTime, valid, warmupNeeded, contribution, family}`.
- **IND-5 (correlation rule):** RSI, Stochastic and MACD are one *momentum* family; EMA/SMA/ADX/PSAR one *trend*
  family; Bollinger/ATR one *volatility* family. Evidence counts families, not indicators.

## 6. News and calendar

| Module | Source | Actual values? |
| --- | --- | --- |
| `cloudflare/news.js` | ForexFactory weekly JSON (`nfs.faireconomy.media`) + RSS headlines (FXStreet, Investing, CNBC, ForexFactory) | No (FF free feed has forecast/previous only) |
| `server/lib/newsintel.js` | ForexFactory; **Trading Economics** when `TRADING_ECONOMICS_API_KEY` is set (server side only) | Yes with TE; never invented without it |
| Central banks | Fed, ECB, BoE, BoJ, BoC, RBA, RBNZ, SNB, CBK pages | Links/schedule only |
| `bridge/news_policy.json`, `/api/sniper/news` | Sniper news pause | Uses the calendar above |
| `src/news/*` | News & Economic Calendar page; `src/news/time.ts` uses `Africa/Nairobi` | Display |

Gaps:

- News is not evidence in the signal decision; it is shown beside it. Phase 5 adds a news-evidence item (event,
  currency relevance, importance, minutes to/from, verification status) and the WAIT rule for unresolved high-impact
  events near the signal.
- Event classification (CPI, NFP, rates, GDP, PMI, retail sales, employment, inflation, central banks, geopolitics)
  is title-based; Phase 5 adds an explicit category table with tests.
- "Verification status" does not exist; it becomes `scheduled` / `released-verified` (actual from TE) /
  `released-unverified` (no actual source) — never a guessed actual.

## 7. Sentiment

No sentiment module exists. Exness and MT5 expose no crowd positioning. Myfxbook Community Outlook (counts, volume,
percentages) and IG client sentiment (percentages only, no history) need credentials in the PC `.env`; history for
the 5m/15m/1H/4H changes must be recorded locally. The hosted site always shows **SENTIMENT DATA UNAVAILABLE**.
Phase 6 (see section 10).

## 8. Settings today

`src/controlcentre/sections.ts` already has 18 sections, including Market Data Connections, Risk Analysis &
Simulation, Chart & Indicator, Signal & Alert, Automation Centre, Backup & Recovery and Security & Authentication.

Gaps against prompt sections A–F:

| Prompt | Today | Phase 8 work |
| --- | --- | --- |
| A. Application Mode | No explicit mode; paper/sim pages exist separately | Add Analysis Only / Historical Backtesting / Internal Paper Simulation with a persistent banner. Never labelled broker demo or real. |
| B. Market Data Connections | Section exists | Add per-provider status, last update, instruments, timeframes, latency, freshness, last error (from the Phase 3 snapshot service). |
| C. Indicator Configuration | Chart & Indicator (chart display) | Engine indicator parameters with validation and warm-up display. |
| D. News Intelligence | Not a section | Calendar providers, sources, relevance, importance filter, alerts, freshness. |
| E. Risk Simulation | Risk Analysis & Simulation | Balance, risk %, drawdown, spread, commission, slippage, max positions — stored for the simulator only. |
| F. Security | Security & Authentication | Confirm no control for live orders, funding, deposits, withdrawals, transfers or permission changes on hosted surfaces. |

## 9. Storage and simulations already present

| Store | Path / engine | Purpose |
| --- | --- | --- |
| `server/data/store.json` | JSON (`server/lib/store.js`) | Signal history, usage |
| `server/data/backup_drive.json` | JSON | Drive backup folder choice (#149) |
| Sniper signals | SQLite (`server/lib/snipersignalstore.js`): settings, lease, signals, events, jobs | Sniper Alerts |
| Sniper simulation | SQLite (`server/lib/snipersimulation.js`): sim_state, sim_lease, sim_events | Modelled sniper runs; refuses to run on Render |
| Paper replay | SQLite (`server/lib/paperreplaystore.js`): paper_runs, paper_events, paper_stop | Isolated historical replay |
| Offline broker | `server/lib/localexecution/simulator.js` | In-memory, no transport injection |
| Browser paper ledger | `src/paper/ledger.ts` (`localStorage`) | Paper hub |
| v2 journal | SQLite (`server/v2/journal.js`) | v2 events |
| Shell / hybrid | Postgres migrations in `server/shell/migrations`, `server/hybrid/migrations` | Accounts, monitoring |
| Supabase | `supabase/migrations/0001..0004` | Optional cloud sync |
| Bridge journals | `bridge/*.jsonl` (gitignored) | Order management, autotrade, sniper execution, supervisor, owner limits/fees. **Never deleted.** |

Gaps: no tables for market snapshots, indicator calculations, economic events, news sources, signal evidence/history
or a unified simulation (sessions, positions, performance). Phase 3/5/9 add them as **new** SQLite files under
`server/data/` (PC) using the same `node:sqlite` pattern, `CREATE TABLE IF NOT EXISTS` only, with a schema-version row.
No existing store is altered.

## 10. Prompt section → module → gap → phase

| Prompt section | Existing base | Gap | Phase |
| --- | --- | --- | --- |
| 11 Security | Worker allowlist; release-policy mutation gate; bridge `LOCAL_APP_REQUIRED` | No explicit hosted refusal independent of the release file; no route-by-route refusal test suite | **2** |
| Universal Signal Engine | #147 gates (`tfevaluation`, `signalgates`, `rrpolicy`, `gateddecision`, `closedcandles`, `localdecision`) | No signal record, evidence lists, missing/conflict lists, expiry; six engines | **3** |
| Signal card | Per-page cards | One reusable card; click opens the same record in Signal Analyzer | **3** |
| Indicators | Reference indicators | Wilder fix in v2, Stochastic/PSAR on server, metadata, family rule | **4** |
| News | `newsintel.js`, `news.js` | News as evidence, categories, verification status, WAIT near high impact | **5** |
| Sentiment | — | Myfxbook + IG adapters (PC), local history, card, UNAVAILABLE on hosted | **6** |
| Market Analysis | v2 market analysis, Market State | One screen on one snapshot with the six buttons | **7** |
| Settings A–F | Control Centre | Mode, news, indicator config, risk simulation; persistence | **8** |
| Paper simulation + DB | Sniper simulation, paper replay, offline broker | One internal service with its own records and "no financial transaction occurred" | **9** |
| Deployment report | CI, `wrangler.jsonc`, `render.yaml` | Staging blocked until `CLOUDFLARE_ACCOUNT_ID` is set | Each phase |

## 11. Phase plan (one PR each, merged on "merge")

1. **Audit, security audit, diagram** — this PR.
2. **Security lock (`keep_pc`)** — hosted refusal middleware on `server/app.js` that does not depend on
   `release_policy.json`; refusal test suite for every execution-capable route on the Worker and on a Render-configured
   server; PC paths unchanged and still tested. Any policy-file change will be asked first.
3. **Universal signal record + card** — `server/lib/signalrecord.js` built on `gateddecision.js`; validated snapshot
   service; one card component; Signal Analyzer opens by record id; new SQLite store for records and evidence.
4. **Indicators** — single reference, Wilder everywhere, Stochastic/PSAR/VWAP/Volume on the server, metadata,
   family rule, cross-copy consistency tests.
5. **News evidence** — categories, verification status, Nairobi time, WAIT near unresolved high-impact events.
6. **Sentiment evidence** — Myfxbook + IG on the PC server, local history, card, never overrides price action.
7. **Market Analysis screen** — snapshot, MTF trend, structure, indicators, liquidity, S/R, confluence, news,
   classification, explanation, invalidation and the six buttons, all on one `instrumentId` and snapshot.
8. **Settings redesign** — sections A–F, additive keys, persistence tests.
9. **Paper simulation service + DB** — separate service and store; results always state that no financial
   transaction occurred; no broker module importable from it (static test).

Each phase: `tsc`, `npm run build:all`, full Node suite, Python suite, smoke, before/after screenshots, a results
comment on the PR, and a staging deploy after merge when `CLOUDFLARE_ACCOUNT_ID` is available.

## 12. Acceptance criteria tracking

| Criterion | Proven in phase |
| --- | --- |
| One market-data service | 3 |
| Consistent indicators | 4 |
| News in explanations | 5 |
| Missing data flagged; conflict → WAIT | 3 (engine), 4–6 (evidence) |
| Consistent history | 3 |
| Simulation independent of brokers | 9 |
| Settings persist | 8 |
| Auth tests pass | every phase |
| No broker order or transaction possible on hosted surfaces | 2 |
| Production data intact | every phase (additive-only check) |
| Cloudflare staging and Render pass | every phase, once `CLOUDFLARE_ACCOUNT_ID` is set |
