# Analysis pipeline — root cause of "no reliable analysis on screen"

Branch `arena/2b8f28bd-shelrickteck-analysis`, started at `e8926ac` (PR #205).
Read-only, educational product: nothing here adds an order, an execution surface or a broker call.

This report answers one question: **when the workspace does not show a reliable market
analysis, which component failed first, and why?** It is evidence-first: every claim below
comes from source that was read, a run that was executed, or a measurement that is quoted
with its units. Places where the evidence was not available are named as blockers, not
guessed.

---

## 0. The one-line answer

**The first failing component is the server-side Deriv candle transport.** For every candle
series it opened a brand-new TLS + WebSocket handshake (`server/lib/derivfeed.js`
`derivRequest`), while the browser client for the same public endpoint has always reused one
socket and matched answers by `req_id` (`src/derivhistory.js`). A scan asks four series per
market and waits for **all** of them, so a 14-market scan meant 56 handshakes, and on any
weak or lossy link the scan could not finish inside the page's own 30 s deadline
(`src/main.js:2186`). The page then rendered nothing at all for every market, and said
"did not return live data" — which is exactly the symptom that was reported.

Two consequences were repaired as well, because they are what turns a slow provider into a
blank screen: the scan route had **no deadline of its own** (it waited for every market), and
the Sniper table/detail printed entry, stop and target **beside a WAIT reading**.

---

## 1. How each stage was checked

| Stage | Files | Method | Verdict |
| --- | --- | --- | --- |
| Market data provider | `server/lib/derivfeed.js`, `server/lib/derivsocket.js` (new), `src/derivhistory.js` | source + latency model + a real connection attempt from this sandbox | **first failure** (one handshake per series) — fixed |
| WebSocket connectivity | `server/lib/derivsocket.js`, `server/lib/derivconn.js`, `src/marketdata.js` | source + `server/tests/derivsocket.test.mjs` (10 tests) | fixed / verified |
| Historical candles | `server/app.js` `/api/history/candles`, `server/lib/derivfeed.js` | run against the real route, six timeframes | correct (order, closed-ness, OHLC bounds) |
| Candle validation | `server/lib/candlevalidation.js`, `server/lib/signalcontract.js`, `src/strategy/candles.ts` | source + flow test | correct: strict throw at the provider boundary, drop-and-count in Market State |
| Closed vs forming candle | `server/lib/closedcandles.js`, `src/closedcandles.js` | source + flow test | correct: forming bar is dropped before any reading |
| Indicator engine | `server/lib/indicators.js`, `server/lib/indicatorseries.js`, `src/chartdesk/indicators.ts`, `server/v2/technical.js` | numeric cross-check of two implementations against an independent reference | correct |
| Analysis API contract | `server/app.js` (`/api/signals/scan`, `/api/signals/analyze`), `cloudflare/worker.js` | real payloads passed through the page's own functions | one mismatch found (WAIT levels) — fixed in the UI |
| Frontend / dashboard | `src/main.js`, `src/bestpick.js`, `src/hostedscan.js`, `src/marketstate/*` | flow test + jsdom render test | correct after the fixes |
| Local vs Cloudflare vs Render | `cloudflare/worker.js`, `render.yaml`, `server/server.js` | source | differences named in §7 |

Commands used (all run in this branch):

```
node --import ./scripts/test-network-guard.mjs tests/smoke.mjs
node scripts/run-node-tests.mjs
npm run test:worker
python3 -m unittest discover -s tests -p "test_*.py"
npm run typecheck
npm run check:markets
```

---

## 2. First failing component, with the numbers

### 2.1 What the server did

`server/lib/derivfeed.js` (before this branch):

```js
/** One-shot request over a short-lived socket. */
export function derivRequest(payload, timeoutMs = 8000, wsUrl = DERIV_PUBLIC_URL, ...) {
  const ws = new WebSocketImpl(wsUrl);      // a new TLS + WebSocket handshake, per call
```

`createCandleFetcher` called it once per series, with `maxActive = 4`, `retries = 2` and an
8 s timeout. A scan of 14 markets therefore needed **56 handshakes**, each one behind the same
4-wide gate.

### 2.2 What the browser had always done

`src/derivhistory.js` (unchanged, same public endpoint):

> *"- ONE connection, reused: every request of a scan travels over the same socket and is
> matched to its answer by req_id; - paced: a small number of requests in flight, and a hard
> cap on requests per minute that stays below Deriv's published budget; - back off after a
> rejection instead of asking again at once."*

The correct design was in the repository — applied only to the browser, never to the server
that answers `/api/signals/scan`, `/api/signals/analyze` and `/api/history/candles`.

### 2.3 Why that blanks the screen

* `src/main.js:2186` asks the scan with `timeoutMs: 30000`, and on failure the page has no
  readings to draw at all (`cloudAnalysisDownHtml`, "did not return live data").
* A scan is `markets × 4 series ÷ 4 concurrent`. Every extra second of per-series cost is a
  second of scan latency. Measured in this sandbox, one handshake attempt that cannot
  complete costs **1.63–1.88 s** (TLS reset to `api.derivws.com`); with the two retries that
  is ~5.4 s per series, so a 14-market chunk needs ≈75 s, and the page gives up at 30 s.
* End-to-end measurement of the failure: a 26-market scan against the unreachable provider
  returned `FEED_ERROR` for all 26 markets after **34 870 ms** — longer than the page waits,
  so in the app that scan is not "26 errors", it is **one blank table**.

### 2.4 The measurement of the repair

Model with the two transports side by side, 14 markets × 4 series, 4 in flight, a 250 ms
handshake and a 20 ms answer (the shape measured above; this is a model, not a Deriv timing):

```
one socket per series   series=56  connections=56  wall=3788ms
one shared socket       series=56  connections=1   wall=289ms
connections saved: 55 | wall time saved: 3499 ms (92% of a fresh scan)
```

Reproduce: `/tmp/probe-transport.mjs` in the working session; the invariant it depends on is
pinned by `server/tests/derivsocket.test.mjs` ("one connection serves many requests, answers
matched by req_id even out of order").

---

## 3. Confirmed defects and what was changed

Nothing here changes a signal formula, a gate rule, a threshold or a level. WAIT rows keep
exactly the same fields on the wire as before.

### 3.1 Provider transport — `server/lib/derivsocket.js` (new), `server/lib/derivfeed.js`

* One public socket, opened on first use, requests matched by `req_id`, at most 6 in flight,
  a hard cap of 180 requests per rolling minute (below Deriv's public budget), one reconnect
  attempt for a request that was already sent, a 4 s idle linger, every timer `unref`'d so
  importing the module never holds a process open.
* Public data only: every payload passes `assertDerivPublicRequest` inside the socket client
  itself, so an `authorize`/account call can never travel over it (test: "an
  account/authorize request can never travel over the public socket").
* Fallback: if the shared socket cannot be used at all (`connect`/`no-websocket`), the request
  goes through the unchanged one-shot `derivRequest` for the next 15 s. A provider answer
  (rate limit, empty history, timeout on a live socket) is reported as it is — it does not
  silently fall back (tests: "a provider answer is reported as it is", "an unusable socket
  falls back to the one-shot request, and stays there briefly", "the fallback window ends").

### 3.2 Scan deadline — `server/app.js`

`/api/signals/scan` now answers by its own deadline (`SCAN_DEADLINE_MS`, default **22 000 ms**)
and returns the markets it has. A market still reading at the deadline comes back as

```json
{ "symbol": "US30", "error": "DATA_TIMEOUT",
  "detail": "Candles were still loading when the scan deadline passed. Read again shortly; nothing is estimated." }
```

with **no** `signal`, `entry`, `stop_loss`, `tp1`, `tp2`, `confidence` or `rrr`, and the
response carries `partial: true`, `timed_out: <n>`, `deadline_ms`. The page's own 30 s
deadline is now always later than the server's answer, so a slow provider produces partial
readings instead of an empty table. Tests: `server/tests/scan-deadline.test.mjs` (2/2),
including "the rows it has and names the rest" and the unchanged complete scan.

### 3.3 A WAIT is a reading, not a plan — `src/main.js`

`server/lib/gateddecision.js` keeps the structural stop and target it measured for a direction
the gates withheld, and the scan returns them with `signal: "WAIT"`. The Sniper watch table
and the eye-detail tiles printed those numbers as *Entry / SL / TP1* beside the WAIT badge.

The Markets table, the alert feed and the order ticket already refused them; the Sniper table
did not. Now entry, stop and target are drawn only for a BUY or SELL, and the detail says
"…so no entry, stop or target is shown." Regression test (fails on the old code with
`'1.08500' !== '—'`): *"PC app, Sniper table and detail: a WAIT reading offers no entry, stop
or target"* in `tests/platform/hosted-markets.test.mjs`.

---

## 4. Stages that were checked and are correct

* **Indicators.** `server/lib/indicators.js` (last-value helpers) and
  `server/lib/indicatorseries.js` (aligned series, used by the chart and by Market State via
  `src/chartdesk/indicators.ts:15`) were compared on a 320-bar fixture: SMA20, EMA20, RSI14,
  MACD line/signal/histogram, Bollinger mid/upper/lower and ATR14 agree to **< 1e-9**, and
  both agree with an independent textbook implementation computed for the same bars
  (EMA20 `99.7997902362`, RSI14 `34.5679590839`). Wilder seeding and the "TR[0] = high − low"
  convention are documented in both files.
* **Parabolic SAR.** One algorithm exists for the analysis path
  (`server/v2/technical.js:39`, step 0.02 / max 0.20, re-exported at
  `server/lib/indicators.js:219`) and the chart's own `src/chartdesk/indicators.ts:136` is the
  same procedure (same seeding from bars 0–1, same clamp, same reversal and acceleration
  rules). The analysis returns the SAR to be plotted *ahead* of the last bar, the chart plots
  one per bar — a labelling difference, not a disagreement.
* **Candle history.** `/api/history/candles` for D1/H4/H1/M15/M5/M1 returns strictly
  time-ordered candles, no future timestamps, OHLC that bounds open/close, and exactly one
  unclosed bar (the newest, still forming). Market State asks with `acrossClosures: true`
  (`src/main.js:3670`), drops the forming bar (`splitClosed`), and needs 60 closed candles
  (`src/strategy/config.ts` `minBars: 60`) — served for all six native timeframes (2H is
  aggregated from closed 1H, never fetched).
* **Closed-candle handling.** `server/lib/closedcandles.js` decides "resumed after a pause"
  and the three fields `latest_candle_time` / `candle_close` / `candle_current` agree with what
  the page and the Worker check (`tests/platform/closed-candles.test.mjs`).
* **Analysis API contract.** `/api/signals/analyze` carries every field the Gold card reads
  (`signal`, `bias`, `latest_candle_time`, `candle_close`, `candle_current`, `votes`,
  `maStrategy`, `strength`, `gates`); with `technicalOnly: true` it is gold-only by design
  (`server/app.js:524`), and the Gold card is the only caller and asks for `XAU/USD`
  (`src/main.js:6699`). A BUY/SELL always carries an entry, a stop on the correct side of it
  and a target on the correct side (checked with the page's own `hasCompleteTradePlan`).
* **Dashboard ranking.** `src/bestpick.js` `splitBestPick` only ever offers a **directional**
  reading with a complete, internally consistent plan; a WAIT can never become the "best
  live setup" (`isDirectional`). `src/sniperdashboardmodel.js` maps `aster.publishable ===
  false` to WATCH rather than to a plan.

---

## 5. Disconnected and unused analysis modules (classified, not deleted)

| Path | Status |
| --- | --- |
| `feedrouter.js` (repo root) | no importer anywhere in `src/`, `server/`, `tests/`, `cloudflare/`, `scripts/`, or the bundles; a historical duplicate. Kept: referenced by `docs/audits/*.json` inventories. |
| `readonlyguard.js` (root) | same: no importer; superseded by `src/releasepolicy.js`. |
| `singleflight.js` (root) | same: no importer; the live equivalent is the in-flight map inside `server/lib/derivfeed.js` and `src/marketstate/data.ts`. |
| `viewlease.js` (root) | no importer; the live one is `src/viewlease.js` (`captureViewLease`, imported by `src/main.js:55`). |
| `probe.mjs` | referenced only by audit JSON inventories. |

They are **not** analysis inputs, so they cannot break a reading; deleting them would break
the audit inventories, so they are reported and left in place.

---

## 6. Why the same market could look different in two places

Two engine *surfaces* exist, both fed by the same indicator library:

* the server reading (`/api/signals/scan`, `/api/signals/analyze`), and
* the browser reading for the hosted copy (`src/hostedscan.js` → `src/derivhistory.js`) and
  for Market State (`src/marketstate/analysis.ts` → `src/chartdesk/indicators.ts` →
  `server/lib/indicatorseries.js`).

Their maths is shared, so a difference between them is a difference in **freshness or
availability**, not in formula. After §3.1 the hosted browser and the PC server now talk to
Deriv the same way (one reused socket), which removes the last structural reason for the two
surfaces to disagree while a scan is in flight.

---

## 7. Local vs Cloudflare vs Render

| | PC app (`server/server.js`, `npm start`) | Cloudflare Worker (`cloudflare/worker.js`) | Render (`render.yaml`, `startCommand: npm start`) |
| --- | --- | --- | --- |
| Candle reads | one shared public socket (new) | one fetch per series through the Worker's `requestImpl`; a Worker cannot hold a socket across requests | inherits the PC server behaviour, including the shared socket and the deadline |
| Markets per scan | 14 per request (`server/app.js`), 4 concurrent | `SCAN_MAX_SYMBOLS` = 12 (12 × 4 = 48 of the 50 subrequest limit) | 14 |
| Scan deadline | 22 s, partial answer (new) | none of its own; bounded by the platform's request limits | 22 s (new), configurable with `SCAN_DEADLINE_MS` |
| Who computes the reading | the server (`/api/signals/scan`) | the visitor's browser for Deriv markets (`src/hostedscan.js`), the Worker for index CFDs | the server |
| Hosted-only refusals | — | `/api/deriv/*`, risk and control namespaces return 403; Exness candles are refused | — |

The Worker does **not** have the new deadline flag. It is listed as an outstanding item in §8
rather than changed here, because a Worker change cannot be exercised end to end from this
environment (`wrangler` deployment is not part of this session).

---

## 8. Outstanding blockers (named, not estimated)

1. **The live provider could not be reached from this sandbox.** TCP to
   `api.derivws.com:443` connects, but the TLS handshake is reset (measured 1.63–1.88 s per
   attempt), so every live candle read here fails and no live reading could be produced. All
   provider work was therefore verified with (a) the repository's own injected-feed pattern,
   (b) a deterministic generated provider, and (c) unit tests over the socket client. **The
   real-endpoint behaviour still has to be confirmed on the deployed host** (one scan, then
   `derivsocket stats` showing `connections: 1` and `sent: 56` for a 14-market scan).
2. **ASTER publication is unreachable by construction.** `validateAsterSignal` requires
   `bidAskValid`, `spreadValid`, `newsValidated`, `positionSizingValid`,
   `brokerConstraintsValid` and `riskWithinLimit` to be `true`; the keyless public feed cannot
   supply any of them, so `publishable` is always false: the analysis is stored with
   `active: false` (`server/app.js`) and the Sniper desk reports WATCH
   (`src/sniperdashboardmodel.js:191`). Fixing this means deciding which checks may be waived
   for an educational, read-only product — a **gate decision that needs the owner**, so it was
   not changed.
3. **Index CFDs have no Deriv history.** US30/NAS100/SPX500/US100/GER40/UK100 are read from
   Yahoo daily bars only (`server/app.js` `dailyIndex`, `server/lib/indices.js`). They are
   correctly labelled `DAILY_CONTEXT_ONLY` with no levels; if Yahoo is unreachable they appear
   as `FEED_ERROR`, which is why adding an index symbol and re-scanning can legitimately show
   no readings for it.
4. **The Worker has no scan deadline** (§7). A hosted scan that cannot finish inside the
   platform's limits still fails as a whole.
5. **A fresh clone has no `node_modules`.** Before `npm ci` every node suite fails with
   `ERR_MODULE_NOT_FOUND: Cannot find package 'esbuild'` — this is an environment fact, not a
   product defect, and it is recorded here so the next investigation does not misread it as one.

---

## 9. Test evidence

| Suite | Command | Result |
| --- | --- | --- |
| Node smoke (page, DOM, wiring) | `node --import ./scripts/test-network-guard.mjs tests/smoke.mjs` | **PASS (387)**, `RESULT: ALL GOOD`, exit 0 |
| Node suites | `node scripts/run-node-tests.mjs` | **3520 tests, 3511 pass, 2 fail, 7 skipped** in 1315 s — see below |
| Worker runtime | `npm run test:worker` | **15/15 pass**, exit 0 |
| Python (PC bridge) | `python3 -m unittest discover -s tests -p "test_*.py"` | **Ran 550, OK (skipped=2)**, exit 0 |
| TypeScript | `npm run typecheck` | clean, exit 0 |
| Market parity (synthetic, 60 seeds/market) | `SEEDS=60 node tests/tools/all-markets-synthetic-check.mjs` | exit 0; PC scan / PC analyze / Worker scan agree on every Deriv market: `WAIT:54 BUY:4 SELL:2` |
| PC markets check | `npm run check:markets` | exit 2 — *"No local API token found (bridge/bridge_token.txt). Start the PC app once"*: this script needs a running PC app, so the synthetic check above was used instead |

The two failures in the full node run are the two tests already recorded as
timing-sensitive, and both pass when run alone on an idle machine:

| Test | In the full run | Run alone |
| --- | --- | --- |
| `tests/platform/hosted-markets.test.mjs` → "a chart chosen right after a pause gets no reading and no levels; the first 5-minute close of the new session brings both" | timed out waiting for "levels from the first reading of the new session" (25 s, simulated clock vs real timers) | **86/86 pass** |
| `tests/platform/proscalper-board.test.mjs` → "board: every market read by the same engine … within the request budget" | budget assertion under a loaded machine | **7/7 pass** |

Neither test touches this branch's changes (provider transport, scan deadline, Sniper
table). The rest of the suite — including every test added here — passed in that same run.

New tests added by this work (all green, and they are run by the suites above):

| File | Tests | What they pin |
| --- | --- | --- |
| `server/tests/derivsocket.test.mjs` | 10 | one connection for many requests, `req_id` matching (including out of order), provider error class, one reconnect, per-minute budget, idle linger, public-data scope guard, request timeout, and the one-shot fallback policy (used only when the socket is unusable; the fallback window ends) |
| `server/tests/scan-deadline.test.mjs` | 2 | a hanging provider still yields a complete answer: the markets that answered are read, the ones that never answered are named `DATA_TIMEOUT` with no signal or levels; a complete scan is unchanged and not labelled partial |
| `tests/platform/analysis-to-dashboard.test.mjs` | 4 | data → API → dashboard with the page's own functions: all six Market State timeframes, the scan rows through `hasCompleteTradePlan` / `splitBestPick` / `signalState` / `summarizeReadings`, the partial scan, and the analysis API fields the Gold card reads |
| `tests/platform/hosted-markets.test.mjs` (added test) | 1 | the Sniper table and detail show no entry/stop/target beside a WAIT — fails on the previous code with `'1.08500' !== '—'` |

Deliberately **not** changed, and still true of this branch: no signal formula, no gate
threshold, no `minRewardRisk`, no extension/mid-range rule, no order path. The synthetic
sweep shows the same distribution as before (`WAIT:54 BUY:4 SELL:2` per market, gates holding
`OVEREXTENDED:28 RR_BELOW_MIN:18 TF_CONFLICT:16 WRONG_EDGE:9 MID_RANGE:3`, structural R:R
median 1.66, ≥ 1.5 in 19 of 37 held-back setups).

---

## 10. How to re-check the whole flow

```bash
npm ci
node --import ./scripts/test-network-guard.mjs --test tests/platform/analysis-to-dashboard.test.mjs
node --test server/tests/derivsocket.test.mjs server/tests/scan-deadline.test.mjs
node --import ./scripts/test-network-guard.mjs --test --test-name-pattern="a WAIT reading offers no entry" \
  tests/platform/hosted-markets.test.mjs
npm test && npm run test:worker && npm run typecheck
```

`tests/platform/analysis-to-dashboard.test.mjs` is the end-to-end seam the request asked for:
it starts the real `server/app.js` on a generated provider, reads all six Market State
timeframes through `/api/history/candles`, runs `/api/signals/scan` and
`/api/signals/analyze`, and then passes **those exact response bytes** through the page's own
functions (`hasCompleteTradePlan`, `splitBestPick`, `signalState`, `currentFallbackReading`,
`summarizeReadings`) to prove what the Markets table, the Command Centre best-pick panel and
the Gold card would display for them — including the partial-scan case.
