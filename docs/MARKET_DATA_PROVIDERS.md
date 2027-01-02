# Multi-provider market data and the canonical signal service

Status: built and tested with mocked providers only (28 Dec 2026). No provider key was available while this was built, and the build sandbox cannot reach any data provider. **No instrument has been confirmed live through the new pipeline yet.** The coverage matrix below lists what each provider *may* serve. The running app proves support at run time and shows the result in **System Health → Market data coverage**.

The code is analysis only. Nothing in `server/lib/marketdata/` can place, change or close an order.

## Architecture

```
providers/ (adapters)        candles.js                     service.js                   signals.js          api.js / routes.js
deriv · twelvedata ·   ->    normalizeCandles()       ->    route + same-identity  ->    one strategy  ->    /api/market/*
finnhub · alphavantage ·     validateCandles()              fallback, cache,             (md-confluence-v1)  /api/signals*
yahoo                        (quality states)               evidence, health                                  -> dashboards
```

| File | Role |
| --- | --- |
| `server/lib/marketdata/timeframes.js` | M1, M5, M15, H1, H4, D1 and their aliases. Anything else is refused. |
| `server/lib/marketdata/http.js` | `requestJson`: timeout, retry with backoff (transient errors only), per-minute limiter, concurrency gate, fixed error codes, `redact()`. |
| `server/lib/marketdata/providers/*.js` | One adapter per provider. Each has `getCapabilities`, `getInstruments`, `verifyInstrument`, `getCandles({symbol,timeframe,from,to,limit})`, `getQuote` and `getHealth`. |
| `server/lib/marketdata/catalogue.js` | Canonical instruments, plus the candidate provider symbols for each one and an `identity`. |
| `server/lib/marketdata/sessions.js` | Session calendar: OTC weekend and daily break, NYSE 09:30–16:00 New York time, Xetra 09:00–17:30 Frankfurt time, crypto 24/7. |
| `server/lib/marketdata/candles.js` | Canonical candle shape and validation. |
| `server/lib/marketdata/service.js` | Config check, routing, fallback, cross-check, cache, evidence and data-quality records. |
| `server/lib/marketdata/signals.js` | Canonical signal service. Reuses `intel/indicatorsuite.js` and `intel/pricestructure.js`. |
| `server/lib/marketdata/api.js` | Framework-neutral routes, shared by Express and the Cloudflare Worker. |
| `src/services/marketDataApi.ts`, `src/services/signalApi.ts` | Browser clients. Every call has a timeout and returns a result value instead of throwing. |
| `src/marketcoverage/` | Coverage panel (System Health) and canonical signals panel (Signal Analyzer). |

## Canonical candle

`symbol, canonical_symbol, provider_symbol, asset_class, timeframe, provider, exchange, timestamp (ms UTC, candle open), open, high, low, close, volume (null when not published), is_complete, retrieved_at, quality_status`

The normaliser converts types only. It never sorts, fills, interpolates, drops or de-duplicates rows.

## Data-quality states

| State | Meaning | Analysed? |
| --- | --- | --- |
| VALID | All checks passed. | yes |
| MARKET_CLOSED | Data is older than the freshness limit, but the session calendar says the market is closed and no open-market candle is missing. | yes (flagged) |
| PENDING | Only a forming candle exists. | no |
| STALE | Two or more candles that should have closed while the market was open are missing. | no → `STALE_DATA` |
| INCOMPLETE | Fewer than 60 closed candles, or more than 25 % of expected open-market candles are missing. | no |
| INVALID | Any of: malformed row, wrong instrument or timeframe, mixed providers, non-numeric or non-positive price, high/low inconsistency, duplicate or out-of-order timestamp, off-grid timestamp, future candle, completion-flag mismatch, or disagreement with the primary source. | no |
| PROVIDER_UNAVAILABLE | No usable answer: no configured provider, network/auth/rate-limit/entitlement failure, or an empty response. | no |
| UNSUPPORTED | Unknown instrument or timeframe, or no provider publishes it. | no |

Any state other than VALID or MARKET_CLOSED stops the analysis. The signal is then `DATA_UNAVAILABLE` or `STALE_DATA`, and no indicators are computed.

## Fallback rules

- Each candidate provider symbol carries an `identity`, for example `fx-spot:EURUSD`, `index:DAX40`, `oil-spot:WTI` or `crypto:BTCUSD@coinbase`. A fallback may only go to a candidate with the **same identity**.
- This keeps apart spot and futures, WTI and Brent, the DAX index and other German indices, cash indices and ETFs, and the Deriv crypto index and Coinbase.
- Every fallback is logged and listed in `/api/market/data-quality`.
- When the primary provider produced a good series recently (within two candle periods plus 5 minutes), the fallback is checked against it. Close prices are compared on up to 20 shared closed candles (matched by date for D1). If the difference exceeds the tolerance, the fallback is rejected as `INVALID` (`PROVIDER_DISAGREEMENT`). Prices are never averaged.
- Tolerances: FX 0.05 %, metals 0.15 %, indices 0.25 %, energy 0.3 %, crypto 0.4 %, stocks 0.2 %.

