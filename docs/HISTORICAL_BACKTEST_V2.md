# Checklist increment 1 — historical backtesting and risk hardening

**Broker DEMO OFF. REAL locked. No seven-day test started.**

This increment begins the five-item checklist supplied in `code-2 (2).sql`. It implements the offline historical engine and strengthens the existing risk boundary. It does **not** claim that all five checklist items, a verified Exness DEMO adapter, or conditional REAL activation are complete.

## Checklist status

| Item | Actual state |
|---|---|
| Risk module + logging | Existing v2 protected sizing/STOP/durable event journal retained; nonfinite confidence/timestamps, unknown STOP, fabricated confirmations and fractional exposure/loss-counter inputs now reject. Historical entries record equity, daily loss, risk budget, sizing, modeled outcomes and rejections. Broker-specific risk acceptance remains unverified. |
| Real backtest engine | Implemented: reads explicitly supplied historical candles; runs the v2 strategy chronologically; calculates modeled fills and results from OHLC/costs rather than assigning a scripted profit. No independently verified market dataset was available here, so empirical performance is **NOT_RUN**. |
| Exness DEMO execution | **Not implemented/activated in v2.** Requires a supported official MT5/provider interface, exact dedicated DEMO identity/server/product/permissions and independently authorized orders. No generic Exness sandbox URL is assumed or invented. |
| Seven-day forward runner | **Not implemented or started.** Offline history, fixture tests and seven synthetic daily reports cannot substitute for seven real-time broker DEMO days. |
| Gatekeeper | Existing code-owned REAL lock remains enforced. Full evidence validation and conditional promotion remain outstanding; neither CLI reports nor their statistical flags can unlock REAL. |

## New files and changed boundary

- `server/v2/history.js`: input validation, provenance labeling, immutable input digest and closed-candle-only multi-timeframe snapshots.
- `server/v2/backtest.js`: chronological historical strategy evaluation, next-bar execution, cost-aware risk sizing, pessimistic OHLC settlement, equity/drawdown and separate OOS/double-cost passes.
- `scripts/backtest-sniper-v2.mjs`: offline CLI, private report storage and fsynced report-before-completion audit. No feed/terminal connection is started.
- `tests/v2/backtest.test.mjs`: real module/CLI integration and adversarial fixtures, explicitly labeled synthetic. Existing tests are retained unchanged.
- `server/v2/risk.js`: rejects NaN/infinite confidence, missing/nonfinite signal times, unknown STOP state, unrecognized confirmation labels and fractional exposure/loss counters instead of letting JavaScript comparisons treat them as usable evidence.
- `package.json`: `backtest:v2` command.
- Generated v2 manifests/static copies and both canonical ZIPs are refreshed after source changes. No private research input/report/database is packaged.

## Usage

Requires Node 22.13+ and the complete current package:

```sh
npm ci
npm run test:v2
npm run backtest:v2 -- "C:\PRIVATE_DATA\history.json" M1
```

The second argument may be M1, M5, M15, H1, H4 or D1. Required histories are the entry timeframe **plus H1 and H4**. If the entry timeframe is H1/H4, no duplicate array is required.

The CLI validates the timeframe before journaling arguments and never downloads data, reads broker credentials, starts MT5, changes terminal permissions, creates a broker order or falls back to `syntheticSnapshot`. Missing/invalid input exits nonzero. Files are read only; the input is not rewritten.

Output is a random-UUID JSON report under:

```text
server/data/sniper-v2/research/<run-id>.json
server/data/sniper-v2/research/backtests.sqlite
```

The report includes the raw input-file SHA-256, separately labeled parsed-JSON digest, and strategy/history/config source hashes for reproducibility. The report is written with restrictive permissions and fsynced before `BACKTEST_COMPLETED` is appended to the separate WAL/FULL audit. POSIX parent-directory fsync is also performed; Windows directory-fsync semantics are not claimed. Concurrent ownership fails closed; existing audit/state is never deleted to force a run. Request/completion records contain content digests, not private input filenames or raw account credentials. Failed runs are recorded without echoing raw exceptions or input contents. These paths are excluded from Git and packages by the existing private-runtime rules.

## Input contract: `sniper-history-v1`

Top-level fields:

