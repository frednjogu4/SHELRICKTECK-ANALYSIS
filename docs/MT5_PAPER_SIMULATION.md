# Offline local MT5 loop-contract simulation

## Run

From the project/update-package folder, with Node installed:

```text
npm run simulate:mt5
```

Or run directly:

```text
node scripts/simulate-local-mt5.mjs
```

No MT5 installation, account login, API token, provider, or running application server is needed. The command accepts no account, terminal, URL, credential or external-file arguments. It reads only the bundled `scripts/fixtures/mt5-paper-session.json`, prints a JSON report, and exits with its virtual session OFF. It does not create runtime/journal files or read your `.env`, private history, settings, account bindings or STOP file. Existing runtime services are not restarted.

## What this implements

This exercises the coordinator’s transport-neutral loop contract, not the native MT5 wire protocol, a terminal connection or broker `order_check`.

A standalone synthetic adapter, confined inside `scripts/lib/mt5-paper-simulation.mjs`, exercises the existing continuous-loop contract against scripted account, catalogue, signal, risk/cost, position, close and settlement responses. A deterministic synthetic clock and in-memory scheduler drive the coordinator automatically; there is no actual broker/terminal transport. Only the labelled report is exported from the runner, not the adapter, its hypothetical engine policy, journal or authorization callback.

The simulated engine uses a fixed fake DEMO binding, `PAPER_SIMULATION_ONLY`, and only `PAPER_*` symbols. Its synthetic risk review separately exercises the previously requested REAL-account requirements (2% of synthetic equity, no separate $5 cap, one open position account-wide, saved/protected daily-loss budget). This does not assert anything about a real account. The fixture's equity, daily-loss limits, costs, prices, strengths, timestamps and outcomes are **illustrative synthetic values**, not the owner's saved settings, broker facts, live signals or financial advice.

The bundled example contains two fake paper symbols; it does not establish real Exness catalogue coverage. The fixture completes one scripted cycle, then the virtual session is OFF. Its close trigger and final scripted settlement differ intentionally: a target does not guarantee exact realized proceeds. A pending/unverified history result does not count a completed cycle; an uncertain entry/close is not blindly replayed. STOP/OFF, stale or missing evidence, incomplete scans, pending orders, existing account positions and failed risk checks prevent further paper execution.

## Report interpretation

Every report has:

- `simulationOnly: true` and `executionAuthorized: false`.
- Explicit synthetic provenance and limitations.
- `simulatedCycles` / `simulatedNetUsd`, never a claim of real broker fills or profits.
- A fully labelled paper ledger; its event clock is the fixture clock, not live UTC market time.
- `virtualSessionEnabled: false` on return, including after an incomplete cycle.
- Reconciliation status for uncertain or still-open virtual positions.
- `journalKind: VOLATILE_SYNTHETIC_ONLY`: journal ordering is exercised, **not** real durable-storage guarantees.

`SIMULATED_CYCLE_COMPLETED` means only that the scripted protocol exercise completed. It does not mean MT5/Exness connectivity, authorization, production risk validation, live strategy performance or deployment acceptance has passed.

## Safety boundary

This is an **offline protocol/risk-flow harness**, not a live MT5 adapter, a terminal connection, a broker DEMO-account execution client, or an auto-trading-enabled release. It is not registered in the HTTP app and adds no browser trading switch or activation endpoint. The current production release flags and REAL execution block remain unchanged. No actual order, modification, cancellation, closure, permissions change, account switch or STOP reset is performed. No production safety check has been removed or bypassed.

The existing runtime and requested requirements still need a separately engineered and verified local integration before any live-readiness claim. Test-only synthetic evidence must never be reused as real authorization. Planned stop risk cannot guarantee realized loss in a real market.

## Files and verification

- CLI: `scripts/simulate-local-mt5.mjs`.
- Isolated runner: `scripts/lib/mt5-paper-simulation.mjs`.
- Explicit synthetic fixture: `scripts/fixtures/mt5-paper-session.json`.
- Regression tests: `tests/platform/mt5-paper-simulation.test.mjs`.
- Example report: `docs/audits/MT5_PAPER_SIMULATION_EXAMPLE.json`.
- Focused simulation + unchanged loop/risk suites: **54 passed, 0 failed** (`/tmp/mt5-paper-focused.log`). This includes CLI execution from a temporary folder with a canary `.env`, no runtime files written, no account-option acceptance, and unchanged production release flags.
- Full Python unit discovery: **221 tests / 219 passed / 2 skipped**, with broker behavior mocked (`/tmp/mt5-paper-python.log`).
- Both update ZIPs: exact simulator/fixture/source parity, plus successful execution after extracting only the simulator and its built-in-only dependency chain into temporary folders **without node_modules, MT5 or a server** (`/tmp/mt5-paper-zip-runtime.log`).
- Distribution and PC mirror checks: **11 distribution files** and **9 mirrored PC files** passed; both ZIP parity checks and `git diff --check` passed.
- Full `npm run verify`: **FAILED (exit 1)**, log `/tmp/mt5-paper-verify.log`. Build and 402 smoke checks passed; **1,274 Node tests / 1,273 passed / 0 failed / 1 skipped**. The subsequent Worker runtime suite had **13 passed / 1 failed**: `the Cloudflare rate-limit binding answers 429 with Retry-After once the budget is used` received **500 instead of 400** for an empty scan request. The chained Wrangler dry-run was not reached. No Cloudflare Worker source or existing tests were changed by this task.
- Unchanged isolated Worker rerun: **14/14 passed** (`/tmp/mt5-paper-worker-isolated.log`). The cause of the differing full-run result is unconfirmed. This isolated pass does **not** replace the failed official full-run outcome; broader verification remains **HOLD**.
- Separate Wrangler deployment dry-run: passed (`/tmp/mt5-paper-dry-run.log`); no actual deployment occurred.
- Structured results and source/package hashes: `docs/audits/MT5_PAPER_SIMULATION_VERIFICATION.json`.

**Outcome:** offline synthetic loop-contract simulator implemented and tested; the broader full verification run is not green. No live integration or execution readiness is claimed.

Existing work was preserved. The pre-change package file and working-tree patch are backed up under `.arena/mt5-paper-before/`. No existing test assertions were weakened or changed.
