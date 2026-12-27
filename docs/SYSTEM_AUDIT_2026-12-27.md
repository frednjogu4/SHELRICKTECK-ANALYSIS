# Whole-System Audit — 2026-12-27

Scope: code health, automated tests, build, CI, deployment paths, runtime boot,
repository hygiene, and pull-request state. Every result below was reproduced
locally or read from GitHub Actions check-runs/annotations during this audit.

**Verdict:** the core application is healthy — CI is green on `main`, the test
suites pass, the build is reproducible, and the server boots and serves. What is
broken is concentrated around the edges: the Cloudflare **publish** step, the
**Windows updater** verification workflow, an **executable-but-orphaned**
hybrid/shell subsystem pair, **test-suite duration fragility**, and a
**bloated, cluttered repository**. Nothing found requires rewriting working code.

---

## 1. Not working — ranked by impact

### 1.1 Cloudflare staging publish fails every time (credentials)

- Deploy run `52061041829` (for merged `main@ef83a5f`) failed; the same failure
  occurred on earlier merges (`51991912667`, `52053013991`, …).
- Annotation (code 9109): *"Invalid access token … authenticating Wrangler via a
  custom API token … A request to the Cloudflare API (/accounts) failed."*
  The verify gates inside the deploy job pass; only the publish step fails.
- Fix is an owner action: rotate `CLOUDFLARE_API_TOKEN` in the GitHub
  **environment** `cloudflare-staging` secret, then re-run the workflow.
- Secondary smell: PR checks also show a **Workers Builds** check passing for
  the same commits. Two publish paths (GitHub Actions workflow + Cloudflare's
  own Git integration) obscure which one actually updates staging. Pick one
  source of truth and disable the other.

### 1.2 Windows updater end-to-end workflow is always red

- Workflow `windows-updater.yml`: **6/6 most recent runs failure/cancelled**
  (2026-12-26, incl. two on `main`).
- Failure mode is identical on the `main` run (`51928052637`) and the branch
  run (`51936649486`): in the *rollback* scenario, step [6/7] "Restarting local
  service (bridge)" exceeds the updater's 5-minute quick-start allowance on the
  hosted Windows runner; the fallback "complete setup" then installs a
  *different* Build ID than the one under test, live verification fails with a
  build mismatch, and the scenario is marked failed.
- The safety net itself works: rollback restored the previous build byte-for-byte
  and verified preserved runtime data — this is the updater refusing a bad state,
  not corrupting one.
- Why it persisted: this workflow triggers only on updater-related paths and is
  **not a required check**, so its redness is silent. A real user on a slow PC
  plausibly hits the same 5-minute quick-start ceiling.
- Fix direction: pin the fallback setup to the release under test (no fetching a
  newer "latest approved release" mid-test), segment/raise the restart allowance
  on hosted runners, and surface `windows-updater` failures on `main` as a
  visible alert.

### 1.3 Platform test group duration vs CI timeout (fragility)

- `tests/platform/`: 173 files, ~2,099 `test()` calls. Locally (2 cores) 515 tests
  completed in 550 s with **zero failures**, then the local timeout stopped the
  run. Slowest tests take 9–22 s each (Gold-monitor / Signal-Analyzer polling
  scenarios that wait on real-time behaviour).
- CI gives the whole verify job (build + all suites + Worker runtime + dry-run)
  **15 minutes**. It passes on GitHub's runners, but earlier PR runs on this
  branch were cancelled at that ceiling when runners were contended — the margin
  is thin and failures present as timeouts, not test failures.
- Contrast with the other groups locally: server 911 tests ≈76 s, app 170 ≈40 s,
  v2 185, Worker 15, Python 544 ≈7 s, smoke 387 fast.
- Fix direction: injectable/fake clocks in the polling tests instead of real
  waits; shard the platform group across a CI matrix; or split the verify job so
  the platform suite gets its own timeout budget.

### 1.4 Hybrid + non-trading shell subsystems cannot run as shipped

