# Market Command Centre — complete audit and repair (§11 final report)

Date: 2026-12-25. Scope: the existing Market Command Centre (`src/command`, React +
TypeScript, mounted into `#view-overview`) and the indicator/scan/health surfaces it
consumes. Upgrade-in-place only: canonical ASTER/MTF services, the durable Sniper
pipeline, databases, settings and broker identity untouched; no execution capability
added (§10).

## 1. Verified problems found (audit first, §1)

The authoritative dashboard is `src/command/**` (`mountCommandCentre` in
`src/command/mount.tsx`, driven by `CommandStore`). Audited alongside it:

- `src/commandcentre.js` — a legacy additive renderer, still imported and invoked on
  every page load from `src/main.js`, whose guard (`if (!overview || commandTitle)`)
  guarantees it never mounts beside the React centre. Dead weight and a second,
  conflicting "Command Centre" in source.
- `src/chartdesk/**` — a separate Chart Desk view (`#view-tv`), not an MCC duplicate;
  kept as-is except for the indicator alignment fix below.
- Health is reported twice by design from one store: the MCC panel
  (`ExecutionStatus.tsx` over `executionstatus.ts`) and the System Health page
  (`HealthPage.tsx` over `health.ts`). Same facts, no divergence.

Concrete defects, each verified in source (and, for indicators, numerically):

1. **Misleading heading (§8).** The integrity panel's kicker read `MARKET EXECUTION`
   over a read-only status panel.
2. **H2 timeframe missing from the MCC (§3).** `EngineTf`/`CHART_TIMEFRAMES` omitted
   H2, although the analysis contract already serves it
   (`EXTENDED_ANALYSIS_TIMEFRAMES.H2 = 7200`), the server history endpoint accepts
   granularity 7200 (`GRANULARITIES`), and the MT5 bridge maps `TIMEFRAME_H2`.
3. **No explicit per-instrument data status (§2).** Rows carried quote freshness as a
   boolean and signal state only; a failed provider read, an unsupported market and a
   still-loading market were indistinguishable in the table.
4. **Future-dated readings could pass opportunity validation (§6).** The age check
   rejected `now - at > 15 min` but a reading timestamped in the future has negative
   age and passed.
5. **Chart Desk ATR seeded one bar early (§4).** `atr()` seeded Wilder smoothing with
   TR[0] (which has no previous close), placing the first value at index 13 instead
   of the canonical 14 (`server/lib/indicators.js`). Verified numerically: first
   non-null at 13; last value converged to the canonical result, early values differed.
6. **Selected chart was not explicitly prioritised (§3).** `requestAnalyses` queued
   the chart timeframe behind-equally with the matrix scan; only `wantChart` (on
   user selection) used the front of the queue.
7. **Inconsistent server granularity lists (§3).** Four error responses listed allowed
   granularities without 7200 while the parser accepts it.
8. **No independent Database row on the integrity panel (§8).** Database health
   existed only on the System Health page; the panel's Application health card had
   frontend/API/broker rows but no database row or last-check time.

Parity verified numerically before fixing (same 320-candle series): command-centre
EMA20/50/200, RSI, MACD, Bollinger and ATR equal the canonical engine; Chart Desk
EMA/SMA/RSI/MACD/Stochastic/Momentum equal canonical/intel-suite values; only the
Chart Desk ATR seed alignment differed (item 5).

## 2. Root causes

1. Heading text predated the read-only integrity redesign.
2./7. H2 was added to the analysis contract and server granularity list after the MCC
   type list was written; the MCC list was never extended.
3. Freshness was modelled as a quote boolean (`quoteFresh`) plus the signal column;
   provider-read failures lived only in analysis `status` fields never surfaced per row.
4. Age validation reasoned about "too old" only.
5. `trueRange[0]` defined as `h-l` (no previous close exists) and reused as the Wilder
   seed — the ADX path in the same file already starts seeding at index 1.
6. Queue insertion had a `front` flag used for user-driven wants but not for the
   cycle's chart want.
8. The database probe (`/api/sniper/signals/status`) was wired to `health.ts` only.

## 3. Files changed

| File | Change |
|---|---|
| `src/command/types.ts` | `H2` added to `EngineTf`, `CHART_TIMEFRAMES`, `TF_SEC` |
| `src/command/model.ts` | `DataStatus` taxonomy + `dataStatusOf()`; `supported` row input; future-timestamp opportunity rejection |
| `src/command/store.ts` | Passes `supported=canAnalyze(sym)`; chart timeframe queued at front in `requestAnalyses`; database probe passed into integrity evidence |
| `src/command/executionstatus.ts` | Independent `database` integrity value + `lastDatabase` (optional input; absent probe = UNVERIFIED, overall ladder unchanged) |
| `src/command/components/ExecutionStatus.tsx` | Kicker renamed to `SYSTEM INTEGRITY & ACCESS CONTROLS`; Database row; "Last successful database check" diagnostic |
| `src/command/components/Watchlist.tsx` | Data column (LIVE/STALE/UNAVAILABLE/UNSUPPORTED/PROVIDER_ERROR/LOADING) with per-row detail; group colSpan 12; note updated |
| `src/command/CommandApp.tsx` | Error-boundary name follows the rename |
| `src/chartdesk/indicators.ts` | ATR canonical seed alignment (`rma(..., 1)`) |
| `src/main.js` | Dead legacy `initCommandCentre` boot invocation removed (module kept for its unit tests) |
| `server/app.js` | Four `allowed` granularity lists now include 7200 |
| Tests | `chart-desk` (new canonical parity test), `command-centre-terminal` (data-status taxonomy + future-reading case), `market-execution-status` (new heading + Database row) |
| `docs/MARKET_COMMAND_CENTRE.md` | Repair-pass section |
| `docs/MARKET_COMMAND_CENTRE_REPAIR_AUDIT.md` | This report |

