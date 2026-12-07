"""Private scanner database/sidecars must never enter local update archives."""
import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location("package_privacy_under_test", Path(__file__).resolve().parents[1] / "scripts" / "refresh_local_update_packages.py")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class SignalPackagePrivacy(unittest.TestCase):
    def test_database_and_sidecars_are_excluded_even_outside_default_private_data_directory(self):
        for name in ("sniper.sqlite", "sniper.sqlite-wal", "sniper.sqlite-shm", "sniper.sqlite3", "sniper.sqlite3-wal", "sniper.sqlite3-shm", "sniper.db", "sniper.db-wal", "sniper.db-shm", "server/data/private.bin"):
            with self.subTest(name=name):
                self.assertTrue(module.runtime_private_member(name))

    def test_scanner_source_is_not_excluded_as_if_it_were_runtime_state(self):
        for name in ("server/lib/snipersignalstore.js", "bridge/signalstream.py", "src/snipersignalpanel.js"):
            self.assertFalse(module.runtime_private_member(name))
