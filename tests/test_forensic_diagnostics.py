"""Forensic status regressions. Injected MT5 only; no terminal or transaction API."""
import copy
import json
import time
import types
import unittest
from unittest.mock import Mock
import test_mt5_auth_service as fixtures


class ForensicDiagnosticsTests(unittest.TestCase):
    def setUp(self):
        self.fixture = fixtures.AuthenticationTests(); self.fixture.setUp()
        self.b, self.m = self.fixture.bridge, self.fixture.mt5
        self.addCleanup(self.fixture.tearDown)
        self.m.order_check = Mock(side_effect=AssertionError('No order-layer call authorized'))
        self.m.symbol_select = Mock(side_effect=AssertionError('No subscription changes authorized'))
        self.fixture.terminal.tradeapi_disabled = False
        self.fixture.account.trade_expert = True
        self.b._LOCKED_LOGIN = self.fixture.account.login
        self.b._LOCKED_SERVER = self.fixture.account.server
        self.b._AUTH_LAST = {'status': 'authenticated', 'last_success': time.time(), 'step': 'verified'}

    def tearDown(self):
        self.m.order_check.assert_not_called()
        self.m.symbol_select.assert_not_called()

    def diagnose(self):
        result = self.b.handle_diagnostics({})['diagnostics']
        self.m.login.assert_not_called(); self.m.initialize.assert_not_called(); self.m.shutdown.assert_not_called()
        self.assertFalse(result['execution_enabled'])
        self.assertFalse(result['runtime_state']['execution_enabled'])
        self.assertFalse(result['runtime_state']['entry_authorized'])
        self.assertTrue(result['runtime_state']['read_only'])
        return result

    def test_native_flags_on_cannot_overwrite_readonly_release_after_mock_login(self):
        self.m.login.return_value = True
        reply = self.b.handle_login(self.fixture.request)
        self.assertEqual(reply['type'], 'logged')
        self.assertTrue(reply['permission_flags_on']); self.assertTrue(reply['trade_allowed'])
        self.assertTrue(reply['account_trade_allowed']); self.assertTrue(reply['read_only'])
        self.assertFalse(reply['execution_enabled'])
        self.assertEqual(reply['trade_allowed_meaning'], 'MT5_PERMISSION_FLAGS_ONLY_NOT_APP_AUTHORIZATION')
        self.assertEqual(reply['diagnostics']['runtime_state']['state'], 'READ_ONLY')
        self.assertIn('REAL_EXECUTION_DISABLED', reply['diagnostics']['runtime_state']['blockers'])

    def test_auth_missing_malformed_failed_and_exception_records_cannot_grant_permission(self):
        for auth in (None, [], {}, {'status': 'authenticated'}, {'status': 'authenticated', 'last_success': True},
                     {'status': 'authenticated', 'last_success': float('nan')},
                     {'status': 'failed', 'last_success': time.time()}, {'status': 'CONNECTOR_ERROR'}):
            self.b._AUTH_LAST = auth
            state = self.diagnose()['runtime_state']
            self.assertNotEqual(state['authentication'], 'VERIFIED', auth)
            self.assertIn('AUTHENTICATION_UNVERIFIED', state['blockers'])

    def test_unknown_bound_identity_and_native_false_flags_remain_explicitly_blocked(self):
        self.b._LOCKED_LOGIN = None
        self.assertIn('ACCOUNT_IDENTITY_UNVERIFIED', self.diagnose()['runtime_state']['blockers'])
        self.b._LOCKED_LOGIN = self.fixture.account.login
        for obj in (self.fixture.account, self.fixture.terminal):
            obj.trade_allowed = False
            r = self.diagnose()
            self.assertIn('ACCOUNT_TRADE_RESTRICTED' if obj is self.fixture.account else 'TERMINAL_TRADE_PERMISSION_OFF', r['permissions']['blockers'])
            self.assertFalse(r['runtime_state']['permission_flags_on'])
            obj.trade_allowed = True

    def test_stop_is_observed_without_clearing_or_persisting_it(self):
        self.b._EMERGENCY_STOP = True
        self.b.persist_stop = Mock(side_effect=AssertionError('No persisted state changes authorized'))
        self.b.release_stop = Mock(side_effect=AssertionError('No STOP recovery authorized'))
        state = self.diagnose()['runtime_state']
        self.assertEqual(state['state'], 'EMERGENCY_STOP'); self.assertEqual(state['code'], 'EMERGENCY_STOP')
        self.assertTrue(self.b._EMERGENCY_STOP)
        self.b.persist_stop.assert_not_called(); self.b.release_stop.assert_not_called()

    def test_exception_does_not_reuse_old_authenticated_state_or_leak_raw_error(self):
        self.assertEqual(self.diagnose()['runtime_state']['authentication'], 'VERIFIED')
        self.m.account_info.side_effect = RuntimeError('PRIVATE password path account')
        result = self.diagnose()
        self.assertEqual(result['permissions']['freshness'], 'REFRESH_FAILED')
        self.assertNotEqual(result['runtime_state']['authentication'], 'VERIFIED')
        self.assertIsNone(result['environment']); self.assertNotIn('PRIVATE', json.dumps(result))

    def test_initialization_availability_is_not_reported_as_recorded_api_success(self):
        result = self.diagnose()
        self.assertTrue(result['terminal_initialized'])  # Compatibility field: observed terminal availability.
        self.assertIsNone(result['initialization_evidence']['result'])
        self.m.initialize.assert_not_called()

    def test_identity_change_between_guard_and_returned_account_snapshot_is_denied(self):
        foreign = copy.copy(self.fixture.account); foreign.login += 1
        self.m.account_info.side_effect = [self.fixture.account, foreign]
        result = self.b.handle_account({})
        self.assertEqual(result['code'], 'ACCOUNT_IDENTITY_UNVERIFIED')
        self.assertNotIn('balance', result); self.assertNotIn(str(foreign.login), json.dumps(result))

    def test_malformed_mode_or_identity_never_becomes_demo_or_verified(self):
        for value in (None, False, True, '0', 0.0, [], {}):
            self.assertIsNone(self.b._account_environment(value))
        for value in (None, True, '123', 123.0):
            self.fixture.account.login = value
            self.assertFalse(self.b._account_matches_binding(self.fixture.account))

    def test_configuration_and_native_permission_values_are_not_mutated_by_diagnostics(self):
        before = (copy.deepcopy(vars(self.fixture.account)), copy.deepcopy(vars(self.fixture.terminal)),
                  copy.deepcopy(self.b.RELEASE_POLICY), self.b._EMERGENCY_STOP,
                  self.b.MT5_MANUAL_CLOSE_ENABLED, self.b.MT5_MANUAL_ORDER_EXECUTION_ENABLED)
        self.diagnose()
        self.assertEqual(before, (vars(self.fixture.account), vars(self.fixture.terminal), self.b.RELEASE_POLICY,
                                 self.b._EMERGENCY_STOP, self.b.MT5_MANUAL_CLOSE_ENABLED,
                                 self.b.MT5_MANUAL_ORDER_EXECUTION_ENABLED))

    def test_missing_transport_authentication_cannot_access_account_or_supervisor(self):
        self.b._BRIDGE_TOKEN = 'mock-installation-token'
        self.b._HTTP_SESSIONS.clear()
        for command in ('account', 'supervisor_status'):
            result = self.b._http_bridge_command(json.dumps({'type': command, 'id': 'audit-no-auth', 'token': 'mock-installation-token'}).encode(), ('127.0.0.1', 1), sid='mock-unauthenticated')
            self.assertEqual(result['code'], 'auth_required')
        self.m.account_info.assert_not_called()

    def test_missing_or_malformed_manual_review_proof_is_denied_without_audit_writes(self):
        session = 'mock-audit-session'
        self.b._DEMO_SNIPER.open_session(session)
        self.addCleanup(self.b._DEMO_SNIPER.close_session, session)
        self.b._SUPERVISOR.audit = Mock(side_effect=AssertionError('No durable record changes authorized'))
        for proof in (None, {}, {'session': session}, []):
            self.b._SUPERVISOR.reviews = {} if proof is None else {'mock-review': proof}
            result = self.b.handle_supervisor({'type': 'supervisor_signoff', '_session': session,
                                              'review_id': 'mock-review', 'confirmed': True})
            self.assertFalse(result['ok']); self.assertNotIn('data', result)
        self.b._SUPERVISOR.audit.assert_not_called()
