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
        # Isolate the existing account-permission gate from the default release lock.
        self.bridge.MT5_MANUAL_ORDER_EXECUTION_ENABLED = True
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

    def test_binding_mismatch_is_masked_and_never_switches_or_retries(self):
        self.bridge._LOCKED_LOGIN = self.account.login
        self.bridge._LOCKED_SERVER = self.account.server
        for changes, matches in [({'login':str(self.account.login+1)}, (False, True)),
                                 ({'server':'Exness-Other'}, (True, False))]:
            for terminal in (self.terminal, None):
                self.mt5.terminal_info.return_value = terminal
                reply = self.bridge.handle_login(dict(self.request, **changes))
                self.assertEqual(reply['code'], 'IDENTITY_BOUND')
                evidence = reply['diagnostics']['binding']
                self.assertEqual((evidence['requested_account_matches'], evidence['requested_server_matches']), matches)
                self.assertEqual(evidence['account_masked'], '••••3456')
                self.assertNotIn(str(self.account.login), json.dumps(reply))
                self.assertNotIn(self.request['password'], json.dumps(reply))
                self.assertEqual(self.bridge._LOCKED_LOGIN, self.account.login)
                self.mt5.login.assert_not_called()
                self.mt5.initialize.assert_not_called()
                self.mt5.shutdown.assert_not_called()

    def test_binding_diagnostic_without_login_never_rebinds(self):
        self.bridge._LOCKED_LOGIN = self.account.login
        self.bridge._LOCKED_SERVER = self.account.server
        reply = self.bridge.handle_diagnostics({})
        self.assertEqual(reply['diagnostics']['binding']['account_masked'], '••••3456')
        self.assertIsNone(reply['diagnostics']['binding']['requested_account_matches'])
        self.assertNotIn(str(self.account.login), json.dumps(reply))
        self.mt5.login.assert_not_called()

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





    def test_token_only_prelogin_inspection_preserves_real_binding_stop_and_no_auth_success(self):
        self.bridge._BRIDGE_TOKEN = 'synthetic-local-inspection-token'
        self.bridge._LOCKED_LOGIN = self.account.login
        self.bridge._LOCKED_SERVER = self.account.server
        self.bridge._EMERGENCY_STOP = True
        before = self.bridge._AUTH_LAST.get('last_success')
        sid = 'synthetic-read-only-inspection'
        for kind, expected in [('auth', 'auth_ok'), ('diagnostics', 'diagnostics')]:
            reply = self.bridge._http_bridge_command(json.dumps({
                'id': kind, 'type': kind, 'token': 'synthetic-local-inspection-token',
            }), peer=('127.0.0.1', 1), sid=sid)
            self.assertEqual(reply['type'], expected)
            self.assertNotIn('synthetic-local-inspection-token', json.dumps(reply))
            self.assertNotIn(str(self.account.login), json.dumps(reply))
        self.assertEqual(reply['diagnostics']['binding']['account_masked'], '••••3456')
        self.assertFalse(reply['diagnostics']['execution_enabled'])
        self.assertFalse(self.bridge._HTTP_SESSIONS[sid]['authed'])
        self.assertEqual(self.bridge._LOCKED_LOGIN, self.account.login)
        self.assertEqual(self.bridge._LOCKED_SERVER, self.account.server)
        self.assertTrue(self.bridge._EMERGENCY_STOP)
        self.assertEqual(self.bridge._AUTH_LAST.get('last_success'), before)
        self.mt5.login.assert_not_called()
        self.mt5.initialize.assert_not_called()
        self.mt5.shutdown.assert_not_called()

    def test_explicit_matching_real_login_is_readonly_without_clearing_stop_or_rebinding(self):
        self.bridge._LOCKED_LOGIN = self.account.login
        self.bridge._LOCKED_SERVER = self.account.server
        self.bridge._EMERGENCY_STOP = True
        reply = self.bridge.handle_login(dict(self.request))
        self.assertEqual(reply['type'], 'logged')
        self.assertEqual(reply['environment'], 'real')
        self.assertTrue(reply['read_only'])
        self.assertFalse(reply['execution_enabled'])
        self.assertTrue(self.bridge._EMERGENCY_STOP)
        for changes in [{'login': str(self.account.login + 1)}, {'server': 'Exness-Mock-Other'}]:
            rejected = self.bridge.handle_login(dict(self.request, **changes))
            self.assertEqual(rejected['code'], 'IDENTITY_BOUND')
            self.assertNotIn(str(self.account.login), json.dumps(rejected))
        self.assertEqual(self.mt5.login.call_count, 1)
        self.assertEqual((self.bridge._LOCKED_LOGIN, self.bridge._LOCKED_SERVER),
                         (self.account.login, self.account.server))
        self.mt5.initialize.assert_not_called()
        self.mt5.shutdown.assert_not_called()


