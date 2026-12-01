import hashlib
import sys
import unittest
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PACKAGES = ("FREDRICK_AURUM_LOCAL_UPDATE.zip", "FREDRICK_AURUM_DEMO_UPDATE.zip")


class LocalUpdatePackageParityTests(unittest.TestCase):
    def test_update_archives_ship_the_canonical_page_and_readonly_repair_bridge(self):
        page = (ROOT / "dist" / "index.html").read_bytes()
        bridge = (ROOT / "bridge" / "mt5_bridge.py").read_bytes()
        self.assertIn(b"MT5_MANUAL_ORDER_EXECUTION_ENABLED = not MT5_AUTH_TEST_MODE", bridge)
        self.assertIn(b"MT5_MANUAL_CLOSE_ENABLED = not MT5_AUTH_TEST_MODE", bridge)
        self.assertIn(b"MT5_AUTH_TEST_MODE = True", bridge)
        digest = hashlib.sha256(page).hexdigest().encode()
        for package in PACKAGES:
            prefix = Path(package).stem + "/"
            with self.subTest(package=package), zipfile.ZipFile(ROOT / package) as archive:
                self.assertEqual(archive.read(prefix + "bridge/app.html"), page)
                self.assertEqual(archive.read(prefix + "bridge/mt5_bridge.py"), bridge)
                self.assertIn(digest, archive.read(prefix + "PACKAGE_MANIFEST.txt"))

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
        for relative in ('bridge/bridge_token.txt','bridge/terminal_path.txt','server/data/store.json','server/logs/errors.log','bridge/.env.local','server/private.sqlite'):
            self.assertTrue(module.runtime_private_member(relative),relative)
        for package in PACKAGES:
            with zipfile.ZipFile(ROOT/package) as archive:
                for name in archive.namelist():
                    relative='/'.join(name.split('/')[1:])
                    self.assertFalse(module.runtime_private_member(relative),name)

    def test_versioned_repair_manifest_checksums_and_canonical_sources(self):
        import json
        name = 'AURUM_MT5_IDENTITY_REPAIR_21b-identity-repair.1'
        prefix = name + '/'
        with zipfile.ZipFile(ROOT/(name+'.zip')) as archive:
            release = json.loads(archive.read(prefix+'REPAIR_MANIFEST.json'))
            self.assertEqual(release['bundle'], '21b-identity-repair.1')
            self.assertTrue(release['auth_test_mode'])
            self.assertFalse(release['execution_enabled'])
            self.assertTrue(release['owner_confirmed_restart_required'])
            self.assertEqual(release['ui_build'], json.loads((ROOT/'dist/build.json').read_text())['id'])
            for relative, digest in release['sha256'].items():
                data = archive.read(prefix+relative)
                self.assertEqual(hashlib.sha256(data).hexdigest(), digest, relative)
                self.assertEqual(data, (ROOT/relative).read_bytes(), relative)
            for line in archive.read(prefix+'SHA256SUMS.txt').decode().splitlines():
                digest, relative = line.split('  ', 1)
                self.assertEqual(hashlib.sha256(archive.read(prefix+relative)).hexdigest(), digest, relative)
            self.assertEqual(archive.read(prefix+'bridge/app.html'), (ROOT/'dist/index.html').read_bytes())
            self.assertIn(prefix+'bridge/IDENTITY_REPAIR.md', archive.namelist())
            self.assertIsNone(archive.testzip())
            for info in archive.infolist():
                self.assertEqual(info.create_system, 0)
                self.assertFalse('bridge_token.txt' in info.filename)
                self.assertFalse('terminal_path.txt' in info.filename)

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
