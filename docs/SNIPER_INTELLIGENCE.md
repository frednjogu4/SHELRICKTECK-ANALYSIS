# Sniper AI intelligence — Phases 14–16

This is an analysis-only extension of Sniper Entry’s Overview. The generic release remains `ANALYSIS_ONLY`; no broker adapter is installed by default, and the panel never sends an order. The default decision is `WAIT`. No paper, historical or out-of-sample result establishes profitability.

## Runtime boundaries

- Node Express exposes `GET /api/sniper/intelligence/{status,graph,monitor,performance,decisions}` and `GET /api/sniper/intelligence/decisions/:id`.
- `POST /api/sniper/intelligence/analyze` accepts a symbol/timeframe and optional closed candles; it ignores caller-supplied account, instrument, quote and proposal. Without supplied candles it uses the public Deriv candle feed for configured symbols only. Higher-timeframe candles are requested separately when available. Caller-supplied candles are explicitly unverified.
- `POST /api/sniper/intelligence/backtest` accepts `candles`, optional `higherTimeframe`, `symbol`, `timeframe`, `granularitySec`, `splitIndex`, `synthetic`, `config`, `costs`, and simulation sizing. It replays only closed candles and fills a proposal no earlier than a later candle. The `synthetic` flag is `true`, `false`, or `null` (unspecified); provenance is caller-supplied and not independently verified. A fixed higher-timeframe direction/range can introduce look-ahead; use timestamped higher-timeframe candles when available. Spread, slippage and commission are deducted; same-bar stop/target ambiguity is resolved to stop first.
- Local-only mutation routes (`models/verify`, `decisions/:id/approve`, `execute`, `reconcile`) are independently blocked in hosted runtimes. The local gateway still requires an explicit adapter, release, evidence, approval and durable idempotency. The default paper adapter is opt-in and simulated; DEMO/LIVE require a separate production adapter and fresh, mode-matched broker account evidence.
- Cloudflare exposes deterministic analysis/backtest plus status, monitor, graph, decisions and performance. Model verification, approval and execution are unavailable there. Hosted decisions/performance explicitly report no durable execution history. The public monitor uses a scheduled SQLite Durable Object (`SNIPER_MONITOR`), with a minute cron and a configurable 15–300 second alarm; it is not a broker scheduler or a copy of the PC journal.

## Models and configuration

`Opus 5.6` and `Astra 6.3` are requested role labels, not verified provider identifiers. For each role `A` and `B`, configure `SNIPER_MODEL_A_PROVIDER` / `SNIPER_MODEL_B_PROVIDER` (`anthropic`, `openai`, or `openai-compatible`), `SNIPER_MODEL_A_MODEL` / `SNIPER_MODEL_B_MODEL`, and the corresponding `SNIPER_MODEL_A_API_KEY` / `SNIPER_MODEL_B_API_KEY`. Compatible providers also require `SNIPER_MODEL_A_BASE_URL` / `SNIPER_MODEL_B_BASE_URL` (HTTPS).

Optional pricing configuration uses `SNIPER_MODEL_A_INPUT_USD_PER_M`, `SNIPER_MODEL_A_OUTPUT_USD_PER_M`, `SNIPER_MODEL_A_PRICING_SOURCE`, `SNIPER_MODEL_A_PRICING_CHECKED_AT`, and `SNIPER_MODEL_A_PRICING_VERIFIED=true` (and the `B` equivalents). Blank prices remain `null`; explicit attestation, HTTPS source and a checked-at date are required to mark pricing verified. Capabilities can be supplied as `SNIPER_MODEL_A_CAPABILITIES=text,json`; if provider metadata does not verify them, explicit `SNIPER_MODEL_A_PROBE=true` and `POST /api/sniper/intelligence/models/verify` with `{"role":"A","probe":true}` are required. Identical model identifiers or identities cannot approve themselves. No API key, model availability, pricing or capability is claimed as verified without an explicit check.

`SNIPER_APPROVAL_MODE=manual|automatic` defaults to `manual`; `SNIPER_PAPER_EXECUTION=true` enables only the simulated paper adapter. `SNIPER_MONITOR_SYMBOLS` is a comma-separated list (maximum 24), `SNIPER_MONITOR_INTERVAL_SECONDS` defaults to 15, and `SNIPER_MONITOR_STALE_MS` defaults to 60000. Node monitoring runs independently of the dashboard; hosted Express monitoring is opt-in with `SNIPER_INTELLIGENCE_MONITOR=true`. `SNIPER_INTELLIGENCE_DATABASE` can point to a local SQLite journal; a local storage failure returns 503 rather than silently using unaudited memory.

## Evidence and strategy

- Six agents are independent adapters: equity/ETF scout, derivatives/funding, order-book/liquidity, market structure/SMC, opportunity/strategy and centralized risk supervision. Funding alone is not a trade. Displayed order-book depth is not executed volume and may disappear.
- The measured graph reports configured versus active sources and relationships. `12600` is a reference target, never an active count. Active evidence requires freshness and explicit verification; correlated indicators and duplicate evidence are not counted as separate independent confirmations.
- SMC requires a closed Sweep → CHoCH → displacement → FVG → retracement/entry confirmation. Unknown local direction is BOS, not CHoCH. Higher-timeframe direction/range and candle-close invalidation/expiry are required. Eighteen chart patterns are descriptive and never authorize an order alone.
- Centralized risk uses broker/account evidence, stops, net R:R, spread, slippage, margin, liquidity, exposure, loss limits and duplicate prevention. Hard limits are not raised by agent or model output. The emergency stop is a separate, authoritative gate.

Focused verification: `node --test server/tests/sniper-intelligence.test.mjs server/tests/sniper-intelligence-worker.test.mjs tests/platform/sniper-intelligence.test.mjs`.
