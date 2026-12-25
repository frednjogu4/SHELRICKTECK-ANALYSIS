# Sniper Entry repair & optimization — audit and final report (§17)

Date: 2026-12-25. Scope: the MASTER ENGINEERING PROMPT "Complete Sniper Entry Repair and System
Optimization" (§§1–17). Work was done in the existing architecture only: no replacement app, no
deleted functionality, no database reset, no simulated data presented as real, no new execution
capability. Existing owner decisions stand (DEMO-first with the pre-existing gated manual paths;
staging analysis-only).

## 1. Root causes discovered (audit first, §2)

Traced flow: provider candles (`historyCandles` → `/api/history/candles` or browser Deriv, MT5
bridge history when connected) → `sharedAnalysis` cache (one in-flight/cached analysis per
symbol|timeframe per page) → `buildAnalysis` (server/lib/analyzer.js via src/signalanalyzermodel.js)
→ `evidenceFrom` → `decide()` (src/sniperdesk/decision.ts, canonical ASTER/MTF services untouched)
→ scanner results (src/sniperdesk/scanner.ts) → heartbeat classification (live.ts) → Live Centre /
scanner cards / desk. A second, durable server-side pipeline
(server/lib/snipersignalstrategy.js + server/hybrid/scanner.js + server/snipersignalapi.js) already
implements strict candle validation, stable signal IDs, conflicts, ambiguity and paginated history.

Concrete defects found and fixed:

1. **DATA UNAVAILABLE was misclassified.** `live.ts signalCategory()` returned `EXPIRED` for
   essential-data-missing decisions (decide() marks them `fresh:false`) and `WAIT` for null
   decisions — inflating WAIT/EXPIRED counts and hiding provider failure. (§3, §6)
2. **"Trend" column invented a bias from the score.** Live Centre derived BULLISH/BEARISH from the
   numeric score when structure was absent, presenting a score lean as a trend beside the actual
   BUY/SELL/WAIT category. (§3)
3. **Ambiguous candles were scored as losses.** Client performance resolution counted a bar touching
   both stop and target as INCORRECT, contradicting the durable pipeline's AMBIGUOUS rule and
   biasing hit-rate statistics. (§8)
4. **Default scan covered only 5 of the 11 owner markets** (`DEFAULT_PREFS.selected` sliced
   DEFAULT_MARKETS), so a fresh profile never scanned the full enabled set. (§4)
5. **Wasted provider fan-out on failure.** `analyseOne` always fetched the selected timeframe plus
   up to 3 context timeframes in parallel (25 s timeout each); when the selected timeframe was
   unavailable (the common degraded case) all context calls were unusable yet still spent.
   (§4, §5)
6. **Signal detail substituted live data for the snapshot.** The indicator panel preferred a
   freshly fetched ladder analysis over the analysis stored with the signal. (§7)
7. **Server scan was unbounded and silently lossy.** `/api/signals/scan` fanned out over all
   requested symbols × 4 fetches at once (up to 56 concurrent upstream calls), silently dropped
   invalid symbols, and silently truncated >14 symbols. (§4, §12)
8. **Legacy history limit was unvalidated** (`limit=0`/negative/NaN passed straight to the store
   slice). (§12)
9. **Lifecycle status contract was incomplete**: exported `SIGNAL_STATUSES` omitted TP1_OBSERVED,
   TP2_OBSERVED, AMBIGUOUS, UNVERIFIABLE that the strategy actually produces. (§6)
10. **Restart-while-paused leaked workers**: `startScan` superseded a paused run without releasing
    its resume waiters. (§10)

## 2. Files changed

