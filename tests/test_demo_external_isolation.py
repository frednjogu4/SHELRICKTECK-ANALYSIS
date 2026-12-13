"""External DEMO-boundary regression. Fake MT5 only; no terminal/network/data."""
import unittest
from unittest.mock import Mock, patch
import test_mt5_bridge_readonly as fixtures

class DemoExternalIsolationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        fixtures.ExnessBridgeDemoSafetyTests.setUpClass()

    @classmethod
    def tearDownClass(cls):
        fixtures.ExnessBridgeDemoSafetyTests.tearDownClass()

    def setUp(self):
        self.fixture = fixtures.ExnessBridgeDemoSafetyTests()
        self.fixture.setUp()
        self.b, self.m = self.fixture.bridge, self.fixture.fake_mt5

    def tearDown(self):
        self.m.order_send.assert_not_called()

    def test_real_external_commands_never_reach_dispatch_under_hypothetically_open_release(self):
        self.m.account_info.return_value.trade_mode = self.m.ACCOUNT_TRADE_MODE_REAL
        # Neither a release flag nor a client DEMO claim can relabel an actual REAL account.
        with patch.dict(self.b.RELEASE_POLICY, {'executionAvailable': True}), patch.object(self.b, 'REAL_EXECUTION_DISABLED', False):
            for command in self.b._MUTATING_COMMANDS:
                inner = Mock(side_effect=AssertionError('No REAL dispatch'))
                result = self.b._release_guard(command, inner)({'environment':'demo','confirmed':True})
                self.assertEqual(result['code'], 'DEMO_ACCOUNT_REQUIRED', command)
                inner.assert_not_called()

    def test_actual_registry_rejects_real_before_internal_order_close_pending_or_sniper(self):
        self.m.account_info.return_value.trade_mode = self.m.ACCOUNT_TRADE_MODE_REAL
        with patch.dict(self.b.RELEASE_POLICY, {'executionAvailable': True}), patch.object(self.b, 'REAL_EXECUTION_DISABLED', False):
            for command in self.b._MUTATING_COMMANDS:
                result = self.b.HANDLERS[command]({'type':command,'environment':'demo','confirmed':True,'confirmed_demo':True})
                self.assertIn(result['code'], {'FINANCIAL_TRANSACTIONS_DISABLED','DEMO_ACCOUNT_REQUIRED'}, command)

    def test_demo_one_click_and_missing_preview_cannot_dispatch(self):
        with patch.dict(self.b.RELEASE_POLICY, {'executionAvailable': True}):
            for request in [{'confirmed':True,'direct':True}, {'confirmed':True}, {'confirmed':True,'preview_id':'fixture-preview-12345','demo_daily_loss_override':True}]:
                inner = Mock(side_effect=AssertionError('No unreviewed DEMO send'))
                result = self.b._release_guard('order', inner)(request)
                self.assertEqual(result['code'], 'MANUAL_PREVIEW_REQUIRED')
                inner.assert_not_called()

    def test_disconnected_or_changed_identity_blocks_before_dispatch(self):
        with patch.dict(self.b.RELEASE_POLICY, {'executionAvailable': True}):
            for kind in ['disconnected','identity','STOP']:
                self.fixture.setUp()
                if kind == 'disconnected': self.m.terminal_info.return_value.connected = False
                if kind == 'identity': self.m.account_info.return_value.login += 1
                if kind == 'STOP': self.b._EMERGENCY_STOP = True
                inner = Mock(side_effect=AssertionError('No dispatch'))
                result = self.b._release_guard('close', inner)({'environment':'demo','confirmed':True})
                self.assertEqual(result['code'], 'DEMO_ACCOUNT_REQUIRED')
                inner.assert_not_called()
