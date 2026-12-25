# SHELRICKTECK-ANALYSIS — Repository Review & Improvement Plan
**Date:** 2026-12-25 · **Branch reviewed:** `main` (via `arena/a3c9e72d-shelrickteck-analysis` draft PR evidence)
**Verdict:** NOT production-verified — merge blocked by 59 default Node failures (1519 passed / 59 failed / 1 skipped of 1579). Smoke 402 PASS, Python 242 OK, Worker runtime 14 PASS, audit clean.

---

## 1. What the project is

A read-only market-analysis dashboard (Express + Vite/React front end, Cloudflare Worker hosted subset, Python MT5 bridge legacy). Release policy `ANALYSIS_ONLY`, `executionAvailable: false`. The owner selected a 30-Nov-2026 application baseline with current safety locks retained — a hybrid of historical UI + modern backend, which is exactly where the failures come from.

## 2. The 59 failures cluster into 8 root causes

| # | Cluster | Root cause | Failing tests |
|---|---------|-----------|---------------|
| 1 | **View disposal races** | Async work (history/analysis/news) completes after its view is disposed (success/error/replaced) and still renders or queues reloads | 543–555 |
| 2 | **Hosted feed routing** | Inconsistent browser-vs-cloud Deriv reachability rules, no TTL reuse, silent feeds shown as live, per-request instead of batched cloud calls | 747–893 |
| 3 | **MT5 form/binding** | Browser password-manager autofill not supported on MT5 login forms | 970 |
| 4 | **Ticket sizing single-flight** | Ticket edited while specs fetch in flight; stale result applied; preview/send can carry different lots | 1025–1031 |
| 5 | **Pre-news dispatch** | Rescheduled/reversed releases create revisions but no dedupe; notifications can fabricate direction/confidence | 1137–1140 |
| 6 | **Restored demo adapter** | Restored controls use stale account/permission evidence; STOP latch semantics unclear | 1171–1173 |
| 7 | **Signal lease/command** | Expired/reversed/WAIT linked signals not rejected on manual re-check; card handler doesn't lock SELL | 1225–1226, 1249 |
| 8 | **Read-only presentation & honest status** | Controls reachable via programmatic events; TradingView pane fabricates state; pane titles render HTML | 1295–1319, 1352–1355 |

Plus 6 whole-file suite failures (sniper-analysis-ui, sniper-command-centre, sniper-overview, sniper-readonly-presentation, sniper-readonly-repair) — likely cascade effects of clusters 1, 2, 8.

## 3. Architecture problems (system level)

1. **No unified async-lifecycle primitive.** Every view re-invents cancellation; the Nov-30 UI predates the current lease/lifecycle expectations. → Introduce one `Lease` primitive everywhere.
2. **Feed access policy is scattered** across `marketdata.js`, `derivproxy.js`, `derivws.js`, `hostedscan.js`, `cloud.js`. → One `FeedRouter` owning source selection, TTL, backoff, batching, and reason reporting.
3. **Mutation-safety relies on UI state** instead of version tokens. → `SingleFlight` + versioned ticket guard.
4. **Read-only mode is skin-deep** (hidden/disabled attributes) — DOM events still reach handlers. → `ReadOnlyGuard` that neuters programmatic events and renders evidence-only status text.
5. **News/signal paths lack revision dedupe** keyed on release identity. → deterministic revision keys, typed read-only records, no fabricated fields.
6. **Demo/REAL adapter trusts stored evidence** instead of re-validating on restore. → fresh-identity fetch + masked display + STOP latch that owner restart acknowledgement never clears.

## 4. Improvement plan (implemented scaffold: `redesign/src/lib/`)

| File | Fixes clusters |
|------|---------------|
| `viewlease.js` — disposal-epoch lease; `guarded()` fetch-then-render helper | 1 |
| `feedrouter.js` — browser/cloud source policy, 60s TTL reuse, 60s browser backoff, batched single cloud request, per-symbol dedupe, staleness clock with withdrawal events, dual reason sentences | 2 |
| `singleflight.js` — keyed single-flight + version-token staleness; `TicketSizingGuard` rejects dispatch after mid-flight edits | 4 |
| `readonlyguard.js` — inert controls (disabled + pointer-events + click/dispatch/addEventListener interception) and evidence-only `statusLine` renderer (UNKNOWN/OFFLINE defaults, textContent only) | 3*, 8 |

*#970 (password-manager autofill) is a markup fix: add `autocomplete="username"` / `autocomplete="current-password"` and avoid `readonly`-before-focus hacks; the guard ensures the inert treatment doesn't fight autofill on the *login* form (only on read-only views).

## 5. Remaining work (needs the full checkout — not doable through read-only web fetch)

- Wire the four modules into `src/main.js`, `goldchart.js`, `marketstate.js`, `hostedscan.js`, `snipersignalpanel.js`, `tradingview.js`.
- Revision-dedupe for pre-news (#1137–1140) and signal-lease re-check (#1225–1226) — add a `RevisionLedger` keyed on (release id, revision no.); reject WAIT/reversal/offline/empty/expired linked signals at the command boundary.
- Restored-demo adapter (#1171–1173): re-fetch identity+permissions on every restore; mask account numbers; STOP latch cleared only by an explicit dual-step owner action, never by restart acknowledgement.
- Re-run the acceptance checklist in order (`npm ci` → audit → verify → python → verify:local → refresh check → diff check) in an isolated checkout and record evidence per RESULTS.md format.

## 6. Constraints of this review

This environment has no authenticated GitHub write access and outbound network to github.com git endpoints is blocked (clone timed out); GitHub's REST API was unreachable from the fetch proxy. File contents were read via raw.githubusercontent.com, so review depth is limited to docs, package.json, failure index, and directory structure — not every source file. The scaffold modules are self-contained and dependency-free; run `node --check` on each before integrating.