class PermissionDiagnosticsTests(unittest.TestCase):
    tearDown = AuthenticationTests.tearDown
    # Inherit the established mock-only connector fixture and no-order teardown.
    def setUp(self):
        AuthenticationTests.setUp(self)
        self.terminal.tradeapi_disabled = False
        self.account.trade_expert = True
        self.bridge._LOCKED_LOGIN = self.account.login
        self.bridge._LOCKED_SERVER = self.account.server

    def diagnostic(self):
        result = self.bridge.handle_diagnostics({})['diagnostics']
        self.mt5.login.assert_not_called()
        self.mt5.initialize.assert_not_called()
        self.mt5.shutdown.assert_not_called()
        return result['permissions']

    def test_permission_flags_on_are_not_authorization(self):
        before = (vars(self.account).copy(), vars(self.terminal).copy())
        report = self.diagnostic()
        self.assertEqual(report['status'], 'FLAGS_ON_NOT_AUTHORIZATION')
        self.assertEqual(report['freshness'], 'CURRENT')
        self.assertFalse(report['entry_authorized'])
        self.assertTrue(report['diagnostic_only'])
        self.assertEqual(report['app_automated_entries'], 'UNAVAILABLE_RELEASE_POLICY')
        self.assertEqual(report['app_automatic_position_management'], 'UNAVAILABLE_RELEASE_POLICY')
        self.assertEqual(before, (vars(self.account), vars(self.terminal)))

    def test_each_independent_restriction_is_explained(self):
        cases = [(self.terminal, 'trade_allowed', False, 'TERMINAL_TRADE_PERMISSION_OFF'),
                 (self.terminal, 'tradeapi_disabled', True, 'PYTHON_API_DISABLED'),
                 (self.account, 'trade_allowed', False, 'ACCOUNT_TRADE_RESTRICTED'),
                 (self.account, 'trade_expert', False, 'ACCOUNT_PROGRAMMATIC_RESTRICTED'),
                 (self.terminal, 'connected', False, 'BROKER_DISCONNECTED')]
        for obj, name, value, code in cases:
            with self.subTest(code=code):
                previous = getattr(obj, name)
                setattr(obj, name, value)
                report = self.diagnostic()
                self.assertEqual(report['blockers'], [code])
                self.assertEqual(report['status'], 'BLOCKED')
                self.assertFalse(report['entry_authorized'])
                setattr(obj, name, previous)

    def test_missing_optional_fields_stay_unknown(self):
        del self.terminal.tradeapi_disabled
        del self.account.trade_expert
        report = self.diagnostic()
        self.assertIsNone(report['terminal_tradeapi_disabled'])
        self.assertIsNone(report['account_trade_expert'])
        self.assertEqual(report['status'], 'UNKNOWN')

    def test_no_terminal_or_account_never_looks_ready(self):
        self.mt5.terminal_info.return_value = None
        report = self.diagnostic()
        self.assertFalse(report['terminal_available'])
        self.assertIsNone(report['terminal_connected'])
        self.assertNotEqual(report['status'], 'FLAGS_ON_NOT_AUTHORIZATION')
        self.mt5.account_info.assert_not_called()

    def test_old_snapshot_is_stale_not_current_permission(self):
        with patch.object(self.bridge.time, 'time', return_value=1000):
            self.diagnostic()
        with patch.object(self.bridge.time, 'time', return_value=1046):
            report = self.bridge._auth_diagnostics()
        self.assertEqual(report['permissions']['freshness'], 'STALE')
        self.assertEqual(report['permissions']['status'], 'UNKNOWN')
        self.assertIsNone(report['terminal_connected'])
        self.assertTrue(all(c['status'] == 'UNKNOWN' for c in report['permissions']['checks']))

    def test_busy_login_and_attach_never_read_cached_flags_as_current(self):
        self.diagnostic()
        for lock in (self.bridge._AUTH_REQUEST_LOCK, self.bridge._ATTACH_LOCK):
            self.mt5.terminal_info.reset_mock()
            with lock:
                report = self.diagnostic()
            self.assertEqual(report['freshness'], 'BUSY')
            self.assertEqual(report['status'], 'UNKNOWN')
            self.mt5.terminal_info.assert_not_called()
        self.assertEqual(self.diagnostic()['freshness'], 'CURRENT')

    def test_connector_exception_retains_timestamp_but_invalidates_permission(self):
        original = self.diagnostic()
        for method in (self.mt5.terminal_info, self.mt5.account_info):
            method.side_effect = RuntimeError('SECRET password full-private-path')
            result = self.bridge.handle_diagnostics({})
            report = result['diagnostics']['permissions']
            self.assertEqual(report['freshness'], 'REFRESH_FAILED')
            self.assertEqual(report['observed_at'], original['observed_at'])
            self.assertEqual(report['status'], 'UNKNOWN')
            self.assertNotIn('SECRET', json.dumps(result))
            self.assertIsNone(result['diagnostics']['terminal_connected'])
            method.side_effect = None

    def test_changed_account_identity_is_not_verified(self):
        self.account.login += 1
        report = self.diagnostic()
        self.assertFalse(report['identity_verified'])
        self.assertIn('IDENTITY_UNVERIFIED', report['blockers'])
        self.assertNotIn(str(self.account.login), json.dumps(report))

    def test_login_aggregate_permissions_include_terminal_and_api(self):
        for attribute, value in [('trade_allowed', False), ('tradeapi_disabled', True)]:
            old = getattr(self.terminal, attribute)
            setattr(self.terminal, attribute, value)
            result = self.bridge.handle_login(self.request)
            self.assertEqual(result['type'], 'logged')
            self.assertTrue(result['read_only'])
            self.assertFalse(result['trade_allowed'])
            self.assertTrue(result['account_trade_allowed'])
            setattr(self.terminal, attribute, old)


if __name__ == '__main__':
    unittest.main()
