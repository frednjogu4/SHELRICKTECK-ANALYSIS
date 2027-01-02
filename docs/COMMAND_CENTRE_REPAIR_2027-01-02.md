# Market Command Centre — Redesign & Repair Delivery Report (2027-01-02)

Complete audit and functionality repair of the Market Command Centre against
the master prompt. The PR #236 redesign (8 sections / 42 workspaces) was
audited end-to-end rather than replaced: every prompt requirement was verified
against the live code, and only confirmed defects were changed. Educational,
read-only analysis only — no broker execution path was added or touched, and no
database, watchlist, setting, or history was deleted or overwritten.

All test evidence is deterministic/fixture-based unless stated. Nothing here
is a live-market verification.

## 1. Problems identified

Systematic audit (221 buttons in `index.html` probed by id/class/data-attribute
wiring; all Command Centre modules read; indicator, scanner, watchlist, and
session code traced):

1. **Dead control:** the notification drawer's "Chime" quick toggle
   (`#notifSoundQuickChk`) had no handler anywhere in the codebase — toggling
   it did nothing.
2. **No manual refresh while paused:** the Command Centre scanner's "Scan now"
   button was disabled while paused and `refresh()` no-oped in that state, so
   a paused scanner could not be refreshed on demand.
3. **Missing sort:** the Command Centre scanner had search and status filter
   but no sorting and no filter reset (master prompt §B/§3). The legacy
   Markets scanner already had both.
4. **Missing session information in Market Overview** (prompt §A): no session
   status was shown in the Command Centre (the legacy Markets view does show
   it via `server/lib/markethours.js`).
5. Two defects were introduced by this repair's first commit and caught by the
   test suites before merge: a missing named import in `src/main.js`
   (aborted institutional init at runtime; caught by the smoke suite), and the
   new A-Z default sort pulling an UNSUPPORTED instrument into the overview's
   compact signal table (caught by `hosted-markets`). Both fixed (below).

## 2. Root causes

1. The Chime checkbox shipped as markup without wiring; the canonical sound
   control (`data-lc="sound"` in alert-centre config) lives elsewhere, so the
   quick toggle silently did nothing.
2. `CommandScanner.scan()` guarded on `paused`, and the UI mirrored that guard
   by disabling the button — a consistent but dead-end UX.
