# ORB + SMC module — verification record

Date: 22 December 2026. Branch `arena/4e64bf6a-shelrickteck-analysis`, Node v22.22.3,
`npm ci` install (259 packages). Every command below was actually run in this workspace and the
counts are copied from the runners' own summaries.

## New tests written for this module

| File | Tests | Result |
|---|---|---|
| `server/tests/orb-sessions.test.mjs` | 11 | pass |
| `server/tests/orb-range.test.mjs` | 27 | pass |
| `server/tests/smc-flow.test.mjs` | 28 | pass |
| `server/tests/orb-smc-combine.test.mjs` | 16 | pass |
| `server/tests/orb-smc-backtest.test.mjs` | 22 | pass |
| `server/tests/orb-api.test.mjs` | 12 | pass |
| `tests/platform/orb-intelligence.test.mjs` | 24 | pass |
| **Total new** | **140** | **0 failures** |

Each file runs on its own:

```
node --import ./scripts/test-network-guard.mjs --test-reporter=spec server/tests/orb-range.test.mjs
node --test --test-reporter=spec tests/platform/orb-intelligence.test.mjs
```

## Full suites

On the branch before merging `origin/main`:

```
node scripts/run-node-tests.mjs server     →  # tests 734   # pass 733   # fail 0   # skipped 1
node scripts/run-node-tests.mjs platform   →  # tests 1682  # pass 1679  # fail 0   # skipped 3
```

On the merge of this branch with `origin/main` (b1491e3, PRs #145–#147), after re-declaring the
adaptations against the merged sources and rebuilding `dist/`, `bridge/app.html` and both update
packages:

```
node scripts/run-node-tests.mjs server     →  # tests 735   # pass 734   # fail 0   # skipped 1
node scripts/run-node-tests.mjs platform   →  # tests 1697  # pass 1694  # fail 0   # skipped 3
python3 -m unittest discover -s tests -p test_release_packages.py   →  Ran 5 tests … OK
```

Nothing from either side was dropped in the merge: every line `origin/main` added to `src/main.js`
(+20), `server/app.js` (+29) and every line this module added (+52, +10, +62) is present in the
merged file, and the additions to this module remain purely additive (+63 / +53 / +11, −0).

Both runners block outbound network through `scripts/test-network-guard.mjs`, so none of these
numbers depends on a live feed. The one skipped server test and the three skipped platform tests are
pre-existing conditional, machine-dependent skips — not this module's, and nothing was skipped,
renamed or edited to get to zero failures.

The first platform run after the panel landed reported `# fail 1`. It was
`tests/platform/pc-bridge-attach.test.mjs` → *the Python tests of the PC bridge pass*, whose failing
member is
`tests/test_release_packages.py::LocalUpdatePackageParityTests::test_every_overlapping_release_file_is_in_sync_with_the_workspace`:
the two checked-in update archives did not carry the new `server/lib/orb/`, `server/lib/smc/`,
`server/lib/orbsmc/`, `server/orbapi.js`, `src/orbintelligence.js` and test files. Refreshing the
packages (below) cleared it; the numbers above are the result after the refresh.

## Guards that had to be satisfied, and how

This module intentionally touches three files that the November 30 restoration pins by hash. Each
deviation is **declared** in `docs/verification/rollback-november30/source-manifest.json`
(`restored[].adaptations` for `index.html` and `src/main.js`, `safetyAmendments` for
`server/app.js`); no pinned historical hash was rewritten. The declared patches are byte-exact:
reversing them reproduces `git show HEAD:<file>` exactly, which is what
`tests/platform/november30-rollback.test.mjs` proves.

| File | Change | Lines |
|---|---|---|
| `index.html` | ORB Intelligence card appended inside `#view-backtest` | +63 / −0 |
| `src/main.js` | import + `orbIntelPost` / `ensureOrbIntelligence` / `syncOrbIntelligence` + one `render` case | +53 / −0 |
| `server/app.js` | `mountOrbApi` import + call, three config keys | +11 / −0 |

* `tests/platform/market-state.test.mjs` — the Market state page is pinned to exactly one control
  (`['Read again']`), and market-state identifiers may not be used outside that view's own block. The
  panel therefore lives on the **Backtesting Lab** view and builds its instrument list from the shared
  catalogue (`INSTRUMENTS` + `DERIV_CODE_MAP`) instead of `msMarkets()`. 30/30 pass.
* `tests/platform/pc-package.test.mjs` — every relative specifier inside `server/` must resolve inside
  `server/`. The module barrel originally carried a usage example written as an `import … from
  './lib/…'` line in its header comment, which that check (deliberately) reads as an import. Reworded;
  4/4 pass.
* `tests/platform/hosted-markets.test.mjs` — 82/82 pass with the panel on the Backtesting Lab view.
* `tests/platform/navigation-sections.test.mjs` — unchanged: the panel is not a top-level view, so the
  eight sections and the 24 pages stay exactly as pinned.

## Release packages

`tests/test_release_packages.py` requires every overlapping member of the two checked-in update
archives to equal the working tree, and requires `server/`, `src/`, `dist/` and the listed root files
to be present in both. Adding this module therefore needed the packages refreshed:

```
npm run build                                              → postbuild stamped index.html, sw.js,
                                                               build.json; dist verified (11 files);
                                                               PC page refreshed
python3 scripts/refresh_local_update_packages.py --refresh → refreshed 41 members in each archive
python3 -m unittest discover -s tests -p test_release_packages.py
                                                           → Ran 5 tests … OK
```

The 41 members refreshed the first time are the 13 workspace files this module changes plus the 28 new
files it adds; the rebuild and second refresh then carried the rebuilt `dist/` and `bridge/app.html`,
which now contain the panel.

## What is *not* claimed

* **No live market data was fetched in this environment.** Outbound access here is restricted, so every
  route was exercised against a deterministic stub feed (`server/tests/orb-api.test.mjs`) and every
  engine against scripted candle fixtures (`server/tests/helpers/orb-fixtures.mjs`). The panel test
  builds its payload by running the real engines, not a hand-written mock, but it is still fixture
  data: nothing here was verified against a broker's live candle series.
* **No statistical edge is claimed for any configuration.** The walk-forward suites deliberately keep
  the out-of-sample trade count below 30 so the "not statistically meaningful" warning path is executed
  rather than asserted away.
* **Nothing was run against a broker.** No order path exists in this module, the routes refuse to serve
  under a non-`ANALYSIS_ONLY` release policy, and the panel has no control that can place, modify or
  close a trade.
* **This is not a production acceptance.** The repo's own acceptance gates (`docs/verification/`)
  remain open; this record covers the module, its endpoints, its panel and the guards it touched.

## How to see the panel

```
npm run build
npm run api          # serves the built app and /api on one port (default 127.0.0.1:4100)
```

Open **Trading Tools → Backtesting**, scroll past the equity curve. The panel needs the server's
candle feed; where the feed is unavailable it says so and shows nothing else — by design.
