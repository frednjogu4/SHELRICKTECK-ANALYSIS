"""Mock-only authentication/security regression checks; no terminal or orders."""
import importlib.util
import json
import logging
import sys
import types
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[1]


class AuthenticationTests(unittest.TestCase):
    def setUp(self):
        self.mt5 = types.ModuleType('MetaTrader5')
        m = self.mt5
        m.__version__ = 'mock-5.0'
        m.ACCOUNT_TRADE_MODE_DEMO, m.ACCOUNT_TRADE_MODE_REAL = 0, 2
        self.account = types.SimpleNamespace(login=1234567890123456, server='Exness-Exact-Real',
            company='Exness (KE) Limited', currency='USD', trade_mode=2, balance=10, equity=10,
            margin_free=10, leverage=100, trade_allowed=True)
        self.terminal = types.SimpleNamespace(connected=True, trade_allowed=True, name='Exness MT5')
        m.terminal_info = Mock(return_value=self.terminal)
        m.account_info = Mock(return_value=self.account)
        m.login = Mock(return_value=True)
        m.initialize = Mock(return_value=False)
        m.shutdown = Mock()
        m.last_error = Mock(return_value=(-6, 'Terminal: Authorization failed'))
        m.order_send = Mock(side_effect=AssertionError('No orders permitted in authentication tests'))
        ws = types.ModuleType('websockets')
        self.modules = patch.dict(sys.modules, MetaTrader5=m, websockets=ws)
        self.modules.start()
        self.path = patch.object(sys, 'path', [str(ROOT/'bridge'), *sys.path])
        self.path.start()
        spec = importlib.util.spec_from_file_location('mt5_auth_under_test', ROOT/'bridge/mt5_bridge.py')
        self.bridge = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.bridge)
        self.bridge._CONFIGURED_MT5_PATH = ''
        self.bridge.CANDIDATE_PATHS = [None]
        self.request = dict(login=str(self.account.login), password=' local SECRET ! ',
                            server=self.account.server, environment='real')

    def tearDown(self):
        self.mt5.order_send.assert_not_called()
        self.path.stop()
        self.modules.stop()

    def test_valid_real_and_demo_and_password_bytes_preserved(self):
        for environment, mode in [('real', 2), ('demo', 0)]:
            with self.subTest(environment=environment):
                self.bridge._LOCKED_LOGIN = self.bridge._LOCKED_SERVER = None
                self.account.trade_mode = mode
                result = self.bridge.handle_login(dict(self.request, environment=environment))
                self.assertEqual(result['type'], 'logged', result)
                self.assertEqual(result['environment'], environment)
                self.mt5.login.assert_called_with(int(self.request['login']), password=self.request['password'],
                                                  server=self.request['server'], timeout=10000)
                self.assertNotIn(self.request['password'], json.dumps(result))
                self.assertIsNotNone(result['diagnostics']['last_success'])

    def test_invalid_accounts_never_reach_terminal(self):
        for value in [True, False, -1, 1.2, '1e5', '12 345', '12,345', '', '0', '9223372036854775808']:
            with self.subTest(value=value):
                result = self.bridge.handle_login(dict(self.request, login=value))
                self.assertEqual(result['code'], 'INVALID_LOGIN')
        self.mt5.login.assert_not_called()
        self.mt5.terminal_info.assert_not_called()

    def test_bad_password_or_wrong_server_minus_six_is_not_overdiagnosed(self):
        self.mt5.login.return_value = False
        result = self.bridge.handle_login(self.request)
        self.assertEqual(result['step'], 'login')
        self.assertEqual(result['mt5_code'], -6)
        self.assertIn('does not identify', result['message'])
        self.mt5.login.assert_called_once()
        self.assertEqual(result['diagnostics']['last_error_code'], -6)

    def test_authentication_timeout_is_reported_at_login_without_replay(self):
        self.mt5.login.return_value = False
        self.mt5.last_error.return_value = (-10005, 'IPC timeout')
        result = self.bridge.handle_login(self.request)
        self.assertEqual(result['step'], 'login')
        self.assertEqual(result['mt5_code'], -10005)
        self.mt5.login.assert_called_once()

    def test_error_and_exception_redaction(self):
        self.mt5.login.return_value = False
        self.mt5.last_error.return_value = (-6, self.request['password'] + self.request['login'])
        with self.assertLogs('aurum-bridge', logging.INFO) as logs:
            result = self.bridge.handle_login(self.request)
        output = json.dumps(result) + ''.join(logs.output)
        self.assertNotIn(self.request['password'], output)
        self.assertNotIn(self.request['login'], output)
        self.mt5.login.side_effect = RuntimeError(self.request['password'])
        result = self.bridge.handle_login(self.request)
        self.assertEqual(result['code'], 'CONNECTOR_ERROR')
        self.assertNotIn(self.request['password'], json.dumps(result))

    def test_exact_server_and_account_verified_after_login(self):
        self.account.server = 'Another-Server'
        self.assertEqual(self.bridge.handle_login(self.request)['code'], 'SERVER_MISMATCH')
        self.account.server = self.request['server']
        self.account.login += 1
        self.assertEqual(self.bridge.handle_login(self.request)['code'], 'ACCOUNT_MISMATCH')
        self.assertIsNone(self.bridge._LOCKED_LOGIN)

    def test_modes_never_fallback_to_another_mode(self):
        self.account.trade_mode = 0
        result = self.bridge.handle_login(self.request)
        self.assertEqual(result['code'], 'MODE_MISMATCH')
        self.assertNotIn('balance', result)
        self.assertIsNone(self.bridge._LOCKED_LOGIN)

    def test_readonly_permissions_are_not_inferred_from_password_text(self):
        self.account.trade_allowed = False
        result = self.bridge.handle_login(self.request)
        self.assertEqual(result['type'], 'logged')
        self.assertTrue(result['read_only'])
        _, reason = self.bridge._mt5_manual_account_gate('real')
        self.assertIn('read-only', reason)

    def test_missing_server_or_password_does_not_use_saved_terminal_credentials(self):
        for field, value in [('server',''), ('password',''), ('password',123), ('environment','unknown')]:
            result = self.bridge.handle_login(dict(self.request, **{field:value}))
            self.assertEqual(result['type'], 'error')
        self.mt5.login.assert_not_called()

    def test_missing_terminal_separate_from_initialize_and_login_failure(self):
        self.mt5.terminal_info.return_value = None
        self.bridge._CONFIGURED_MT5_PATH = '/nonexistent/terminal64.exe'
        self.bridge.CANDIDATE_PATHS = [self.bridge._CONFIGURED_MT5_PATH]
        result = self.bridge.handle_login(self.request)
        self.assertEqual(result['code'], 'TERMINAL_NOT_FOUND')
        self.assertEqual(result['step'], 'initialize')
        self.mt5.login.assert_not_called()

    def test_initialize_ipc_timeout_preserved_before_shutdown(self):
        self.mt5.terminal_info.return_value = None
        self.mt5.last_error.return_value = (-10005, 'IPC timeout')
        result = self.bridge.handle_login(self.request)
        self.assertEqual(result['code'], 'INITIALIZATION_FAILED')
        self.assertEqual(result['mt5_code'], -10005)
        self.mt5.login.assert_not_called()

    def test_duplicate_terminal_path_refused(self):
        self.bridge._CONFIGURED_MT5_PATH = r'C:\Exness\terminal64.exe'
        self.terminal.path = r'C:\OtherBroker'
        result = self.bridge.handle_login(self.request)
        self.assertEqual(result['code'], 'TERMINAL_MISMATCH')
        self.mt5.login.assert_not_called()

    def test_network_interruption_then_explicit_reconnection_same_identity(self):
        self.assertEqual(self.bridge.handle_login(self.request)['type'], 'logged')
        self.terminal.connected = False
        self.assertEqual(self.bridge.handle_login(self.request)['code'], 'NETWORK_DISCONNECTED')
        self.terminal.connected = True
        self.assertEqual(self.bridge.handle_login(self.request)['type'], 'logged')
        self.assertEqual(self.mt5.login.call_count, 3)

    def test_concurrent_auth_does_not_replay(self):
        self.bridge._AUTH_REQUEST_LOCK.acquire()
        try:
            self.assertEqual(self.bridge.handle_login(self.request)['code'], 'AUTH_BUSY')
            self.mt5.login.assert_not_called()
        finally:
            self.bridge._AUTH_REQUEST_LOCK.release()

    def test_diagnostics_requires_bridge_secret_before_any_login(self):
        self.bridge._BRIDGE_TOKEN = 'local-test-secret'
        for kind in ['login','diagnostics']:
            denied = self.bridge._http_bridge_command(json.dumps(dict(type=kind, **self.request)), peer=('127.0.0.1',1), sid='unauthorized')
            self.assertEqual(denied['type'], 'error')
        self.mt5.login.assert_not_called()
        accepted = self.bridge._http_bridge_command(json.dumps(dict(type='diagnostics', token='local-test-secret')), peer=('127.0.0.1',1), sid='authorized')
        self.assertEqual(accepted['type'], 'diagnostics')
        self.assertNotIn('local-test-secret', json.dumps(accepted))

    def test_auth_test_mode_disables_all_order_entry_and_exit_handlers(self):
        with patch.dict('os.environ', AURUM_MT5_AUTH_TEST_MODE='1'):
            spec = importlib.util.spec_from_file_location('mt5_auth_execution_locked', ROOT/'bridge/mt5_bridge.py')
            b = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(b)
        self.assertTrue(b.MT5_AUTH_TEST_MODE)
        for handler in [b.handle_order, b.handle_order_preview, b.handle_close, b.handle_place_pending, b.handle_cancel_pending]:
            self.assertEqual(handler({})['type'], 'error')
        self.assertFalse(b.MT5_MANUAL_ORDER_EXECUTION_ENABLED)
        self.assertFalse(b.MT5_MANUAL_CLOSE_ENABLED)


if __name__ == '__main__':
    unittest.main()
