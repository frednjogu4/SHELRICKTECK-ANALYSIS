# Canonical signal API

One backend contract. The deterministic local engine (`server/app.js`) and the
durable scanner (`server/lib/snipersignalworker.js` + `server/snipersignalapi.js`)
share the timeframe/candle vocabulary in `server/lib/signalcontract.js`; both
expose provider + data-quality provenance on every reading.

## Output vocabulary

| Token | Meaning |
|---|---|
| `BUY` / `SELL` | A directional reading with entry/levels computed from real candles. |
| `WAIT` | Insufficient evidence to act now; `wait_reason`/`wait_detail` say why. Never forced. |
| `DATA_UNAVAILABLE` (`data_quality: 'UNAVAILABLE'`) | Provider read failed; error entries carry a sanitized `detail`, never raw upstream text. |
| `STALE_DATA` (`data_quality: 'STALE'`) | Candles are valid but the newest closed candle is older than its timeframe period. |
| `INVALID_DATA` (`data_quality: 'INVALID_DATA'`) | Request/symbol failed validation before any provider call. |

The durable scanner's own lifecycle (phase, invalidation, expiry) is separate
from this reading vocabulary and is unchanged.

## Timeframe normalisation (one contract)

`canonicalTimeframe` accepts both spellings (`H1`/`1H`, `H4`/`4H`, `M1`/`1M`,
`M5`/`5M`, `M15`/`15M`, `M30`/`30M`, `H2`/`2H`, `D1`/`1D`, any case) and
returns `H*`/`M*`/`D*`. The Intel API labels (`1H`, `15M`, …) are produced by
`apiTimeframe`. Config validation in both the durable worker and the trend
engine normalises through this contract, so stored configs accept either
spelling. Only verified timeframes are advertised; the local runtime serves
M1, M5, M15, M30, H1, H2, H4, D1 (trend lane: M1, M5, M15, M30, H1, H4, D1).

## POST /api/signals/analyze

Deterministic reading for one symbol on closed candles (MTF `1m/5m/1h`).

| Field | Notes |
|---|---|
| `decision` / `signal` | BUY/SELL/WAIT reading token. |
| `symbol`, `timeframe: 'MTF'` | Requested symbol; analysis frame. |
| `provider` | `deriv-public`, `mt5-bridge`, or `yahoo-public-daily`. |
| `data_quality` | `VALID` / `STALE` / `UNAVAILABLE`. |
| `latest_candle_time`, `candle_close`, `candle_current`, `closed_candle` | Candle provenance: open-time basis, closed-candle facts. |
| `price`, `mtf_signal`, `votes`, `data_source` | Price + MTF vote summary + display source. |
| `ASTER` (`aster`) | Publication gate object; `publicationBlocked`/`publicationDecision` mirror it. |
| `confidence` | Score, **not** a win probability. |
| `entry`, `stop_loss`, `tp1`, `tp2`, `rrr`, `atr_*`, `structural_stop/target`, `gates` | Levels from the engine when a directional reading exists; `WAIT` returns `null` levels rather than fabricated ones. |

Errors: `502 live_data_unavailable` and `500 analysis_unavailable` carry
`data_quality: 'UNAVAILABLE'` (+ `provider` on the 502). Details are sanitized.

## POST /api/signals/scan

Technical-only scan for up to 14 symbols (order preserved; invalid symbols are
reported in place, never dropped; at most 4 symbols fetch concurrently).
Per-symbol entries carry the same additive `provider` + `data_quality`
fields on success (`deriv-public`/`VALID` or `yahoo-public-daily`/`VALID` for
daily indices), failure (`UNAVAILABLE`), and invalid-symbol
(`INVALID_DATA`, `provider: null`) paths.

## Durable scanner — /api/sniper/signals/*

Local Node service only (SQLite store, worker lease, timers). Endpoints:
`status`, `snapshot`, `history`, `stats`, `revisions/:id`, `config`
(PUT w/ revision fence + If-Match), `events` (SSE; auth rechecked per pump).

Status fields include: `enabled`, `phase`, `scanActive`, `config.symbols`,
`config.timeframes`, `lastSuccessfulScanAt`, `lastFailedScanAt`, `lastError`
(sanitized code + time only), `nextScanAt`, `consecutiveFailures`,
`providerStatus` (`jobs`, `availableJobs`, `lastCheckedAt`,
`unavailableReads`), plus counters/recovery flags. Failure backoff doubles
the configured interval (×2/×4/×8 capped); a success resets it.

Hosted environments (Cloudflare Worker, no SQLite/lease/timers) answer every
`/api/sniper/signals/*` request with
`503 DURABLE_SCANNER_UNAVAILABLE` + detail
`CONTINUOUS SCANNER NOT AVAILABLE IN THIS ENVIRONMENT`. The PC panel shows the
same sentence instead of a fake running state. The Node service mounted
without the runtime produces the same 503 shape.

## Errors, limits, logging

- Validation errors: stable `error` codes + sanitized `detail`; no secrets,
  tokens, or raw provider text ever leave the server.
- Analyze/scan are rate-limited by the existing app limiters; history
  pagination rejects out-of-contract limits (400).
- Structured server logs record provider failures by code; client responses
  never echo upstream error bodies.
- Read-only surface: `mode = ANALYSIS_ONLY`, `executionAvailable = false`,
  `automaticEntries/automaticClosures/realExecution = false` everywhere.
  This API computes readings; it never routes orders.
