# Sniper Entry V2 Intelligence Terminal: Specification

Status: **Approved** by the owner (spec v0.1). Open questions in section 9 use the defaults listed there until answered.

## 1. Goal

Turn the existing Sniper Entry (`#view-automation`) into one market-wide intelligence terminal. The single controller is `src/sniperdashboard.js`, with six tabs. It reads from existing shared analysis services and adds no new signal engine.

## 2. Non-goals and hard constraints

- No broker order submission, no automated closures, no new order paths.
- Preserve `PAPER_ONLY` and `ANALYSIS_ONLY` restrictions exactly.
- Demo and Real identity contexts. Real is strictly read-only. Identity, mode and connection are shown; balance, equity and leverage are not.
- No hard-coded market values in production. Fixtures are for tests only.
- Preserve current functionality and production data. The Markets scanner (`view-markets`), Sniper Alerts (`view-sniper`) and the strength matrix are not changed.
- Palette: `#0A0E16`, `#10151F`, `#141A26`, `#1A2130`, gold `#E0B45C`, green `#2ECC8F`, red `#F0616D`.

## 3. Tab structure

| Tab | Owner after change | Source |
|---|---|---|
| Overview | `sniperdashboard.js` | Market-wide summary, health, account, top signals |
| Scanner | controller shell, `sniperdesk/scanner.ts` engine | Multi-market scan results |
| Orders & risk | controller, own panel | SL, TP and volume estimates |
| Sniper desk | controller shell, `sniperdesk/desk.ts` engine | Demo execution and house decisions |
| Performance | controller | Outcome history |
| System | controller | App, API, database and market-data health |

**Decision (option A, owner-approved):** `src/sniperdesk/shell.ts` stays as the tab engine (six tabs, KPI strip, badges, keyboard and ARIA). `src/sniperdashboard.js` is the single owner: it mounts the shell once on first start, shows and hides it with its own lifecycle, and disposes it. `main.js` injects the shell factory and no longer mounts or drives it.

## 4. Acceptance criteria

- **P1 Overview.** Counts of BUY, SELL and WAIT across markets; strongest aligned signals; data freshness per market; connection and account status; health summary. Every figure has a source label and timestamp. Missing data shows "unavailable", never zero.
- **P2 Scanner.** Filters by market, timeframe and signal status. Deterministic ranking with a stated score. Each row shows status and data age. Stale rows are marked and never ranked above fresh rows.
- **P3 Signal cards.** Collapsed: instrument, direction, score, age, main reason. Expanded: per-timeframe evidence, levels, and why a signal was held back. A WAIT card names the blocking condition. Confidence shown only when within 0–100.
- **P4 Timeframes.** 1D, 4H, 2H, 15M, 5M, 1M, each with its own bias and cross-timeframe alignment.
- **P5 Indicators.** EMA, SMA, RSI, MACD, ATR, Bollinger Bands, Parabolic SAR, market structure (existing SMC engine), Fibonacci. Insufficient candles yield `null`, never an estimate.
- **P6 Orders & risk.** SL, TP and volume shown with formulas, inputs and assumptions. Volume labelled as an estimate. Inconsistent levels are rejected, not displayed.
- **P7 Desk and MT5 Bridge.** Embedded in their tabs with unchanged behaviour and restrictions. No duplicate execution surface.
- **P8 Performance and System.** Performance from recorded outcomes, labelled as price observations, not fills. System shows app, API, database and market-data status with last successful check.
- **P9 Responsive.** Desktop, tablet, mobile. Breakpoints 1180, 860, 560 px. No horizontal overflow at 360 px.
- **P10 Architecture.** Uses the palette and existing services (`analyzeTimeframe`, `scanSignalsPreferred`, `historyCandles`, `/api/health`, `/api/sniper/signals/*`, `bridge.bridgeStatus()`, `accountPresentation`).

## 5. Data and state

- `GET` endpoints only. Clock and signal age every 1 s; analysis every 60 s; history every 120 s. No polling while the tab is hidden.
- Generation guard discards stale responses.
- Selected instrument and timeframe saved to local storage.
- All text written with `textContent`.

## 6. Risk and sizing

- SL and TP derive from ATR and structure; the rule used is shown on the card.
- Volume estimate = risk amount ÷ |entry − SL|. The risk amount comes from the existing `riskgate` / `risklimits` modules, never a new constant.
- Missing or inconsistent levels show "DATA UNAVAILABLE" and no volume.

## 7. Testing and verification

