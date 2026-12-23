# Platform repair, 23 December 2026

Base (and rollback) commit: `4ba4b437733a98508d47cba0d1c9e58db2cc814d` on `main`.
Branch: `arena/832af18d-shelrickteck-analysis`. Nothing was published to the main site; Cloudflare built a
preview version of the branch by itself. No database, setting or stored record was changed.

## Rollback

There is no migration and no change to a stored format, so rollback is code only: `git revert -m 1 <merge commit>`, or
redeploy the base commit. Signals withdrawn as "reversed" stay readable by the older code, which shows them as `INVALIDATED`.

## Environments

| Environment | What it is | Can it send orders? |
|---|---|---|
| Owner's PC | Express API and Python MT5 bridge on `127.0.0.1` | Only through the PC bridge and its existing gates (not changed here) |
| Render | Website copy of the same server; deployed by hand | No; enforced by `server/lib/hostedguard.js` |
| Railway (`railway.json`) | The same server; deploys `main` automatically | No; enforced by the same guard since the follow-up below |
| Cloudflare Worker | Hosted read-only website, 17 allowlisted routes | No |
| `cloudflare-staging` Worker, via Cloudflare's own Git connection | Builds every pushed branch as a preview, and builds `main` as the main version | No |
| `cloudflare-staging` Worker, via the GitHub workflow | Stops: `CLOUDFLARE_ACCOUNT_ID` is not set | No |

## What was wrong and what changed

| Area | Defect | Repair |
|---|---|---|
| Gold Strategy Builder | Showed "LIVE (<1s old)" with every provider offline: it used the time of the last attempt | The age comes from the data itself; no data means unavailable |
| Freshness labels | The same quote was judged differently in different places | The header quote label uses the shared rule. Provenance says LIVE / DELAYED / HISTORICAL / UNAVAILABLE |
| Signal Analyzer | Did not state evidence for and against, invalidation, the confidence rule or the data state | Five rows added. They explain the signal and never change it |
| Signal Analyzer | No 2H timeframe; Parabolic SAR not shown | Both added |
| Sniper durable signals | A confirmed opposite setup left the older signal open | The older signal is withdrawn (`REVERSED_BY_OPPOSITE_CONFIRMED_SETUP`) and kept in history, with no stop or fill claimed |
| v2 server | RSI and ATR were simple averages, not Wilder; EMA started from a single price | Uses the Wilder reference; too little history gives `INDICATOR_WARMUP` |
| GER40 | No source on the PC server although it was listed | Daily public data, the same source as the Worker, always WAIT / context only |
| Symbols | US500, SP500, USTEC, DE40, DAX40 and GOLD were not recognised | Aliases added |
| Market hours | Sessions showed open on Christmas, New Year and Good Friday | Holiday closures added |
| Render | Read-only only because of configuration | Every state change and broker route is refused by the runtime |
| Phone layout | Header 250–380 px tall; title hidden behind a button; Overview tiles cut off; chart tools and Fullscreen unreachable | Fixed |
| Colours | Dark theme differed from the requested palette | Set to the requested values; the light theme is unchanged |

## Follow-up after #152

- The hosted guard did not recognise Railway, which runs the same server. It now does. Updates, Drive backup and the
  Sniper simulation use the same rule, so they also treat Railway as hosted.
- Automatic update checks now run from every page of the PC app, not only Settings (from #153). They follow the saved
  schedule and on/off switch, and files are replaced only when the app is next started. #153 as proposed failed with
  `req is not defined` on every check; that is corrected here.

## How Signal Analyzer data states are decided

- **LIVE**: current candles and a quote no older than 15 seconds.
- **DELAYED**: current candles without a live quote.
- **HISTORICAL**: stale candles. **SIMULATED**: a synthetic source. **UNAVAILABLE**: no data.

Confidence is a score for how well the evidence agrees. It is not a probability of profit.

## Limits

- Holiday closures are the typical calendar, not the broker's. Shortened sessions are not modelled.
- 2H can be selected in the Signal Analyzer only. The seven-timeframe panel, the Worker and the v2 server do not have it.
- Freshness limits still differ between some pages (15 s to 2 min); existing tests fix several of them.
- Oil and individual stocks have no provider and stay unavailable.
- Watchlist, Pro Scalper, AI Intelligence and Strategy Builder do not use the shared BUY/SELL gates in `docs/SIGNAL_GATES.md`.
- News is shown as context and is not scored as signal evidence.
- Sniper AUTO still exists on the PC, confirmed by the owner on 23 December 2026. It was not changed.

## Repeating the page check

`scripts/audit-ui-browser.mjs` opens every page in Chromium with synthetic candles or with every provider refused.
`--clicks` also presses every button and changes every dropdown. No broker or provider is contacted.