| Field | Requirement |
|---|---|
| `schema` | Exact string `sniper-history-v1` |
| `pair` | XAUUSD, EURUSD, GBPUSD or BTCUSD |
| `source` | MT5_EXPORT, DERIV_PUBLIC_EXPORT, OTHER_HISTORICAL or TEST_FIXTURE |
| `synthetic` | Boolean; TEST_FIXTURE requires true; historical export labels require false |
| `costs` | Exact six-key object described below; unknown keys reject |
| `frames` | Required timeframe arrays; at least 202 bars each; maximum one million per array |

Every candle must contain:

```text
{
  time: integer UNIX seconds, UTC timeframe-aligned opening time,
  open: finite positive price,
  high: finite positive price >= open/close/low,
  low: finite positive price <= open/close/high,
  close: finite positive price,
  spread: finite nonnegative spread IN PRICE UNITS, with positive implied bid prices throughout the bar,
  volume: optional finite nonnegative actual volume, or null
}
```

Real-history arrays containing future or still-open bars reject; test fixtures are explicitly labeled separately. Nonfinite modeled settlement/equity calculations fail rather than being serialized as false null profits.

Cost specification:

```text
{
  unitValueUsd: USD change per price unit per modeled unit (> 0),
  unitStep: permitted modeled-unit increment (> 0),
  minimumUnits: minimum modeled quantity (> 0),
  maximumUnits: maximum modeled quantity (>= minimumUnits),
  commissionPerUnitUsd: supplied round-trip USD cost per unit (>= 0),
  slippagePrice: supplied adverse slippage per fill IN PRICE UNITS (>= 0)
}
```

**Do not relabel MT5 spread points as price units, broker-server timestamps as UTC, or tick volume as actual volume.** Convert using verified symbol/clock specifications first. Broker H4/session boundaries may differ from UTC-aligned bars; they need explicit verified normalization/resampling, not a guessed offset. Tick volume may remain separate metadata, but this engine does not treat it as exchange volume. Source labels and cost values are owner declarations, not independent provider attestation.

Spreads are supplied per bar and applied as an OHLC execution assumption; they are not reconstructed tick-level bid/ask history. If reliable spread/cost information is unavailable, do not invent it to obtain a passing report. Supply de-identified candles/cost specifications, **not credentials or account identifiers**.

## Timing, fills and risk

1. Each decision receives only entry/H1/H4 bars whose closing times are <= that decision time. Future HTF candles are never exposed. Rolling windows are limited to the current and past 240 closed bars.
2. Signals are evaluated with the existing clean v2 confluence strategy. Its parameters/target construction are unchanged. Supplied historical execution costs independently revalidate the plan; trades that no longer satisfy net RR are rejected, not forced through.
3. A new entry can occur only at the **next contiguous candle's opening price**, with supplied spread and adverse slippage. No decision-candle fill and no deferred entry across gaps.
4. Exposure is capped at one modeled position. Entry sizing reserves round-trip commission plus adverse exit slippage, <=0.25% of current modeled equity and <=remaining 1% daily gross-loss budget. Exact entry equity/daily-loss/budget and planned monetary loss are retained per trade.
5. Three consecutive modeled losses block subsequent entries. UTC daily gross-loss accounting resets only on a new UTC day; gains do not erase previous daily losses. Research loss history does not mutate production STOP.
6. On an ambiguous bar touching SL and TP1, **SL is processed first**. An adverse opening gap exits at the worse of open and stop, plus slippage; stop prices are not guaranteed.
7. TP1 closes the entire modeled position. TP2 remains a plan level; partial execution/trailing is not claimed. An open position at the segment's last bar is explicitly marked to market with costs.
8. The chronological split defaults to 75% in-sample / 25% OOS. OOS starts with fresh account/position state but can use earlier candles as indicator warmup. A second OOS pass doubles supplied spread, slippage and commission; it is recomputed, not assigned.

No OHLC model can establish actual broker fill rate, latency, stop execution, bid/ask path ordering or order acknowledgement behavior. Modeled gaps can exceed planned monetary risk; realized-loss guarantees are not claimed.

### Important session-calendar limitation

The current v2 analyzer still rejects rolling H1/H4 windows containing any candle gap. Normal forex weekend/session closures therefore can yield **zero trades**, especially over a 202-bar H4 warmup. This increment does not fabricate weekend candles or weaken that guard. A verified broker session calendar and calendar-aware integrity validation are outstanding before claiming functional Exness forex strategy acceptance. The decision trace retains the actual `CANDLE_GAP` reason. UTC-boundary normalization is a separate outstanding requirement for broker-server-aligned H4 exports.

