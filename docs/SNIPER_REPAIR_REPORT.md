# Sniper Entry & Sniper Command Centre — Repair Report

Master repair task (2026-12-30). Phases 1–9. This report grows phase by phase;
the final section is the Phase 9 acceptance summary.

## Phase 1 — Audit findings (actual running code @ `bc8f923`, merged PR #219)

### What is mounted where

| Surface | Implementation | DOM home | Nav |
|---|---|---|---|
| Market Command Centre | `src/command/` (React) | `#commandCentreRoot` in **`view-overview`** (default landing view) | "Market Command Centre" |
| **Sniper Command Centre** | `src/snipercommand/` (React, 13 modules) | `#sniperCommandRoot` in **`view-automation`** | "Sniper Entry" |
| Sniper Entry shell + desk + scanner (legacy, execution-capable) | `src/sniperdesk/` + `sniperdashboard.js` | `#sniperDashboard` in `view-automation`, **hidden** by CSS `#view-automation[data-sniper-command] > #sniperDashboard{display:none}` and by root-presence guards | (suppressed) |
| Sniper Alerts | `sniperwatch`/alerts panels | `view-sniper` | "Sniper Alerts" |
| Signal Analyzer | `src/signalanalyzer.js` | `view-signals` | "Signal Analyzer" |

There are **two different "Command Centres"** (Market vs Sniper), and the Sniper
one is buried: it lives on the Automation page under the label "Sniper Entry",
stacked over the legacy desk it suppresses. The dashboard the user opens first
(`view-overview`) shows only the Market Command Centre. **Root cause of
"not positioned correctly / difficult to access".**

### Scanner autostart & freshness

- `ensureSniperCommand().start()` is called **only** from `syncSniperDesk('automation')`
  — i.e. after the user manually opens the Automation view. Opening the
  dashboard starts **no** Sniper scanning. First-visit signals therefore appear
  late or not at all → **root cause of "not consistently producing fresh
  analysis"** on a fresh page load.
- Once started it is never stopped (the controller exposes no `stop()`), scans
  on `min(finished+60s, next-candle-boundary+2s)`, quotes tick every 5 s
  independently, `sharedAnalysis` caches per sym|tf until candle close
  (failure cached 60 s). Per-market isolation, 3-worker concurrency, 4-request
  cap, 20 s request timeout, generation guards against late writes — all sound.
- The 60 s floor is slower than the Phase 4 targets for M1/M5/M15 primaries.

### Market universe vs requirement (19 instruments)

Browser analysis path: `historyCandles()` → Deriv-direct in browser (hosted,
Deriv-mapped symbols only) else POST `/api/history/candles` (Node + Worker).

| Instrument | Deriv code (`symbols.js`) | `/api/history/candles` | Verdict today |
|---|---|---|---|
| EURUSD GBPUSD USDJPY GBPJPY AUDUSD USDCAD USDCHF NZDUSD | ✓ all TFs | ✓ | live-capable |
| XAUUSD XAGUSD | ✓ | ✓ | live-capable |
| BTCUSD ETHUSD | ✓ | ✓ | live-capable |
| US30 NAS100 SPX500(US500) GER40 UK100 | ✗ (probe-verified InvalidSymbol) | D1-only via Yahoo (`^DJI ^NDX ^GSPC ^GDAXI ^FTSE`); intraday 422 explicit | D1 only; at default M15 permanently unavailable |
| USOIL UKOIL | ✗ (catalogue has WTI/BRENT extras, not browser `INSTRUMENTS`) | **`unknown_symbol`** | **completely unavailable despite Yahoo `CL=F`/`BZ=F` existing in `indices.js` (`dailyYahooSource`)** |

Defaults make it worse: `DEFAULT_MARKETS` selects only 11 of 19 (missing
GBPJPY, USDCHF, XAGUSD, UK100, USOIL, UKOIL, BTCUSD, ETHUSD).

### Status vocabulary (Phase 5 gap)

`decide()` honestly separates STALE (`dataQuality:'STALE'`), UNAVAILABLE
(essential missing, detail preserved) and WAIT (genuine neutral). But
`ui.tsx status()` collapses everything non-directional to `UNAVAILABLE`:
stale, provider-error and unsupported are indistinguishable in the matrix.
Expired signals are correctly relabelled `EXPIRED` past `expiresAt`.

### Competing scanners

- Browser: Market Command Centre (reads `sharedAnalysis`/legacy scan),
  Sniper Command Centre scanner (same `sharedAnalysis`, deduped ✓), Market
  Scanner, Signal Analyzer — all share the one analysis cache; no duplicate
  upstream fetches per sym|tf.
- Legacy `sniperDashboardController` + strength matrix are gated on
  `view==='automation' && !sniperCommand`, so today they never run — the
  guard keys on the wrong condition once the Command Centre moves.

### Hosted environments (Phase 7 pre-check)

- **Worker:** `/api/sniper/signals/*` → explicit 503 `DURABLE_SCANNER_UNAVAILABLE`
  ✓; `/api/sniper/command/health|validate` ✓; history route mirrors Node ✓
  (minus oil); durable history honestly unavailable hosted ✓. Market-data
  service Deriv wiring fixed in PR #219 ✓.
