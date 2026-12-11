"""Read-only dependency diagnostics. No native terminal loaded."""
import sys
import unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'bridge'))
from diagnosticstate import readonly_runtime_preflight

class SniperRuntimePreflightTests(unittest.TestCase):
    def test_missing_windows_dependency_is_a_blocker_not_a_connection(self):
        s = readonly_runtime_preflight(system='Linux', machine='x86_64', python_bits=64, package_available=False)
        self.assertIn('WINDOWS_OWNER_PC_REQUIRED', s['blockers'])
        self.assertIn('METATRADER5_DEPENDENCY_MISSING', s['blockers'])
        self.assertEqual(s['broker_verification'], 'UNVERIFIED')
        self.assertEqual(s['account_mode'], 'UNKNOWN')
        self.assertFalse(s['execution_enabled'])
        self.assertIsNone(s['terminal_connected'])

    def test_installed_package_is_not_broker_verification(self):
        s = readonly_runtime_preflight(system='Windows', machine='AMD64', python_bits=64, package_available=True)
        self.assertEqual(s['blockers'], [])
        self.assertEqual(s['broker_verification'], 'UNVERIFIED')
        self.assertIsNone(s['terminal_connected'])
        self.assertFalse(s['execution_enabled'])

    def test_32bit_python_rejected(self):
        s = readonly_runtime_preflight(system='Windows', machine='x86', python_bits=32, package_available=True)
        self.assertIn('PYTHON_64BIT_REQUIRED', s['blockers'])

    def test_report_contains_no_credentials_or_user_paths(self):
        s = readonly_runtime_preflight(system='Windows', machine='AMD64', python_bits=64, package_available=False)
        self.assertTrue(set(s).isdisjoint({'login', 'password', 'token', 'path', 'server', 'account'}))
