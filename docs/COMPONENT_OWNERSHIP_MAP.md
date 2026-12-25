# Component ownership map

Date: 24 December 2026. Base: `main` at `5362a42007151113bd5e41d3678961689dc9ae62` (build `bf027725c0d7d`, version 1.0.0). Work branch: `arena/832af18d-shelrickteck-analysis`.

One owner per capability. "PC" means the route needs the local server.

## The fifteen areas

| Area | Address | Page code | Data |
|---|---|---|---|
| Market Command Centre | `#/overview` | `src/command/` | Deriv public candles and ticks, `/api/health` |
| Market Overview | `#/state` | `src/marketstate/` | same candles, own readings |
| Market Scanner | `#/markets` | `src/scanner/` | same candles |
| Signal Analyzer | `#/signals` | `src/signalanalyzer.js`, `signalanalyzermodel.js`, `signalanalyzermtfmodel.js` | same candles, `buildAnalysis` |
| Sniper Entry | `#/automation` | `src/sniperdesk/`, `src/sniperterminal*.js` | shared analysis, `/api/sniper/signals/*` on the PC |
| Sniper Alerts | `#/sniper` | `src/alerts/` | alert ledger, signal service |
| Pro Scalper | `#/proscalper` | `src/proscalper/` | M1, M5, M15 candles |
| Watchlist | `#/watch` | `src/watch/` | live ticks |
| Market Intelligence | `#/intelligence` | `src/intel/` | candles, calendar, headlines |
| Strategy Research | `#/gold` | `src/strategy/` | candles |
| Charting Centre | `#/tv` | `src/chartdesk/` | candles |
| Economic Calendar | `#/news` | `src/news/` | calendar and headline sources |
| Analysis History (new) | `#/records` | `src/analysishistory/` | reads the records of the pages above, writes nothing |
| System Health (new) | `#/health` | `src/command/HealthPage.tsx`, `src/platformworkspace.js` | the Command Centre's own health store |
| Settings and Diagnostics | `#/settings` | `src/controlcentre/` | local settings |

**PC account** (offered in the menu on the PC only, closed until opened): Portfolio, Open Positions, Orders, Trade History, Risk, Performance, Accounts, Manual Trading, Calculator Lab, Backtesting, Security log. On the website these pages stay reachable by address, with trading unavailable.

## Shared services

| Capability | Owner |
|---|---|
| Menu, breadcrumb, addresses | `src/navmodel.js` |
| Browser candles | `src/derivhistory.js` |
| PC and hosted Node candles | `server/lib/derivfeed.js`, checked by `candlevalidation.js` |
| Cloudflare API | `cloudflare/worker.js` |
| Chart indicators | `src/chartdesk/indicators.ts` |
| Signal indicators | `server/lib/indicators.js` |
| Health facts | `src/command/health.ts` |
| Read-only rule for websites | `server/lib/hostedguard.js`, `src/releasepolicy.js` |
| Local access | `server/lib/localsecurity.js` |
| Broker connection (PC) | `bridge/mt5_bridge.py` |
| Updates | `scripts/auto-local-update.mjs`, `UPDATE_LOCAL_APP.bat` |

Two indicator owners exist on purpose (browser and server); both are compared with the same TA-Lib reference, so a difference would fail a test.

## Not reached from any entry point (kept)

`src/`: `demosniperui`, `mt5Risk`, `patterns`, `sniperread`, `sniperindicatorproof`, `candlehealth`, `candlevalidation`, `snipersignalpanel`, `supervisorgate`, `watchlist` (all `.js`). `server/`: `lib/executionstatus.js`, `lib/forexanalyst.js`, `lib/riskintelligence.js`, `lib/localexecution/*`, `lib/orbsmc/index.js`, `v2/trade-plan.js`. `src/commandcentre.js` is loaded but stands down because the current Command Centre is present. Files of unknown origin at the top level: `code-1.vbnet`, `code-2.sql`, `probe.mjs`.

Several are pinned by the rollback record or have tests, so none was removed.

## API routes without a caller in the page (19 of 77, kept)

`/healthz` (used by the host), `/api/broker-scope`, `/api/execution-mode`, `/api/sniper/automation-plan`, `/api/sniper/loop*`, `/api/backtest`, `/api/setups/*`, `/api/pipeline/analyze`, `/api/deriv/diagnose`, `/api/deriv/status`, `/api/risk/gate`, `/api/risk/fill`, `/api/signals/history`, `/api/sniper/simulation/*`. All sit behind the local token; hosted copies refuse the changing ones.