- **Render (Node):** `createSniperSignalRuntime()` started at boot
  (`server/server.js:128`), `/api/sniper/signals/*` + SSE mounted ✓.
- **Providers:** only Deriv public (keyless) is a live free source on these
  paths; Yahoo D1 for indices/oil; TwelveData/Finnhub/AlphaVantage keyed
  (absent keys → `NOT_CONFIGURED`, canonical service only). Live verification
  from this sandbox is impossible (egress blocked); proof is via mocks +
  deploy-time probes, stated plainly in Phase 9.

### Root causes (ranked)

1. Command Centre buried in `view-automation` under "Sniper Entry"; dashboard
   shows a different Command Centre. *(placement)*
2. Scanner starts only after visiting Automation. *(late/absent fresh signals)*
3. Default selection covers 11/19 markets; oil has no route at all; indices
   intraday honestly unavailable but indistinguishable in UI. *(coverage)*
4. Status collapse to blanket UNAVAILABLE hides stale vs provider-error vs
   unsupported. *(truthfulness of presentation)*
5. 60 s scan floor vs per-TF targets. *(cadence)*

## Phase 2 — Workspace promoted to the main dashboard

**Design decision (verified against the code):** the Command Centre UI is built
as a standalone page — its internal nav is `position:fixed` to the owners'
sidebar. Physically relocating `#sniperCommandRoot` into the dashboard would
break that layout and would re-expose the suppressed legacy execution desk on
the Automation page (the Dec-2026 fail-closed redesign). Instead the workspace
was made first-class where users actually look:

- **Prominent live section on the main dashboard** (`#sniperCommandSection` in
  `view-overview`, directly under the Market Command Centre): heading, live
  counts (watching · BUY · SELL · WAIT · stale · unavailable), last/next scan
  times, and an "Open Sniper Command Centre" button. Mirrored from the real
  scanner snapshot via subscription — never fabricated.
- **Nav renamed**: `data-view="automation"` now reads **"Sniper Command
  Centre"** (page title likewise). The view id and hash route are unchanged,
  so existing links/bookmarks/settings survive.
- **One canonical implementation mounted**: `src/snipercommand/` remains the
  single Sniper Command Centre; the legacy shell/desk stay suppressed exactly
  as the redesign left them (verified: their mount functions have no callers;
  reviving broker execution controls was neither asked for nor safe).
- **Auto-start**: `renderOverview()` now ensures + starts the Command Centre
  scanner (deferred 4 s until the dashboard settles; cancelled by `goto()` if
  the user leaves first — see Phase 4 note). `syncSniperDesk('automation')`
  still starts it immediately on opening its page. Once running it keeps
  scanning across views; Pause/Resume/Stop/Start remain in the UI.
- Mobile/tablet: the section uses existing card classes (responsive by
  construction); the workspace's own ≤720px rules already collapse its nav.

## Phase 3 — All-market coverage (truthful per instrument)

Defaults now select the full required universe (`DEFAULT_MARKETS` = 19;
saved preferences still win). Provider reality per instrument, on the browser
analysis path (`Deriv-direct → /api/history/candles`):

| Markets | Candles | Quotes |
|---|---|---|
| EURUSD GBPUSD USDJPY GBPJPY AUDUSD USDCAD USDCHF NZDUSD, XAUUSD XAGUSD, BTCUSD ETHUSD | Deriv public feed, all 8 TFs (M1…D1) | Deriv ticks (streaming store) + MT5 bridge when local |
| US30 NAS100 US500(SPX500) GER40 UK100 | Yahoo **D1 only** (`^DJI ^NDX ^GSPC ^GDAXI ^FTSE`); intraday = explicit 422, shown UNSUPPORTED | No honest live quote on hosted; MT5 bridge locally when connected |
| USOIL UKOIL | **New:** Yahoo daily futures `CL=F`/`BZ=F` via `dailyYahooSource` (Node) + Worker `INDEX_YAHOO` — previously `unknown_symbol` | Same as indices |

Failure isolation (per-market workers + diagnostics), last-success timestamps
(`finishedAt`/`nextAt`, per-row age + reason) already existed and are kept.
Nothing is marked live without a provider answer; oil is labelled
`yahoo-public-daily` (futures basis), indices likewise.

Worker fix detail: `cleanSymbol()` rejected USOIL before the Yahoo branch
(not in browser `INSTRUMENTS`); the history route now also accepts
`INDEX_YAHOO` keys for that route only.

## Phase 4 — Refresh architecture

- **Cadence floor per primary timeframe** (`COMMAND_REFRESH_MS`, mirroring the
  canonical `MD_REFRESH_MS`): was flat 60 s; now M1 10 s · M5 15 s · M15 30 s ·
  M30 45 s · H1 90 s · H2 120 s · H4 240 s · D1 600 s, still pulled to the next
  candle close. No overlapping cycles (generation + scanning guards retained).
