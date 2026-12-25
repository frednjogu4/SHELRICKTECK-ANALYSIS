# Test results

Date: 24 December 2026. Before: `main` at `5362a42`, build `bf027725c0d7d`, in a clean copy. After: this branch, build `bb48391e1436b`. Node 22.22.3, Python 3.11.2, Linux, 2 CPUs.

| Gate | Before | After |
|---|---|---|
| `npm ci` | pass | same lock file |
| `npm audit --audit-level=high` | 0 vulnerabilities | 0 vulnerabilities |
| `npm run typecheck` | not run on the base copy | pass |
| `npm run build:all` | pass | pass (main and V2) |
| `npm test` | 2,884 of 2,892 pass, **1 fail**, 7 skipped | 2,961 of 2,968 pass, 0 fail, 7 skipped |
| `npm run test:worker` | 14 of 14 | 14 of 14 |
| `wrangler deploy --dry-run` | not run on the base copy | pass |
| Python `unittest` | 515 run, pass, 2 skipped | 515 run, pass, 2 skipped |

`npm run verify` is `build:all`, `npm test`, `test:worker` and the dry run. The four parts were run one after another instead of through that one command.

**The one failure, before and after:** "the main live chart includes the four timeframe market-state view" failed in the full run on the unchanged base, passed in the first full run on this branch and failed in the second. Cause, found with a CPU profile: the page's read-only lock checks every element that is added, and the simulated browser (jsdom) needs 7 to 10 s for that, right at the test's 8 s limit. In real Chromium the longest stall on any page was 148 ms. The lock was not touched. The wait for this one condition is now 30 s, and every assertion in the test is unchanged. The final full run is the figure in the table.

**The skipped tests** were skipped before this work and still are: four cover order paths or a Deriv switch-off that the release policy keeps closed, three were already marked as replaced by read-only tests. None was added to the list.

## Real browser

Chromium with the real server and synthetic prices; no broker or provider was contacted.

| Run | Before | After |
|---|---|---|
| Every page, desktop and phone | 48 states, 0 findings | 52 states, 0 findings |
| Every page with all providers refused, 3 screen sizes | not run | 78 states; 6 notes, all false: the words "LIVE QUOTE" in a table heading and "LIVE ≤ 15 s" in a legend, not live prices |
| Every button and dropdown pressed | not run | 1,125 controls, 0 findings (after fixing R-15) |
| Sniper Entry tabs | not run on the base copy | all tabs, 162 controls, 0 findings |

## Performance

Measured, not targeted. This work was not an optimisation pass.

| Measure | Before | After |
|---|---|---|
| Built page | 3,739,121 bytes | about 3.75 MB (+0.3 %) |
| Longest main-thread stall while opening pages, desktop | 88 ms | 23 ms |
| Same, phone size | 44 ms | 4 ms |
| Status requests while System Health is closed | every 10 s on every page | none |

The stall figures come from one run each, and the "before" run shared the machine with the test suite. They show no slowdown; they do not prove a gain.

## Not covered

Windows, a real MT5 terminal or broker account, live providers, a live Supabase project, and the Railway production page.
