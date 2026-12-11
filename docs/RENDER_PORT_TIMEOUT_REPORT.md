# Render port/startup timeout correction

## Verdict

**Hotfix verified locally and isolated for commit; NOT deployed/LIVE-confirmed.** No Render settings, data, database, migration or Cloudflare deployment was modified. No broker transactions were sent.

Target from the owner: `https://shelrickteck-analysis.onrender.com`, service `srv-dcctfdui0phs7389fat0`, deployment `dep-dcctfeei0phs7389fdq0`. Those IDs are not independently authenticated here.

## 1. Root cause / inspected architecture

The exact `[aurum-api] listening on http://127.0.0.1:10000` log template is in `server/server.js`. The repository's published main/start definition is `npm start` -> `node server/server.js`. That code already reads the environment port through `configFromEnv()` but defaults its host to `process.env.HOST || '127.0.0.1'`. Thus, without an appropriate HOST override, its listener is invisible to Render's public-interface port scan even though the process runs.

The single intended public listener is the existing Node HTTP server wrapping Express in `server/server.js`. It serves production `dist/` and `/api` and attaches Deriv WebSocket handling to the same server. `server/websiteserver.js` is a separate optional local proxy, not something to launch alongside it on the Render port. No Dockerfile or Procfile was found in inspected repository paths. The Blueprint declares Node, not Docker. The actual private Render start-command override/log stream remains inaccessible; repository configuration is not represented as authenticated dashboard evidence.

## 2. Small committed hotfix vs preserved working tree

This session began with extensive uncommitted cloud/UI/security/branding work. Publishing all of it would not be a small binding correction. The commit is deliberately assembled from **HEAD plus only this legacy-architecture hotfix**, then tested in a separate exact-index checkout. Existing worktree files are not reset/replaced and remain available.

Committed correction:

- `server/lib/listenaddress.js`: strict environment PORT validation; cloud host0.0.0.0, cloud fallback10000only when PORT absent; local fallback127.0.0.1:4100 retained.
- `server/server.js`: detects Render, uses supplied PORT and public host even if old HOST is localhost, starts existing optional Deriv/scanner work only after listening, handles bind/fatal runtime failures with redacted logs and nonzero exit, and stops existing connections during bounded shutdown. No second server or dependency added.
- `server/app.js`: minimal `GET /healthz`, `{ "ok": true }`, HTTP200and no-store once the constructed app is reachable. It makes no database/provider/broker-readiness assertion; this original backend is file-backed. No credentials/config/account data returned.
- `render.yaml`: retains the original single Node web-service architecture/start command, adds `HOST=0.0.0.0` and `healthCheckPath: /healthz`. It does not provision the uncommitted hybrid PostgreSQL architecture or replace an installed app.
- `tests/render-port-binding.test.mjs`:3new regression checks, no existing tests/assertions weakened.
- `docs/verification/rollback-november30/source-manifest.json`: reversible safety amendment retaining original baseline hashes and unchanged rollback verification.
- Both canonical update ZIPs: refreshed **only from the isolated hotfix tree**; four affected members each. The broader worktree ZIP deliveries remain separate and preserved.
- This report.

The preserved, uncommitted hybrid startup from earlier work was also kept consistent: `/healthz` returns503while mandatory persistence initialization is pending, the HTTP socket binds before that wait, failed initialization closes it, and normal API requests remain gated. Its explicit endpoint-path tests were updated to the newly requested `/healthz`, keeping all other assertions. Those broader hybrid files/launcher/package changes are **not included** in the minimal commit.

## 3. Actual command, host, port, one-listener evidence

Exact-index isolated checkout startup:

```
npm run start
# package start: node server/server.js
RENDER=true HOST=127.0.0.1 PORT=10000
[aurum-api] listening on http://0.0.0.0:10000
```

Local OS `/proc/net/tcp` and process-owned socket-inode inspection confirmed **one** public IPv4 HTTP listener, address0.0.0.0:10000, owned by that application process. Existing owner data was not copied/opened; the test used temporary source/data directories and an outbound network guard.

- `/healthz`: HTTP200, JSONexactly`{"ok":true}`.
- `/`: HTTP200, production HTML served.
- Second application started against occupied10000: exit1, redacted fatal event, **no** false `listening on` success log.
- SIGTERM to the actual server child: normal exit0, npm exits0.
- Alternate PORT and local-loopback behavior validated by unit tests.

