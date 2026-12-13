import importlib.util
from pathlib import Path
import json
import os
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('verified_backup', Path(__file__).parents[1] / 'scripts' / 'verified_backup.py')
backup = importlib.util.module_from_spec(spec)
spec.loader.exec_module(backup)


class VerifiedBackupTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.source = self.root / 'cold'
        self.source.mkdir()
        with sqlite3.connect(self.source / 'journal.sqlite') as db:
            db.execute('CREATE TABLE events (id INTEGER PRIMARY KEY, status TEXT)')
            db.execute('INSERT INTO events(status) VALUES (?)', ('UNKNOWN_SEND_DO_NOT_REPLAY',))
        (self.source / 'stop.json').write_text('{"latched":true,"generation":17}')
        (self.source / 'events.jsonl').write_text('{"state":"UNCERTAIN","id":"fixture-intent"}\n')
        self.files = ['journal.sqlite', 'stop.json', 'events.jsonl']
        self.original = {p: (self.source / p).read_bytes() for p in self.files}
        self.snap = self.root / 'backup'

    def make(self):
        return backup.backup(self.source, self.snap, self.files, confirm_cold=True)

    def unchanged(self):
        for name, content in self.original.items():
            self.assertEqual((self.source / name).read_bytes(), content)

    def test_cold_sqlite_json_journal_roundtrip_preserves_stop_and_unknown_intents(self):
        sha = self.make()
        manifest, _ = backup.verify(self.snap, sha)
        self.assertEqual(len(manifest['files']), 3)
        dest = self.root / 'separate-restore'
        self.assertEqual(backup.restore(self.snap, dest, sha), 3)
        for name, content in self.original.items():
            self.assertEqual((dest / name).read_bytes(), content)
        with sqlite3.connect((dest / 'journal.sqlite').as_uri() + '?mode=ro', uri=True) as db:
            self.assertEqual(db.execute('SELECT status FROM events').fetchall(), [('UNKNOWN_SEND_DO_NOT_REPLAY',)])
        self.assertTrue(json.loads((dest / 'stop.json').read_text())['latched'])
        if os.name != 'nt':
            self.assertEqual(self.snap.stat().st_mode & 0o077, 0)
            self.assertEqual((dest / 'stop.json').stat().st_mode & 0o077, 0)
        self.unchanged()

    def test_explicit_cold_confirmation_and_new_destination_are_required(self):
        with self.assertRaisesRegex(ValueError, 'COLD_CONFIRMATION'):
            backup.backup(self.source, self.snap, self.files)
        self.assertFalse(self.snap.exists())
        sha = self.make()
        with self.assertRaises(FileExistsError):
            backup.restore(self.snap, self.source, sha)
        with self.assertRaises(FileExistsError):
            self.make()
        self.unchanged()

    def test_corrupt_file_or_manifest_is_never_restored(self):
        sha = self.make()
        (self.snap / 'stop.json').write_text('{"latched":false}')
        with self.assertRaisesRegex(ValueError, 'FILE_INTEGRITY'):
            backup.restore(self.snap, self.root / 'bad-restore', sha)
        self.assertFalse((self.root / 'bad-restore').exists())
        with self.assertRaisesRegex(ValueError, 'MANIFEST_INTEGRITY'):
            backup.verify(self.snap, '0' * 64)
        self.unchanged()

    def test_path_traversal_duplicate_case_and_symlink_rejected(self):
        for name in ['../stop.json', '/etc/passwd', 'a/../stop.json', 'a\\b', 'CON.json', 'x:stream', '.snapshot-manifest.json']:
            with self.subTest(name=name), self.assertRaises(ValueError):
                backup.backup(self.source, self.snap, [name], confirm_cold=True)
        with self.assertRaisesRegex(ValueError, 'DUPLICATE'):
            backup.backup(self.source, self.snap, ['stop.json', 'STOP.JSON'], confirm_cold=True)
        try:
            (self.source / 'link.json').symlink_to(self.source / 'stop.json')
        except OSError:
            return  # Windows may not permit symlink creation; other assertions still ran.
        with self.assertRaisesRegex(ValueError, 'SYMLINK'):
            backup.backup(self.source, self.snap, ['link.json'], confirm_cold=True)
        self.unchanged()

    def test_active_or_leftover_sqlite_sidecar_blocks_cold_backup(self):
        for suffix in ['-wal', '-shm', '-journal']:
            sidecar = self.source / ('journal.sqlite' + suffix)
            sidecar.write_bytes(b'fixture-not-a-real-sidecar')
            with self.assertRaisesRegex(ValueError, 'SIDECAR'):
                self.make()
            sidecar.unlink()
        self.assertFalse(self.snap.exists())
        self.unchanged()

    def test_interrupted_restore_stays_incomplete_and_is_not_overwritten(self):
        sha = self.make()
        dest = self.root / 'interrupted'
        with patch.object(backup, 'copy_new', side_effect=OSError('fixture interruption')):
            with self.assertRaises(OSError):
                backup.restore(self.snap, dest, sha)
        self.assertTrue((dest / backup.INCOMPLETE).exists())
        with self.assertRaisesRegex(ValueError, 'INCOMPLETE'):
            backup.verify(dest, sha)
        with self.assertRaises(FileExistsError):
            backup.restore(self.snap, dest, sha)
        self.unchanged()

    def test_invalid_json_and_corrupt_sqlite_do_not_become_accepted_backups(self):
        for name, content in [('bad.json', b'{"value":NaN}'), ('bad.sqlite', b'not a database')]:
            (self.source / name).write_bytes(content)
            target = self.root / ('backup-' + name)
            with self.assertRaises((ValueError, sqlite3.DatabaseError)):
                backup.backup(self.source, target, [name], confirm_cold=True)
            self.assertTrue((target / backup.INCOMPLETE).exists())
        self.unchanged()

    def test_source_mutation_during_copy_and_injected_snapshot_file_fail_closed(self):
        copy = backup.copy_new
        def changed(src, dst):
            copy(src, dst)
            if src.name == 'stop.json':
                src.write_text('{"latched":true,"generation":18}')
        with patch.object(backup, 'copy_new', side_effect=changed):
            with self.assertRaisesRegex(ValueError, 'SOURCE_CHANGED'):
                self.make()
        self.assertTrue((self.snap / backup.INCOMPLETE).exists())
        # This source mutation is deliberate test-only; never uses owner files.
        for name, content in self.original.items():
            (self.source / name).write_bytes(content)
        snap2 = self.root / 'second'
        sha = backup.backup(self.source, snap2, self.files, confirm_cold=True)
        (snap2 / 'undeclared.txt').write_text('fixture injection')
        with self.assertRaisesRegex(ValueError, 'UNDECLARED'):
            backup.verify(snap2, sha)
        self.unchanged()


if __name__ == '__main__':
    unittest.main()
