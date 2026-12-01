"""Mock-only regression evidence. No Windows connector, broker, login or orders."""
import asyncio
import importlib.util
import json
import socket
import unittest
from unittest.mock import Mock, patch
from pathlib import Path
import test_mt5_auth_service as auth_fixture

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('inspect_local_bridge', ROOT/'bridge/inspect_bridge.py')
inspection = importlib.util.module_from_spec(spec)
spec.loader.exec_module(inspection)


class IdentityRepairTests(unittest.TestCase):
    setUp = auth_fixture.AuthenticationTests.setUp
    tearDown = auth_fixture.AuthenticationTests.tearDown

    def bind(self):
        self.bridge._LOCKED_LOGIN = self.account.login
        self.bridge._LOCKED_SERVER = self.account.server

    def test_both_no_can_be_stale_binding_not_stale_inputs(self):
        self.bind()
        old = self.account.login
        self.account.login += 10
        self.account.server = 'Exness-Owner-Verified-Other'
        reply = self.bridge.handle_login(dict(self.request, login=str(self.account.login), server=self.account.server))
        self.assertEqual(reply['code'], 'IDENTITY_BOUND')
        b = reply['diagnostics']['binding']
        for field in ('requested_account_matches', 'requested_server_matches', 'terminal_account_matches_bound', 'terminal_server_matches_bound'):
            self.assertIs(b[field], False, field)
        self.assertTrue(b['requested_account_matches_terminal'])
        self.assertTrue(b['requested_server_matches_terminal'])
        self.assertEqual(self.bridge._LOCKED_LOGIN, old)
        self.mt5.login.assert_not_called()
        self.mt5.initialize.assert_not_called()
        self.mt5.shutdown.assert_not_called()
        self.assertNotIn(str(self.account.login), json.dumps(reply))

    def test_stale_request_and_current_binding_are_distinguishable(self):
        self.bind()
        reply = self.bridge.handle_login(dict(self.request, login=str(self.account.login+10), server='Exness-Other'))
        b = reply['diagnostics']['binding']
        self.assertTrue(b['terminal_account_matches_bound'])
        self.assertTrue(b['terminal_server_matches_bound'])
        self.assertFalse(b['requested_account_matches_terminal'])
        self.assertFalse(b['requested_server_matches_terminal'])
        self.mt5.login.assert_not_called()

    def test_external_identity_drift_does_not_switch_terminal_back(self):
        self.bind()
        self.account.login += 1
        result = self.bridge.handle_login(self.request)
        self.assertEqual(result['code'], 'BOUND_TERMINAL_DRIFT')
        self.mt5.login.assert_not_called()
        self.mt5.initialize.assert_not_called()

    def test_busy_or_failed_snapshot_never_claims_current_identity(self):
        self.bind()
        self.bridge.handle_diagnostics({})
        self.bridge._ATTACH_LOCK.acquire()
        try:
            b = self.bridge.handle_diagnostics({})['diagnostics']['binding']
            self.assertEqual(b['terminal_freshness'], 'BUSY')
            self.assertIsNone(b['terminal_account_matches_bound'])
        finally:
            self.bridge._ATTACH_LOCK.release()
        self.mt5.account_info.side_effect = RuntimeError('private connector details')
        result = self.bridge.handle_diagnostics({})
        self.assertIsNone(result['diagnostics']['binding']['terminal_server_matches_bound'])
        self.assertNotIn('private connector details', json.dumps(result))

    def test_expired_or_auth_busy_snapshot_does_not_claim_terminal_match(self):
        self.bind()
        self.bridge.handle_diagnostics({})
        self.bridge._PERMISSION_SNAPSHOT['observed_at'] -= 60
        b = self.bridge._binding_diagnostics()
        self.assertNotEqual(b['terminal_freshness'], 'CURRENT')
        self.assertIsNone(b['terminal_account_matches_bound'])
        self.bridge.handle_diagnostics({})
        self.bridge._AUTH_REQUEST_LOCK.acquire()
        try:
            b = self.bridge.handle_diagnostics({})['diagnostics']['binding']
            self.assertEqual(b['terminal_freshness'], 'BUSY')
            self.assertIsNone(b['terminal_server_matches_bound'])
        finally:
            self.bridge._AUTH_REQUEST_LOCK.release()

    def test_path_missing_or_wrong_blocks_before_login(self):
        self.bridge._CONFIGURED_MT5_PATH = r'C:\OwnerTerminal\terminal64.exe'
        for actual in ('', r'C:\WrongTerminal'):
            self.terminal.path = actual
            self.assertEqual(self.bridge.handle_login(self.request)['code'], 'TERMINAL_MISMATCH')
        self.mt5.login.assert_not_called()

    def test_new_attachment_path_is_also_checked(self):
        self.bridge._CONFIGURED_MT5_PATH = r'C:\OwnerTerminal\terminal64.exe'
        self.terminal.path = r'C:\WrongTerminal'
        self.mt5.terminal_info.side_effect = [None, self.terminal]
        with patch.object(self.bridge, 'attach_terminal', return_value=True):
            self.assertEqual(self.bridge.handle_login(self.request)['code'], 'TERMINAL_MISMATCH')
        self.mt5.login.assert_not_called()

    def test_path_normalization_and_diagnostics(self):
        self.bind()
        self.bridge._CONFIGURED_MT5_PATH = r'C:\OwnerTerminal\terminal64.exe'
        self.terminal.path = 'c:/ownerterminal/'
        b = self.bridge.handle_diagnostics({})['diagnostics']['binding']
        self.assertTrue(b['configured_terminal_matches'])
        self.assertNotIn('OwnerTerminal', json.dumps(b))

    def test_duplicate_port_blocks_before_any_attach(self):
        loop = asyncio.new_event_loop()
        self.addCleanup(loop.close)
        with patch('socket.socket') as factory, patch.object(self.bridge, '_start_http_app') as http:
            factory.return_value.bind.side_effect = OSError('occupied')
            with self.assertRaisesRegex(RuntimeError, 'occupied'):
                loop.run_until_complete(self.bridge.main())
            http.assert_not_called()
            self.mt5.initialize.assert_not_called()
            factory.return_value.close.assert_called()

    def test_windows_duplicate_mutex_fails_before_ports_or_terminal(self):
        import ctypes
        kernel = Mock()
        kernel.CreateMutexW.return_value = 123
        with patch.object(self.bridge.os, 'name', 'nt'), patch.object(ctypes, 'WinDLL', return_value=kernel, create=True), patch.object(ctypes, 'get_last_error', return_value=183, create=True), patch('socket.socket') as factory:
            with self.assertRaisesRegex(RuntimeError, 'already exists'):
                self.bridge._claim_bridge_instance()
            factory.assert_not_called()
            kernel.CloseHandle.assert_called_once_with(123)
        self.mt5.initialize.assert_not_called()

    def test_loaded_runtime_has_version_pid_hash_and_no_paths(self):
        result = self.bridge.handle_diagnostics({})['diagnostics']
        runtime = result['runtime']
        self.assertEqual(runtime['bundle'], '21b-identity-repair.1')
        self.assertEqual(runtime['bridge_sha256'], runtime['disk_bridge_sha256'])
        self.assertEqual(len(runtime['bridge_sha256']), 64)
        self.assertIsInstance(runtime['pid'], int)
        self.assertFalse(result['execution_enabled'])
        self.assertTrue(result['auth_test_mode'])
        self.assertNotIn(str(ROOT), json.dumps(runtime))

    def test_repair_lock_has_no_environment_opt_out(self):
        with patch.dict('os.environ', AURUM_MT5_AUTH_TEST_MODE='0'):
            spec = importlib.util.spec_from_file_location('locked_repair', ROOT/'bridge/mt5_bridge.py')
            b = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(b)
        self.assertTrue(b.MT5_AUTH_TEST_MODE)
        for handler in (b.handle_order, b.handle_close, b.handle_order_preview, b.handle_place_pending, b.handle_cancel_pending):
            self.assertEqual(handler({})['type'], 'error')
        self.assertEqual(b._DEMO_SNIPER.run({'type':'sniper_arm'})['code'], 'AUTH_TEST_EXECUTION_DISABLED')


