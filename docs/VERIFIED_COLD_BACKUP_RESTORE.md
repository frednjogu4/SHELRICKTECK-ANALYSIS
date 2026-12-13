# Verified cold-file backup and isolated restore

Tool: `scripts/verified_backup.py` (Python standard library). Tests: `tests/test_verified_backup.py`.

**Scope:** explicit files, operator-established cold state, new private output directories only. No live SQLite backup, application installation, credential import, STOP clearing, intent replay or broker operation. Tested on temporary fixtures, not the owner's data or native Windows. This is not an enterprise disaster-recovery certification.

## Before use

1. Inventory required files and database companions without changing them. Privately record versions, schema, file hashes, journal sequence, STOP/uncertainty state and policy identity. Never publish credentials, session material or private manifests.
2. Establish a maintenance/cold source through the owner's approved procedure. This tool does NOT terminate processes, acquire the application's ownership lock or prove quiescence. Never copy a running SQLite DB without a verified database-aware snapshot procedure.
3. A SQLite `-wal`, `-shm` or `-journal` beside a selected DB makes this tool refuse it. Do NOT delete sidecars to bypass the check: they may contain committed transactions. Arrange an independently verified cold snapshot with the owner instead. The tool intentionally does not checkpoint or open the original DB.
4. Use private non-web, non-Git storage, sufficient capacity and a separately protected manifest receipt. Windows ACLs must be checked separately; Unix0600/0700 modes are not Windows ACL proof. Parent directories must already exist. Backup and restore destinations must not exist, even as empty directories.

## Commands

Use operator-selected actual paths and an explicit relative file list. These examples are placeholders, NOT instructions to restore an installation:

```text
python3 scripts/verified_backup.py backup --source COLD_SOURCE_DIRECTORY --destination NEW_PRIVATE_SNAPSHOT_DIRECTORY --files relative/database.sqlite relative/settings.json relative/journal.jsonl --confirm-cold
```

Successful output contains `manifestSha256`. Keep that receipt independently of the snapshot and do not post it with private source metadata. Hashes detect accidental corruption, not malicious replacement of both snapshot and receipt.

```text
python3 scripts/verified_backup.py verify --snapshot PRIVATE_SNAPSHOT_DIRECTORY --manifest-sha256 INDEPENDENT_RECEIPT
python3 scripts/verified_backup.py restore --snapshot PRIVATE_SNAPSHOT_DIRECTORY --destination NEW_ISOLATED_RESTORE_DIRECTORY --manifest-sha256 INDEPENDENT_RECEIPT
```

Restore is isolated. It never starts an app or restores over the owner's paths. It does not interpret journals as commands or modify stored STOP/bindings/uncertain outcomes. Do NOT point application launchers at a restored database until schema, identity, permissions, broker-denial and reconciliation acceptance is separately approved.

## Integrity and failure behavior

- Reject absolute/traversal/nonportable/duplicate-case paths, symlinks, unsafe files, undeclared snapshot files and existing destinations.
- Hash before copy; detect source fingerprint/hash changes before, during and across copying. Reject newly appearing DB sidecars. This reduces race risk but is not a substitute for a trustworthy cold source or OS-level adversarial filesystem isolation.
- Copy only, private modes, file fsync, SHA256 and byte counts. Open only copied SQLite files for immutable read-only `PRAGMA integrity_check`; parse JSON/JSONL and reject nonfinite JSON constants.
- Require the independent manifest hash for verify and restore. Never trust a manifest merely because it lives next to data.
- In-progress output carries `.SNAPSHOT_INCOMPLETE`; interrupted/failed output is refused. Retain it for owner review, do not install or start it. Directory entry durability across power loss is OS/filesystem-dependent; power-cut durability has not been certified.
- Completed snapshots contain `.snapshot-manifest.json`. Restore validates copied output again. CLI failures do not print private filenames, SQL records or JSON values.

## Verified tests and remaining acceptance

Eight temporary-fixture tests cover SQLite/JSON/STOP/uncertain-journal roundtrip, confirmation/no-overwrite, corruption/receipt, traversal/duplicates/symlinks, sidecars, interrupted restoration, malformed content and source mutation/undeclared files. Whole Python suite subsequently ran250tests with2skipped.

Still required before any owner migration: verified owner backup and independent receipt, real cold-state evidence, isolated restore using owner-approved private data, migration rollback/transaction tests, PostgreSQL/cloud RLS checks, Windows permissions/updater tests and an explicit decision about journal reconciliation. No data migration is authorized by a green fixture test.
