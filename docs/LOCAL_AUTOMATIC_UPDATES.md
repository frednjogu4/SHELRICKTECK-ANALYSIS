# Local updates: the one-click updater and the automatic updater

## One Build ID, and how an update is proven (repair of 24 December 2026)

**What happened.** `UPDATE_LOCAL_APP` was installing `bf027725c0d7d`. When it restarted the application it used `START_ALL_LOCAL.bat`, which runs the *automatic* updater first. That second updater installed the newer release `bb48391e1436b` into the same folder while the first was still checking. `/build.json` then correctly answered `bb48391e1436b`, the first updater correctly refused it, and rolled back to `b0591f6738952`. It was not a cache problem. The rollback restored files only: the newer programs kept running over the old files, and the install note (`logs/auto-update-receipt.json`) still named the newer release. All of this was reproduced on Windows with the unmodified updater (GitHub Actions run 51607801629).

**The Build ID** is the fingerprint of the page's content, calculated by `scripts/build-revision.mjs`. It is never typed in. The same value is in `bridge/app.html`, `bridge/pwa/build.json`, `bridge/pwa/sw.js` and the `dist` copies. Every updater recalculates it from the page and refuses a package where any of these differ.

**What the running programs report**

| Address | `id` / `release.id` | `runningId` / `running.buildId` |
|---|---|---|
| `http://127.0.0.1:8788/build.json` | the page on disk now | the build this bridge process was started from |
| `http://127.0.0.1:4100/api/health` | the build on disk now | the build this API process was started from |

Both also report `pid` and `restartNonce`, a random marker the updater writes to `updates/restart-check.json` just before the restart. An old program that only reads the new files is therefore recognised. `/build.json` is sent with `no-cache, no-store, must-revalidate`, and the service worker never handles it.

**Order of one update**

1. Take `logs/auto-update.lock`, shared by all updaters. Another running update is waited for (5 minutes); the lock of a run that has ended is replaced.
2. Download into `updates/incoming-*`, and check the package there. Nothing installed has changed yet.
3. Identify the owner of ports 8788, 8787 and 4100 by program, folder and start time. If it is another program or another folder, stop here: it is never ended and nothing changes.
4. Back up, stop only this installation's own API and bridge, then replace each file by renaming a finished copy. The SHA-256 of every release file is checked afterwards.
5. Restart with `bridge/AUTO_START.bat` or `bridge/SETUP_AND_RUN.bat`, never with the launcher that updates by itself.
6. Accept only when five checks in a row agree: full Build ID, running build, restart marker, port owner, page, and local API. The limit is 300 seconds (`AURUM_UPDATE_VERIFY_SECONDS`, 15 to 600).
7. Otherwise stop the failed release, restore the backup, restart it and check it the same way. The result is `[ROLLBACK COMPLETE]`, or `[ROLLBACK NEEDS ATTENTION]` when the restored service could not be confirmed. The backup is kept either way.

MetaTrader 5 and all other programs are never ended. Databases, journals, accounts, tokens and settings are never replaced.

**Tests.** `tests/windows/updater.e2e.ps1` runs the real updater on Windows with real programs and ports (workflow *Windows updater*): from `b0591f6738952` to the published release and on to the current one, a preview, a release that cannot start, the complete-setup path that failed on 24 December, a mixed package, a file that cannot be replaced, another program changing the files, a second updater, and another program on port 8788. `tests/platform/updater-build-verification.test.mjs` covers the shared engine.

**Remaining limits.** The one-click updater installs the newest `main` and does not wait for its tests to pass; the automatic updater does. `START_LOCAL_API.bat` still reuses an API that is already healthy; after an update that would be refused by step 6, not accepted.

# Earlier increment: locked database repair and automatic delivery

## What the screenshot proves

