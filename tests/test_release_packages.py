import hashlib
import sys
import unittest
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PACKAGES = ("FREDRICK_AURUM_LOCAL_UPDATE.zip", "FREDRICK_AURUM_DEMO_UPDATE.zip")


class LocalUpdatePackageParityTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # Fresh clone / CI: the update ZIPs are generated artifacts, not
        # committed files (see RELEASES.md). Generate them from the
        # workspace when missing (requires dist/ from 'npm run build',
        # which every CI job runs before the Python tests); when present
        # they are used as-is and the parity assertions below stay strict.
        if not all((ROOT / package).is_file() for package in PACKAGES):
            result = __import__("subprocess").run(
                [sys.executable, str(ROOT / "scripts" / "refresh_local_update_packages.py"), "--refresh"],
                cwd=ROOT, text=True, capture_output=True, check=False,
            )
            if result.returncode != 0:
                raise AssertionError(
                    "could not generate update packages (run 'npm run build' first): "
                    + result.stdout + result.stderr)

    def test_update_archives_ship_canonical_page_and_analysis_only_bridge(self):
        page = (ROOT / "dist" / "index.html").read_bytes()
        bridge = (ROOT / "bridge" / "mt5_bridge.py").read_bytes()
        self.assertIn(b"MT5_MANUAL_ORDER_EXECUTION_ENABLED = False", bridge)
        self.assertIn(b"MT5_MANUAL_CLOSE_ENABLED = False", bridge)
        digest = hashlib.sha256(page).hexdigest().encode()
        for package in PACKAGES:
            prefix = Path(package).stem + "/"
            with self.subTest(package=package), zipfile.ZipFile(ROOT / package) as archive:
                self.assertEqual(archive.read(prefix + "bridge/app.html"), page)
                self.assertEqual(archive.read(prefix + "bridge/mt5_bridge.py"), bridge)
                self.assertEqual(archive.read(prefix + "bridge/release_policy.json"), (ROOT/"bridge/release_policy.json").read_bytes())
                self.assertIn(digest, archive.read(prefix + "PACKAGE_MANIFEST.txt"))

    def test_manifest_risk_limits_match_the_current_policies(self):
        for package in PACKAGES:
            prefix = Path(package).stem + "/"
            with self.subTest(package=package), zipfile.ZipFile(ROOT / package) as archive:
                manifest = archive.read(prefix + "PACKAGE_MANIFEST.txt")
                self.assertIn(b"at most 0.25% planned loss per trade including costs", manifest)
                self.assertIn(b"no new entries after a 1% daily loss (UTC day)", manifest)
                self.assertIn(b"Sniper DEMO re-entry path ignores that account daily stop", manifest)
                self.assertIn(b"new entries stop after a 3% daily loss", manifest)
                self.assertNotIn(b"at most 2% planned loss per trade", manifest)
                self.assertNotIn(b"no new entries after a 5% daily loss", manifest)

    def test_every_overlapping_release_file_is_in_sync_with_the_workspace(self):
        result = __import__("subprocess").run(
            [sys.executable, str(ROOT / "scripts" / "refresh_local_update_packages.py"), "--check"],
            cwd=ROOT,
            text=True,
            capture_output=True,
            check=False,
        )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_runtime_credentials_logs_and_user_data_are_excluded(self):
        import importlib.util
        spec=importlib.util.spec_from_file_location('package_policy',ROOT/'scripts'/'refresh_local_update_packages.py')
        module=importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        for relative in ('bridge/bridge_token.txt','bridge/terminal_path.txt','bridge/order_management_journal.jsonl','bridge/order_management_journal.jsonl.lock','bridge/order_management_journal.jsonl.owner','bridge/custom_journal.jsonl','server/data/store.json','server/logs/errors.log','bridge/.env.local','server/private.sqlite','server/private.sqlite-journal','server/private.sqlite-wal','server/private.sqlite-shm','bridge/credentials.json','bridge/secrets.json','bridge/id_rsa','bridge/private.pem'):
            self.assertTrue(module.runtime_private_member(relative),relative)
        for package in PACKAGES:
            with zipfile.ZipFile(ROOT/package) as archive:
                for name in archive.namelist():
                    relative='/'.join(name.split('/')[1:])
                    self.assertFalse(module.runtime_private_member(relative),name)

    def test_strategy_modules_declarations_and_typecheck_config_are_packaged_exactly(self):
        members = ('tsconfig.json','server/lib/mastrategy.js','server/lib/mastrategy.d.ts','server/lib/trendcore.js','server/lib/trendcore.d.ts','src/strategy/engine.ts','src/strategy/types.ts')
        for package in PACKAGES:
            prefix = Path(package).stem + "/"
            with self.subTest(package=package), zipfile.ZipFile(ROOT / package) as archive:
                for member in members:
                    self.assertEqual(archive.read(prefix + member), (ROOT / member).read_bytes(), member)

    def test_canonical_pages_and_pwa_assets_are_identical_in_both_archives(self):
        pairs = (('dist/index.html','bridge/app.html'),('dist/index.html','dist/AURUM_Workspace.html'),('dist/build.json','bridge/pwa/build.json'),('dist/sw.js','bridge/pwa/sw.js'),('dist/manifest.webmanifest','bridge/pwa/manifest.webmanifest'))
        for package in PACKAGES:
            prefix = Path(package).stem + "/"
            with self.subTest(package=package), zipfile.ZipFile(ROOT / package) as archive:
                for left, right in pairs:
                    self.assertEqual((ROOT / left).read_bytes(), (ROOT / right).read_bytes(), f'workspace: {left} / {right}')
                    self.assertEqual(archive.read(prefix + left), archive.read(prefix + right), f'archive: {left} / {right}')
                    self.assertEqual(archive.read(prefix + left), (ROOT / left).read_bytes(), left)

    def test_manifest_marks_analysis_only_release_and_historical_capabilities(self):
        for package in PACKAGES:
            prefix = Path(package).stem + "/"
            with self.subTest(package=package), zipfile.ZipFile(ROOT / package) as archive:
                manifest = archive.read(prefix + 'PACKAGE_MANIFEST.txt')
                self.assertIn(b'Release policy: ANALYSIS_ONLY; hosted surfaces are read-only.', manifest)
                self.assertIn(b'No new broker execution, order submission, automated entries/closures, trading simulation or order management is introduced by this audit.', manifest)
                self.assertIn(b'Historical PC-local capability documentation (not a hosted capability; retained for rollback)', manifest)

    def test_zip_entries_use_windows_explorer_compatible_dos_headers(self):
        for package in PACKAGES:
            prefix = Path(package).stem + "/"
            with self.subTest(package=package), zipfile.ZipFile(ROOT / package) as archive:
                self.assertIsNone(archive.testzip())
                names = set(archive.namelist())
                self.assertIn(prefix, names, "Root folder entry must exist for Windows Explorer")
                for info in archive.infolist():
                    self.assertEqual(info.create_system, 0, f"{info.filename} must use Windows FAT/DOS create_system=0")
                    if info.filename.endswith("/"):
                        self.assertEqual(info.external_attr & 0xFF, 0x10, f"{info.filename} dir attr")
                    else:
                        self.assertEqual(info.external_attr & 0xFF, 0x20, f"{info.filename} archive attr")


if __name__ == "__main__":
    unittest.main()
