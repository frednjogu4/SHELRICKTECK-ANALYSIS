# Locked database updater repair and safe automatic delivery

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

## Automatic local updates: one-time Windows setup

After installing the corrected package, run this from the **existing installation's top folder**:

```bat
powershell.exe -NoProfile -File .\scripts\INSTALL_AUTO_UPDATES.ps1
```

This registers a named current-user, limited-privilege Windows Scheduled Task scoped to that folder. It checks every five minutes while the user is signed in; no password or elevation is requested. It is not a sandbox-to-Windows remote installation. Re-running setup for the same folder replaces that folder's task; moving folders requires removing the old task and installing the new one.

The task calls `scripts/auto-local-update.mjs`:

1. Identify installed Git SHA from the prior automatic-update receipt, otherwise the packaged build manifest. Unknown/malformed identity fails closed.
2. Read GitHub main's exact commit and verify that it is **ahead** of the installed SHA, not behind/diverged/unknown. An unmerged/newer local package is not silently downgraded to main.
3. Require successful push CI on that exact main SHA. Network/API/CI failure leaves the installation alone.
4. Inspect local ports and known service processes. Running or unknown local services **defer installation**. No local service or MT5 is stopped/restarted by this task.
5. Download the SHA-pinned archive, recheck idle immediately before backup/copy using the existing updater, preserve runtime, apply/verify on disk, and record the SHA only after success. A backend-only change with the same UI ID is still detected by SHA.
6. Concurrent automatic invocations are excluded by a private log-directory lock. After a killed process, a stale lock deliberately blocks future attempts; investigate that the updater is no longer running before removing only that lock. Never remove a database/financial lock as update recovery.

The idle checks reduce interference, but are not a distributed maintenance lock shared with every manual launcher. Do not manually start services or another updater during the short automatic-application window. A maintenance/launcher handshake for that race remains an outstanding hardening item.

**Important:** automatic does not mean forcibly hot-swapping a continuously running trading runtime. If the scanner/services run continuously, installation remains pending until a maintenance stop. This preserves the prior prohibition on unapproved service/financial-state changes. No silently restored REAL mode, terminal login, AutoTrading change, STOP reset or broker call is part of updating.

Remove the task without changing application/data files:

```bat
powershell.exe -NoProfile -File .\scripts\INSTALL_AUTO_UPDATES.ps1 -Uninstall
```

## Automatic website publication

The existing `Deploy Cloudflare staging` workflow now also listens for successful `CI` completion on a **main push in the same repository**. It does not deploy untrusted PR code using secrets. It checks out the exact tested SHA, rejects a superseded main commit, uses the existing `cloudflare-staging` GitHub environment, deploys the already-configured read-only Worker, and verifies the live build ID. Deploy jobs are serialized. The manual confirmed path remains available.

Target is the existing configured `https://cloudflare-staging.frednjogu4.workers.dev`, **not** a guessed Vercel/production project. This does not deploy a Windows terminal, Node durable scanner or broker execution engine to Cloudflare.

The browser already polls `/build.json` and offers safe refresh; no new page-reload loop was added. Downloading local server code and publishing website code are separate operations.

### Activation boundaries

- These source changes are on the current Arena branch, not main; no commit/push/merge/workflow dispatch/deploy occurred in this increment. The automatic website trigger becomes active only after approved publication/merge into main.
- The current environment could not inspect the existing Cloudflare environment secret inventory: GitHub returned HTTP 403 (integration permission scope). No secret value was requested. The workflow still fails closed if its required deployment token is absent. Website automatic deployment is therefore **configured in source, not live-verified**.
- The Windows task has not been installed/executed on the owner's PC. Linux synthetic tests and static PowerShell/BAT checks are not Windows acceptance.
- User requested automatic updates; that authorizes this update configuration, not broker orders, account rebind, STOP reset or REAL/DEMO activation.

## Verification results and delivery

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