The installed UI reports `b15c2a6899846`. The updater fetched `b0f9f60c9484d` from GitHub main, then failed at `ReadAllBytes` on `server/data/sniper-signals.sqlite` because Windows reported another process using it. This proves an updater read/locking defect; it does **not** prove database corruption. The failure happened before the code-copy phase. The screenshot's generic wrapper says rollback, but that text alone does not prove that any code was copied or rolled back.

Main and the separately supplied package are different release channels. A different opaque UI hash does not tell which version is newer, and a UI ID does not identify backend-only changes. Unmerged Arena changes cannot be fetched from main by refreshing a browser or rerunning the old updater.

## Repair implemented

- Windows PowerShell updater, embedded BAT payload and Node updater exclude SQLite/SQLite3/DB files plus WAL/SHM/rollback-journal sidecars from candidate copy, code backup and rollback, even outside `server/data`.
- Private `server/data` is no longer opened for hashing. Mutable financial journal/audit/STOP files remain preserved, but are not hashed while they can legitimately change. Stable credentials/configuration still have before/after hash checks.
- The runtime path exclusion is enforced before copy/backup/rollback. This is **not** a consistent database backup and makes no database-integrity assertion. Never copy only the live main SQLite file as a purported safe backup.
- An older incoming archive missing an installed durable scanner is rejected before applying code. This is a capability-regression guard, not a universal semantic-version comparison for every possible manual update.
- Existing code backups, rollback, unrelated-process denials and MT5 protections are retained. No database, account binding, STOP, credential or execution permission was reset.

Private pre-edit code/package backups: `.arena/updater-lock-before/`; do not ship them or confuse them with an owner Windows data backup.

## One-time recovery on the affected Windows installation

The broken updater cannot repair itself by downloading an older main archive. Use the **new corrected complete ZIP**, extracted into a separate folder. Do not replace or delete your existing private runtime files.

1. Identify the exact existing folder serving the local app. The screenshot shows an installed package under Downloads; do not assume every extracted copy is that installation.
2. Arrange a safe maintenance period and stop **only the local app/API/scanner services** yourself. Leave MT5 alone. Do not interrupt an uncertain financial intent; reconcile it through the existing operator process first.
3. Open Command Prompt in the **new extracted package's top folder**, the one containing `package.json`, `scripts` and `bridge`.
4. Substitute your actual existing folder, then preview:

```bat
node scripts/local-updater.mjs --target "C:\YOUR\EXISTING_INSTALL" --source . --dry-run
```

5. If the target and preview are correct, apply without restarting services:

```bat
node scripts/local-updater.mjs --target "C:\YOUR\EXISTING_INSTALL" --source . --no-restart
```

`--source .` deliberately uses the newly extracted package, **not** GitHub main. Code backup and rollback are handled by the existing updater. Start the local services yourself when appropriate; this procedure does not authorize trading.

Do **not** delete/rename `sniper-signals.sqlite`, WAL/SHM, journals, credentials or STOP to work around the lock. No password, token or administrator-account credential is needed in chat.

## Automatic local updates (verified install, backup, health checks, rollback)

Automatic updates now **install** a verified newer release by themselves. They also back up first, health-check the result and roll back on any failure. Everything runs on the Windows PC; nothing is hot-swapped under running services.

### When an update installs

| Trigger | What happens |
|---|---|
| `START_ALL_LOCAL.bat` (every app start) | Runs `scripts/auto-local-update.mjs --mode launch` **before any service starts**. If a verified update installs (or files change on a rollback), the launcher restarts itself in a new window, because cmd.exe must not keep reading a batch file that was replaced. If GitHub is unreachable or anything fails, the current version starts normally (exit code 0). |
| Scheduled Task (optional, `scripts\INSTALL_AUTO_UPDATES.ps1`) | Fires every 5 minutes. The schedule chosen in Settings (15 min / 30 min / 1 h / 6 h / daily / only at app start; 30 min is the default for installations that never changed it) is enforced inside the script, so runs that are not due return `NOT_DUE` without contacting GitHub. While the app runs, it only **downloads and verifies** (stages). While the app is closed, it installs. |
| Settings → System updates → **Check now** | Starts one check. While the app is running, the most it does is download and verify; installation happens at the next app start. |

