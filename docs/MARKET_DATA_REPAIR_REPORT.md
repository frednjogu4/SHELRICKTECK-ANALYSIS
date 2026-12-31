# Market data and signal pipeline repair (30 Dec 2026)

**Scope:** analysis only. No order, close, modify or execution path was added or enabled. No credential, account setting, journal or user data was touched.

**Evidence:** the evidence below comes from live requests made on 30 Dec 2026 against:

- Cloudflare staging (`cloudflare-staging.frednjogu4.workers.dev`), and
- the branch preview of the same Worker script.

The responses were real provider answers, not mocks.

## Root causes

### 1. Every HTTP provider failed inside the Cloudflare Worker (fixed)

**What happened:** `server/lib/marketdata/http.js` `requestJson()` called `fetch(url, { redirect: 'error' })`.

workerd does not implement that value. It throws:

> TypeError: Invalid redirect value, must be one of "follow" or "manual" ("error" won't be implemented since it does not make sense at the edge; use "manual" instead)

This was reproduced locally with `wrangler dev` at compatibility date 2026-09-28.

The catch block turned the TypeError into `PROVIDER_UNAVAILABLE "network error"`, so the request never left the isolate. Yahoo daily failed on staging for that reason: `US30 D1 → yahoo ERROR PROVIDER_UNAVAILABLE`. Twelve Data, Finnhub and Alpha Vantage would fail the same way on any Worker that had them configured.

**Fix:** the request now uses `redirect: 'manual'`. A 3xx answer is refused as `BAD_RESPONSE` (kind `redirect`), so a provider redirect is still never followed to an unchecked host.

**After the fix, on the branch preview:**

- US30, SPX500, NAS100 and GER40 D1 return 250 Yahoo candles, `VALID`, read in about 85–100 ms.
- `/api/signals?symbols=US30,SPX500,NAS100&timeframe=D1` returns real readings over 299 closed bars.
- Yahoo health reports `CONNECTED`, after a real probe.

### 2. Deriv refuses Cloudflare Worker handshakes, and the cause was discarded (diagnosed; Worker-side mitigated)

The Worker transport already captured the handshake facts in `feedError` (PR #217). The canonical adapter then replaced them: `providers/deriv.js` `derivError()` always returned a fixed `PROVIDER_UNAVAILABLE "Deriv public feed failed"`. As a result, `/api/market/candles` and provider health could never say why Deriv had failed.

With the facts preserved, the preview shows the real cause for every Deriv request from the Worker. A single idle request (EURUSD H1) gets the same answer, so this is not a burst problem:

```
transport websocket · endpoint api.derivws.com/trading/v1/options/ws/public · kind http_status
http_status 429 · provider_code RateLimit · candidate secondary (the primary failed first) · elapsed ≈ 50 ms
```

So Deriv rate-limits Cloudflare's shared egress at the handshake. Pooling sockets inside the Worker cannot fix a refusal that already happens on the first connection.

On the hosted site, the browser therefore reads Deriv itself, from the visitor's own IP address, over one pooled socket (`src/derivhistory.js`). This is the existing first route of `historyCandles()` on `*.workers.dev`. The Worker is only the fallback.

**Changes:**

- `ProviderError` carries a sanitized `diag` with whitelisted fields only; URLs and key-like text are scrubbed. `derivError()` fills it in, and a 429 handshake maps to `RATE_LIMITED`.
- Provider health records `lastErrorDetail`. Each candle attempt carries a `diagnostic`.
- Circuit breakers:
  - **Provider breaker** (`providers/base.js`): rate limits pause the provider for 10 s, doubling each time up to 5 min. Three or more consecutive outages pause it for 15 s, doubling up to 2 min. While paused, the service excludes the provider as `COOLING_DOWN` and answers `PROVIDER_COOLING_DOWN` with the last error. One real success closes the breaker.
  - **Worker Deriv handshake breaker** (`cloudflare/worker.js`, per isolate): after a 429 on every endpoint, requests fail at once for 15 s, doubling up to 5 min, without another handshake. The log line carries `paused_ms`. The browser text is unchanged.
- `historyCandles()` (browser): when both routes fail, the reason now names both, for example "This browser could not read Deriv (…); the Shelricktech cloud also failed (…)". Before, the cloud's answer hid the browser's own failure, and on the hosted site the browser's failure is the one that matters.

### 3. Failures were indistinguishable (fixed)

Every data failure used to be `DATA_UNAVAILABLE`. The canonical signal service now uses the full set of states:

- `BUY`
- `SELL`
- `WAIT`
- `NO_SIGNAL`
- `DATA_UNAVAILABLE`
- `STALE_DATA`
- **`PROVIDER_ERROR`**: the provider was asked and failed. The response carries `provider_error` with the diagnostic.
- **`UNSUPPORTED`**: no configured provider publishes this market on this timeframe, so nothing was requested.
- `ANALYSIS_ERROR`

### 4. Smaller fixes

- **Indices on the PC server:** `POST /api/signals/analyze` for markets that have no Deriv feed (indices, oil, US stocks) answers `422 UNSUPPORTED`. Before, it always asked Deriv and answered `502 live_data_unavailable`. Their real daily reading is in the scan.
- **Twelve Data key name:** `TWELVEDATA_API_KEY` and `TWELVE_DATA_API_KEY` each configure both provider layers.
- **Yahoo health:** Yahoo now has a real health probe (one `^GSPC` daily read).
- **New endpoint:** `GET /api/market/diagnostics?symbol=&timeframes=` is a read-only live read through the shared pipeline, with every timeframe independent. For each timeframe it returns:
  - readiness, provider and provider symbol;
  - candle and closed-candle counts, last closed candle and data age;
  - request duration and cache state;
  - every attempt with its diagnostic, and the error.

  It never returns a credential.

## Seven-timeframe matrix

`loadMultiTimeframeAnalysis` already read every frame independently (`Promise.allSettled`, a deadline per frame). Every frame showed UNAVAILABLE because each frame's own history read failed on both routes:

- the browser's Deriv read, whose reason was hidden;
- the Worker's Deriv read, which gets HTTP 429.

The new `/api/market/diagnostics` endpoint proves the independence on the server side. A test makes M1 fail while M5 through D1 return validated closed candles.

## Coverage on Cloudflare (branch preview, 30 Dec 2026)

| Market | Class | Worker providers | M1–H4 on the Worker | D1 on the Worker | Hosted browser route |
| --- | --- | --- | --- | --- | --- |
| EURUSD, GBPUSD, USDJPY, AUDUSD, USDCHF, USDCAD | Forex | deriv (429), twelve_data/finnhub/alpha_vantage `NOT_CONFIGURED` | PROVIDER_ERROR (Deriv HTTP 429) | PROVIDER_ERROR | Deriv public socket from the visitor's browser |
| XAUUSD, XAGUSD | Metals | deriv (429), twelve_data `NOT_CONFIGURED` | PROVIDER_ERROR (HTTP 429) | PROVIDER_ERROR | Deriv from the browser |
| BTCUSD, ETHUSD | Crypto | deriv (429), twelve_data/finnhub `NOT_CONFIGURED` | PROVIDER_ERROR | PROVIDER_ERROR | Deriv from the browser |
| US30, SPX500, NAS100, GER40 | Indices | yahoo `CONNECTED` | UNSUPPORTED (no keyless intraday source) | **READY**: 250 Yahoo candles, VALID | Yahoo daily through the Worker |
| BRENTUSD | Energy | twelve_data `NOT_CONFIGURED`, deriv frxBROUSD (429) | PROVIDER_ERROR | PROVIDER_ERROR | Deriv from the browser |
| WTIUSD | Energy | twelve_data `NOT_CONFIGURED` | UNSUPPORTED (key not set) | UNSUPPORTED | none |
| AAPL, MSFT, NVDA | Stocks | twelve_data/finnhub/alpha_vantage `NOT_CONFIGURED` | UNSUPPORTED (key not set) | UNSUPPORTED | none |

## Limitations (not fixed here; stated, not hidden)

- **Deriv from Cloudflare:** Deriv refuses handshakes from Cloudflare Worker egress. Hosted Deriv data therefore depends on the visitor's browser reaching `wss://api.derivws.com`. I could not verify the browser route from this sandbox, which has no route to Deriv. If the browser also fails, the Analyzer now shows that browser's own reason.
- **Keyed providers:** under the release policy, the Worker reads no secret bindings. Twelve Data, Finnhub and Alpha Vantage stay `NOT_CONFIGURED` on Cloudflare. A key works on the PC server and on Render.
- **Indices intraday:** no free, keyless intraday source is used for indices, so M1–H4 are `UNSUPPORTED`.
- **Render:** Render did not answer from this sandbox during the repair, so it is unverified here.
