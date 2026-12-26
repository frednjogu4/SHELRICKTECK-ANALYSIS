"""IDENTITY_BOUND same-request diagnostic (owner report 25 Dec 2026, LIVE refused, DEMO connects).

Mock-only: no terminal, no orders, no restart, no rebind. Every check below keeps the process binding.
"""
import importlib.util
import json
import logging
import os
import sys
import types
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[1]
LIVE_LOGIN = 2109876543217788
DEMO_LOGIN = 3301234567890011


class IdentityBoundDiagnosticTests(unittest.TestCase):
    def setUp(self):
        self.mt5 = types.ModuleType('MetaTrader5')
        m = self.mt5
        m.__version__ = 'mock-5.0'
        m.ACCOUNT_TRADE_MODE_DEMO, m.ACCOUNT_TRADE_MODE_REAL = 0, 2
        self.account = types.SimpleNamespace(login=LIVE_LOGIN, server='Exness-MT5Real8',
            company='Exness (KE) Limited', currency='USD', trade_mode=2, balance=10, equity=10,
            margin_free=10, leverage=100, trade_allowed=True)
        self.terminal = types.SimpleNamespace(connected=True, trade_allowed=True, name='Exness MT5')
        m.terminal_info = Mock(return_value=self.terminal)
        m.account_info = Mock(return_value=self.account)
        m.login = Mock(return_value=True)
        m.initialize = Mock(side_effect=AssertionError('No initialize in identity diagnostics'))
        m.shutdown = Mock(side_effect=AssertionError('No shutdown in identity diagnostics'))
        m.last_error = Mock(return_value=(0, 'ok'))
        m.order_send = Mock(side_effect=AssertionError('No orders permitted'))
        self.modules = patch.dict(sys.modules, MetaTrader5=m, websockets=types.ModuleType('websockets'))
        self.modules.start()
        self.path = patch.object(sys, 'path', [str(ROOT / 'bridge'), *sys.path])
        self.path.start()
        spec = importlib.util.spec_from_file_location('mt5_identity_bound_under_test', ROOT / 'bridge/mt5_bridge.py')
        self.bridge = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.bridge)
        self.bridge._CONFIGURED_MT5_PATH = ''
        self.bridge.CANDIDATE_PATHS = [None]
        self.bridge._BRIDGE_TOKEN = 'synthetic-bridge-token-0001'
        self.live = dict(login=str(LIVE_LOGIN), password='LIVE pass !', server='Exness-MT5Real8',
                         environment='real', request_id='connect-live-0001')

    def tearDown(self):
        self.mt5.order_send.assert_not_called()
        self.path.stop()
        self.modules.stop()

    def bind_live(self):
        self.bridge._LOCKED_LOGIN, self.bridge._LOCKED_SERVER = LIVE_LOGIN, 'Exness-MT5Real8'

    def assert_binding_unchanged(self):
        self.assertEqual((self.bridge._LOCKED_LOGIN, self.bridge._LOCKED_SERVER), (LIVE_LOGIN, 'Exness-MT5Real8'))

    def assert_private(self, payload, *extra):
        text = json.dumps(payload, ensure_ascii=False)
        for secret in (str(LIVE_LOGIN), str(DEMO_LOGIN), self.live['password'], 'synthetic-bridge-token-0001', *extra):
            self.assertNotIn(secret, text)

    def test_same_account_and_exact_server_pass(self):
        self.bind_live()
        for server in ('Exness-MT5Real8', '  Exness-MT5Real8  ', 'exness-mt5real8'):
            with self.subTest(server=server):
                reply = self.bridge.handle_login(dict(self.live, server=server))
                self.assertEqual(reply['type'], 'logged', reply)
                self.assertEqual(reply['environment'], 'real')
                self.assertEqual(reply['request_id'], 'connect-live-0001')
                self.assertFalse(reply['execution_enabled'])
                self.assert_binding_unchanged()
                self.assert_private(reply)

    def test_different_account_rejected_with_same_request_evidence(self):
        self.bind_live()
        for terminal, site in ((self.terminal, 'pre_login'), (None, 'pre_attach')):
            with self.subTest(site=site):
                self.mt5.terminal_info.return_value = terminal
                with self.assertLogs('aurum-bridge', logging.WARNING) as logs:
                    reply = self.bridge.handle_login(dict(self.live, login=str(LIVE_LOGIN + 1)))
                self.assertEqual(reply['code'], 'IDENTITY_BOUND')
                check = reply['diagnostics']['binding']
                self.assertEqual(check['site'], site)
                self.assertIs(check['rejected'], True)
                self.assertIs(check['requested_account_matches'], False)
                self.assertIs(check['requested_server_matches'], True)
                self.assertEqual(check['account_masked'], '••••7788')
                self.assertEqual(check['requested_account_masked'], '••••7789')
                self.assertEqual(check['request_id'], 'connect-live-0001')
                self.assertEqual(check['pid'], os.getpid())
                self.assertIn('account number differs', reply['message'])
                self.assert_binding_unchanged()
                self.assert_private({'reply': reply, 'logs': logs.output}, str(LIVE_LOGIN + 1))
        self.mt5.login.assert_not_called()

    def test_different_server_rejected(self):
        self.bind_live()
        for terminal in (self.terminal, None):
            self.mt5.terminal_info.return_value = terminal
            reply = self.bridge.handle_login(dict(self.live, server='Exness-MT5Real9'))
            self.assertEqual(reply['code'], 'IDENTITY_BOUND')
            check = reply['diagnostics']['binding']
            self.assertEqual((check['requested_account_matches'], check['requested_server_matches']), (True, False))
            self.assertIs(check['server_exact_match'], False)
            self.assertEqual(check['requested_server_visible'], 'Exness-MT5Real9')
            self.assertIn('server differs', reply['message'])
            self.assert_binding_unchanged()
        self.mt5.login.assert_not_called()

    def test_same_last_four_different_account_is_named(self):
        self.bind_live()
        other = LIVE_LOGIN + 10 ** 6  # same last four digits, different account
        reply = self.bridge.handle_login(dict(self.live, login=str(other)))
        check = reply['diagnostics']['binding']
        self.assertEqual(check['account_masked'], check['requested_account_masked'])
        self.assertIs(check['same_last4_different_account'], True)
        self.assertIn('same last four digits', reply['message'])
        self.assert_private(reply, str(other))

    def test_rejection_never_reports_both_matches(self):
        self.bind_live()
        for login in (LIVE_LOGIN, LIVE_LOGIN + 1):
            for server in ('Exness-MT5Real8', 'EXNESS-MT5REAL8', 'Exness-MT5Real9'):
                check = self.bridge._identity_check(login, server, 'property')
                both = check['requested_account_matches'] and check['requested_server_matches']
                self.assertEqual(check['rejected'], not both)
                self.assertEqual(self.bridge._bound_to_another_account(login, server), not both)

    def test_hidden_or_lookalike_server_characters_are_named_not_identity_bound(self):
        self.bind_live()
        for server in ('Exness-MT5Real8\u200b', 'Exness\u2011MT5Real8', '\ufeffExness-MT5Real8', 'Exness-MT5Real\u0038\u00a0x'):
            with self.subTest(server=repr(server)):
                reply = self.bridge.handle_login(dict(self.live, server=server))
                self.assertEqual(reply['code'], 'SERVER_INVALID_CHARACTERS')
                self.assertEqual(reply['step'], 'validation')
                self.assertIn('\\u', reply['message'])
                self.assertGreater(reply['server_profile']['hidden'] + reply['server_profile']['non_ascii'], 0)
                self.assert_binding_unchanged()
        self.mt5.login.assert_not_called()
        self.mt5.terminal_info.assert_not_called()

    def test_diagnostics_and_connect_identify_the_same_process(self):
        self.bind_live()
        rejected = self.bridge.handle_login(dict(self.live, login=str(LIVE_LOGIN + 1)))
        inspected = self.bridge._http_bridge_command(json.dumps({'id': 'd', 'type': 'diagnostics',
            'token': 'synthetic-bridge-token-0001'}), peer=('127.0.0.1', 1), sid='inspect')
        a, b = rejected['diagnostics']['process'], inspected['diagnostics']['process']
        for key in ('pid', 'started_at', 'install_label', 'source_fingerprint', 'running_build_id', 'bridge_bundle'):
            self.assertEqual(a[key], b[key], key)
        self.assertEqual(a['pid'], os.getpid())
        last = inspected['diagnostics']['last_identity_rejection']
        self.assertEqual(last['request_id'], 'connect-live-0001')
        self.assertEqual(last['pid'], a['pid'])
        self.assertEqual((last['requested_account_matches'], last['requested_server_matches']), (False, True))
        self.assertIsNone(inspected['diagnostics']['binding']['requested_account_matches'])
        self.assert_private({'a': rejected, 'b': inspected}, str(LIVE_LOGIN + 1))
        self.assert_binding_unchanged()

    def test_stale_bridge_build_is_detectable(self):
        fresh = self.bridge._process_identity()
        self.assertFalse(fresh['stale'], fresh)
        # Unique per-process instance ID (master audit §8): stable within this process,
        # and the same value the health pong and startup banner report.
        self.assertRegex(fresh['instance_id'], r'^[0-9a-f]{16}$')
        self.assertEqual(fresh['instance_id'], self.bridge._INSTANCE_ID)
        self.assertEqual(self.bridge._process_identity()['instance_id'], fresh['instance_id'])
        self.assertEqual(self.bridge._RUNNING['instanceId'], fresh['instance_id'])
        self.assertIn(('"instance": _INSTANCE_ID'), open(self.bridge.__file__, encoding='utf-8').read())
        self.assertRegex(fresh['install_label'], r'^[0-9a-f]{12}$')
        self.assertRegex(fresh['source_fingerprint'], r'^[0-9a-f]{16}$')
        running = dict(self.bridge._RUNNING, runningId='build-old')
        with patch.object(self.bridge, '_RUNNING', running), \
                patch.object(self.bridge, '_read_build_manifest', return_value={'id': 'build-new'}):
            stale = self.bridge._process_identity()
        self.assertTrue(stale['stale'])
        self.assertIn('APP_BUILD_REPLACED_ON_DISK', stale['stale_reasons'])
        with patch.object(self.bridge, '_BRIDGE_SOURCE_AT_START', '0' * 16):
            stale = self.bridge._process_identity()
        self.assertIn('BRIDGE_SOURCE_REPLACED_ON_DISK', stale['stale_reasons'])
        self.assertNotIn(str(ROOT), json.dumps(stale))

    def test_configured_terminal_identity_is_masked(self):
        self.bridge._CONFIGURED_MT5_PATH = r'C:\Users\PrivateOwner\Exness MT5\terminal64.exe'
        self.terminal.path = r'C:\Users\PrivateOwner\Exness MT5'
        self.bind_live()
        reply = self.bridge.handle_login(dict(self.live))
        self.assertEqual(reply['type'], 'logged', reply)
        diag = reply['diagnostics']
        self.assertEqual(diag['process']['terminal_label'], '"Exness MT5\\terminal64.exe"')
        self.assertTrue(diag['terminal_identity']['attached_matches_configured'])
        self.assertEqual(diag['terminal_identity']['account_snapshot_masked'], '••••7788')
        self.assertTrue(diag['terminal_identity']['account_snapshot_matches_binding'])
        self.assertNotIn('PrivateOwner', json.dumps(diag))

    def test_demo_configuration_unchanged(self):
        self.account.login, self.account.server, self.account.trade_mode = DEMO_LOGIN, 'Exness-MT5Trial15', 0
        demo = dict(login=str(DEMO_LOGIN), password='demo pass', server='Exness-MT5Trial15', environment='demo')
        for _ in range(2):
            reply = self.bridge.handle_login(dict(demo))
            self.assertEqual(reply['type'], 'logged', reply)
            self.assertEqual(reply['environment'], 'demo')
            self.assertTrue(reply['demo'])
            self.assertTrue(reply['request_id'].startswith('bridge-'))
        self.mt5.login.assert_called_with(DEMO_LOGIN, password='demo pass', server='Exness-MT5Trial15', timeout=10000)
        self.assertEqual((self.bridge._LOCKED_LOGIN, self.bridge._LOCKED_SERVER), (DEMO_LOGIN, 'Exness-MT5Trial15'))
        self.assertIsNone(reply['diagnostics']['last_identity_rejection'])

    def test_invalid_request_ids_are_replaced_not_echoed(self):
        for value in ('x', '<script>', 'a' * 65, 12345678, None):
            self.assertTrue(self.bridge._request_id({'request_id': value}).startswith('bridge-'))
        self.assertEqual(self.bridge._request_id({'request_id': 'connect-live-0001'}), 'connect-live-0001')


if __name__ == '__main__':
    unittest.main()