## Health

| State | Meaning |
| --- | --- |
| NOT_CONFIGURED | No key is set. |
| NOT_CHECKED | A key is set, or the provider needs none, but no request has been made yet. |
| CONNECTED | A real request succeeded. |
| DEGRADED | The provider worked before, but the latest request failed. |
| RATE_LIMITED | The provider refused because of rate limits. |
| AUTH_FAILED | The provider refused the key. |
| UNAVAILABLE | Repeated failures. |

Every failure also records `lastErrorDetail`: the error code plus non-sensitive transport facts (transport, endpoint host and path, kind, HTTP status, WebSocket close code, provider error code, elapsed time). It never contains a URL query, a key or a provider body.

**Circuit breaker.** Consecutive rate limits pause a provider for 10 s, 20 s, 40 s and so on, up to 5 minutes. Three or more consecutive outages pause it for 15 s, 30 s and so on, up to 2 minutes. While a provider is paused, it is excluded as `COOLING_DOWN`, and the candle answer says `PROVIDER_COOLING_DOWN` with the last error. One real success closes the breaker. There are no unbounded retries.

`GET /api/market/providers/health?check=1` makes one cheap real request per provider, at most once a minute:

- Twelve Data: `/api_usage`.
- Finnhub: `/forex/exchange`.
- Deriv: `active_symbols`.
- Yahoo: one daily read of `^GSPC`.
- Alpha Vantage: no probe, so none of its 25 free daily requests is spent.

## Environment variables (server only, never sent to a browser)

| Variable | Default | Notes |
| --- | --- | --- |
| `TWELVE_DATA_API_KEY` (or `TWELVEDATA_API_KEY`) | — | Sent in the `Authorization: apikey` header. Either name configures both provider layers. |
| `FINNHUB_API_KEY` | — | Sent in the `X-Finnhub-Token` header. |
| `ALPHA_VANTAGE_API_KEY` | — | Alpha Vantage accepts the key only as a query parameter, so URLs are never logged. |
| `MARKET_DATA_PRIMARY_PROVIDER` | `twelve_data` if keyed, else `deriv` | One of `twelve_data`, `deriv`, `yahoo`, `alpha_vantage`, `finnhub`. |
| `MARKET_DATA_FALLBACK_PROVIDER` | — | Fallback is still restricted to the same identity. |
| `MARKET_DATA_TIMEOUT_MS` | 10000 | 1000–60000. |
| `MARKET_DATA_CACHE_TTL_MS` | a quarter of the timeframe, clamped to 15 s–5 min | 0–3600000. |
| `MARKET_DATA_MAX_CONCURRENCY` | 2 | 1–16, per provider. |
| `TWELVE_DATA_RATE_PER_MINUTE`, `TWELVE_DATA_DAILY_LIMIT` | 8, 800 | Basic plan defaults. Raise them for a paid plan. |
| `FINNHUB_RATE_PER_MINUTE` | 60 | |
| `FINNHUB_CANDLES_ENTITLED` | off | Set to `1` only if your Finnhub plan includes candles (a Premium endpoint). |
| `ALPHA_VANTAGE_RATE_PER_MINUTE`, `ALPHA_VANTAGE_DAILY_LIMIT` | 5, 25 | Free tier defaults. |
| `ALPHA_VANTAGE_INTRADAY_ENTITLED` | off | Set to `1` only with a Premium plan. |
| `MARKET_DATA_DERIV_DISABLED`, `MARKET_DATA_YAHOO_DISABLED` | off | |

The configuration is checked at start-up. Problems (unknown provider name, out-of-range number, a selected provider without a key, a malformed key) are logged and shown in `/api/market/providers`. Key values are never shown.

## Endpoints (GET only)

| Endpoint | Notes |
| --- | --- |
| `/api/market/providers` | Capabilities, configuration check and health. |
| `/api/market/providers/health` | Add `?check=1` for a real probe. |
| `/api/market/instruments` | Optional `?asset_class=`. `?verify=1` re-checks the provider listings, at most every 5 minutes; this is Node only. |
| `/api/market/instruments/:symbol` | Aliases such as US100 and DE40 resolve. |
| `/api/market/candles` | `?symbol=&timeframe=&limit=1..1000&provider=` |
| `/api/market/quote` | `?symbol=&provider=` |
| `/api/market/timeframes` | |
| `/api/market/data-quality` | |
| `/api/market/diagnostics` | `?symbol=&timeframes=M1,H1` (default: all seven). A live read through the shared pipeline. For each timeframe it gives: readiness, provider, candle and closed-candle counts, last closed candle, data age, request duration, cache hit or miss, every attempt with its diagnostic, and the error. Timeframes are read independently. |
| `/api/market/news` | Finnhub headlines; `?category=general\|forex\|crypto\|merger`. |
| `/api/signals` | `?symbol=&timeframe=`, `?symbols=A,B` (at most 10; 3 on the Worker), or no symbol for the latest stored results without fetching. |
| `/api/signals/status` | |
| `/api/signals/history?source=canonical&limit=` | Without `source=canonical`, the existing stored-signal history is unchanged. |

