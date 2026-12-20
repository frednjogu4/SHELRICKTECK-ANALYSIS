"""Owner request (20 Dec 2026): the bridge token is built into the installation and never typed on the PC.

The bridge falls back to bridge/bridge_token.txt when the launcher did not export AURUM_BRIDGE_TOKEN, and
creates that file once if it is missing. Faked MT5 only; never contacts a terminal or broker."""
import os
import tempfile
import unittest
from pathlib import Path

import test_mt5_bridge_readonly as fixtures


class BuiltInBridgeTokenTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        fixtures.ExnessBridgeDemoSafetyTests.setUpClass()

    @classmethod
    def tearDownClass(cls):
        fixtures.ExnessBridgeDemoSafetyTests.tearDownClass()

    def setUp(self):
        self.fixture = fixtures.ExnessBridgeDemoSafetyTests()
        self.fixture.setUp()
        self.b = self.fixture.bridge
        old = (self.b._BRIDGE_TOKEN, self.b._LOCAL_API_TOKEN)
        self.addCleanup(lambda: (setattr(self.b, "_BRIDGE_TOKEN", old[0]), setattr(self.b, "_LOCAL_API_TOKEN", old[1])))
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.path = os.path.join(self.dir.name, "bridge_token.txt")

    def test_default_location_is_the_bridge_folder_file_the_launcher_uses(self):
        self.assertEqual(Path(self.b._BRIDGE_TOKEN_FILE).name, "bridge_token.txt")
        self.assertEqual(Path(self.b._BRIDGE_TOKEN_FILE).parent, Path(self.b.__file__).resolve().parent)

    def test_existing_file_is_used_when_the_environment_has_no_token(self):
        Path(self.path).write_text("\ufeffFile-Token-For-This-Test-123\r\nignored second line\n", encoding="utf-8")
        self.b._BRIDGE_TOKEN = ""
        self.assertEqual(self.b._ensure_bridge_token(self.path), "File-Token-For-This-Test-123")
        self.assertEqual(self.b._BRIDGE_TOKEN, "File-Token-For-This-Test-123")
        self.assertTrue(self.b._token_ok({"token": "File-Token-For-This-Test-123"}))
        self.assertFalse(self.b._token_ok({"token": "wrong"}))
        self.assertFalse(self.b._token_ok({}))

    def test_missing_file_is_created_once_and_reused(self):
        self.b._BRIDGE_TOKEN = ""
        first = self.b._ensure_bridge_token(self.path)
        self.assertGreaterEqual(len(first), 16)
        self.assertEqual(Path(self.path).read_text(encoding="utf-8").strip(), first)
        self.b._BRIDGE_TOKEN = ""
        self.assertEqual(self.b._ensure_bridge_token(self.path), first, "same token after a restart")

    def test_environment_token_from_the_launcher_wins_and_the_file_is_untouched(self):
        self.b._BRIDGE_TOKEN = "Launcher-Exported-Token-456"
        self.assertEqual(self.b._ensure_bridge_token(self.path), "Launcher-Exported-Token-456")
        self.assertFalse(os.path.exists(self.path))

    def test_unusable_file_contents_are_not_accepted_as_a_token(self):
        for bad in ("", "short", "has spaces inside the token value", "x" * 300):
            Path(self.path).write_text(bad + "\n", encoding="utf-8")
            self.assertEqual(self.b._read_bridge_token_file(self.path), "", bad)
        self.assertEqual(self.b._read_bridge_token_file(os.path.join(self.dir.name, "absent.txt")), "")

    def test_token_value_is_never_logged(self):
        self.b._BRIDGE_TOKEN = ""
        with self.assertLogs(self.b.log, level="DEBUG") as captured:
            self.b.log.debug("probe")
            token = self.b._ensure_bridge_token(self.path)
        self.assertNotIn(token, "\n".join(captured.output))


if __name__ == "__main__":
    unittest.main()
