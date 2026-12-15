"""local-manual-v2 (owner extension, 15 Dec 2026): pending orders, SL/TP modification,
partial close and pending cancellation from the PC-local app, on DEMO and REAL.

Fake MT5 only: no terminal, network, credentials or broker. A fake acknowledgement proves
the bridge wiring, the previews and the refusals, not broker integration.
"""
import json
import tempfile
import time
import types
import unittest
from pathlib import Path
from unittest.mock import Mock

import test_mt5_bridge_readonly as fixtures

ROOT = Path(__file__).resolve().parents[1]


class LocalManualV2Tests(unittest.TestCase):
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
        b, m = self.b, self.m
        # Production engine flags: generic engines and the release stay OFF; only the local path opens.
        b.MT5_MANUAL_ORDER_EXECUTION_ENABLED = False
        b.MT5_MANUAL_CLOSE_ENABLED = False
        self.assertFalse(b.RELEASE_POLICY['executionAvailable'])
        self.assertEqual(b.LOCAL_MANUAL_POLICY['version'], 'local-manual-v2')
        from accountsession import AccountSessions
        b._ACCOUNT_SESSIONS = AccountSessions()
        m.terminal_info.return_value.name = 'Exness MT5'
        m.terminal_info.return_value.tradeapi_disabled = False
        m.account_info.return_value.trade_expert = True
        m.symbol_info.return_value.trade_freeze_level = 0
        m.TRADE_ACTION_SLTP = 6; m.TRADE_ACTION_MODIFY = 7; m.TRADE_ACTION_REMOVE = 8
        m.TRADE_ACTION_PENDING = 5; m.ORDER_TIME_SPECIFIED = 2
        m.ORDER_TYPE_BUY_LIMIT = 2; m.ORDER_TYPE_SELL_LIMIT = 3; m.ORDER_TYPE_BUY_STOP = 4; m.ORDER_TYPE_SELL_STOP = 5
        m.order_check = Mock(return_value=types.SimpleNamespace(retcode=0))
        self.temp = tempfile.TemporaryDirectory(); self.addCleanup(self.temp.cleanup)
        from ordermanagement import DemoOrderManagement
        self.old_manager = b._ORDER_MANAGEMENT
        b._ORDER_MANAGEMENT = DemoOrderManagement(b.__dict__, Path(self.temp.name) / 'management.jsonl')
        self.manager = b._ORDER_MANAGEMENT
        self.old_auth = b.MT5_AUTH_TEST_MODE; b.MT5_AUTH_TEST_MODE = False
        self.session = 'fixture-local-v2-session'
        self.seq = 0

    def tearDown(self):
        self.b._ORDER_MANAGEMENT = self.old_manager
        self.b.MT5_AUTH_TEST_MODE = self.old_auth
        self.b.MT5_MANUAL_ORDER_EXECUTION_ENABLED = True
        self.b.MT5_MANUAL_CLOSE_ENABLED = True

    # -- helpers -----------------------------------------------------------
    def use_mode(self, environment):
        self.m.account_info.return_value.trade_mode = 0 if environment == 'demo' else 2
        from accountsession import identity, CONSENT
        account, terminal = self.m.account_info(), self.m.terminal_info()
        self.b._ACCOUNT_SESSIONS.revoke(self.session)
        self.b._ACCOUNT_SESSIONS.grant(self.session, identity(account, terminal, environment), CONSENT)

    def intent(self):
        self.seq += 1
        return f'fixtureV2Intent{self.seq:06d}'

    def local(self, **fields):
        return {'_session': self.session, '_local_app': self.b._LOCAL_APP_PEER, **fields}

    def pending_fields(self, environment, **extra):
        fields = {'environment': environment, 'symbol': 'EURUSD', 'order_type': 'BUY_LIMIT', 'entry_price': 95.0,
                  'lots': 0.10, 'sl': 50.0, 'tp': 200.0, 'expires_at': int(time.time()) + 3600}
        fields.update(extra)
        return fields

    def preview_pending(self, environment, **extra):
        return self.b.HANDLERS['preview_pending'](self.local(type='preview_pending', **self.pending_fields(environment, **extra)))

    def place_pending(self, environment, preview_id, **extra):
        return self.b.HANDLERS['place_pending'](self.local(type='place_pending', preview_id=preview_id, confirmed=True,
                                                           intent_id=self.intent(), **self.pending_fields(environment, **extra)))

    def management(self, stage, environment, **fields):
        return self.b.HANDLERS['management_' + stage](self.local(type='management_' + stage, environment=environment,
                                                                 binding=self.b._journal_account_key(), **fields))

    def own_position(self, **extra):
        pos = types.SimpleNamespace(ticket=1001, symbol='US30Cash', magic=self.b.MAGIC, type=self.m.POSITION_TYPE_BUY,
                                    volume=0.06, price_open=100.0, sl=99.0, tp=103.0, profit=0.0, swap=0.0, commission=0.0, fee=0.0)
        for key, value in extra.items():
            setattr(pos, key, value)
        self.m.positions_get.return_value = [pos]
        self.m.order_send = Mock(side_effect=lambda request: types.SimpleNamespace(
            retcode=self.m.TRADE_RETCODE_DONE, request=types.SimpleNamespace(**request), request_id=321,
            price=request.get('price', 0.0), volume=request.get('volume', 0.0), deal=7001, order=request.get('order', 7002)))
        return pos

    # -- read-only facts the Manual Trading Centre uses ------------------------
    def test_quote_reports_mt5_tick_value_names_and_session_facts(self):
        info = self.m.symbol_info.return_value
        info.trade_tick_size, info.trade_tick_value, info.trade_tick_value_loss = 0.001, 0.1, 0.1
        info.bidhigh, info.bidlow, info.price_change = 2660.5, 2640.25, 0.42
        info.trade_freeze_level, info.expiration_mode, info.filling_mode = 0, 15, 2
        self.b.resolve_symbol = lambda requested: 'XAUUSDm'
        reply = self.b.handle_quote({'symbols': ['XAUUSD']})
        q = reply['quotes'][0]
        self.assertEqual((q['tick_size'], q['tick_value'], q['tick_value_loss']), (0.001, 0.1, 0.1))
        self.assertEqual((q['day_high'], q['day_low'], q['price_change_pct']), (2660.5, 2640.25, 0.42))
        self.assertEqual((q['expiration_mode'], q['trade_freeze_level'], q['requested_symbol']), (15, 0, 'XAUUSD'))
        self.m.order_send.assert_not_called()

    def test_first_attr_ignores_missing_bool_and_non_finite_values(self):
        obj = types.SimpleNamespace(a=True, b=float('nan'), c='1.5', d=0.25)
        self.assertEqual(self.b._first_attr(obj, 'missing', 'a', 'b', 'c', 'd'), 0.25)
        self.assertIsNone(self.b._first_attr(types.SimpleNamespace(), 'x'))
        self.assertIsNone(self.b._first_attr(None, 'x'))

    def test_w1_history_is_read_only(self):
        self.m.TIMEFRAME_W1 = 32769
        self.b.resolve_symbol = lambda _s: 'XAUUSDm'
        rows = [{'time': 1_700_000_000 + i * 604800, 'open': 100, 'high': 102, 'low': 99, 'close': 101, 'tick_volume': 5} for i in range(60)]
        self.m.copy_rates_from_pos = Mock(return_value=rows)
        reply = self.b.handle_history({'symbol': 'XAUUSD', 'timeframe': 'W1', 'count': 300})
        self.assertEqual(reply['type'], 'history')
        self.m.copy_rates_from_pos.assert_called_once_with('XAUUSDm', 32769, 0, 300)
        self.assertIn('W1', self.b.handle_history({'symbol': 'XAUUSD', 'timeframe': 'MN1'})['message'])
        self.m.order_send.assert_not_called()

    def test_pending_order_list_reports_expiry_and_magic(self):
        self.m.orders_get = Mock(return_value=[types.SimpleNamespace(ticket=66, symbol='XAUUSDm', type=2, volume_current=0.02, price_open=2640.0,
                                                                     sl=2630.0, tp=2670.0, time_setup=1_800_000_000, time_expiration=1_800_003_600,
                                                                     magic=self.b.MAGIC, comment='')])
        row = self.b.handle_pending_orders({})['list'][0]
        self.assertEqual((row['time_expiration'], row['magic'], row['order_type']), (1_800_003_600, self.b.MAGIC, 'BUY_LIMIT'))

    # -- pending orders ------------------------------------------------------
    def test_pending_preview_then_confirmed_place_on_demo_and_real(self):
        for environment in ('demo', 'real'):
            with self.subTest(environment=environment):
                self.b._MT5_PREVIEWS.clear(); self.m.order_send.reset_mock()
                self.m.order_send.return_value = types.SimpleNamespace(retcode=10008, order=8801, comment='placed', request_id=77)
                self.use_mode(environment)
                preview = self.preview_pending(environment)
                self.assertEqual(preview['type'], 'pending_preview', preview)
                self.assertTrue(preview['local_manual'])
                self.assertEqual((preview['max_lots_per_order'], preview['max_risk_pct'], preview['max_daily_loss_pct']), (0.10, 1.0, 3.0))
                self.assertLessEqual(preview['risk_pct'], 1.0)
                self.m.order_send.assert_not_called()
                placed = self.place_pending(environment, preview['preview_id'])
                self.assertEqual(placed['type'], 'pending_placed', placed)
                self.assertEqual(placed['environment'], environment)
                self.m.order_send.assert_called_once()
                sent = self.m.order_send.call_args.args[0]
                self.assertEqual((sent['action'], sent['type'], sent['volume'], sent['price'], sent['sl'], sent['tp']), (5, 2, 0.10, 95.0, 50.0, 200.0))
                self.assertEqual(sent['type_time'], 2)
                # The same preview can never send twice.
                again = self.place_pending(environment, preview['preview_id'])
                self.assertEqual(again['type'], 'error')
                self.m.order_send.assert_called_once()

    def test_pending_requires_fresh_matching_preview_and_confirmation(self):
        self.use_mode('demo')
        preview = self.preview_pending('demo')
        for extra in [{'confirmed': False}, {'preview_id': ''}, {'preview_id': 'not-a-real-preview-id-000'}]:
            fields = {'preview_id': preview['preview_id'], 'confirmed': True, **extra}
            reply = self.b.HANDLERS['place_pending'](self.local(type='place_pending', intent_id=self.intent(), **{**self.pending_fields('demo'), **fields}))
            self.assertEqual(reply['type'], 'error', extra)
        changed = self.place_pending('demo', self.preview_pending('demo')['preview_id'], entry_price=94.0)
        self.assertIn('changed since preview', changed['message'])
        self.m.order_send.assert_not_called()

    def test_pending_caps_protection_and_one_entry_rule(self):
        self.use_mode('real')
        over_lots = self.preview_pending('real', lots=0.11)
        self.assertEqual(over_lots.get('code'), 'LOT_CAP')
        self.m.account_info.return_value.equity = 500.0
        over_risk = self.preview_pending('real', sl=1.0, tp=400.0)  # 0.10 × 94 = $9.40 > 1 % of $500
        self.assertEqual(over_risk['type'], 'error')
        self.assertIn('exceeds 1% of equity', over_risk['message'])
        self.m.account_info.return_value.equity = 1000.0
        no_stop = self.preview_pending('real', sl=0)
        self.assertEqual(no_stop['type'], 'error')
        self.assertIn('stop-loss AND take-profit', no_stop['message'])
        wrong_side = self.preview_pending('real', entry_price=101.0)
        self.assertIn('BUY_LIMIT entry price must be below', wrong_side['message'])
        market = self.preview_pending('real', order_type='MARKET')
        self.assertEqual(market['code'], 'LOCAL_MANUAL_ACTION_DISABLED')
        self.m.positions_get.return_value = [types.SimpleNamespace(ticket=1, symbol='US30Cash', volume=0.01, type=0, price_open=100.0)]
        busy = self.preview_pending('real')
        self.assertIn('one account-wide position or pending entry', busy['message'])
        self.m.positions_get.return_value = []
        self.m.history_deals_get.return_value = [types.SimpleNamespace(profit=-30.0, commission=0.0, swap=0.0, fee=0.0)]
        daily = self.preview_pending('real')
        self.assertIn('daily-loss limit reached (3.0%', daily['message'])
        self.m.order_send.assert_not_called()

    def test_pending_expiry_gtc_needs_broker_support_and_bounded_time(self):
        self.use_mode('demo')
        self.m.symbol_info.return_value.expiration_mode = 4
        gtc = self.preview_pending('demo', expires_at=None)
        self.assertIn('good-till-cancelled', gtc['message'])
        too_far = self.preview_pending('demo', expires_at=int(time.time()) + 40 * 86400)
        self.assertIn('30 days', too_far['message'])
        self.m.symbol_info.return_value.expiration_mode = 5
        ok = self.preview_pending('demo', expires_at=None)
        self.assertEqual(ok['type'], 'pending_preview', ok)
        self.assertEqual(ok['expiration'], 0)
        self.m.order_send.return_value = types.SimpleNamespace(retcode=10008, order=8802, comment='placed', request_id=78)
        placed = self.place_pending('demo', ok['preview_id'], expires_at=None)
        self.assertEqual(placed['type'], 'pending_placed', placed)
        self.assertEqual(self.m.order_send.call_args.args[0]['type_time'], 0)
        self.assertNotIn('expiration', self.m.order_send.call_args.args[0])

    def test_pending_unknown_outcome_latches_and_is_never_retried(self):
        self.use_mode('demo')
        preview = self.preview_pending('demo')
        self.m.order_send.side_effect = RuntimeError('simulated IPC loss')
        intent = self.intent()
        msg = self.local(type='place_pending', preview_id=preview['preview_id'], confirmed=True, intent_id=intent, **self.pending_fields('demo'))
        first = self.b.HANDLERS['place_pending'](msg)
        self.assertIn('uncertain', first['message'])
        self.assertTrue(self.b._MT5_ORDER_UNCERTAIN)
        self.assertEqual(self.b.HANDLERS['place_pending'](msg), first)
        self.assertEqual(self.m.order_send.call_count, 1)
        self.assertEqual(self.preview_pending('demo')['type'], 'error')

    def test_pending_mode_mismatch_and_non_local_callers_are_refused(self):
        self.use_mode('demo')
        self.assertEqual(self.preview_pending('real')['code'], 'ACCOUNT_MODE_MISMATCH')
        for marker in [None, True, 'local']:
            msg = {'_session': self.session, '_local_app': marker, 'type': 'preview_pending', **self.pending_fields('demo')}
            self.assertIn(self.b.HANDLERS['preview_pending'](msg).get('code'), {'FINANCIAL_TRANSACTIONS_DISABLED', 'RELEASE_EXECUTION_UNAVAILABLE'})
        forged = self.b.handle_pending_preview({**self.pending_fields('demo'), '_local_manual': True})
        self.assertEqual(forged['type'], 'error')
        self.m.order_send.assert_not_called()

    # -- guarded management (modify / partial close / cancel) ---------------------
    def test_modify_partial_close_and_cancel_on_real_through_local_path(self):
        self.use_mode('real')
        self.own_position()
        preview = self.management('preview', 'real', action='modify_position', ticket=1001, sl=99.5, tp=104.0)
        self.assertTrue(preview['ok'], preview)
        self.assertTrue(preview['data']['local_manual'])
        self.m.order_send.assert_not_called()
        done = self.management('submit', 'real', action='modify_position', intent_id=preview['data']['intent_id'], confirmed=True)
        self.assertTrue(done['ok'], done)
        self.assertEqual(done['data']['status'], 'ACKNOWLEDGED')
        self.assertEqual(done['data']['path'], 'local-manual')
        self.assertEqual(self.m.order_send.call_args.args[0]['action'], 6)
        part = self.management('preview', 'real', action='partial_close', ticket=1001, lots=0.02)
        self.assertTrue(part['ok'], part)
        sent = self.management('submit', 'real', action='partial_close', intent_id=part['data']['intent_id'], confirmed=True)
        self.assertEqual(sent['data']['status'], 'ACKNOWLEDGED', sent)
        self.assertEqual(self.m.order_send.call_args.args[0]['volume'], 0.02)
        pending = types.SimpleNamespace(ticket=2001, symbol='US30Cash', magic=self.b.MAGIC, type=self.m.ORDER_TYPE_BUY_LIMIT,
                                        volume_current=0.03, price_open=95.0, sl=90.0, tp=110.0, time_expiration=0)
        self.m.orders_get.return_value = [pending]
        cancel = self.management('preview', 'real', action='cancel_pending', ticket=2001)
        self.assertTrue(cancel['ok'], cancel)
        removed = self.management('submit', 'real', action='cancel_pending', intent_id=cancel['data']['intent_id'], confirmed=True)
        self.assertEqual(removed['data']['status'], 'ACKNOWLEDGED', removed)
        self.assertEqual(self.m.order_send.call_args.args[0]['action'], 8)
        self.assertEqual(self.m.order_send.call_count, 3)

    def test_management_refuses_risk_increase_mismatch_and_unconfirmed(self):
        self.use_mode('demo')
        self.own_position()
        widen = self.management('preview', 'demo', action='modify_position', ticket=1001, sl=98.0, tp=104.0)
        self.assertEqual(widen['code'], 'STOP_RISK_INCREASE_FORBIDDEN')
        remove = self.management('preview', 'demo', action='modify_position', ticket=1001, sl=0, tp=104.0)
        self.assertEqual(remove['code'], 'PROTECTION_REMOVAL_FORBIDDEN')
        remainder = self.management('preview', 'demo', action='partial_close', ticket=1001, lots=0.055)
        self.assertEqual(remainder['code'], 'CLOSE_VOLUME_INVALID')
        foreign = self.own_position(magic=12345)
        self.assertEqual(self.management('preview', 'demo', action='partial_close', ticket=1001, lots=0.02)['code'], 'POSITION_OWNERSHIP_UNVERIFIED')
        foreign.magic = self.b.MAGIC
        preview = self.management('preview', 'demo', action='partial_close', ticket=1001, lots=0.02)
        unconfirmed = self.management('submit', 'demo', action='partial_close', intent_id=preview['data']['intent_id'])
        self.assertEqual(unconfirmed['code'], 'MANUAL_CONFIRMATION_REQUIRED')
        other_action = self.management('submit', 'demo', action='modify_position', intent_id=preview['data']['intent_id'], confirmed=True)
        self.assertEqual(other_action['code'], 'PREVIEW_PATH_OR_ACTION_CHANGED')
        self.assertEqual(self.management('preview', 'real', action='partial_close', ticket=1001, lots=0.02)['code'], 'ACCOUNT_MODE_MISMATCH')
        self.m.order_send.assert_not_called()

    def test_management_without_local_marker_stays_on_the_closed_release_path(self):
        self.use_mode('demo')
        self.own_position()
        for marker in [None, True, 'local']:
            msg = {'_session': self.session, '_local_app': marker, 'type': 'management_preview', 'environment': 'demo',
                   'binding': self.b._journal_account_key(), 'action': 'partial_close', 'ticket': 1001, 'lots': 0.02}
            self.assertIn(self.b.HANDLERS['management_preview'](msg).get('code'), {'FINANCIAL_TRANSACTIONS_DISABLED', 'RELEASE_EXECUTION_UNAVAILABLE'})
        # The engine itself refuses a forged grant (plain True is not the bridge's private marker).
        direct = self.manager.run({'type': 'management_preview', 'environment': 'real', '_session': self.session, '_local_manual': True,
                                   'binding': self.b._journal_account_key(), 'action': 'partial_close', 'ticket': 1001, 'lots': 0.02})
        self.assertEqual(direct['code'], 'RELEASE_EXECUTION_UNAVAILABLE')
        self.m.order_send.assert_not_called()

    def test_unknown_management_action_is_not_enabled(self):
        self.use_mode('demo')
        reply = self.management('preview', 'demo', action='reverse_position', ticket=1001)
        self.assertEqual(reply['code'], 'LOCAL_MANUAL_ACTION_DISABLED')

    def test_v1_policy_still_loads_narrowly_and_v2_cannot_be_widened(self):
        raw = json.loads((ROOT / 'bridge/manual_execution_policy.json').read_text())
        v1 = {**raw, 'schema': 'aurum-local-manual-execution-v1', 'version': 'local-manual-v1', 'actions': ['order', 'close'],
              'orderTypes': ['MARKET'], 'pendingOrders': False, 'modifications': False}
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'v1.json'; path.write_text(json.dumps(v1))
            loaded = self.b._load_local_manual_policy(str(path))
            self.assertTrue(loaded['enabled'])
            self.assertEqual(loaded['orderTypes'], ('MARKET',))
            for bad in [{**raw, 'maxLotsPerOrder': 0.2}, {**raw, 'maxDailyLossPct': 3.5}, {**raw, 'oneClick': True},
                        {**raw, 'automaticClosures': True}, {**raw, 'actions': raw['actions'] + ['sniper_execute']}]:
                path = Path(tmp) / 'bad.json'; path.write_text(json.dumps(bad))
                self.assertFalse(self.b._load_local_manual_policy(str(path))['enabled'], bad)


if __name__ == '__main__':
    unittest.main()
