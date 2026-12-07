# Local continuous scanning, web browser-only analysis

## User-selected behavior

Keep continuous scanning and private durable signal history on the PC. Do not build a shared cloud scanner, upload the local signal database or copy broker identity into the hosted page.

The same UI build intentionally presents different capabilities:

| Local Node/PC app | Cloudflare web app |
| --- | --- |
| `LOCAL · CONTINUOUS SERVICE + PRIVATE HISTORY` banner | `WEB · BROWSER-ONLY SCANNING` banner |
| Continuous-service status, stored signal rows and configuration controls | Browser scanner directly below its runtime/privacy notice |
| Node service continues while the page is closed, if that service remains running and enabled | Browser scan stops on hiding/closing its tab or leaving Sniper Entry; restart manually |
| Local service failures remain visible as real failures | No misleading unavailable continuous-service or local replay panels |
| Local-only synthetic paper replay retains its existing explicit authorization | Does not mount or request the local paper replay service |

The web Command Centre does not call `/api/sniper/signals/*` or `/api/paper-replay/*`. Public candle analysis still uses its existing provider/browser/analysis-only API paths; no claim is made that all HTTP requests disappear. Browser watchlist/settings can remain stored on that device, but they are not a shared continuous signal-history database.

Existing market-overview rotation and Pause/Resume/Next controls remain available. Rotation uses actual fresh signal candidates; unavailable providers remain WAIT/unavailable, never synthetic replacements. The verified local broker header is independent of individual signal provenance: for example, a retained row labelled `Deriv public candles` is not relabelled as Exness merely because MT5 is connected.

## Runtime and lifecycle implementation

`main.js` supplies the existing hosted-mode detector to `mountSniperCommand`. The controller checks it on initial mount and synchronization, accommodating custom-host runtime detection after startup. Switching to hosted mode disposes local-only subscriptions and panels, clears their presentation state and makes the browser scanner visible. A runtime-generation check prevents an old local snapshot from hiding that browser scanner later. Disposed configuration responses cannot repaint the replacement web UI.

No signal-database migration, deletion, runtime reconfiguration, cloud provisioning, broker operation, STOP reset or permission change is included. Existing protected policies are unchanged.

## Verification and delivery

Current build: **b37fd4ede088c**. Both canonical update archives contain matching sources and built HTML. `docs/verification/sniper-runtime-regression.json` records archive hashes and protected-policy matches.

- Targeted final-source Node suites: **123/123 passed** (scanner, overview, command centre, durable stream, paper UI, package/page parity, source consistency and Cloudflare config).
- Python bridge suites: **234 total, 232 passed, 2 skipped**.
- Smoke: **402 assertions passed**; Worker runtime: **14/14 passed**.
- Build, Wrangler dry-run, both archive checks and nine-file PC page parity: passed. Dry-run is not deployment.
- Built Chromium UI: local/web × desktop/mobile = **4 passed**, no page errors. All network responses were intercepted and the retained local row was explicitly synthetic. Web checks assert zero local-signal/replay endpoint requests, scanner start/stop on navigation and locked execution controls. Deterministic tests also cover hidden-tab stop and no automatic restart.
- Two initial browser-harness failures are retained separately (unsupported isolated browser context; incorrect navigation selector). The corrected harness retains its assertions and the final run passed.
- The entire Node suite was not rerun for this increment; the prior overview increment's full-suite evidence remains a historical snapshot.

This is source/build/package delivery to the open PR, not installation on the owner's PC or publication to the staging URL. Both surfaces need their respective updated build to display these labels. The previously observed staging-deployment failure has not been repaired or retried here. No live-provider or broker acceptance is claimed.
