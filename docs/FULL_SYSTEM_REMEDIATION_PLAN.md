# Remediation plan

Date: 24 December 2026. Base: `main` at `5362a42007151113bd5e41d3678961689dc9ae62` (build `bf027725c0d7d`, version 1.0.0). Work branch: `arena/832af18d-shelrickteck-analysis`.

Order: P0, P1, P2, P3. Each change is on one branch, in one draft pull request, and nothing is merged or promoted without the owner.

## Done in this branch

| ID | Correction | Files | Test |
|---|---|---|---|
| R-01 | A hosted runtime (`isHostedRuntime`) listens on `0.0.0.0`; a PC stays on `127.0.0.1` | `server/server.js` | `hosted-binding.test.mjs` starts the real server as Railway, Render and PC |
| R-03 | Every stored or broker value is escaped; `escHtml` also escapes `'` | `src/main.js` | `page-markup-escape.test.mjs` |
| R-04 | A repeated or out-of-order series is refused whole | `src/derivhistory.js`, `cloudflare/worker.js` | `deriv-history.test.mjs` |
| R-05 | A flat market reads RSI 50 | `src/chartdesk/indicators.ts` | `indicator-talib-reference.test.mjs` (57 checks) |
| R-06 | Fifteen areas in order, a PC-only account section, Analysis History, System Health | `src/navmodel.js`, `index.html`, `src/main.js`, `src/analysishistory/`, `src/command/` | `navigation-sections`, `app-shell`, `analysis-history` |
| R-07 | The stamped build ID is shown | `src/main.js` | browser check |
| R-08 | Capability cards moved to System Health | `src/platformworkspace.js` | `enterprise-platform.test.mjs` |
| R-15 | The review card keeps the width of the screen | `index.html` | `navigation-sections.test.mjs`, browser run |

## Tests that changed, and why

| Test | Reason | Replacement |
|---|---|---|
| `navigation-sections`: the eight sections | The directive replaced them with fifteen areas | Exact order of all fifteen, PC-only rule, closed-by-default rule, page title equals menu name, Reputation absent |
| `app-shell`: "Trading Tools" cross-link and collapse | That section no longer exists | The same behaviour on "Research" and "History & System", plus the PC section on both runtimes and both new pages |
| `hosted-markets`: title "Market state" | Renamed to "Market Overview" | Same check, new title |
| `hosted-markets`: one wait on the live chart | The simulated browser sits at the 8 s limit (`TEST_RESULTS_CURRENT_BASELINE.md`) | Same assertions, 30 s limit |

No test was removed or skipped, and no assertion was loosened. One waiting limit was raised, as listed. The rollback manifest gained declared changes; its original hashes are untouched.

## Remaining

| ID | Next step | Who |
|---|---|---|
| R-02 | Set the variable, run the workflow again, then compare SHA, build, health and read-only policy | owner, then agent |
| R-09, R-10 | Decide whether a Railway copy should serve public read-only data. If yes: a short list of public GET routes and a per-visitor limit that trusts exactly one proxy | owner, then agent |
| R-11 | Hash the inline scripts at build time, then drop `'unsafe-inline'` | agent, separate PR |
| R-12 | Limit the cache as the Worker already does | agent |
| R-13 | Remove a module only after dependencies, data format and rollback are shown to be safe | agent, separate PR |
| R-14 | Additive migration, tested on a temporary database first | owner approval |

## Rollback

Revert the pull request, or deploy `5362a42`. No database schema, stored record format or setting changed. The one new browser setting (`aurum_nav_closed`, which menu sections are closed) is ignored by the old version.