3. The Command Centre scanner was built (PR #236) around derived workspaces
   with filter/search state in the store; sort/reset were simply never added
   (the older `src/scanner` surface has them).
4. Session status existed only in the legacy Markets view
   (`marketStatus()`), never plumbed into the Command Centre derivations.
5. Edit-process error (caught by CI, not shipped): parallel same-file edits
   clobbered the import line; and the alphabetical default sort changed which
   rows fall into the overview's compact 7-row slice, violating that panel's
   documented UNSUPPORTED-exclusion contract.

## 3. Files modified

| File | Change |
|---|---|
| `src/notify.js` | `CHIME_QUICK_KEY` + `chimeQuickEnabled()`; `playSignalChime()` honors the persisted quick preference on every dispatch path. |
| `src/main.js` | Drawer wiring: checkbox initialized from the preference, changes persisted. Import of the two helpers. |
| `src/snipercommand/scanner.ts` | `scan(force)`; manual `refresh()` forces one cycle while paused (pause preserved). |
| `src/snipercommand/store.ts` | `sort` snapshot state, validated `setSort()`, `resetFilters()` (selection kept). |
| `src/snipercommand/workspaces.ts` | Pure `sortCommandRows()` (instrument/signal/confidence/R:R, nulls last) and `sessionOf()` category mapping over `markethours.js`; overview rows carry session label/detail. |
| `src/snipercommand/ui.tsx` | Sort select + Reset filters button; Scan now enabled while paused with explanatory title; Session column; compact SignalTable excludes UNSUPPORTED rows (overview contract). |
| `tests/platform/command-centre-repair.test.mjs` | New deterministic suite (12 tests), shard 0. |
| `tests/platform-shards.json` | Suite registered (193 files: 41/38/38/38/38). |
| `docs/verification/rollback-november30/source-manifest.json` | Declared adaptations for `src/main.js`/`src/notify.js`; baselines untouched. |

## 4. Components redesigned

None replaced. The PR #236 structure (8 sections, 42 workspaces, grouped
collapsible navigation, derived-only panels) already matches the prompt's
A–F organization and palette (#0A0E16 / #10151F / #141A26 / #E0B45C /
#2ECC8F / #F0616D, verified byte-for-byte in `src/snipercommand/styles.ts`).
This repair adds the missing sort/reset/session capabilities and fixes dead
interactions within that structure.

## 5. Broken functions repaired

- Notification drawer "Chime" toggle: now functional (persisted; events still
  recorded in history when muted).
- Scanner manual refresh while paused: one forced cycle on demand.
- Scanner sort + Reset filters in the Command Centre.
- Market Overview session column (hover detail; indices UNKNOWN until a
  broker tick verifies the session, per `markethours` honesty rules).
- (Self-caught) missing import aborting init; compact-table UNSUPPORTED leak.

## 6. Market data connections verified

- Provider wiring unchanged and audited: Deriv public feed (hosted + PC),
  MT5 bridge (PC, read-only facts), Yahoo daily for index context. No
  `Math.random` or simulated prices exist in any data path (probed).
- Scanner requests: 20 s per-request timeout, in-flight dedupe, bounded
  concurrency (3 markets / 4 requests) — no indefinitely-loading rows.
- Staleness: quote age capped (15 s), stale decisions withheld and labelled;
  unsupported instruments labelled UNSUPPORTED in the scanner, excluded from
  overview tables, never substituted with another timeframe or symbol.
- Live per-instrument verification remains an owner-PC step
  (`npm run check:markets`); synthetic suites above are fixtures only.

## 7. Indicators tested

Chart desk (`src/chartdesk/indicators.ts`): EMA, SMA, Bollinger Bands,
Keltner, Parabolic SAR, Ichimoku, VWAP (daily UTC reset), Volume Profile,
Wilder RSI, MACD, Stochastic, Momentum, ROC, CCI, ATR (Wilder), ADR, ADX/DMI,
Volume+OBV — all present with parameters in the UI; `needsVolume` gates
VWAP/VPROFILE/VOL/OBV on provider volume (Deriv candles carry no volume;
MT5 tick volume is labelled as such). No arbitrary fallbacks: series align to
null until sufficient history. Server/series parity for the core indicators
was proven in the Technical Signal repair (2027-01-01) and is covered by the
indicator-parity suites. SMC/intelligence (supply-demand zones,
premium/discount, BOS/CHOCH, liquidity) derives from closed candles only.

## 8. Buttons and navigation tested

- Id-probe over all 221 `<button>` elements in `index.html`: every control has
  an id or data-attribute hook; all hooks resolve except the one dead Chime
  checkbox found and fixed. No `href="#"` dead links anywhere.
- Verified wired: Refresh/Scan now, Pause/Resume/Stop/Start, search (nav +
  scanner), status filter, timeframe selects (scanner, detail, chart desk),
  chart indicator add/toggle machinery, watchlist add/remove (chips and live
  grid), instrument details navigation, signal analysis, diagnostics/retry,
  section/collapsible navigation, legacy scanner sort/reset/sessions, shell
  tabs (`data-se-tab`), `data-goto` navigation.
- New this PR: Sort select, Reset filters, Scan-now-while-paused, Chime
  toggle — all covered by behavioural tests below.

## 9. Build and test results

| Check | Result |
|---|---|
| New `command-centre-repair.test.mjs` | 12/12 pass |
| Platform shard 0 (full) | 430/430 pass |
| Server suite | 1091 pass / 0 fail / 1 skipped |
| Worker runtime tests | 15/15 pass |
| Smoke suite (real bundle in jsdom) | ALL GOOD (387 checks) |
| `tsc -p tsconfig.json` | clean |
| `npm run build` / `build:all` | pass (MAIN + V2) |
| Wrangler dry-run (earlier commit) | bundle + bindings valid |
| GitHub CI PR #238 | **11/11 pass** on `90aa306` (Node 22/24, Python 3.11/3.13, shards 0–4, coverage guard, Workers Builds staging) |

Two CI failures were fixed en route and are documented in §2.5; one Node 24
failure was the known pause-timing flake in `hosted-markets` (fails
intermittently under full-suite contention, passes in shard 3 and on rerun;
the test was not weakened).

## 10. Remaining issues

- **Pause-timing flake** in `hosted-markets.test.mjs` ("chart chosen right
  after a pause…") under full-suite contention — pre-existing (reproduces on
  the pre-repair tree in this sandbox), passes on rerun/shard runs. Worth a
  dedicated look with the owner; not changed here.
- **Duplicate surfaces by design:** legacy Markets view + React scanner,
  ProScalper board, and the Command Centre intentionally coexist (preserved
  per constraints). The Command Centre scanner now matches the legacy one's
  search/filter/sort/reset/session capabilities.
- **Live verification** (`check:markets` on the PC) and staging promotion
  remain owner-side (see §11/§12).
- Index session status stays UNKNOWN in the Command Centre until a broker
  tick + trade-mode check replaces it (existing `markethours` contract).

## 11. Staging deployment URL

Cloudflare's Git-connected Workers Builds built this commit successfully —
the **Workers Builds: cloudflare-staging** check passes on PR #238 (preview
link is attached to that check). Bundle and bindings were validated by
`wrangler deploy --dry-run` in CI. Promotion to the staging environment
(`npm run cf:deploy:staging`) requires the owner's `wrangler login`; no
credentials are handled in this environment, and no database or binding was
changed (SNIPER_MONITOR DO, both rate limiters, ASSETS preserved).

## 12. Production deployment readiness

Ready for owner review and merge. Code is additive and backward-compatible
(store snapshot gains one field; scanner guard gains an opt-in force flag;
notification change is a preference with safe defaults). Production publish
remains owner-gated per standing policy: merge PR #238, run
`npm run check:markets` on the PC, then promote via the staging command.

**GitHub:** PR #238, repair commit `4dbe480`, import fix `7ba5e3b`,
compact-table fix `90aa306`, branch `arena/0a741368-shelrickteck-analysis`.