| File | Change |
|---|---|
| `src/sniperdesk/live.ts` | New `UNAVAILABLE` category (essential-missing and null decisions, checked before EXPIRED); rank order |
| `src/sniperdesk/livecentre.ts` | `DATA UNAVAILABLE` label + count pill; trend cell now shows structure bias only, never score-derived |
| `index.html` | Column header `Trend` → `Structure bias` |
| `src/sniperdesk/scanner.ts` | Selected-timeframe-first analysis (context skipped when essential data is bad; context timeout 12 s vs 25 s essential); resume-waiter flush on restart; signal-time snapshot preferred in detail panel; `NO DATA` card label; AMBIGUOUS tile/text; explicit UNAVAILABLE counting |
| `src/sniperdesk/scanstate.ts` | `AMBIGUOUS` perf outcome (excluded from hit rate); `perfStats.ambiguous`; default selection = all 11 owner markets |
| `server/app.js` | `/api/signals/scan`: bounded 4-symbol concurrency (order preserved), explicit `INVALID_SYMBOL` rows, `omitted` count meta; `/api/signals/history`: strict limit validation (400) |
| `server/lib/snipersignalstrategy.js` | Complete `SIGNAL_STATUSES` list |
| Tests | `sniper-live-heartbeat` (UNAVAILABLE), `sniper-timeframe-scanner` (T11b AMBIGUOUS, T13 call-count/defaults), `sniper-workspace` (11-market pins), `server/tests/api.test.mjs` (invalid row, limit 400s, concurrency bound) |
| `docs/SNIPER_ENTRY_REPAIR_AUDIT.md` | This report |

## 3. Bugs fixed / 4. New functionality

As listed in §1. No new engine, endpoint family or execution path was introduced. The durable
server pipeline (strict validation in `validatedSignalCandles`, stable `signalId`, `detectConflicts`,
`advanceSniperSignal` with AMBIGUOUS/TP observations, SSE + paginated history in
`snipersignalapi.js`) was audited and left intact; canonical ASTER/MTF analysis untouched.

## 5. API endpoints changed

- `POST /api/signals/scan` — bounded concurrency (4 symbols in flight); invalid symbols now return
  `{symbol, error:'INVALID_SYMBOL', detail}` rows instead of vanishing; response may include
  `omitted` when more than 14 symbols were supplied. Success row shape unchanged.
- `GET /api/signals/history` — `limit` must be an integer 1..100 (default 20); otherwise
  `400 {error:'invalid_limit'}` (previously NaN/0/negative reached the store).

## 6. Database changes

None. No migration, no schema change, no record deletion. Client perf records gain one new
`outcome` value (`AMBIGUOUS`) written only for newly resolved records; historical records are
preserved verbatim.

## 7. Tests executed and results

- `tests/platform/sniper-live-heartbeat.test.mjs` — 11/11 (incl. new UNAVAILABLE assertions)
- `tests/platform/sniper-timeframe-scanner.test.mjs` — 22/22 (T11b, T13 new)
- `tests/platform/sniper-workspace.test.mjs` — 5/5 (11-market default pins)
- `server/tests/api.test.mjs` — 23/23 (invalid-symbol row, limit validation, concurrency bound)
- `server/tests/sniper-entry-acceptance.test.mjs` + `sniper-durable-signals.test.mjs` — 45/45
- desk/v2-terminal/readonly/dashboard/market-scanner/scan-rate-limit/hosted-scan batch — 198 tests,
  all passing after the workspace pin update
- `sniper-loop`, `orb-api`, `sniper-candidates`, `notification-sniper-signals`,
  `engine-consistency` — 69/69
- `tests/platform/hosted-markets.test.mjs` — 84/84
- Smoke suite — 387/387 PASS · `tsc --noEmit` clean · production build OK (generated files reverted)

## 8. Performance before → after (structural measurements, §5)

- **Degraded-provider scan (selected TF unavailable):** 4 analysis calls per market (selected + 3
  context, up to 25 s each) → **1 call per market**. Proven by T13's call log.
- **Default coverage:** 5 → **11 markets** per cycle for fresh profiles (existing stored prefs
  unchanged), client concurrency still bounded at 3 markets, context fan-out capped at 12 s.
- **Server scan fan-out:** up to 14 symbols × 4 fetches = 56 concurrent upstream calls → **≤16**
  (4 symbols × 4), parallelism retained; proven by the instrumented-feed test (max in-flight
  measured ≤16 and >4, order preserved).
