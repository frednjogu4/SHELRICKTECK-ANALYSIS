# System inspection — 2026-12-28

Scope: find components that are broken or non-performing; repair what is
repairable, remove what is provably dead. Baseline: `bbc59fa` (PR #211 merge)
plus the Dec-27 whole-system audit (`docs/SYSTEM_AUDIT_2026-12-27.md`), whose
items were each re-verified against current code before acting.

Method: full test suites locally; repo-wide reference sweeps (`git grep`
import/reference analysis for every tracked source file); manifest/packaging
membership checks before any deletion; CI run archaeology via `gh`.

## Repaired

| # | Component | Defect (evidence) | Repair |
|---|---|---|---|
| 1 | `scripts/hybrid-db.mjs` | Missing config threw an unhandled stack trace (reproduced: raw Node stack, audit §1.4) | Ported draft PR #203 commit `6adb7fd`: pool construction inside the guarded block → single redacted fail-closed line + exit 1, matching `shell:db:check`. Verified with no env and with a bogus URL. |
| 2 | Windows updater candidate race | Post-update verification could be raced by the background updater swapping the just-installed release (audit §1.2; drafted fix in PR #203) | Cherry-picked #203 `d1ea45f` + `ada905d`: `AURUM_SKIP_AUTO_UPDATE` guard in `bridge/UPDATE_LOCAL_APP.ps1` + `bridge/AUTO_START.bat`. CRLF normalized (cherry-pick had introduced 15 bare-LF lines into a pure-CRLF file). Rollback amendment for `AUTO_START.bat` regenerated (reverses to pin; audit 3/3). **Windows execution unverifiable in this Linux sandbox** — the `windows-updater` CI job (now also PR-triggered, #203 `2cfa444`) is the verifier once pushed. |
| 3 | `tests/smoke.mjs` auth check | Fixed 400 ms sleep flaked under load (`VERIFYING…` captured instead of `NOT CONNECTED`; passed on re-run) | Poll for the settled state (5 s cap); assertion unchanged. Smoke: 387 ALL GOOD after fix. |
| 4 | CI `verify` job timeout | 15 min ceiling vs 10–12 min healthy runs; PR #203's Node-22 job died at 15m14s (audit §1.3) | `timeout-minutes: 15 → 30` in `.github/workflows/ci.yml`. |
| 5 | Draft PR #203 disposition | Its 4 commits were the drafted repairs for #1/#2 above, stale-based with red checks | Cherry-picked onto this branch (all applied cleanly). **Recommend closing #203 as superseded once this branch merges.** |

## Removed (proven dead, zero code references)

Verified by import/reference sweep across all code/config formats; none are
manifest-pinned or ZIP-packaged (`PACKAGE_ROOT_FILES`/trees checked):

- `code-1.vbnet`, `code-2.sql`, `Qwen_text_20261225_pdthis15s.txt` — pasted
  prompts urging trading-mode enablement; not code. Dangerous clutter in an
  ANALYSIS_ONLY repository.
- `probe.mjs` — one-off Deriv websocket probe with a fake token.
- `feedrouter.js`, `singleflight.js`, `readonlyguard.js`, `viewlease.js`
  (root) — standalone drafts never imported anywhere (only doc mentions).
  The live view lease remains `src/viewlease.js`.
- `mt5_bridge.py` (root) — superseded Electron-era copy (98 KB); every
  launcher/updater references `bridge/mt5_bridge.py` (pinned, current).
- `sniper-v2-intelligence-terminal.bundle` — git transport artifact; its
  contents merged 2026-12-24.

Dead-module sweeps also confirmed: no unreferenced runtime modules under
`server/`, `src/`, `cloudflare/`, `scripts/` (only `.d.ts` declarations,
which bind by adjacent-filename convention and are load-bearing for
typecheck), and no test-only production modules. All 28 `package.json`
script targets exist; no TODO/FIXME stubs in production code.

## Verified healthy (no action taken)

- Server suite 1015 pass / 0 fail · app+v2 355/0 · platform batch (176 files)
  2071 pass / 0 fail · hybrid-cloud tests 5/5 · shell tests 20/20 · Python
  550 OK (2 skipped) · smoke 387 ALL GOOD · `npm audit --audit-level=high` 0
  vulnerabilities · typecheck clean · build OK · `verify:dist`/`verify:local`
  OK · ZIP parity in sync after refresh.
- `server/websiteserver.js` boots and serves `dist/` (HTTP 200).
- Running local server: `/healthz` OK; sniper-signals status auth-gated (401
  by design).
- The two documented sandbox flakes were not reproduced as failures in this
  inspection's full runs (hosted-markets was excluded from the batch per
  prior-session protocol; it passed 86/86 standalone on the merged tree in
  the PR #211 verification).

## Broken but not repairable from here — owner action required

- **Cloudflare staging publish (audit §1.1) — still failing.** Latest deploy
  run `52412046657` on `bbc59fa`: every verify gate passed (build, tests,
  dry-run, audit, mocked bridge); only the final publish step failed,
  matching the recorded 9109 invalid-token annotation. Fix: rotate
  `CLOUDFLARE_API_TOKEN` in the `cloudflare-staging` GitHub environment
  secret, then re-run. (Workers Builds previews pass on PRs, but the
  production publish path is this workflow.) No secret was requested or
  handled in this inspection.
- **Windows-updater e2e (§1.2)** — repair ported (above) but proof requires
  the Windows runner; push this branch and read the `windows-updater` job.

## Left alone deliberately (dormant ≠ broken)

- **Hybrid + non-trading shell**: cannot run without production Postgres /
  9 env vars — by design, fail-closed. Both are tested (5/5, 20/20),
  documented proposals with runbooks (`docs/render-proposals/`). The CLI
  defect is fixed; wire-vs-archive remains an owner decision (audit §1.4).
- **Deploy-config sprawl** (`railway.json`, `render.yaml`, `supabase/`,
  Vercel report): valid alternate targets; Render is a live production URL.
  Not removed — consolidation is an owner decision (audit §1.7).
- **Deliberate-policy items** (audit §1.9): execution disabled, keyless
  public mode. Untouched.
- **Repo bloat economics** (audit §1.5): committed ZIPs/dist history growth
  is a design decision (updater/rollback depend on them). No history rewrite.
- **Monoliths** (`src/main.js` et al.): not broken; decomposition continues
  incrementally per audit §1.8.

## PR queue (audit §1.6 — assessed, none closed unilaterally)

Open: #210 (active Dec-28 work — untouched), #203 (superseded by this branch
once merged — recommend close), #162 draft (updater lock naming),
#81/#29/#26 (Nov, stale), drafts #42/#38/#37/#33/#28/#9 (Nov, superseded per
audit §1.6 in favour of merged work). Closure pass recommended; left for the
owner's explicit go.

## Commits (local, unpushed)

`c5d5232`, `886489e`, `c713273`, `fa3d174` (cherry-picks from #203) ·
`fb81e67` (CRLF + manifest) · `1e7ff1c` (stray removals) · `c981e06`
(smoke + CI timeout) · `5f49549` (ZIP refresh) · this report.
Push/PR/merge await the explicit request, per standing rule.

Postscript: CI on this branch exposed that the ported guard also broke two
platform tests — `updater-build-verification` (blanket env-skip ban) and
`local-updater` (the `.bat` embeds the `.ps1` payload byte-for-byte); both
were part of why draft PR #203 itself was red. The ban was narrowed to the
scoped, try/finally-restored guard contract (strict-check and lock
assertions unchanged) and the `.bat` payload resynced. All updater-touching
tests pass locally after alignment.