class InventoryTests(unittest.TestCase):
    def test_duplicate_bridge_split_owner_and_wrong_installation(self):
        rows = [{'ProcessId': pid, 'Name':'python.exe', 'ExecutablePath':r'C:\Python\python.exe',
                 'CommandLine':r'python.exe "C:\App Folder\bridge\mt5_bridge.py" --password SECRET'} for pid in (40,41)]
        rows.append({'ProcessId':70, 'Name':'terminal64.exe', 'ExecutablePath':r'C:\Wrong\terminal64.exe'})
        result = inspection.classify_inventory(rows, [{'LocalPort':8787,'OwningProcess':40}, {'LocalPort':8788,'OwningProcess':41}], r'C:\Correct\terminal64.exe')
        self.assertTrue(result['duplicate_bridge_processes'])
        self.assertTrue(result['split_port_owners'])
        self.assertFalse(result['configured_terminal_running'])
        self.assertNotIn('SECRET', json.dumps(result))
        self.assertEqual(result['bridges'][0]['script'], r'C:\App Folder\bridge\mt5_bridge.py')

    def test_unrelated_port_owner_and_unknown_path_are_not_verified(self):
        result = inspection.classify_inventory([], [{'LocalPort':8788,'OwningProcess':500}])
        self.assertTrue(result['unrecognized_port_owner'])
        self.assertIsNone(result['configured_terminal_running'])