### Pipeline (every installation, none of these steps can be switched off)

1. **Detect.** The installed identity is the receipt SHA, otherwise `bridge/pwa/build.json` (`git`, `id`, `version`, `builtAt`). The candidate is GitHub `main`'s exact commit, accepted only when:
   - GitHub's compare endpoint says it is **ahead** (so a behind, diverged or identical commit is never installed);
   - push CI on **that exact SHA** succeeded;
   - its version is not lower, and its `builtAt` is not older, than the installed one.

   A different hash alone never counts as newer. There are no downgrades.
2. **Download and verify** into `updates/staged/<sha>/` (results cached in `verification.json`).
   - **Archive checks:** the SHA-pinned codeload archive is SHA-256 hashed. Then `verifyReleaseTree` confirms the build ids match across `app.html`, `build.json` and `sw.js`.
   - **Per-file check against GitHub:** every packaged file's **git blob id** is compared with GitHub's `git/trees/<sha>?recursive=1` listing. Any extra, missing, altered or symlinked file, or a truncated listing, rejects the package. GitHub publishes no checksum file for codeload archives, so the per-file blob-id check is what ties the bytes to the published commit.
   - **Policy scan of changed files:** rejects new credential-file access (`bridge_token.txt`, `.env`, `.git-credentials`, …), secret environment reads, remote code execution, `DROP`/`TRUNCATE`/`DELETE FROM x` without a filter, deletion of databases/journals/`server/data`, removed security controls (local auth, origin checks, timing-safe compare, session minting guard, release policy, kill switch, updater safeguards), any `release_policy.json` execution flag turning non-false, and new npm install hooks.
   - **Compatibility:** dependencies must already be in `node_modules` (otherwise `DEPENDENCY_INSTALL_REQUIRED`), and the Node engine requirement must be met.
   - A SHA-256 manifest of the staged files is re-checked immediately before installation.
3. **Back up** into `backups/backup-<UTC stamp>/`. Backups are never deleted automatically.
   - **Code:** `files/` holds every file the update replaces, and each copy's SHA-256 is compared with the original.
   - **Data:** `data/server-data/` (all of `server/data`: SQLite databases, `store.json`, settings and history) and `data/bridge-records/` (journals, STOP latch) are snapshotted with `scripts/verified_backup.py`. That means pre/post hashes, fsync, SQLite `integrity_check`, JSON parse and a manifest SHA, followed by an independent `verify`.
   - **Leftover WAL files:** these are first folded with SQLite's own `wal_checkpoint(TRUNCATE)`, which only happens while every service is stopped. If a sidecar remains, the backup refuses.
   - **Credentials** (`bridge_token.txt`, `.env`) are **not copied**. They are never written by the updater and are hash-compared before and after.
   - **Record:** `update-record.json` stores the location, timestamp, previous build id/SHA and data manifest hashes.
   - **Any backup problem stops the update before a single installed file changes** (`BACKUP_FAILED`).
4. **Pre-install health check of the package in a sandbox.** The staged code and a restore of the data backup are copied to `updates/sandbox-*`, and the API is booted on a random 127.0.0.1 port. The sandbox uses its own random token, the scanner is disabled, broker/AI keys are stripped from the environment, and it is removed afterwards. Checks:
   - startup;
   - frontend files and served page carry the expected build;
   - Chart Desk / scanner / Settings / Intelligence / Command mounts are present;
   - `/build.json`, `/api/health` and release identity;
   - market-data catalogue;
   - auth: no credential → 401, token → 200, foreign origin → 403, cross-context session mint → 403;
   - signal and paper-replay databases;
   - scanner service;
   - analysis-only policy (`executionAvailable`/`realExecution`/`automaticEntries` false);
   - settings persistence: save the scanner config with `If-Match`, restart, read back the same revision.

   Live-provider reachability is **advisory** and is reported as "not tested in the sandbox", never as connected.