- `npm run hybrid:db:check` exits 1 with an **unhandled stack trace**
  (`POSTGRESQL_URL_REQUIRED` thrown from `server/hybrid/contract.js` through
  `scripts/hybrid-db.mjs`) — no guidance, unlike the shell check which emits a
  structured fail-closed JSON.
- `npm run shell:db:check` exits 1 by design without 9 production env vars
  (`APP_DATABASE_URL`, session keys, …).
- Neither subsystem (`server/hybrid/`, `artifacts/nontrading/`) is exercised by
  the CI `verify` gate, so they are effectively orphaned: unverifiable in CI,
  unrunnable without manual production configuration.
- Fix direction: either wire both into CI with test env fixtures (and make the
  hybrid CLI fail with a structured message like the shell one), or explicitly
  archive them so nobody mistakes them for supported paths.

### 1.5 Repository bloat and clutter

- `.git` pack is **574 MiB** (806 MiB total incl. worktree), 648 commits —
  **216 commits in the last 7 days**. The largest blobs in history are, over and
  over, the two 7.7 MB update ZIPs. Every release commit re-commits both ZIPs
  plus a 3.9 MB `dist/index.html` (which also exists as byte-identical copies at
  `dist/AURUM_Workspace.html` and `bridge/app.html`). ZIPs do not delta-compress,
  so history grows ~15 MB per release forever. Clones will keep getting slower;
  an eventual history rewrite (or moving ZIPs to GitHub Release assets) is an
  owner decision — note the local updater/rollback ledger currently depend on
  these committed artifacts, so this is a design change, not a cleanup commit.
- Root holds **74 tracked files**, including ~30 stale Oct/Nov audit and
  "gap report" documents, plus strays that are not part of any documented flow:
  `code-1.vbnet`, `code-2.sql`, `Qwen_text_20261225_pdthis15s.txt`, `probe.mjs`,
  `feedrouter.js`, `singleflight.js`, `viewlease.js`, `readonlyguard.js`
  (the latter three may be live modules — they should not sit at the root).
  `docs/` is 35 MB, mostly verification screenshots.

### 1.6 Pull-request queue rot

