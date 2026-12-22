# ORB + SMC research module — engine and API reference

**Status: analysis only.** Every route, engine and panel described here is read-only.
`server/lib/release_policy.json` is `ANALYSIS_ONLY` with `executionAvailable: false`;
`mountOrbApi` refuses to serve when the mounted release policy is anything else
(`503 orb_policy_mismatch`). No code in this module can place, modify or close an order,
and no route writes to the store.

---

## 1. Layout

```
server/lib/orb/          PART A — opening-range engine
  timezone.js              IANA wall-time → UTC, DST gaps/folds named, never guessed
  sessions.js              session windows per instrument category, governing vs context
  range.js                 the N-minute opening range from closed candles + its history
  breakout.js              breakout attempts, confirmation (CLOSE/WICK), retests, false breaks
  quality.js               range trustworthiness: width class, volatility state, reliability
  bias.js                  daily bias from independent evidence, with coverage
  orb.js                   the report: verdict + scanner row (orbSummaryRow)

server/lib/smc/          PART B — smart-money engine
  liquidity.js  displacement.js  structure.js  fvg.js
  plan.js       sequence.js      setupId.js    engine.js

server/lib/orbsmc/       PARTS C + D — the two engines brought together, and tested
  combine.js             classification that keeps both reads separately identifiable
  card.js                the universal signal card (19 mandated fields)
  backtest.js            walk-forward, out-of-sample-only validation
  index.js               the public barrel: import from here, not from individual files
```

Indicators are **not** reimplemented. `server/lib/indicators.js` (`emaSeries`, `rsi`, `macd`,
`atr`, `findLevels`, `fibonacciAndLevels`) and `server/lib/indicators.ext.js`
(`wilder`, `adx`, `sessionVwap`, `swingLevels`) are the single source of truth; the SMC
engines import them and `server/tests/orb-range.test.mjs` fails the build if a local
`function rsi(` / `function atr(` / `function ema(` reappears under `server/lib/orb`.

```js
import { analyzeInstrument, analyzeCombined, buildSignalCard } from './lib/orbsmc/index.js';
```

---

## 2. HTTP surface

Mounted by `server/app.js` (`mountOrbApi(app, { dataFeed, config, releasePolicy, log })`)
before the news-intelligence routes. All bodies are JSON; all responses carry
`analysisOnly: true`, `executionImplied: false` and the standing `disclaimer`.

| Route | Method | Purpose |
|---|---|---|
| `/api/orb/config` | GET | shared vocabulary: timeframes, durations, classifications, sequence statuses, mandated card fields, every engine default, session definitions |
| `/api/orb/sessions` | POST | session windows for one instrument *today*, with DST offsets and the current session label |
| `/api/orb/analyze` | POST | the PART A report: ranges, breakouts, quality, bias, verdict, evidence, plus a nested `summary` row |
| `/api/orb/smc` | POST | the PART B report: liquidity map, sweeps, setups with plan and sequence |
| `/api/orb/combined` | POST | PART C: `{ combined, card }` — classification with both engine reads intact |
| `/api/orb/backtest` | POST | PART D: walk-forward, out-of-sample metrics, per-regime breakdown, slippage sweep |

Requests to the four analysis routes share one body:

```json
{
  "symbol": "EUR/USD",          // any alias resolveSymbolInput accepts
  "timeframe": "5M",             // label or seconds; 300 / '5m' / '5M' are the same request
  "bars": 700,                    // clamped per route (analyze/smc/combined 120–1000, backtest 200–1500)
  "durations": [15, 30],          // opening-range minutes; unsupported values fall back to [15]
  "sessionId": "london",          // optional anchor; the governing session is used when absent
  "category": "forex",            // optional, otherwise taken from the instrument map
  "newsEvents": [], "accountBalance": 10000, "platformRisk": {}, "config": {}
}
```

`/api/orb/backtest` additionally accepts `methods` (`CLOSE`/`WICK`), `strategies`
(`ORB`/`SMC`/`COMBINED`), `folds` (1–8), `oosFraction`, `stepBars`, `warmup`,
`accountBalance`, `pipSize`, `costs` and `regimeFilter`.

### Response and error contract

| Situation | Status | `error` |
|---|---|---|
| unknown instrument, blank or punctuation-only symbol | 400 | `invalid_symbol` |
| timeframe the feed does not serve (`'7M'`, `'1w'`, `91`) | 400 | `invalid_granularity` |
| fewer than 40 candles returned | 422 | `insufficient_history` |
| feed/provider failure | 503 | `feed_unavailable` … with *"Market data unavailable for this request. No analysis is invented."* |
| `AURUM_ORB_ENABLED=false` | 503 | `orb_disabled` |
| release policy is not `ANALYSIS_ONLY` | 503 | `orb_policy_mismatch` |
| over the rate limit | 429 | `rate_limited` |

Provider error text never reaches the response: `safeMessage()` forwards an engine code or
one whitelisted phrase and suppresses everything else. Diagnostics (`server/orbapi.js:90`)
log `{path, code, message}` only; the stack is included **only** when `AURUM_ORB_DEBUG=true`,
and only to the server log.

### Environment

| Variable | Default | Effect |
|---|---|---|
| `AURUM_ORB_ENABLED` | `true` | `false` takes all six routes down with `503 orb_disabled` |
| `AURUM_ORB_RATE_PER_MIN` | `12` | shared allowance across the five POST routes (`GET /config` is unlimited) |
| `AURUM_ORB_DEBUG` | `false` | server-log stack traces on rejected ORB requests |