Evidence is in the working-tree directory `docs/verification/render-port-timeout/`, especially `index-startup.json`, `index-startup.txt` and `index-bind-conflict.txt`. These are local test observations, not remote Render evidence.

## 4. Build and test results

### Exact isolated hotfix tree (the commit candidate, not the broader dirty app)

- `npm run build`: PASS; production dist verified11files.
- `npm test`: smoke **402/402 PASS**, then full guarded Node tests **1,671tests /1,611pass /59fail /1skip**. The full command is **FAILED**, not accepted as green. Full remaining failures include unrelated frontend/lifecycle/signal/old UI integration gates; this report does not pretend to have established a clean baseline comparison for each one.
- New hotfix plus unchanged rollback tests: **6/6PASS**.
- Focused Node24 local hosting/security/release/rollback/hotfix checks: **23/23PASS**.
- Both canonical ZIP parity checks: PASS against this exact hotfix source.

### Preserved broader working tree (different source phase)

- `npm run build`: PASS.
- `npm test`: **393smoke passes /9failures**; its `&&` stops before the full runner. Do not conflate this with the isolated hotfix full run.
- Focused Node22 cloud/startup/hotfix tests: **16/16PASS**.
- Expanded Node24 cloud/startup/local-host/rollback/hotfix tests: **25/25PASS**.
- Python: **262run,OK,2skip**; native Windows/broker connectivity not established.
- Early-cloud-listener test: actual HTTP socket responds503at `/healthz` while a deliberately pending PostgreSQL-engine readiness read waits; returns200only after it succeeds. No broker/remote commands installed.

No required tests were removed or broadly rebuilt. No dependency was added. Raw evidence and preservation results remain in the working tree rather than pretending the checked-in report is itself a successful CI run.

## 5. Commit / push / deployment blockers

The session branch is fixed: `arena/a3c9e72d-shelrickteck-analysis`. Before this correction, local HEAD was `b914e2fbec81a2fcf9dc1566d4dbd203ee4a7f17`, while its remote branch was `d8fefd556256615756fd7e4bf2b58650023bdb55`.

A push from this checkout necessarily includes these **five already-local commits**, not just this hotfix:

- `0afd5db` read-only Windows rollback diagnostic
- `0ee48d0` Sniper generations/data-authority audit
- `0dd8a91` seven-timeframe analysis/risk planning
- `14da7bb` read-only V2 market evidence API/dashboard
- `b914e2f` rebuild verification blockers/packages

No branch switch, reset, rebase or force-push is permitted or used to hide that history. The exact hotfix is committed locally for review, but **push is withheld** because complete tests fail, broader publication is not a smallest-only update, and external deployment automation cannot be verified here. Existing evidence shows external Workers Builds can publish despite failed CI; pushing as a mere diagnostic would be unsafe. Current Render is reported to deploy main, which is not this session branch; a branch push is not proof of a main deployment.

Render connector lookup returned unsupported; no authenticated Render CLI/settings/log access is available. The public `/healthz` fetch returned tool-level `Failed to fetch page`, with no HTTP status/body. This is **unverified**, not evidence of LIVE or DOWN. Blueprint edits do not remotely update an existing service's health-check setting.

Before any actual service replacement/restart, verify a backup/restore of its remote private file stores and any actual DB; preserving this checkout does not preserve ephemeral Render storage. No remote backup was performed here. Actual target mapping, approved release path, health-path setting, runtime logs and post-deploy health all require authorized Render access. Never provide broker/API secrets in chat.

## 6. Final Render deployment status

**UNKNOWN / NOT VERIFIED LIVE. No new Render deployment triggered. Exact deployed Render SHA: unknown.**

To finish: resolve/review release blockers and the five-commit publication scope, preserve remote data, publish only through the approved branch/PR path, apply `/healthz` to the verified service, deploy the approved commit, then independently verify RenderLIVE plus successful HTTPS `/healthz` and exact deployed SHA/logs. No success is claimed merely because the build or local binding succeeded.

REAL and actual DEMO broker transactions remain unavailable; Cloudflare staging stays read-only.
