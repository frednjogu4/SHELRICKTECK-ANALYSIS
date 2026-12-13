# Exact non-trading shell patch — local review only

## Decision / boundaries

The user selected **Prepare exact patch for review**. This deliverable is not permission to stage, commit, push, merge, migrate a real database, edit Render settings, or deploy. None of those actions was performed. Current branch remains `arena/a3c9e72d-shelrickteck-analysis`, HEAD `91ce012e921c64ad4a025771f1ccc9c0058cf017`. The index remains empty.

## Deliverables

- `downloads/nontrading-shell-review.patch`: exact source/documentation patch, **20 files, 587 insertions, 1 deletion**.
- `downloads/nontrading-shell-review-bundle.zip`: patch, this review guide and verification evidence. It contains no owner data, source-backup archive, runtime secrets or generated server bundle.
- `docs/verification/nontrading-shell/patch-review.json`: complete allowlist, pre/post hashes, patch hash, validation results and blockers.
- `docs/NONTRADING_SHELL_REVIEW.md`: detailed implementation, environment names, test scope, data protection and release gates; also included in the patch.

Patch SHA-256:
`2c9c18b9ddf4a6c9b5b0cfa203cabc57296425f0e4ae8d8278d26e88614755da`

## Exact contents

**Only two existing files are modified relative to the approved pre-shell working-tree baseline:**
- `package.json`: adds `build:shell`, `start:shell`, `test:shell`, `shell:db:check`. No earlier dependency, branding or startup changes enter this patch.
- `.gitignore`: excludes isolated generated shell output only.

**Eighteen added files:**
- Nine files under `server/shell/`, including two SQL **plans** which are never automatically applied.
- Three files under `src/shell/` for the separate general-application UI.
- `scripts/build-shell.mjs`, `scripts/check-shell-db.mjs`.
- `render.shell.yaml`, an unapplied review template, not a resource-provisioning instruction.
- `tests/nontrading-shell.test.mjs`, `tests/fixtures/nontrading-shell-process.mjs`.
- `docs/NONTRADING_SHELL_REVIEW.md`.

The patch excludes the six earlier local commits, unrelated working-tree changes, original `render.yaml`, all workflow changes, original launcher changes, existing package/lock dependency modifications, owner/private stores and generated deployment artifacts. Evidence files are included separately in the review bundle, not as patch changes.

## Baseline warning — not a standalone main release

**Do not apply this patch to main or production.** It is an exact extraction against the pre-shell working-tree baseline recorded in `before.json`, not against HEAD or the remote main branch. That baseline already contains prior uncommitted work.

In particular:
1. `pg` and the PGlite/yaml test dependencies are already present in that baseline's dirty package and lockfile, but not in HEAD. This patch deliberately does not publish those earlier dependency changes. A later standalone publication candidate must reconcile the minimum required dependencies and lockfile through separate review and a clean install/build.
2. The reused `server/lib/listenaddress.js` is in earlier unpushed history. Excluding those commits from this review artifact does not make that file available on remote main.
3. A normal push of this fixed session branch still includes six earlier commits, some containing market-analysis work. Generating this patch does not remove, rewrite or isolate branch history.
4. The required existing Auth/PostgreSQL configuration, verified target, real database backup and isolated restore, restricted roles/schema and bootstrap administrator are not provisioned or approved by this artifact.

Therefore the exact patch is suitable for **scope review**, not a ready-to-deploy clean-main patch. No cherry-pick, reset, branch switch, history rewrite or broad working-tree staging was used to construct it.

## What was verified in this preparation step

- Reconstructed the two original existing files from the verified pre-implementation source archive in a temporary directory.
- Generated the patch from an explicit 20-file allowlist; compared parsed package manifests to prove that only the four scripts enter the package change.
- Ran `git apply --check` against the isolated baseline: **PASS**.
- Applied the patch only in that temporary directory: **PASS**.
- Compared all **20** resulting file hashes against the current approved shell sources: **20/20 match**.
- Ran reverse-application check in that temporary directory: **PASS**.
- Rechecked **436** baseline source hashes and **4** protected owner-store hashes: unchanged.
- Verified shell source hashes still match the earlier test-result manifest; no runtime source was edited in this preparation step.
- Verified branch/HEAD unchanged and staging index empty.

Existing verification evidence remains: shell tests **20/20** on Node 22 and **20/20** on Node 24; existing startup regression **8/8**; local HTTPS Chromium browser **9 checks**; production dependency audit **0 reported vulnerabilities**. Those tests used temporary PGlite and mocked identity, not real managed PostgreSQL or provider login. They were not represented as a new full-suite run or Render deployment verification.

## Render failure context

The supplied screenshot shows `npm install && npm run build`, then `sh: 1: vite: not found`. That confirms a missing build tool, not its precise omission setting. The build log also selects Node 26, whereas the shell evidence covers Node 22 and 24. Earlier localhost port-scan failure is a separate startup issue.

The proposed shell command pair is `npm ci --include=dev --no-fund && npm run build:shell` and `npm run start:shell`, with `/healthz`. These commands must not be selected on an old revision lacking the shell scripts. Merely making the legacy Vite build succeed would not satisfy the non-trading-only deployment scope.

## Next review gate

Review this exact scope and baseline dependency warning first. A later publication-safety review must settle the six existing commits, external auto-build/deploy triggers, minimal clean-candidate dependencies, failing historical broad tests and the precise candidate SHA. Real database changes and Render configuration/deployment require their own approval and evidence. **No external action is implied by this handoff.**
