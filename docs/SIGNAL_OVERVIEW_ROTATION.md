# Signal-driven market overview

> **Superseded (14 Dec 2026):** the Sniper Entry interface described here was replaced by the single read-only Sniper Entry dashboard. Modules and tests named below that were removed are listed in [`SNIPER_ENTRY_REDESIGN.md`](SNIPER_ENTRY_REDESIGN.md). This file is kept as a historical record.

The Automatic market scanner now advances the actual **Market overview** selection, chart, provenance and shared assessment, rather than refreshing only one selected chart.

## Use

1. Open **Sniper Entry / Command Centre** and start the automatic scanner. In continuous-backend mode, its scanner must be enabled and the signal stream connected.
2. With **Pause overview** visible, the overview follows eligible BUY/SELL markets. The initial list is ordered by the existing analytical ranking (browser scans), or newest setup (continuous signals). It moves through the list cyclically, with an eight-second dwell **after the chart read settles**.
3. **Next signal →** advances without waiting. **Pause overview** freezes automatic selection; **Resume overview** resumes it.
4. Manually selecting a market, changing its chart timeframe, panning or zooming pauses following, so inspection is not interrupted.
5. Browser rotation stops when scanning stops, the view is left or the page is hidden. Continuous backend scanning itself is unaffected by presentation navigation; a returning visible page can resume following its connected stream.

## Signal and chart rules

- Only supported markets in the active scanner scope are eligible. Each market appears once per rotation, even when the backend has setups on several timeframes.
- Browser candidates must have fresh BUY/SELL evidence and the existing validated reference plan with analytical RR ≥ 2. WAIT, unavailable, future and stale readings do not become signals.
- Continuous candidates must be active SIGNALS_ONLY records with executionEligible false, valid direction/price/target ordering, current closed-bar evaluation, unexpired lifetime and RR ≥ 2. Historical, expired, ambiguous, invalidated or terminal records are excluded. The newest eligible setup per market supplies the display label.
- Continuous breakout signals remain separate from the canonical M1/M5/H1 assessment. Consequently a backend BUY overview label may coexist with a canonical WAIT assessment. The source and setup timeframe are displayed explicitly; neither overrides the other.
- With only one eligible market the UI says so; with none it explicitly waits for fresh signals instead of inventing another setup. The selected chart can still show independently valid candle context; it is not presented as a new signal.
- Chart publication retains selected-market, request-version and account-scope checks. Automatic selections additionally require current visible/active following state and a still-eligible signal. Late results after stop, hide, navigation, disposal or superseding selection cannot populate the automatic chart.
- Rotation never overlaps an existing chart read, never starts the scanner, does not change backend configuration and does not write temporary automatic selections to saved device preferences. A stopped/paused timer is cancelled.

## Verification

Current evidence is in `docs/verification/sniper-overview-*`. It includes focused deterministic tests, desktop/mobile Chromium tests using explicitly synthetic signals and candles, built-UI unavailable-provider checks and release/package checks. These are software/presentation checks, not broker or real-market performance evidence. Browser source-module rotation checks and built-UI unavailable-provider checks are identified separately.

Both canonical LOCAL and DEMO update ZIPs are refreshed from the built sources. Earlier historical-backtest acceptance files remain snapshots of their own increment; their old package hashes are not claims about these updated archives.

## Safety and limits

No order submission, amendment, cancellation, close-all, broker login, STOP reset or terminal-permission change is introduced. Protected policies and existing DEMO/REAL readiness gates remain unchanged. No live-data connectivity, profitable outcome, broker acceptance or seven-day verification is claimed. A slow/unsettled chart request postpones rotation rather than creating overlapping requests. This change is not a production deployment or owner-Windows installation test.