Rate limits on the Node server: 120 requests per minute for catalogue and status routes, and 30 per minute for routes that can call a provider. The Worker uses its existing limiter bindings.

## Environments: what each one really offers

| Environment | Providers available | Storage |
| --- | --- | --- |
| Local PC (Node, `127.0.0.1:8788/app`) | Deriv public socket, Yahoo daily, and every keyed provider whose key is in the PC `.env`. | Signal history in process memory, cleared on restart. Market-data evidence is also in memory. |
| Render (Node) | Same as the PC, with keys set in the Render dashboard. | In memory. The free disk is ephemeral. |
| Cloudflare Worker (staging) | Yahoo daily (index D1). This works since the 30 Dec 2026 redirect fix; before that, every Worker HTTP provider failed. Deriv is wired in, but Deriv answers Cloudflare Worker handshakes with HTTP 429 `RateLimit` (staging evidence, 30 Dec 2026), so on the hosted site Deriv candles come from the visitor's browser (`src/derivhistory.js`, one pooled socket). Under the release policy the Worker reads no secret bindings, so the keyed providers show `NOT_CONFIGURED`. Listing verification is not run because of the subrequest cap. | Isolate memory only. No database, no scanner. |

## Strategy `md-confluence-v1`

The strategy has five rules:

1. **Trend:** close against EMA50, and EMA50 against EMA200. With fewer than 200 bars, EMA20 against EMA50 is used instead.
2. **Momentum:** Wilder RSI14 above or below 50. Readings of 70 or more, or 30 or less, are extremes and count as neutral.
3. **MACD:** the MACD(12,26,9) histogram above or below zero.
4. **Structure:** the confirmed swing structure (higher highs and higher lows, or lower highs and lower lows).
5. **Price action:** close above or below the Bollinger(20,2) middle band.

Decision:

- **BUY or SELL:** at least 4 of the 5 rules agree, none disagree, and no caution applies. Cautions are an RSI extreme, or an opposing support/resistance level within 0.5 ATR.
- **WAIT:** 3 or more rules agree, or a caution applies.
- **NO_SIGNAL:** otherwise.

`confidence.score` is the share of rules that agree. It is labelled "not a probability".

Each result also includes these indicator values: EMA 20/50/200, SMA 20/50/200, RSI14, MACD, Bollinger, ATR14 and ADX14. It also includes support and resistance levels, swing structure, the last break of structure, the breakout state and candle patterns.

## Provider coverage matrix (candidate mappings; nothing marked live yet)

Legend:
- **C**: candles may be available (listing and entitlement still have to be proven at run time).
- **Q**: quote only.
- **—**: not offered.
- **P**: Premium or plan-dependent.

| Instrument | Deriv | Twelve Data | Finnhub | Alpha Vantage | Yahoo |
| --- | --- | --- | --- | --- | --- |
| EURUSD, GBPUSD, USDJPY, AUDUSD, USDCHF, USDCAD | C (all TF) | C (all TF) | Q (C if P) | C D1 (intraday P) | — |
| XAUUSD, XAGUSD (spot) | C | C | — | — | — |
| US30, SPX500, NAS100 (cash index) | — | C (P likely) | — | — | C D1 |
| GER40 (DAX index) | — | C (P likely) | — | — | C D1 |
| WTIUSD (spot) | — | C | — | — | — |
| BRENTUSD | Deriv `frxBROUSD` (a separate identity, never mixed) | C | — | — | — |
| BTCUSD, ETHUSD | C (Deriv index, separate identity) | C (Coinbase) | Q (C if P, Coinbase) | — | — |
| AAPL, MSFT, NVDA | — | C | Q (C if P) | C D1 (intraday P) | — |

TradingView is used for charts only. No datafeed licence is configured, so the server never reads TradingView prices.

## Still open

- Real keys and plan tiers for Twelve Data, Finnhub and Alpha Vantage are needed before any instrument can show as live.
- The ten dashboard modules still read their existing data paths. This change adds the shared services, the coverage panel (System Health) and the canonical signals panel (Signal Analyzer). Moving each module onto `signalApi.ts` is the next increment.
- Exchange holidays for New York and Frankfurt are not configured. On such a day a missing candle is reported as missing, never explained away.
- Webhooks: none were added. Any future market-data webhook must be authenticated, rate-limited and de-duplicated.
