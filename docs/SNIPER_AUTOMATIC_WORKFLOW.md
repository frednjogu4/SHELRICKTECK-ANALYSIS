# Automatic Sniper workflow — analysis extension

> Historical browser-analysis increment (b6eb0c3a5d309). The later, explicitly SIGNALS ONLY request is implemented by the backend worker/persistent SSE service documented in [SNIPER_DURABLE_SIGNAL_SERVICE.md](SNIPER_DURABLE_SIGNAL_SERVICE.md). Its current readiness and acceptance limits take precedence for that service. This historical document is not a claim of automatic trading or backend persistence.

## Scope and completion

The user's requested outcome is the whole Sniper workflow being automatic, including trading. **That overall outcome is NOT COMPLETE.** This increment implements automatic detailed analysis, not an execution system. DEMO and REAL entry/modify/cancel/close remain locked. No order request, account activation, broker acceptance, terminal-permission change, STOP reset, risk-policy change, push, merge or production deployment was performed.

Current build: **b6eb0c3a5d309**. This supersedes the analysis-only scanner package b065daa006e9a, not the owner's confirmed installed build. Installation on the owner's Windows PC remains unverified.

## What is now automatic after explicit switch-on

1. Watchlist or all 26 supported catalogue symbols are read by the bounded scheduler.
2. The existing shared M1/M5/H1 strategy produces its actual BUY/SELL/WAIT/unavailable result. No signal or trading permission is synthesized.
3. For a recognised MT5 or Deriv-public source, the same detailed analysis path used by the manual Analyze button automatically requests **M1, M5, M15, H1, H4 and D1** supplemental history and computes the existing indicator/level evidence. Missing timeframes remain UNAVAILABLE; the supplemental evidence never overrides the shared strategy's WAIT decision.
4. If the scanned symbol is currently selected, its selected-timeframe chart is requested and validated automatically. The chart's overlays, technical indicators, support/resistance and volatility tiles follow actual validated history. No manual Analyze click is required for these steps.
5. Source-labelled results and rankings update through the existing Command Centre. Another cycle starts 30 seconds after the whole current cycle completes, not per tick.

Use **All supported markets** for all-catalogue coverage. The initial scope remains My watchlist to preserve existing settings/selection semantics. A symbol outside the chosen scope is not repeatedly scanned. Selecting a symbol or chart timeframe still permits the existing read-only chart request; the Analyze button remains available as an optional manual refresh.

Six histories per eligible symbol increases provider traffic and cycle duration. At most two **market operations** run concurrently, but a market's existing proof collector requests up to six timeframe histories in parallel. This is not a two-HTTP-request global limit or guaranteed real-time refresh. Provider limits/errors remain real failures, not permission to retry without bounds or invent evidence. Base scan, proof and automatic chart are retained within the scheduler's outstanding operation; timeout stops scheduling and pending operations retain their slots until settlement.

## Context and provenance

- `src/sniperread.js` is a shared read-only evidence reader injected into both automatic and manual analysis. It copies base results rather than mutating shared readings.
- MT5 proof uses the exact resolved broker symbol already supplied by the base analysis. It does not guess suffixes or fall back silently to public history.
- Public-provider proof uses only the recognised labelled public source. Unknown/error/inconsistent fallback sources receive no invented proof.
- Stop/account/universe/generation context is checked before base requests, before supplemental reads, after completion and before automatic chart publication. Already-issued reads cannot necessarily be cancelled; late results are discarded.
- OFF at mount/reload; account/scope changes, hiding the tab and leaving Sniper stop automatic polling. Explicit start remains required. No unattended background/server worker or persistent trade activation is introduced.
- Missing news clearance, unresolved XAU/USD mapping, unavailable broker/account/risk evidence and existing execution denials remain genuine blockers. The news/calendar panel still uses its existing external-data lifecycle; this change is not a new news service or proof of news clearance.

## What remains before automatic trading

Account-bound activation and independently enforced permissions; durable risk/exposure reservations; verified supported-broker adapters; idempotent execution and unknown-outcome reconciliation; protective-order lifecycle; trustworthy position/P&L and exit ledger; separate controlled DEMO acceptance before any separately approved REAL activation. These cannot be replaced by enabling a UI flag. No claimed profitable/instant fills or exits.

## Verification

- Focused scheduler/Command Centre/evidence-reader tests: **53 passed**, all broker/history evidence synthetic (`/tmp/sniper-full-auto-targeted-final.log`). Includes all six production proof requests with one deliberately missing timeframe, exact source routing, account/stop revocation, automatic chart without Analyze, and discarded late chart/base results.
- Initial new-test run failed: two automatic chart cases unintentionally selected fixture-default XAU/USD while their watchlist contained only EUR/USD; one new test file also had unparenthesized async arrow defaults. Corrected the new fixture configuration/syntax, without weakening any assertions or changing production scope behavior. Initial log retained at `/tmp/sniper-full-auto-targeted.log`.
- Frozen-build Python regression: **228 run, 226 passed, 2 skipped**; uses test fakes, not broker acceptance.
- Offline built Chromium desktop/mobile: **2 checks, 0 page errors**, 26/26 symbols in both viewports, unavailable data explicit, execution locked, no financial-write requests, OFF after stop/reload, unrelated storage preserved. Evidence: `verification/sniper-auto-scanner-browser.json`. This is offline UI verification, not live data acceptance.
- Full pipeline **passed (exit 0)** with all **144 Node test files**, concurrency 2 and unchanged network guard: **402 smoke passed; 1371 Node tests / 1370 passed / 0 failed / 1 skipped; 14 Worker passed; Wrangler dry-run passed**. No files/cases were excluded or timeouts/assertions relaxed. Log: `/tmp/sniper-full-auto-verify.log`. The earlier build's default-concurrency timing failure remains retained in the historical scanner report; default-concurrency CI has not been revalidated here.
- Nine bridge artifacts equal dist; both ZIPs pass parity; `git diff --check` passed; all three protected release/entry policy hashes are unchanged. No runtime-private paths found in either ZIP.

## Package delivery

Both canonical ZIPs have been refreshed and verified against the frozen build.

- LOCAL: 2,650,058 bytes, SHA-256 `f8fdd8482c17c0278a542a0f784127c4c94cda8b18e8e0f224552be82370badc`.
- DEMO: 2,649,494 bytes, SHA-256 `acd505fc42e892cc0a6615f6a1ef63abb5e42f4a7c9e91a5e96a1b7180a900d5`.
- Private LOCAL review delivery: [SHELRICKTECH_AUTOMATIC_ANALYSIS_ONLY_b6eb0c3a5d309.zip](https://drive.google.com/file/d/1XVckYvZSDA7IQDSI4IpCIPbk0wlgkfI1/view?usp=drivesdk). Permission listing confirmed one owner permission only; no public sharing was created.

Source remains local/uncommitted/unpushed on the current fixed branch; delivery is not installation or deployment. Follow `START_HERE_LOCAL_PACKAGE.txt` inside the eventual review ZIP: preserve private runtime, back up first, explicitly target the intended installation, use the downloaded ZIP override and inspect the dry-run. Ordinary GitHub-main updater does not retrieve this unmerged scanner extension.
