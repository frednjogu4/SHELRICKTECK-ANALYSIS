"""Several DEMO positions for manual (preview-confirmed) orders — owner request 21 Dec 2026.

The owner's Sniper control "Max open positions" (1-10, raised only with SET POSITIONS <n>) now also
applies to protected manual entries on a verified DEMO account in the PC-local app:
  - REAL and every non-local path keep one account-wide position;
  - one position per market; a pending order still blocks;
  - the day stays inside the daily loss stop even if every open stop and the new stop are hit;
  - an open position without a stop blocks (its risk is unknown).

Fake MT5 only: no terminal, network, credentials or broker.
"""
import types
import unittest

import test_mt5_bridge_readonly as fixtures


def position(symbol, ticket, sl=95.0, volume=0.10, price=100.0, profit=0.0, kind=0):
    return types.SimpleNamespace(ticket=ticket, symbol=symbol, volume=volume, type=kind, price_open=price,
                                 price_current=price, sl=sl, tp=0.0, profit=profit, swap=0.0, commission=0.0, fee=0.0, magic=0)


class ManualDemoMultiPositionTests(unittest.TestCase):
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
        b = self.b
        b.MT5_MANUAL_ORDER_EXECUTION_ENABLED = False
        b.MT5_MANUAL_CLOSE_ENABLED = False
        from accountsession import AccountSessions
        b._ACCOUNT_SESSIONS = AccountSessions()
        self.m.terminal_info.return_value.name = 'Exness MT5'
        self.session = 'fixture-multi-session'
        self.seq = 0
        self.old_cap = b._AUTOTRADER.sniper.get('max_positions', 1)
        self.addCleanup(lambda: b._AUTOTRADER.sniper.__setitem__('max_positions', self.old_cap))

    def tearDown(self):
        self.b.MT5_MANUAL_ORDER_EXECUTION_ENABLED = True
        self.b.MT5_MANUAL_CLOSE_ENABLED = True

    def use_mode(self, environment):
        self.m.account_info.return_value.trade_mode = 0 if environment == 'demo' else 2
        from accountsession import identity, CONSENT
        account, terminal = self.m.account_info(), self.m.terminal_info()
        self.b._ACCOUNT_SESSIONS.revoke(self.session)
        self.b._ACCOUNT_SESSIONS.grant(self.session, identity(account, terminal, environment), CONSENT)

    def local(self, **fields):
        return {'_session': self.session, '_local_app': self.b._LOCAL_APP_PEER, **fields}

    def fields(self, environment, **extra):
        f = {'environment': environment, 'symbol': 'EURUSD', 'side': 'BUY', 'volume': 10.0, 'lots': 0.10, 'sl': 50.0, 'tp': 250.0}
        f.update(extra)
        return f

    def preview(self, environment, **extra):
        return self.b.HANDLERS['preview_order'](self.local(type='preview_order', **self.fields(environment, **extra)))

    def submit(self, environment, preview_id):
        self.seq += 1
        return self.b.HANDLERS['order'](self.local(type='order', preview_id=preview_id, confirmed=True,
                                                   intent_id=f'fixtureMultiIntent{self.seq:06d}', **self.fields(environment)))

    def cap(self, n):
        self.b._AUTOTRADER.sniper['max_positions'] = n

    def test_default_cap_keeps_one_account_wide_position(self):
        self.use_mode('demo')
        self.m.positions_get.return_value = [position('EURUSDm', 1)]
        reply = self.preview('demo')
        self.assertEqual(reply['type'], 'error')
        self.assertIn('one account-wide position or pending entry', reply['message'])
        self.m.order_send.assert_not_called()

    def test_owner_cap_allows_a_second_market_and_the_order_reaches_the_broker_once(self):
        self.use_mode('demo')
        self.cap(3)
        self.m.positions_get.return_value = [position('EURUSDm', 1)]
        preview = self.preview('demo')
        self.assertEqual(preview['type'], 'order_preview', preview)
        filled = self.submit('demo', preview['preview_id'])
        self.assertEqual(filled['type'], 'filled', filled)
        self.assertEqual(filled['max_open_positions'], 3)
        self.m.order_send.assert_called_once()

    def test_one_position_per_market(self):
        self.use_mode('demo')
        self.cap(3)
        self.m.positions_get.return_value = [position('US30Cash', 1)]  # the fixture resolves every request to US30Cash
        reply = self.preview('demo')
        self.assertIn('US30Cash already has an open position', reply['message'])
        self.m.order_send.assert_not_called()

    def test_open_position_without_stop_blocks(self):
        self.use_mode('demo')
        self.cap(3)
        self.m.positions_get.return_value = [position('EURUSDm', 1, sl=0.0)]
        reply = self.preview('demo')
        self.assertIn('has no stop-loss', reply['message'])
        self.m.order_send.assert_not_called()

    def test_combined_worst_case_must_stay_inside_the_daily_loss_stop(self):
        self.use_mode('demo')
        self.cap(5)
        # Open BUY 1.0 lot at 100 with its stop at 80: 20.00 further loss. New trade: 0.10 × (100-50) = 5.00. Limit 3 % of 1000 = 30.
        self.m.positions_get.return_value = [position('XAUUSDm', 1, sl=80.0, volume=1.0)]
        self.assertEqual(self.preview('demo')['type'], 'order_preview')
        self.m.history_deals_get.return_value = [types.SimpleNamespace(profit=-6.0, commission=0.0, swap=0.0, fee=0.0)]
        reply = self.preview('demo')  # 6 realised + 20 + 5 = 31 > 30
        self.assertEqual(reply['type'], 'error')
        self.assertIn('Combined risk too high', reply['message'])
        self.assertIn('31.00', reply['message'])
        # A floating loss counts too.
        self.m.history_deals_get.return_value = []
        self.m.positions_get.return_value = [position('XAUUSDm', 1, sl=80.0, volume=1.0, profit=-6.0)]
        self.assertIn('Combined risk too high', self.preview('demo')['message'])
        self.m.order_send.assert_not_called()

    def test_cap_is_enforced_and_pending_orders_still_block(self):
        self.use_mode('demo')
        self.cap(2)
        self.m.positions_get.return_value = [position('EURUSDm', 1), position('XAUUSDm', 2)]
        reply = self.preview('demo')
        self.assertEqual(reply['type'], 'error')
        self.assertIn('2', reply['message'])
        self.m.positions_get.return_value = []
        self.m.orders_get.return_value = [types.SimpleNamespace(ticket=7, symbol='EURUSDm')]
        self.assertIn('one account-wide position or pending entry', self.preview('demo')['message'])
        self.m.order_send.assert_not_called()

    def test_real_keeps_one_position_whatever_the_demo_setting(self):
        self.use_mode('real')
        self.cap(5)
        self.m.positions_get.return_value = [position('EURUSDm', 1)]
        reply = self.preview('real')
        self.assertIn('one account-wide position or pending entry', reply['message'])
        self.assertEqual(self.b._manual_position_cap({'environment': 'real'}), 1)
        self.m.order_send.assert_not_called()

    def test_non_local_callers_and_invalid_settings_fall_back_to_one(self):
        self.use_mode('demo')
        self.cap(4)
        self.assertEqual(self.b._manual_position_cap({'environment': 'demo'}), 1)  # no local-manual grant
        for bad in (0, 11, True, '3', None):
            self.cap(bad)
            self.assertEqual(self.b._demo_position_setting(), 1, bad)
        self.cap(4)
        self.assertEqual(self.b._demo_position_setting(), 4)


if __name__ == '__main__':
    unittest.main()