5. **Install** with the existing `runLocalUpdate`. It rechecks that the PC is idle, copies files, verifies the preserved files are byte-identical and verifies the build id on disk.
6. **Post-install verification:**
   - the installed files must match the verified SHA-256 manifest;
   - the same sandbox health check must pass again against the installed tree.
7. **Roll back on any failure after copying.** `restoreFromBackup` runs, then a separate check confirms every backed-up file is byte-identical, added files are gone and the previous build id is back. The restored build is health-checked again. The result is `ROLLED_BACK` or `ROLLBACK_NEEDS_ATTENTION`. A failed release is **not retried automatically**; a newer release, or Check now, retries.
8. **Record** every step in `updates/history.jsonl` (append-only, SHA-256 hash-chained, so edits and deletions are detected) and `updates/state.json`. Free text is redacted (tokens, keys, passwords, long secrets, user profile paths). The receipt advances only after every critical check passed.

Never touched: `server/data/`, SQLite files and sidecars anywhere, journals, STOP latch, `bridge_token.txt`, `.env*`, `logs/`, `node_modules/`, `backups/`, `updates/`. No service, MT5 terminal, broker account, execution permission or STOP state is changed by updating.

### Settings → System updates

The dashboard shows:
- installed version, build and commit;
- the latest verified release and update availability;
- last check and last successful update;
- backup status (location tail, previous build, data groups);
- package verification, installation status with every health check, and rollback availability;
- the update history with its integrity state.

Controls:
- **Automatic update detection**, **automatic download & verification** and **automatic installation** (all on by default; each requires the previous one).
- The **schedule**, and **Check now**.

Verification, backup, health checks, rollback and audit logging are always on and are shown as such. A notification appears once when an update was installed, rolled back or rejected. The API (`GET /api/system/updates`, `POST /api/system/updates/settings`, `POST /api/system/updates/check`) sits behind the existing local authentication (token or same-origin local session). On the hosted server it reports *not available*.

### Enable

1. Install this release once (normal update or package).
2. Start the app with `START_ALL_LOCAL.bat` as usual. Every start now checks for, verifies and installs updates automatically (settings default to all on).
3. Optional, for updates while the app is closed: from the installation's top folder run

   ```bat
   powershell.exe -NoProfile -File .\scripts\INSTALL_AUTO_UPDATES.ps1
   ```

   Remove it with `-Uninstall`.
4. Settings → **System Updates** shows the status and lets you change or switch off automatic installation and the schedule.

Python 3 (already required by the bridge) is needed for the verified data backup; without it the update stops at `BACKUP_FAILED` and nothing changes. A new npm dependency is never installed automatically: the release is held as `DEPENDENCY_INSTALL_REQUIRED` until `npm ci` is run with the app closed.

### Limits

- **Not yet tested on the owner's PC:** the one-click updater is tested on a Windows server (see the top of this page). The scheduled updater's tests run on Linux:
  - a full rehearsal on an extracted previous release (real verification, verified backup, two real sandbox boots, install, injected rollback, tampered package);
  - unit and integration tests;
  - static checks of the `.bat`/`.ps1` files.
- **Idle detection:** Windows idle detection uses ports 8788/8787/4100 and process command lines. A service started by hand during the short install window is caught by the recheck immediately before copying. Two updaters at once are prevented by the shared lock.
- **Stale locks:** a lock whose run was killed or crashed is replaced by the next run as soon as its process has ended, and this is recorded in the history. A lock without a readable process id, or whose id is in use by another program, is replaced after 3 hours.
- **Poor connection:** a download that drops or stalls (60 s without data) starts again, three attempts in total; it always starts from the beginning because GitHub archives cannot be resumed. If all attempts fail, nothing is changed, `DOWNLOAD_FAILED` is recorded, the current version starts, and the next check tries again. A lost connection is never kept as a rejected package.
- **Health-check coverage:** the health checks prove the API, auth, databases, scanner service, policy and settings in a sandbox. They do not prove a live market-data connection, which the app re-checks at startup.

