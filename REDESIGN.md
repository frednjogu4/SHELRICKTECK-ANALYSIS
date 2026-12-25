# Redesign scaffold — lib modules

Drop these into `src/lib/` and import from the views listed in
`../SHELRICKTECK_ANALYSIS.md` section 4–5.

Integration sketches:

## goldchart.js / marketstate.js (disposal races #543–#555)
```js
import { Lease, guarded } from './lib/viewlease.js';

const lease = new Lease();
async function loadHistory() {
  const data = await guarded(lease, () => fetchHistory(symbol));
  if (!data) return;                    // disposed or failed: nothing renders
  lease.run(() => renderHistory(data)); // no-op after dispose(success|error|replaced)
}
// teardown:
view.onReplaced = () => lease.dispose('replaced');
```

## hostedscan.js / marketdata.js (feed policy #747–#893)
```js
import { FeedRouter } from './lib/feedrouter.js';
const router = new FeedRouter({ fetchBrowser: derivDirect, fetchCloud: workerBatch });
router.onChange(({type}) => { if (type === 'stale-withdrawn') markFeedNotLive(); });
const readings = await router.refresh(symbols);   // one batched cloud call
render(readings); // each row: source label, asOf, or both reasons + Retry
```

## snipersignalpanel.js (sizing #1025–#1031)
```js
import { TicketSizingGuard } from './lib/singleflight.js';
const guard = new TicketSizingGuard();
form.oninput = () => { guard.bump(); disableSend(); };
const res = await guard.request(symbol, () => fetchSpecsAndPreview(ticket));
if (res.stale) return;                 // ticket edited mid-flight: no dispatch
enableSend(res.value);
```

## sniper-readonly-presentation / tradingview pane (#1295–#1319, #1352–#1355)
```js
import { ReadOnlyGuard } from './lib/readonlyguard.js';
ReadOnlyGuard.makeInert(paneRoot);
ReadOnlyGuard.statusLine(statusEl, { state: tvState, evidence: tvEvidence, offline: !navigator.onLine });
```