- **Boot interference found by tests and fixed**: immediate start at dashboard
  render starved boot-time surfaces in the full-app suite (7 Market-State
  tests). Start is now deferred 4 s after the dashboard renders and cancelled
  if the user navigates away first; hosted-markets 86/86 restored.
- Quotes refresh independently every 5 s tick (streaming Deriv ticks into the
  shared quote store; polling only where no stream exists — UI copy never
  calls polling "streaming"). Requests deduped per sym|tf (queue cap 4, 20 s
  timeout); transport retries/backoff live in the Deriv socket + HTTP layers;
  scanner-level retry = next scheduled cycle (stated in UI diagnostics).
  Late responses cannot overwrite newer results (generation counter).

## Phase 5 — Signal quality & status

New exported `rowStatus()` classification used by the matrix, KPIs, filters
and health table: `BUY/SELL/WAIT` only from a complete decision;
`STALE` (validator/evidence stale), `PROVIDER ERROR` (failed/timeout/feed),
`UNSUPPORTED` (no provider for that timeframe — e.g. index intraday),
`DATA UNAVAILABLE` (missing/insufficient), `EXPIRED` past `expiresAt`.
Missing data is never WAIT; expired signals never display as active.
Each row carries instrument, TF, quote (state/source/age), entry/SL/TP/R:R,
confidence (labelled "model score, not a probability"), generated/expires,
evidence/models/trend/MTF structure in the detail panels. Read-only/paper
only — no execution path added or touched.

## Phase 6 — Presentation

Dashboard section (above) + workspace overview/scanner/health: provider
health summary now includes fresh/stale/data-unavailable/provider-error/
unsupported/under-analysis counts, last successful scan **and next scheduled
check**; refresh controls (Scan now/Pause/Resume/Stop/Start, Retry API);
per-market matrix + MTF alignment + signal detail; durable history and
performance modules unchanged (hosted: explicit unavailable).

## Phase 7 — Cloudflare & Render

- Worker: oil mapping + `cleanSymbol` route fix; command health/validate
  already live; `/api/sniper/signals/*` explicit 503 by design; market-data
  Deriv adapter wired (PR #219). No empty-config production init remains on
  these paths; keyed providers report NOT_CONFIGURED without keys.
- Render (Node): durable scanner already auto-starts at boot
  (`signalService?.start()`), same canonical strategy as local. No change
  needed; `autoDeploy:false` still applies (deploy merge commit manually).
- PC-only services (MT5 bridge quotes, durable history) remain explicitly
  unavailable/limited on hosted, as before.

## Phase 8 — Tests executed

New: `tests/platform/sniper-dashboard-promotion.test.mjs` (placement, 19-market
universe + mappings, cadence table + tick behaviour, rowStatus vocabulary);
oil-route cases appended to `server/tests/historycandles.test.mjs` and
`server/tests/cloudflare-worker.test.js` (D1 served/labelled, intraday 422).
Updated expectations (not weakened): default universe 11→19 (×3 assertions in
sniper-timeframe-scanner/sniper-workspace), VIEW_META automation title
(sniper-dashboard). Results this session:

- New promotion suite 5/5 · sniper-command-centre 11/11 · historycandles +
  cloudflare-worker 18/18 · sniper-workspace/-timeframe-scanner/-dashboard/
  -v2-terminal 71/71 · sniper-adjacent platform batch 119/119 ·
  sniper-server batch 99/99 · indices/intelligence 34/34
- **Full server suite: 1048 pass / 0 fail** (1049 tests)
- app-shell + hosted-binding + command-centre-terminal 71/71 ·
  **hosted-markets 86/86** · rollback 3/3 · Python release parity 8/8
- typecheck clean · production build + verify:dist clean · ZIP `--check` clean

## Phase 9 — Acceptance & limitations

Commands: dashboard section + renamed nav put the workspace one glance/click
away; scanner auto-starts with the dashboard; all 19 required markets are
independently evaluated every cycle with truthful per-row status.

Honest limitations:

- **Live provider connectivity was not re-verified from this sandbox** (egress
  to providers is blocked here — TLS resets, as in prior tasks). Evidence is
  mocked/stubbed tests + deploy-time probes: run `node scripts/probe-deriv.mjs`
  and open `/api/market/providers/health?check=1` after deploying.
- **Indices & oil have no free intraday source** in this app (Deriv rejects
  the CFDs — probe-verified; Yahoo intraday stays deliberately unused).
  They are D1-evaluated and labelled UNSUPPORTED intraday — truthful, not
  live. Twelve Data intraday needs an owner key + plan and is out of the
  browser path today.
- Oil/index daily bars are futures/index daily closes (labelled), not spot
  CFD ticks; quotes for them exist only via the local MT5 bridge.
- Deployment: merging this PR is the approved workflow (Workers Builds
  preview per PR). Production Worker publish still needs the rotated
  `CLOUDFLARE_API_TOKEN`; Render needs a manual deploy of the merge commit
  (`autoDeploy:false`). Deployed commit = this PR's merge commit on `main`
  (recorded in the PR; this report is written pre-merge).