## Automatic website publication

The existing `Deploy Cloudflare staging` workflow now also listens for successful `CI` completion on a **main push in the same repository**. It does not deploy untrusted PR code using secrets. It checks out the exact tested SHA, rejects a superseded main commit, uses the existing `cloudflare-staging` GitHub environment, deploys the already-configured read-only Worker, and verifies the live build ID. Deploy jobs are serialized. The manual confirmed path remains available.

Target is the existing configured `https://cloudflare-staging.frednjogu4.workers.dev`, **not** a guessed Vercel/production project. This does not deploy a Windows terminal, Node durable scanner or broker execution engine to Cloudflare.

The browser already polls `/build.json` and offers safe refresh; no new page-reload loop was added. Downloading local server code and publishing website code are separate operations.

### Activation boundaries

- These source changes are on the current Arena branch, not main; no commit/push/merge/workflow dispatch/deploy occurred in this increment. The automatic website trigger becomes active only after approved publication/merge into main.
- The current environment could not inspect the existing Cloudflare environment secret inventory: GitHub returned HTTP 403 (integration permission scope). No secret value was requested. The workflow still fails closed if its required deployment token is absent. Website automatic deployment is therefore **configured in source, not live-verified**.
- The Windows task has not been installed/executed on the owner's PC. Linux synthetic tests and static PowerShell/BAT checks are not Windows acceptance.
- User requested automatic updates; that authorizes this update configuration, not broker orders, account rebind, STOP reset or REAL/DEMO activation.

## Verification results and delivery (previous increment: locked-database repair)

- Focused updater tests: **23 passed** (existing updater suite unchanged).
- Full Node regression: **1,455 tests; 1,454 passed, 1 skipped, 0 failed**.
- Python: **234 tests; 232 passed, 2 skipped, 0 failed**.
- Smoke **402 passed**; Worker **14 passed**.
- Actual extracted ZIP runtime checks: **2 passed per package**, using synthetic locks and injected release metadata.
- Build, package privacy/parity, nine bridge/dist copies and diff checks passed. Wrangler was a **dry-run only**. All three protected policy hashes unchanged.

Corrected local package: `FREDRICK_AURUM_LOCAL_UPDATE.zip` (2,698,583 bytes), SHA-256 `3dcfc15fc1ca37b2631fc228fe9f690b150ed10f80fedfc4ae112a5d99298264`.

Private Google Drive delivery was attempted but **failed because the connected Drive storage quota is exceeded**. No new Drive download link was created, no files were deleted and no public sharing was enabled. The corrected ZIP remains available in the workspace/file viewer. Prior Drive links still refer to older packages and must not be presented as this repair.

## Evidence and rollback

See `docs/audits/AUTOMATIC_UPDATE_ACCEPTANCE.json` for exact results/package checksums and private delivery; `docs/verification/updater-lock-reproduction.json` records baseline synthetic EBUSY versus fixed no-read behavior. Existing updater tests were retained unchanged. New tests cover locked runtime exclusion, sidecars, release ancestry/CI/busy denials, SHA pinning, failure receipt handling, repeated idle check and workflow origin/commit gates.

The full source/package regression is offline/synthetic; any `DEMO fill` log lines are mock test fixtures, not broker actions. PowerShell Task Scheduler registration, actual Windows file-sharing behavior and a real website deployment remain owner/environment acceptance steps.

To roll back: uninstall the automatic task if installed; restore previous **code only** from the timestamped updater backup when services are safely stopped. Keep current private databases, configuration, journals and STOP. Do not restore older financial/runtime records over newer ones or replay orders. A source rollback restoring the old hasher also restores the reported lock defect; do not run that old updater against a live SQLite runtime.