All three are read through `configFromEnv` (`server/app.js:88`), so a test or a self-hoster
can raise them per process.

---

## 3. What the engines guarantee

These are behavioural guarantees, each pinned by a named test, not aspirations:

* **Closed candles only.** A candle counts as finished only when the series holds a later one.
  No engine reads a candle that has not closed, and no later candle is ever used to score an
  earlier decision — the backtest states it as
  `guards.lookAhead = 'Engines see candles[0..i] only; fills start at bar i+1.'`
* **Sessions come from the clock, not a constant.** London's 08:00 open is 07:00Z under British
  Summer Time and 08:00Z after; a wall time inside a DST gap is reported `gap: true, shiftedByMinutes`,
  a wall time inside a fold `ambiguous: true`. 24/7 products get `no_session_defined_24_7` and
  **no range is claimed for them**.
* **A wick is not a breakout.** Wick-only breaches are counted (`counts.wickOnly`,
  `breakouts.wickBreaches`) and never promoted; confirmation requires a close beyond the level
  (or `WICK` mode, which is labelled as such everywhere it is used).
* **Engines stay separable.** `combined.orb` and `combined.smc` are the untouched PART A / PART B
  reports; `combined.agreement` is `ALIGNED`, `PARTIAL`, `SINGLE_ENGINE` or `CONTRADICTORY`. When
  they disagree the layer says `ENGINES DISAGREE` and issues **no** combined classification.
* **An invalidated or expired sequence cannot support a classification** (`smcLive` in
  `server/lib/orbsmc/combine.js:73`).
* **Daily bias never vetoes confirmed evidence** — it is displayed alongside, and a conflict is
  listed under `BIAS CONFLICT`.
* **Plans obey placement rules.** A stop that is not beyond the swept liquidity or an entry that
  is not inside the gap is returned as `{ rejected: true, code, reason }` and the card's level
  fields stay `null`. `tp3` is `null` unless nearer liquidity pools exist beyond `tp2`
  (`TP3_UNAVAILABLE`).
* **Confidence is coverage, not probability.** `card.confidence` is the evidenced share of the
  mandatory sequence after per-engine penalties; a short ORB history does not discount a
  completed SMC sequence and vice versa.
* **The card declares what it lacks.** Every one of the 19 `REQUIRED_FIELDS` is present on every
  card; the uncomputed ones are `null` and named in `card.missing`.
* **Backtests refuse to over-claim.** Out-of-sample metrics only (`metricsOos` is the headline),
  every fold reported including empty ones (`guards.survivorship`), a per-fold `inSampleNote`,
  a `warning` on any configuration with fewer than 30 out-of-sample trades, no
  `recommended`/`best`/`selection` field anywhere, and stop-before-target resolution inside a bar
  (`resolutionRule`).

---

## 4. The panel

`src/orbintelligence.js` renders the read-only panel **inside the existing Strategy Backtesting Lab
view** (`#orbIntelHost` at the end of `#view-backtest` in `index.html`, mounted by
`ensureOrbIntelligence()` and shown by `syncOrbIntelligence('backtest')` in `src/main.js`). It is not a
top-level view and adds no navigation entry. The Market state page was considered and rejected: its
tests pin that page to a single control (`['Read again']`), which is an intentional limit on how many
things a description page may ask you to do.

* It calls only `/api/orb/config|sessions|analyze|smc|combined|backtest`; `main.js` refuses any
  other path before it reaches `api()`, and the module's own default transport refuses it too.
* Levels are printed from the payload. A field the engine did not compute renders
  `not available` and is additionally named in a "not computed … left blank rather than guessed"
  line. A failed read replaces the whole panel with the reason — no stale levels survive it.
* `safeReason()` maps the API codes to sentences and passes through only a bare `snake_case`
  code, so raw provider text (account numbers, login names) cannot be painted.
* Three standing disclaimers are always rendered, including *"Confidence is the share of the
  mandatory sequence that is evidenced, not a probability of profit."*
* The static copy contains no button at all; the only controls are the three selectors,
  "Read again" and "Validate out-of-sample".

---

## 5. Tests

| File | Tests | Covers |
|---|---|---|
| `server/tests/orb-sessions.test.mjs` | 11 | timezones, DST gaps/folds, session windows, 24/7 refusal |
| `server/tests/orb-range.test.mjs` | 27 | range construction, history, quality, indicator reuse |
| `server/tests/smc-flow.test.mjs` | 28 | liquidity→displacement→BOS→FVG→plan→sequence, rejections |
| `server/tests/orb-smc-combine.test.mjs` | 16 | classification vocabulary, engine independence, card |
| `server/tests/orb-smc-backtest.test.mjs` | 22 | walk-forward invariants, regimes, slippage, no over-claim |
| `server/tests/orb-api.test.mjs` | 12 | routes, status codes, rate limit, kill switch, no store writes |
| `tests/platform/orb-intelligence.test.mjs` | 24 | panel view model, escaping, jsdom mount, static wiring |

Run one file:

```
node --import ./scripts/test-network-guard.mjs --test-reporter=spec server/tests/orb-range.test.mjs
```

See `VERIFICATION.md` in this folder for the full-suite counts and the pre-existing failures
that are not caused by this module.
