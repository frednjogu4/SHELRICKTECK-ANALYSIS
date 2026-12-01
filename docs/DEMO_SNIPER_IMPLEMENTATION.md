# DEMO Sniper execution implementation — PR 78

## Acceptance state

**Implementation and mocked integration, not live broker acceptance.** REAL account access is permanently read-only in the execution policy. No owner credentials, live Trading Economics entitlement, Windows terminal, genuine DEMO fill, or genuine target-close was available here. Do not treat a mock PASS or the owner suite's SKIP as broker acceptance. Do not enable REAL execution to complete a test.

## Versions / root cause

At inspection: main `e21d025` includes PR 77; PR 76 was also merged. This session remains on `arena/a3c9e72d-shelrickteck-analysis`, draft PR [78](https://github.com/frednjogu4/SHELRICKTECK-ANALYSIS/pull/78). Prior committed head `673a469` was the arming-only handoff (runtime source `d316394`, package `b62e332`), not this implementation. Stable staging last observed build `b13714746d9fd` / git `a5ece9d56d8f`; owner-installed build is **unknown**. A local change or branch preview is not a stable deployment. No main merge or production/staging deploy is performed here.

The prior release intentionally could not execute Sniper entries: browser readiness supplied no trusted news evidence, arming was session UI authorization only, and the bridge refused `snp_` intents unconditionally. Client-side target closure was also repair-locked. Turning those booleans green would not fix that architecture. This implementation adds an independently gated Python coordinator and official-provider news attestation; it does not repurpose browser analysis flags as authority.

## Implemented path

1. Authenticate locally with the existing exact account/server identity lock. Transport readiness, MT5 authentication, DEMO trade mode and terminal/API/account permissions remain separate.
2. `sniper_scan`: Python obtains M1/M5/H1 history from MT5. Only validated, contiguous, fresh closed candles qualify. Deterministic `mt5-demo-trend-v1` requires aligned 20/50-period mean direction and candle direction. M5 recent structure gives SL and measured range gives TP. This is not a profitability claim or an LLM-generated trade.
3. `sniper_preview`: opaque backend candidate ID only; recheck candidate, signed official news and existing protected broker preview/risk engine. Browser flags, prices and fabricated signals cannot authorize the scoped Sniper path.
4. Explicit DEMO arm (30-minute maximum) is bound to account/server/token-derived identity **and authenticated persistent socket**. Reload/disconnect, new login, evidence failure, disarm, expiry or STOP prevents later sends. HTTP fallback explicitly rejects Sniper commands because it cannot provide the same disconnect lease.
5. **Execute approved demo entry** requires another explicit confirmation and the opaque preview intent. Recheck candidate, news and DEMO authorization; hold a nonblocking OS journal lease and refresh durable dedup state across processes, then fsync `SENDING` before broker I/O; reuse existing quote/spec/SL/TP, net RR >=1.5, 0.25% stop-risk, spread/stop <=0.2, price drift <=0.25R, margin <=80%, exposure and 1% daily-loss protections.
6. One MT5 send; verify positive deal/order and exact echoed request plus broker request ID. Require DEMO/account binding in the resulting acknowledgement. Never label `EXECUTED` on an absent/mismatched/partial acknowledgement. `OUTCOME_UNKNOWN` latches further execution; never automatically retry or erase the journal to retry.
7. Monitor owned positions by **acknowledged deal → position ID**, account binding, symbol and strategy magic, not guessed order ticket. History is an account-filtered durable intent journal.
8. Separate explicit ticket target authorization: $2/$3/$4/$5/$10/custom USD. Python checks every two seconds while the authenticated socket, bridge/API and arm remain valid. Gross profit is insufficient: accrued commission/swap/fees must be verified and remaining configured exit-fee reserve deducted. Recheck unrounded net and authorization before close. Broker SL/TP stays intact; positions not opened/acknowledged by this coordinator are never auto-closed.
9. A close acknowledgement is **not** a claim about final realized profit. History keeps `realized_net_status=PENDING_DEALS` / null until complete matching entry and exit deals with all costs are available; then reports `VERIFIED` realized net. Slippage/late fees can make final net differ from the target. Ambiguous close blocks further automatic requests.
10. STOP is latched at backend and final send sites. Slow provider calls execute off socket readers so STOP stays receivable; threaded socket writes including pong/close frames are serialized. STOP does not promise to cancel an already submitted broker request or close existing positions.

UI lives in the same module-built page served by the local Windows bridge at `http://127.0.0.1:8788/app` / `http://localhost:8788/app`. Hosted Cloudflare remains analysis-only and cannot control the owner's Windows terminal. The older browser-only readiness checker/client-side target watcher remains clearly labelled and cannot authorize this workflow. Analysis configuration is not represented as overriding backend hard limits. Saved market scope also filters the new scan input; no broader fallback.

## Official news contract

Provider: **Trading Economics Calendar API**, fixed HTTPS origin `https://api.tradingeconomics.com`, documented country/date-range endpoint `/calendar/country/All/{from}/{to}?c=…&f=json`. All importance levels requested; a response with no relevant currency coverage never means clearance.

References:
- https://docs.tradingeconomics.com/economic_calendar/snapshot/
- https://docs.tradingeconomics.com/economic_calendar/schema/ — explicitly documents `Date` as UTC, `DateSpan=0` known time / `1` estimated, and Importance 1/2/3. `LastUpdate` is insertion/update time, not a requirement that every scheduled event changed seconds ago.

Node fetches yesterday–tomorrow (UTC), forbids redirects, requires JSON, recent HTTP Date (<=60s skew), bounded content/row count, no excessive Age/pagination signal, valid event ID/timestamps/importance, relevant country/currency coverage, known instrument mapping and no high-impact event within ±15 minutes (uncertain high-impact timing also blocks). Attestation TTL is 20 seconds; binds symbol/account/nonce and exact raw JSON through HMAC-SHA256 using an independent >=32-character server-only key. Python separately verifies HMAC and the same policy. Empty, stale, malformed, unauthorized, unsupported, missing-key and unavailable responses reject with structured codes. Public RSS/browser calendar/LLM summaries are not clearance sources.

An entitled provider key is mandatory; guest keys are refused. A recently fetched provider snapshot does **not** prove the absence of unscheduled breaking news, nor can this implementation detect every provider-side omission. Live entitlement, complete event coverage and response schema must still be validated on the owner installation. Unsupported suffixes/currencies/instruments fail closed instead of being guessed.

## Private Windows setup (owner only)

Never send passwords, API keys or tokens through chat, source control or screenshots. MT5 credentials remain explicit local authentication and are not newly persisted by this implementation. Browser password-manager support is unchanged. No broker/terminal permissions or account/server settings are modified.

1. Stop the old local bridge **and API** first. An existing API is not silently reconfigured.
2. Extract a pinned package to the intended installation without replacing local credentials/config/data; the updater preserves the durable journal and refuses packaging it. Do not delete journal entries to retry an uncertain order.
3. Windows PowerShell: `powershell -NoProfile -File scripts\start-demo-sniper.ps1 -Configure`. It prompts **privately** for the entitled provider key, generates a separate signing key, and stores missing secrets encrypted with Windows current-user DPAPI under `%LOCALAPPDATA%\AURUM\private`. Existing encrypted files are not overwritten. The files are not in the repository/package and can only be decrypted by that Windows user/machine. This script is statically reviewed here, **not executed on Windows**.
4. Enter the verified round-trip USD fee per lot (explicit zero only when actually verified commission-free). This is an estimate/reserve, not an assurance about future broker fees. The script supplies private keys to child Node/Python processes via process environment and restores the parent environment afterwards. It starts the normal local launcher, not an automatic trade.
5. Alternatively inject `TRADING_ECONOMICS_API_KEY` (Node only), the same independent `AURUM_NEWS_SIGNING_KEY` in Node+Python, and verified `AURUM_MT5_ROUND_TRIP_FEE_PER_LOT` into their private process environment before normal startup. `.env.example` documents names; merely editing a `.env` file does not configure existing processes.
6. Open local app, compare masked account/server diagnostics, explicitly connect DEMO, verify permissions, refresh full account evidence, start scanning, review a candidate, arm, and explicitly confirm exactly one preview. Inspect request/intent ID and broker acknowledgement/history before doing anything else. No implicit account switch or retry.
7. For an acknowledged owned DEMO ticket, separately confirm a net target. Keep the local app socket and processes running. Inspect final broker deals, not trigger P/L, as closing acceptance evidence. Disarm or STOP to revoke automation. Existing broker SL/TP remains in effect.

## Tests and genuine acceptance

- `tests/test_demo_sniper_pipeline.py`: mocked MT5 through real coordinator, protected bridge handlers and broker send; includes persistent real loopback WebSocket framing/auth/STOP responsiveness on 8788 and async 8787 handler socket-lifetime tests.
- `server/tests/trustednews.test.mjs`: official-endpoint fetch mock, authenticated local route, Node→Python signed-packet interoperability and negative cases. No real provider requests.
- `tests/platform/sniper-backend-ui.test.mjs`: actual bundled app under jsdom, separate arm+entry confirmation, opaque intent submission, exact backend rejection, STOP/REAL/hosted blocking. Browser mocks are not real MT5 acceptance.
- `tests/test_owner_mt5_demo_integration.py`: separate Windows-only opt-in genuine suite. CI/Linux intentionally skips it.

Owner suite, run **alone with no competing bridge process**, after setting private environment locally:
- `AURUM_RUN_MT5_DEMO_INTEGRATION=DEMO_READONLY` plus private `AURUM_DEMO_LOGIN`, `AURUM_DEMO_PASSWORD`, `AURUM_DEMO_SERVER`: genuine read-only auth/account verification.
- Additionally `AURUM_RUN_MT5_DEMO_EXECUTION=CONFIRM_ONE_DEMO_ENTRY`, explicit `AURUM_DEMO_SYMBOL`, `AURUM_DEMO_LOTS`, `AURUM_DEMO_NOTIONAL_USD`, and configured provider/signing/fee environment plus matching authenticated local API: **one actual DEMO order** only if every backend gate and current setup passes. A missing setup/news/cost evidence is a rejection, not a skipped PASS.
- Separately `AURUM_RUN_MT5_DEMO_TARGET=CONFIRM_OWNED_DEMO_NET_TARGET`, `AURUM_DEMO_TARGET_USD`, optional wait <=900 seconds (`AURUM_DEMO_WAIT_SECONDS`, default120) requests owned-ticket target and waits for close ack plus verified realized deals. If target not reached/closed within window, acceptance is outstanding, not PASS; it does not force-close or alter SL/TP.
- Command: `python -m unittest discover -s tests -p test_owner_mt5_demo_integration.py -v`.

Outstanding owner proof: actual DEMO authentication, exact bound identity, permission/fresh market data, live provider freshness/coverage, real one-order acknowledgement, persistent position monitoring, target closure/realized costs, STOP/disconnect behavior, Windows DPAPI startup and journal-lock behavior, and any authenticated Exness WebTerminal logout issue. No database migration, production config replacement, terminal setting change, merge or deploy was attempted.