## Reports and statistical flags

Reports include trades, equity/risk evidence, linked signal-candle times, decision traces, rejection counts, win/loss/expectancy, profit factor, closed-equity and modeled adverse-equity drawdown, IS/OOS and double-cost results. No-trade win rate/expectancy and zero-loss profit factor are null with an explicit denominator state—not fabricated 0%, infinity or a perfect record.

`statisticalCriteriaMet` checks the measured OOS subset: >=200 trades, WR >=55%, PF >=1.5, modeled drawdown <=10%, positive expectancy and positive doubled-cost OOS result. It is **not full release acceptance**. Source attestation, three-year coverage, multi-fold walk-forward, parameter optimization controls, Monte Carlo, dedicated DEMO evidence and owner authorization remain unverified/unimplemented. `realEligible` and `brokerDemoEvidence` are always false.

There are **no actual market-performance figures** in this increment's acceptance evidence. Unit tests use synthetic fixtures to validate arithmetic, chronological causality and guards. One test uses the actual default confluence engine to derive a trade from a labeled fixture without injecting a signal; its P&L is still not market evidence.

## Tests and evidence

Final results: `docs/audits/HISTORICAL_BACKTEST_ACCEPTANCE.json` and `docs/verification/checklist-backtest-regression.txt`.

Coverage includes malformed/missing data, order/duplicates/OHLC, source labels, costs/credential-field rejection, all required closed-timeframe slicing, future-data perturbation, next-open fills, gaps, both-hit SL priority, BUY/SELL exits, computed double-cost runs, fresh OOS state, protected sizing/daily budget, three-loss halt, numeric risk rejection, private real CLI/audit integration and no synthetic fallback.

Intermediate test failures and two interrupted verification attempts are retained. Those attempts were restarted for additional risk/data guard hardening and are not labeled full passes. Final current-source focused tests also cover the CLI argument allowlist before audit persistence.

Intermediate test failures are retained. An isolation fixture originally contained incidental earlier strategy signals; preceding fixture bars were adjusted to isolate the intended final breakout rather than loosening the one-trade assertion. A later test incorrectly assumed a fixed dollar risk cap after equity growth; it now independently reconstructs equity and asserts the actual protected 0.25% current-equity and remaining daily budgets. No existing test or financial guard was weakened.

## Rollback and next prerequisites

Before this increment, source and both ZIPs were backed up privately under `.arena/checklist-before/`; that scratch directory is not an owner-data backup or permanent external archive. Source baseline is commit `359f670`.

Rollback code only. Retain all private historical inputs, report JSON, research DB/sidecars, financial journals, account bindings and STOP state. Do not remove a research ownership marker to bypass uncertainty.

Next, provide verified de-identified UTC historical data and symbol/cost metadata for an empirical run. Dedicated Exness DEMO integration requires an owner-controlled Windows/MT5 or supported provider runtime, privately verified exact DEMO identity and separate bounded per-order authorization. Do not send passwords/tokens in chat. Seven-day execution acceptance cannot begin merely because this offline engine or a synthetic test passed.

## Verification snapshot

Release ID: **`v2-9f3e4a2522058267`**.

- Final full verifier exit **0**: Node **1,605 passed / 1 skipped / 0 failed**; Python **232 passed / 2 skipped**; smoke **402**; Worker **14**.
- Final current-source v2 tests: **93/93**. CLI argument-privacy hardening is additionally covered by the latest focused rerun and extracted research-package test after the full run began.
- Extracted LOCAL ZIP offline research CLI: **2 checks** for actual packaged startup, honest no-trade metrics, source/input/report hashes and private durable receipts. Fixtures only—not real performance.
- Existing extracted v2 runtime regression: **4 synthetic checks**, retained separately as `checklist-backtest-runtime-package.json`.
- Build, Wrangler **dry-run**, package/PC parity and source hashes passed. Protected policies unchanged **3/3**. Both ZIPs exclude private runtime.

Exact package hashes and scope: `docs/audits/HISTORICAL_BACKTEST_ACCEPTANCE.json`. **All statistical market performance and broker DEMO acceptance remain unverified.**
