# PR preparation — BLOCKED / draft review only

The owner approved preparing the current restoration and safety changes for a new PR. This is not permission to activate trading, publish the historical execution archive, or disregard verification failures.

## Actual results

| Command/check | Actual result | Evidence |
| --- | --- | --- |
| New execution-notice tests before fix | 2 fail | `notices-before.txt` |
| Notice tests plus original-source restoration guard after fix | 5 pass | `notices-after.txt` |
| `npm run build` | PASS; final UI `b3832a3a56162` | `build.txt`, browser manifest |
| Existing unchanged smoke suite | 402 PASS | `smoke.txt` |
| `npm run verify` | **FAIL, exit 1** | `full-verify.txt` |
| Full default Node runner within verify | **1579 total: 1519 passed, 59 failed, 1 skipped** | `full-verify.txt`, indexed `failures.json` |
| Python discovery | 242 tests, OK, 2 existing skips | `python.txt` |
| Separate Worker runtime tests | 14 PASS | `worker.txt` |
| Separate Wrangler dry-run | PASS, no upload/deployment | `worker-dry-run.txt` |
| npm high/critical audit | 0 vulnerabilities reported | `npm-audit.txt` |
| Offline Chromium desktop/mobile | 2 cases / 42 navigation checks / 0 page errors | `browser.txt`, `browser/browser-results.json` |
| ZIP and private-data preservation | See final receipt; both archives synchronized, private/runtime hashes unchanged | `preservation.txt` |

Full verification stops at the default Node failure, so its chained Worker/dry-run stages did not execute. The separate successful checks above are not represented as full verify success. Skips are not verified outcomes.

## What the smoke repair actually changes

The historical index-navigation and successful broker-connection text could imply execution was available despite release denial. Actual emitted notices now include the active release-denial reason and explicitly separate authentication, prerequisites, and permission flags from execution authorization. New regression tests exercise the index navigation and shared connection-notice helper. Existing smoke tests were not modified, skipped or weakened. No order/closure/STOP gate was opened.

## Why this must remain a draft

The broader suite exposes regressions from combining the requested November 30 application code with later supported safety/backend modules and lifecycle expectations. They include disposed Gold/Market State views completing work, stale or unavailable feed handling, and missing later integration controls/adapters. See all 59 indexed failing cases in `failures.json`; some are missing post-November UI contracts, while others flag potentially material stale-data/lifecycle behavior. They cannot all be dismissed as obsolete labels.

A passing navigation screenshot, smoke suite or broker-denial test does not resolve those regressions. No tests are deleted/disabled to make the historical UI green. The draft must not be marked ready or merged until the retained tests and full CI pass, or a separately reviewed scope/contract change is agreed with equivalent or stronger regression coverage.

## Scope and exclusions

- Current fixed branch only: `arena/a3c9e72d-shelrickteck-analysis`; PR base `main`.
- Proposed source: safety-adapted historical dashboard/application, isolated builds and release identity, current read-only backend/bridge/Worker, and preview-binding hardening.
- DEMO and REAL execution **remain disabled**. No MT5 account/terminal connection or live order was performed. Test fill messages are from in-process fake providers only.
- `.arena/` private recovery snapshots, runtime stores, credentials and all workspace `downloads/` archives are excluded from Git. The separately requested historical execution-capable ZIP is **not** part of the PR or canonical update archives.
- Current generated UI, compatibility copies and both canonical ZIPs are synchronized for review, not certified as installation-ready. Do not replace an owner installation with a known-failing draft.
- No merge, owner-PC replacement, manual Cloudflare deployment, STOP reset, terminal-permission change or execution activation is authorized by creating the draft.

**Overall verdict: NOT PRODUCTION-VERIFIED; merge blocked by 59 default Node failures.**

### Evidence formatting

Only trailing spaces/CR in newly added text receipts were normalized for Git whitespace validation; test messages, failures and exit statuses were retained. Byte-original versions are preserved locally under ignored `.arena/raw-verification-logs/`. A limited known-key/private-key signature scan of staged source and ZIP contents found zero candidates; this is not proof of absence of all possible secrets.
