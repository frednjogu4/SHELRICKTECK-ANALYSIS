"""Exact-identity invariants with a MOCK terminal, never owner credentials.

The synthetic account shares only the reported suffix, not an asserted owner id.
A helper expects normalized internal arguments; handle_login is the public gate.
"""
import json
import unittest
import test_mt5_auth_service as auth_fixture

SERVER = 'ExnessKE-MT5Trial10'
SYNTHETIC_LOGIN = 9007199254741523  # synthetic; greater than JS Number's safe range


class IdenticalIdentityTests(unittest.TestCase):
    setUp = auth_fixture.AuthenticationTests.setUp
    tearDown = auth_fixture.AuthenticationTests.tearDown

    def authenticate_mock(self):
        self.account.login = SYNTHETIC_LOGIN
        self.account.server = SERVER
        self.account.trade_mode = 0
        self.request.update(login=str(SYNTHETIC_LOGIN), server=SERVER, environment='demo')
        reply = self.bridge.handle_login(dict(self.request))
        self.assertEqual(reply['type'], 'logged')
        self.assertTrue(reply['read_only'])
        self.assertFalse(reply['diagnostics']['execution_enabled'])
        self.assertTrue(reply['diagnostics']['auth_test_mode'])
        self.assertEqual(self.bridge._LOCKED_LOGIN, SYNTHETIC_LOGIN)
        self.assertEqual(self.bridge._LOCKED_SERVER, SERVER)
        self.mt5.login.reset_mock()
        return self.bridge._LOCKED_LOGIN, self.bridge._LOCKED_SERVER

    def assert_bound_unchanged(self, before):
        self.assertEqual((self.bridge._LOCKED_LOGIN, self.bridge._LOCKED_SERVER), before)
        self.mt5.initialize.assert_not_called()
        self.mt5.shutdown.assert_not_called()
        self.mt5.order_send.assert_not_called()

    def test_identical_authenticated_identity_passes_repeatedly_without_rebinding(self):
        before = self.authenticate_mock()
        for _ in range(3):
            self.assertFalse(self.bridge._bound_to_another_account(SYNTHETIC_LOGIN, SERVER))
            reply = self.bridge.handle_login(dict(self.request))
            self.assertEqual(reply['type'], 'logged', reply.get('code'))
            self.assert_bound_unchanged(before)
        self.assertEqual(self.mt5.login.call_count, 3)  # explicit MOCK requests only

    def test_public_handler_normalizes_integer_string_leading_zeros_and_outer_whitespace(self):
        before = self.authenticate_mock()
        for login in (SYNTHETIC_LOGIN, str(SYNTHETIC_LOGIN), '000'+str(SYNTHETIC_LOGIN), ' \t'+str(SYNTHETIC_LOGIN)+'\r\n'):
            for server in (SERVER, SERVER.lower(), SERVER.upper(), ' \t'+SERVER+'\r\n', '\u00a0'+SERVER+'\u00a0'):
                with self.subTest(login_kind=type(login).__name__, server_kind='normalized'):
                    reply = self.bridge.handle_login(dict(self.request, login=login, server=server))
                    self.assertEqual(reply['type'], 'logged', reply.get('code'))
                    self.mt5.login.assert_called_with(SYNTHETIC_LOGIN, password=self.request['password'],
                        server=server.strip(), timeout=10000)
                    self.assert_bound_unchanged(before)

    def test_normalized_diagnostics_and_authorization_agree(self):
        before = self.authenticate_mock()
        self.bridge.handle_diagnostics({})
        for server in (SERVER, SERVER.lower(), SERVER.upper()):
            b = self.bridge._binding_diagnostics(SYNTHETIC_LOGIN, server)
            for field in ('requested_account_matches','requested_server_matches',
                          'terminal_account_matches_bound','terminal_server_matches_bound',
                          'requested_account_matches_terminal','requested_server_matches_terminal'):
                self.assertTrue(b[field], field)
            self.assertFalse(self.bridge._bound_to_another_account(SYNTHETIC_LOGIN, server))
        self.assert_bound_unchanged(before)
        self.mt5.login.assert_not_called()

    def test_only_public_handler_accepts_raw_string_not_internal_normalized_helper(self):
        before = self.authenticate_mock()
        # A direct raw-string helper call is a type mismatch, but production
        # callers ALWAYS pass the int produced by _handle_login. Not an incident diagnosis.
        self.assertTrue(self.bridge._bound_to_another_account(str(SYNTHETIC_LOGIN), SERVER))
        self.assertFalse(self.bridge._bound_to_another_account(int(str(SYNTHETIC_LOGIN)), SERVER))
        self.assertEqual(self.bridge.handle_login(dict(self.request))['type'], 'logged')
        self.assert_bound_unchanged(before)

    def test_different_full_account_same_visible_suffix_is_rejected(self):
        before = self.authenticate_mock()
        different = SYNTHETIC_LOGIN + 10000
        self.assertEqual(str(different)[-4:], str(SYNTHETIC_LOGIN)[-4:])
        reply = self.bridge.handle_login(dict(self.request, login=str(different)))
        self.assertEqual(reply['code'], 'IDENTITY_BOUND')
        b = reply['diagnostics']['binding']
        self.assertEqual(b['account_masked'], '\u2022\u2022\u2022\u20221523')
        self.assertFalse(b['requested_account_matches'])
        self.assertTrue(b['requested_server_matches'])
        self.assertNotIn(str(different), json.dumps(reply))
        self.assert_bound_unchanged(before)
        self.mt5.login.assert_not_called()

    def test_server_difference_cannot_make_identical_account_comparison_false(self):
        before = self.authenticate_mock()
        for server in ('ExnessKE-MT5Trial11', SERVER+'\u200b', SERVER.replace('-', '\u2011'), SERVER.replace('Trial', 'Tr ial')):
            reply = self.bridge.handle_login(dict(self.request, server=server))
            self.assertEqual(reply['code'], 'IDENTITY_BOUND')
            self.assertTrue(reply['diagnostics']['binding']['requested_account_matches'])
            self.assertFalse(reply['diagnostics']['binding']['requested_server_matches'])
            self.assert_bound_unchanged(before)
        self.mt5.login.assert_not_called()

    def test_both_no_require_two_independent_differences_not_just_account_type(self):
        before = self.authenticate_mock()
        reply = self.bridge.handle_login(dict(self.request, login=str(SYNTHETIC_LOGIN+10000), server=SERVER+'\u200b'))
        self.assertEqual(reply['code'], 'IDENTITY_BOUND')
        b = reply['diagnostics']['binding']
        self.assertFalse(b['requested_account_matches'])
        self.assertFalse(b['requested_server_matches'])
        self.assert_bound_unchanged(before)
        self.mt5.login.assert_not_called()

    def test_invalid_account_formats_fail_validation_not_identity_comparison(self):
        before = self.authenticate_mock()
        for login in (True, float(SYNTHETIC_LOGIN), '9.007199254741523e15', str(SYNTHETIC_LOGIN)+'\u200b', '9007 199254741523'):
            reply = self.bridge.handle_login(dict(self.request, login=login))
            self.assertEqual(reply['code'], 'INVALID_LOGIN')
            self.assert_bound_unchanged(before)
        self.mt5.login.assert_not_called()

    def test_missing_terminal_does_not_invent_identity_mismatch(self):
        before = self.authenticate_mock()
        self.mt5.terminal_info.return_value = None
        self.bridge.attach_terminal = lambda *_: False  # never initialize/reconnect
        reply = self.bridge.handle_login(dict(self.request))
        self.assertEqual(reply['type'], 'error')
        self.assertNotEqual(reply.get('code'), 'IDENTITY_BOUND')
        self.assert_bound_unchanged(before)
        self.mt5.login.assert_not_called()

    def test_authenticated_http_json_same_identity_passes_without_numeric_precision_loss(self):
        before = self.authenticate_mock()
        self.bridge._BRIDGE_TOKEN = 'mock-installation-token'
        request = dict(self.request, type='login', id='same-identity', token='mock-installation-token')
        reply = self.bridge._http_bridge_command(json.dumps(request).encode(), peer=('127.0.0.1', 1234), sid='mock-http-exact')
        self.assertEqual(reply['type'], 'logged')
        self.assertEqual(reply['id'], 'same-identity')
        self.assert_bound_unchanged(before)
        self.assertTrue(self.bridge._HTTP_SESSIONS['mock-http-exact']['authed'])
        self.assertNotIn('mock-installation-token', json.dumps(reply))

    def test_authenticated_http_different_identity_still_rejected(self):
        before = self.authenticate_mock()
        self.bridge._BRIDGE_TOKEN = 'mock-installation-token'
        request = dict(self.request, type='login', id='different-identity', token='mock-installation-token', login=str(SYNTHETIC_LOGIN+10000))
        reply = self.bridge._http_bridge_command(json.dumps(request).encode(), peer=('127.0.0.1', 1234), sid='mock-http-different')
        self.assertEqual(reply['code'], 'IDENTITY_BOUND')
        self.assertFalse(self.bridge._HTTP_SESSIONS['mock-http-different']['authed'])
        self.assert_bound_unchanged(before)
        self.mt5.login.assert_not_called()