- Success-path cost: selected timeframe is awaited before context fetches start (adds at most one
  TF latency on a cold cache); repeat scans are served from the `sharedAnalysis` cache until the
  next candle closes, so this is a cold-start-only trade for a 75% request reduction on failure.
- Live provider latencies on the owner's PC (Deriv/MT5) cannot be measured from this sandbox
  (egress blocked); counts above are exact request counts, not wall-clock claims.

## 9. Remaining limitations (explicit)

- **Client perf history UI**: scanner Performance section shows aggregates (now including
  AMBIGUOUS) but no searchable/paginated record list; records are capped at 500 in localStorage.
  The durable server history dashboard already provides search/filter/cursor pagination.
- **Opposing signals**: the durable store marks simultaneous opposite open signals CONFLICTED and
  preserves both; the client scanner keeps one latest reading per market/timeframe (opposition is
  visible via the timeframe ladder/context rows, and perf records are never rewritten). Simultaneous
  opposite client cards are not shown by design.
- **Multi-tab scans**: client single-flight is per page (runId fencing + sharedAnalysis dedupe);
  two tabs of the same browser can each scan (no cross-tab lock). The durable worker is the
  multi-process-safe path.
- **§13 interpretation**: no execution capability was added. The scanner's pre-existing DEMO
  preview→confirm flow and the desk's owner-confirmed paths were preserved (do-not-delete rule and
  standing owner decisions); automatic broker execution remains absent from Sniper Entry analysis.

## 10. Deployment instructions

Merge → CI → the PC app's verified automatic updater installs it at the next app start (or run
`START_ALL_LOCAL.bat` once). No config, migration or restart of MT5 is required. Verify on the PC:
Sniper Entry → Scanner (11 markets, Start scan completes), Live Centre counts include
DATA UNAVAILABLE when a feed is down, Manual Trading Centre still shows ● DEMO/REAL (§9 of the
MT5 audit doc).

## 11. Rollback instructions

Revert the merge commit and let the automatic updater install the previous CI-passed build, or use
`UPDATE_LOCAL_APP.bat` after reverting on main. No data migration occurred, so rollback cannot
strand records; the only schema-visible change is the additive `AMBIGUOUS` outcome string in
browser-local perf records.

## 12. Acceptance criteria (§15) evidence

1. Every supported market independently evaluated — scanner per-market results + T7/T13.
2. Multiple instruments per cycle — 11-market default, T7/T13.
3. Multiple timeframes — TF_PLAN + ladder; M1–D1 selectable (H3 explicitly not served).
4. BUY/SELL/WAIT/DATA UNAVAILABLE consistent — decision contract fixed in live.ts + L2/T13.
5. Evidence + timestamps on signals — decision fields (at/expiresAt/source/rationale) unchanged,
   snapshot display fixed (§7 above).
6. Stale/invalid cannot confirm — decide() essentialMissing + gates; durable strict validation.
7. Selecting a signal shows original reference values — stored decision + stored analysis (§7 fix).
8. Lifecycle monitoring — durable advanceSniperSignal (TP1/TP2/AMBIGUOUS/EXPIRED/INVALIDATED/
   CONFLICTED/UNVERIFIABLE) + client outcomes incl. AMBIGUOUS (T11b).
9. Observations ≠ profit — wording preserved; AMBIGUOUS excluded from hit rate.
10. Historical records intact — no DB writes/deletes in this change.
11. Dashboard controls — covered by timeframe-scanner/workspace/live-heartbeat JSDOM suites
    (start/pause/resume/stop, filters, selects, detail open, history pagination).
12. Provider-failure recovery — heartbeat backoff (scanDue), per-symbol isolation (L8/T13),
    sharedAnalysis pending dedupe.
13. Performance measured — §8 above with instrumented tests.
14. No execution permissions introduced — diff touches no order path; bridge policy unchanged.
15. Automated tests pass — §7 above.
16. Build succeeds — production build OK.