## 4. Fixes implemented (mapped to the brief)

- §2 statuses: one explicit status per instrument derived only from observed facts —
  no symbol → UNSUPPORTED; usable core analysis + fresh tick → LIVE; usable analysis,
  no fresh tick → STALE; failed provider read → PROVIDER_ERROR (with the provider's
  detail); supported but nothing read → LOADING when a read is pending/fresh tick
  exists, else UNAVAILABLE; no provider on this surface → UNSUPPORTED. Hover detail
  carries source label, tick age and last H1 close time where observed.
- §3 scanning: H2 selectable on the MCC chart wherever the provider serves 7200s
  candles (Deriv history, server history endpoint, MT5 `TIMEFRAME_H2`); selected
  chart timeframe now queued first every cycle; existing bounded concurrency (2),
  de-duplication (cache + queue + `sharedAnalysis`), 90 s failed-read TTL and
  scan-gated cycles retained. A failed scan still cannot fabricate data: error rows
  are labelled, never filled with invented levels.
- §4 consistency: Chart Desk ATR aligned to the canonical Wilder seed; parity now
  covered by automated tests for both indicator implementations against
  `server/lib/indicators.js` and the intel suite (EMA 20/200, SMA 50, RSI 14, MACD
  line/signal, ATR 14 incl. first-value index, Stochastic %K, Momentum 10).
- §6 validation: future-timestamped readings are rejected with a stated reason, in
  addition to the existing freshness/lease/geometry/R:R/news checks.
- §8 health: heading renamed; Database reported independently on the panel with its
  own last-successful-check time. Frontend/API/market-data/analysis/scanner
  (Market scan row + Signal engine on the Health page)/deployment identity/runtime
  capability were already reported from observed probes and are unchanged.
- §1 duplicates: the dead legacy renderer is no longer invoked by the app; the React
  centre is the single MCC renderer. `src/commandcentre.js` remains only as a unit-
  tested module (its guard test, `master-regression`, still passes).

## 5. Tests executed and actual results

- Baseline (pre-change): MCC batch 51/51; chart/candle/scanner batch 48/48.
- `command-centre-terminal` + `market-execution-status` + `command-centre` — 33/33
  (incl. new data-status taxonomy test and future-timestamp opportunity case)
- `chart-desk` — 15/15 (incl. new canonical parity test)
- `commandcentre` + `master-regression` + `signallease-command` + `candle-health` +
  `chart-lifecycle` + `market-intelligence` — 43/43
- `market-scanner` + `hosted-scan` + `scan-rate-limit` + server `api` — 111/111
- `hosted-markets` — 84/84 · Smoke suite — 387/387 PASS
- `tsc --noEmit` clean · `node --check server/app.js` OK · production build OK
  (generated files reverted, tree otherwise clean)

No existing test was weakened: the one heading assertion was updated to the required
new heading, and the dead-renderer guard tests still pass against the kept module.

## 6. Remaining provider limitations

- USOIL/UKOIL: no provider in the app catalogue — shown UNSUPPORTED with the reason.
- Index CFDs (US30/NAS100/US500/GER40/UK100): intraday data only via Exness MT5 on
  the PC; on the web they are UNSUPPORTED for candles (daily engine context only).
- H2 live acceptance by Deriv/MT5 on the owner's PC could not be exercised from this
  sandbox (egress blocked); the code path (7200 granularity) is accepted server-side
  and by the bridge, and failures degrade to PROVIDER_ERROR/UNAVAILABLE honestly.
- Bid/Ask only where the PC bridge supplies them; the public feed sends one price.
- Economic calendar carries no provider "actual" values (unchanged).

## 7. PC / Render / Cloudflare compatibility

- PC (local): MT5 bridge serves H2 natively; database probe is answered by the PC
  app; integrity panel shows VERIFIED-capable states.
- Render (`render-readonly`): server history endpoint accepts 7200; database and
  Sniper rows read UNAVAILABLE/PC-local by design; bridge rows NOT AVAILABLE.
- Cloudflare (`cloudflare-readonly`): browser Deriv history via `historyCandles`;
  analyses degrade to PROVIDER_ERROR/UNAVAILABLE per market when unreachable; no
  probe is sent to PC-only services from the hosted surface. Runtime expectation is
  still verified against `/api/platform/status` (unchanged).

## 8. Performance before → after (structure, not wall-clock claims)

Provider latencies cannot be measured from this sandbox (egress blocked), so no
wall-clock claims are made. Structural deltas: H2 costs nothing unless selected
(one more chart option; analyses only on demand); Chart Desk ATR alignment is a
one-index seed shift (no cost change); the Data column adds one badge per row;
chart-first queueing reduces time-to-selected-chart when the queue is saturated
(51+ analyses/cycle at concurrency 2) at the expense of equal delay to background
reads; the dead legacy init call per load is removed.

## 9. Screenshots

**Not captured.** This sandbox has no browser session against live market data, and
the brief forbids claiming unverified evidence; the mounted terminal is instead
exercised by the JSDOM suites above (33 + 15 tests render the real components).
On-PC verification after deploy: open Market Command Centre, confirm the
`SYSTEM INTEGRITY & ACCESS CONTROLS` heading, the Data column statuses, and the H2
chart button.

## 10. Rollback instructions

Revert the merge commit and let the automatic updater install the previous
CI-passed build (or `UPDATE_LOCAL_APP.bat` after reverting on main). No database,
settings or configuration change was made: `supported` is computed per cycle, H2 is
additive, and stored MCC settings from older builds still validate (unknown tf
values fall back to H1 in `readSettings`).