- 10 open PRs, 7 of them drafts, created 2026-11-13 → 2026-12-24, most with
  `mergeable=UNKNOWN` (stale bases). Several are almost certainly superseded
  (#42 "Fix duplicate Market Command Centre display" predates the merged MCC
  clean-layout redesign; #28/#33/#37/#38 are a mid-November pro-scalper stack).
- No open **issues** (good), but the PR queue misleads anyone auditing "what's
  in flight" and invites contradictory duplicate work.
- Fix direction: one pass to close-as-superseded, rebase, or revive each.

### 1.7 Deployment-configuration sprawl

- Four deploy stories coexist: Cloudflare Worker (primary; `wrangler.jsonc`,
  GitHub deploy workflow, *and* Cloudflare Workers Builds), Railway
  (`railway.json`), Render (`render.yaml`, free plan, `autoDeploy: false`
  — its `/healthz` path does exist in `server/app.js:204`, so it is not broken,
  just dormant), plus a `VERCEL_MIGRATION_GAP_REPORT` and a `supabase/`
  migrations directory that the Worker runtime does not use.
- Risk is confusion, not failure: an operator can deploy the "wrong" target or
  debug a dormant config. Document one primary path; delete or clearly fence
  the alternatives.

### 1.8 Concentration risk in monolith files

- `src/main.js` — 10,749 lines; `bridge/app.html` — 6,744 (a built copy);
  `bridge/mt5_bridge.py` — 4,811; `server/app.js` — 1,548.
- Not broken today (all gates pass), but every UI change funnels through
  `main.js` + full rebuild + ZIP refresh, and defects cluster where review is
  hardest. The newer `src/command/`, `src/chartdesk/`, `src/sniperdesk/`
  modules show the intended decomposition already underway.

### 1.9 Things that look broken but are deliberate policy

Confirming these is an owner decision, not a bug fix:

- **No order execution**: scanner mode is `SIGNALS_ONLY`,
  `financialTransactions: false`, and a risk-reservation test is skipped with
  *"no order passes the order check since 13 November 2026"*. If live/demo
  execution is expected to work, it is currently disabled by policy.
- **Deriv account features inert without credentials**: keyless public analysis
  works by design; `DERIV_APP_ID`/`DERIV_API_TOKEN` are optional read-only.
- **Clean-env notices**: synthetic replay reports `storage_unavailable` with no
  data directory; Node 22 prints an experimental-SQLite warning. Both benign.

---

## 2. Verified working (evidence from this audit)

| Area | Evidence |
|---|---|
| CI on `main@ef83a5f` | Run `52059640126` success — Node 22 + 24, Python 3.11 + 3.13 |
| Type safety | `npx tsc --noEmit` exit 0 |
| Dependency security | `npm audit --audit-level=high` → 0 vulnerabilities |
| Build | `npm run build:all` PASS (MAIN + V2); committed `dist/` matches fresh build (the exact CI gate) |
| Worker packaging | `wrangler deploy --dry-run` bundles OK; `verify-dist` OK (11 files) |
| Staging config shape | `staging-safety.mjs validate` OK (credentials/live state explicitly *not* verified by it) |
| Smoke | `tests/smoke.mjs` — PASS (387) |
| Node server group | 911 tests, 910 pass, 0 fail (1 documented skip) |
| Node app group | 173 tests, 170 pass, 0 fail (3 documented skips) |
| Node v2 group | 185/185 pass |
| Worker runtime | 15/15 pass |
| Python bridge + packages | 544 tests OK (2 skipped) |
| MA crossover (latest feature) | engine 17 + wiring 6 = 23/23 pass |
| Real-sandbox health file | `verified-updates.test.mjs` 19/19 (startup, frontend, API, auth, scanner, settings persistence) |
| Platform group (partial, local) | 515 run, 0 failures before local timeout; completes green in CI |
| Live boot smoke | `node server/server.js` boots; `GET /build.json` 200; `GET /app` 200 (4.0 MB) |
| Secrets hygiene | Pattern scan of tracked files clean; only `.env.example` tracked |
| Code hygiene markers | Essentially zero TODO/FIXME in `src/server/cloudflare/bridge` (one false-positive "XXX" in a currency-pair name) |
| Safety mechanisms | Updater rollback verified working in the failing e2e; DB checks fail closed; test network guard blocks outbound calls; staging deploy refuses stale SHAs |

Skips encountered are documented and intentional (broker-scope Deriv tests
while `derivConnectivity` is on, a superseded demo-adapter test set, no-order
risk test, build-absent revision tests).

---

## 3. Recommended fix order

1. **Rotate the Cloudflare token** (owner; 5 minutes) and re-run the deploy
   workflow; decide GitHub-Actions vs Workers Builds as the single publisher.
2. **Fix the Windows updater e2e** — pin the fallback setup to the tested
   release, adjust the restart allowance for hosted runners, and alert on
   `main` failures instead of letting them hide.
3. **De-risk test duration** — fake clocks in the 9–22 s polling tests and/or
   shard the platform group in CI; the 15-minute job budget is the flake source.
4. **Close out the PR queue** — close superseded drafts (#42, the pro-scalper
   stack), explicitly revive or drop #81/#29/#26/#162.
5. **Decide the hybrid/shell fate** — CI-wire them with fixtures or archive
   them; at minimum make `hybrid:db:check` fail with a structured message.
6. **Repository diet (design decision)** — stop committing both ZIPs per
   release (GitHub Release assets or CI artifacts), archive root audit docs
   into `docs/archive/`, remove stray root files, plan one history rewrite.
7. **Consolidate deploy configs** — one documented primary path; fence or
   remove Railway/Render/Vercel/Supabase remnants.
8. **Continue decomposing `src/main.js`** incrementally behind the existing
   test suites.

## 4. Explicitly not found

No failing unit/integration tests in any completed suite; no type errors; no
known vulnerable dependencies; no leaked secrets in tracked files; no open
GitHub issues; no broken build; no broken mainline CI; no evidence of data
corruption (the updater's rollback and the ledger checks both verified working).
