"""Safety prerequisites only. Fake MT5; no terminal, broker or financial action.

The release remains disabled. Isolated engine flags are controlled by the
existing fixture, never by deployment configuration or the test caller.
"""
import unittest
from unittest.mock import patch
import test_mt5_bridge_readonly as fixtures


class ManualPreparationTests(unittest.TestCase):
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
        self.original_generation = self.b._STOP_GENERATION
        self.addCleanup(setattr, self.b, '_STOP_GENERATION', self.original_generation)
        self.addCleanup(setattr, self.b, 'REAL_EXECUTION_DISABLED', True)

    def request(self, **extra):
        return self.fixture.demo_request(**extra)

    def preview(self, environment='demo'):
        if environment == 'real':
            # Fake engine scenario only: production REAL lock is not changed.
            self.b.REAL_EXECUTION_DISABLED = False
            self.m.account_info.return_value.trade_mode = self.m.ACCOUNT_TRADE_MODE_REAL
        result = self.b.handle_order_preview(self.request(environment=environment))
        self.assertEqual(result['type'], 'order_preview', result)
        self.m.order_send.assert_not_called()
        return result['preview_id']

    def submit(self, preview_id, environment='demo'):
        return self.b.handle_order(self.request(environment=environment,
            preview_id=preview_id, confirmed=True, intent_id='manualPreviewTest123456'))

    def test_preview_cannot_be_transferred_to_a_different_verified_account_in_either_mode(self):
        for environment in ['demo', 'real']:
            with self.subTest(environment=environment):
                self.fixture.setUp()
                self.b.REAL_EXECUTION_DISABLED = True
                preview_id = self.preview(environment)
                self.b._LOCKED_LOGIN = 54321
                self.m.account_info.return_value.login = 54321
                result = self.submit(preview_id, environment)
                self.assertEqual(result['type'], 'error', result)
                self.assertIn('PREVIEW_BINDING_CHANGED', result.get('code', ''))
                self.m.order_send.assert_not_called()

    def test_preview_from_an_earlier_stop_generation_cannot_authorize_a_send(self):
        preview_id = self.preview()
        self.b._STOP_GENERATION += 1  # Simulate intervening STOP; never reset a real latch.
        result = self.submit(preview_id)
        self.assertEqual(result.get('code'), 'PREVIEW_BINDING_CHANGED', result)
        self.m.order_send.assert_not_called()

    def test_legacy_preview_missing_binding_fails_closed(self):
        preview_id = self.preview()
        self.b._MT5_PREVIEWS[preview_id].pop('account_binding', None)
        result = self.submit(preview_id)
        self.assertEqual(result.get('code'), 'PREVIEW_BINDING_CHANGED', result)
        self.m.order_send.assert_not_called()

    def test_external_registry_allows_one_click_only_with_an_explicit_intent(self):
        # Exercise the actual dispatch wrapper, not a new test-only API.
        # One-click is an authorised route, but only behind a per-order intent id.
        with patch.dict(self.b.RELEASE_POLICY, {'executionAvailable': True}):
            result = self.b.HANDLERS['order'](self.request(direct=True, confirmed=True,
                intent_id='directManualTest123456'))
        self.assertEqual(result['type'], 'filled', result)
        self.assertEqual(result['direct'], True)
        self.assertEqual(self.m.order_send.call_count, 1)

    def test_one_click_without_an_intent_never_reaches_the_broker(self):
        with patch.dict(self.b.RELEASE_POLICY, {'executionAvailable': True}):
            result = self.b.HANDLERS['order']({'type': 'order', 'symbol': 'US30Cash',
                'side': 'BUY', 'volume': 100.0, 'environment': 'demo',
                'confirmed': True, 'direct': True})
        self.assertEqual(result.get('code'), 'MANUAL_INTENT_REQUIRED', result)
        self.m.order_send.assert_not_called()

    def test_external_registry_rejects_loss_override_even_if_a_future_release_is_authorized(self):
        preview_id = self.preview()
        with patch.dict(self.b.RELEASE_POLICY, {'executionAvailable': True}):
            result = self.b.HANDLERS['order'](self.request(preview_id=preview_id,
                confirmed=True, intent_id='manualOverrideTest12345', demo_daily_loss_override=True))
        # The DEMO daily-loss override stays blocked at the registry in every
        # release state: loss protection cannot be waved through from a message.
        self.assertEqual(result.get('code'), 'MANUAL_INTENT_REQUIRED', result)
        self.m.order_send.assert_not_called()

    def test_unchanged_confirmed_preview_reaches_only_the_fake_broker_once_in_both_modes(self):
        for environment in ['demo', 'real']:
            with self.subTest(environment=environment):
                self.fixture.setUp()
                self.b.REAL_EXECUTION_DISABLED = True
                preview_id = self.preview(environment)
                result = self.submit(preview_id, environment)
                self.assertEqual(result['type'], 'filled', result)
                self.assertEqual(result['environment'], environment)
                self.m.order_send.assert_called_once()
                again = self.submit(preview_id, environment)
                self.assertEqual(again, result)
                self.m.order_send.assert_called_once()

    def test_binding_change_after_final_margin_calculation_still_blocks_before_send(self):
        preview_id = self.preview()
        self.m.order_calc_margin.reset_mock()
        def margin(*_args):
            if self.m.order_calc_margin.call_count == 4:
                self.b._LOCKED_LOGIN = 54321
                self.m.account_info.return_value.login = 54321
            return 10.0
        self.m.order_calc_margin.side_effect = margin
        result = self.submit(preview_id)
        self.assertEqual(self.m.order_calc_margin.call_count, 4)
        self.assertEqual(result.get('code'), 'PREVIEW_BINDING_CHANGED', result)
        self.m.order_send.assert_not_called()

    def test_closing_the_policy_still_refuses_every_order_at_the_registry(self):
        # This is the operator's emergency brake. Whatever the shipped policy
        # says, flipping executionAvailable back to False must make the registry
        # refuse every mutating command again, with no code change and no restart
        # path that could bypass it.
        with patch.dict(self.b.RELEASE_POLICY, {'executionAvailable': False}):
            for direct in (True, False):
                result = self.b.HANDLERS['order'](self.request(direct=direct, confirmed=True,
                    intent_id='disabledRelease1234567', preview_id='synthetic-not-issued'))
                self.assertEqual(result['code'], 'RELEASE_EXECUTION_UNAVAILABLE', (direct, result))
        self.assertTrue(self.b.REAL_EXECUTION_DISABLED)
        self.m.order_send.assert_not_called()
        self.m.order_send.assert_not_called()


if __name__ == '__main__':
    unittest.main()