1. Pure logic: view-model unit tests (status, ranking, freshness, level validation, SL/TP/volume math, indicator `null` rules).
2. Consolidation: one controller owns the shell; no duplicate binding to `#sniperDashboard`.
3. Regression: the nine Sniper platform suites (143 passing at baseline) must keep passing. `hosted-markets` needs an unbounded run (see status report).
4. Safety: Real is read-only; no order endpoint is reachable from the new UI.
5. Build: `typecheck` and `vite build` pass; tracked `dist/` restored after each build.
6. Screenshots at desktop, tablet and mobile, using fixtures clearly labelled as such.
7. Staging: requires Cloudflare credentials; not run in the development sandbox.

Each deliverable is labelled Verified, Partially Verified or Unverified.

## 8. Phases and rollback

1. Contract tests and view models (no UI change). *Phase 1 tests exist in `tests/platform/sniper-v2-terminal.test.mjs`.*
2. Controller consolidation: the controller owns the shell (option A, done). `shell.ts` is kept, not retired.
3. Overview and Scanner.
4. Signal cards, timeframe and indicator evidence.
5. Orders & risk.
6. Desk and MT5 integration, Performance, System.
7. Responsive pass and screenshots.

Each phase is a separate commit. Reverting the branch restores the current Sniper Entry.

## 9. Open questions and defaults

| Question | Default used until answered |
|---|---|
| Does the feed supply 2H, or aggregate it from 1H? | Aggregate from 1H, and label the result as aggregated. |
| Which markets enter the scanner? | Only instruments already in `INSTR`. |
| Risk-amount source for volume? | `riskgate` / `risklimits`. If unavailable, volume is not shown. |
| Fibonacci definition? | Swing high/low of the selected timeframe; standard retracement levels 23.6, 38.2, 50, 61.8, 78.6 %. |

## 10. Branch and publication

Written on the local branch `sniper-v2-intelligence-terminal`, uploaded by the owner as a Git bundle on 24 December 2026 and merged into the working branch at the owner's request the same day.

**Status:** phases 1 to 7 are built. No test is marked `todo` any more.

| Tab | What it shows now | Where it comes from |
|---|---|---|
| Overview | BUY / SELL / WAIT counts, the strongest six signals, six-timeframe agreement. The earlier single-market view is folded under "One market in detail". | `src/sniperterminalview.js` paints the scanner's own results |
| Scanner | Filters, ranking, expandable cards: levels, reason, evidence for and against, six timeframes, indicators, source and time | `src/sniperdesk/scanner.ts`, worded by `src/sniperterminalmodel.js` |
| Orders & risk | Stop, target and volume estimate with its arithmetic; what the account may do; the existing DEMO review below it | same two files |
| Sniper desk | The existing desk, plus a link to the MT5 Bridge Workstation on the Trade page | unchanged desk |
| Performance | Outcome tiles with sample size, history table | existing history service |
| System | Six health rows with the last success time | existing health checks, scan and bridge state |

**Decisions**

- There is one engine. The terminal files never decide a direction, a score or a level.
- 2H is a real series of the shared analysis service. It is not built from 1H.
- Ranking: current before expired, BUY / SELL before WAIT, then score. Ties keep the order the markets were chosen in.
- "Against it" adds the signal timeframe's own indicators that read the other way. They are shown, not scored.
- Units are hidden when the price currency differs from the account currency. Lots appear only with the broker's tick value, are rounded down and respect the bridge's lot cap.
- New surfaces are read-only for a Real account. The Sniper desk's own Real confirmations (owner decision of 18 December) are unchanged; whether to remove them is an open owner decision.
- `#/watch` is a separate PC-only page with its own scoring. It is now titled "Sniper Watch" and does not feed this page.

**Browser check:** `scripts/audit-ui-browser.mjs --views automation --tabs --clicks --modes signals,offline --sizes desktop,tablet,mobile,small` opens every tab at 1440, 820, 390 and 360 px, presses every control and saves screenshots. Its prices are synthetic.

**Corrections made while merging (phase 2):**

- The scanner starts before the dashboard. In the uploaded version the status strip painted first, so it showed no scanner data for about a second when the page opened.
- The dashboard is rebuilt after the browser restores the page from its Back cache. In the uploaded version the tabs stopped working and all sections showed at once.
- The read-only test now covers the whole Sniper Entry view, and the order-endpoint test reads files that exist.

**Rollback:** revert the phase 3 to 7 commit to return to phases 1 and 2, or also the merge commit to return to the page before V2. No settings, records or server code change.
