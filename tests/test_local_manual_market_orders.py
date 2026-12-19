"""Owner-authorized LOCAL manual market orders (open + close) through the real registry.

Fake MT5 only: no terminal, network, credentials or broker. A fake fill proves the
bridge wiring and the refusals, not broker integration.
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
LOCAL_ORIGIN = 'http://127.0.0.1:8788'


class LocalManualMarketOrderTests(unittest.TestCase):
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
        # Production engine flags: the generic engines stay OFF; only the local path opens.
        b.MT5_MANUAL_ORDER_EXECUTION_ENABLED = False
        b.MT5_MANUAL_CLOSE_ENABLED = False
        self.assertTrue(b.REAL_EXECUTION_DISABLED)
        self.assertTrue(b.ACCOUNT_MODE_ONLY)
        self.assertFalse(b.RELEASE_POLICY['executionAvailable'])
        from accountsession import AccountSessions
        b._ACCOUNT_SESSIONS = AccountSessions()
        self.m.terminal_info.return_value.name = 'Exness MT5'
        self.session = 'fixture-local-session'
        self.seq = 0

    def tearDown(self):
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
        return f'fixtureLocalIntent{self.seq:06d}'

    def local(self, **fields):
        return {'_session': self.session, '_local_app': self.b._LOCAL_APP_PEER, **fields}

    def order_fields(self, environment, **extra):
        fields = {'environment': environment, 'symbol': 'EURUSD', 'side': 'BUY', 'volume': 10.0,
                  'lots': 0.10, 'sl': 50.0, 'tp': 250.0}
        fields.update(extra)
        return fields

    def preview(self, environment, **extra):
        return self.b.HANDLERS['preview_order'](self.local(type='preview_order', **self.order_fields(environment, **extra)))

    def submit(self, environment, preview_id, **extra):
        return self.b.HANDLERS['order'](self.local(type='order', preview_id=preview_id, confirmed=True,
                                                   intent_id=self.intent(), **self.order_fields(environment, **extra)))

    # -- policy -------------------------------------------------------------
    def test_policy_is_manual_local_and_capped(self):
        policy = self.b.LOCAL_MANUAL_POLICY
        self.assertTrue(policy['enabled'])
        self.assertEqual(policy['environments'], ('demo', 'real'))
        # local-manual-v2 (owner extension, 15 Dec 2026): pending, modify, partial close, cancel pending.
        self.assertEqual(policy['version'], 'local-manual-v2')
        self.assertEqual(policy['actions'], ('order', 'close', 'pending', 'modify', 'partial_close', 'cancel_pending'))
        self.assertEqual(policy['orderTypes'], ('MARKET', 'BUY_LIMIT', 'SELL_LIMIT', 'BUY_STOP', 'SELL_STOP'))
        self.assertEqual((policy['maxLotsPerOrder'], policy['maxRiskPct'], policy['maxDailyLossPct']), (0.10, 1.0, 3.0))
        raw = json.loads((ROOT / 'bridge/manual_execution_policy.json').read_text())
        for flag in ('automaticEntries', 'automaticClosures', 'oneClick'):
            self.assertIs(raw[flag], False, flag)
        for flag in ('pendingOrders', 'modifications', 'partialClose', 'cancelPending'):
            self.assertIs(raw[flag], True, flag)
        # Hosted/server release and the bridge release stay ANALYSIS_ONLY.
        for path in ('server/lib/release_policy.json', 'bridge/release_policy.json'):
            release = json.loads((ROOT / path).read_text())
            self.assertEqual(release['mode'], 'ANALYSIS_ONLY', path)
            self.assertFalse(release['executionAvailable'], path)
            self.assertFalse(release['automaticEntries'], path)
            self.assertFalse(release['automaticClosures'], path)
        self.assertTrue(self.b.AUTOMATION_REPAIR_LOCK)
        self.assertFalse(self.b._demo_auto_scope())

    def test_edited_or_malformed_policy_fails_closed_and_cannot_raise_caps(self):
        raw = json.loads((ROOT / 'bridge/manual_execution_policy.json').read_text())
        variants = [
            {**raw, 'maxLotsPerOrder': 0.5}, {**raw, 'maxRiskPct': 2}, {**raw, 'maxDailyLossPct': 10},
            {**raw, 'automaticEntries': True}, {**raw, 'automaticClosures': True}, {**raw, 'oneClick': True},
            {**raw, 'actions': ['order', 'close', 'place_pending']}, {**raw, 'actions': ['order', 'close', 'sniper_execute']},
            {**raw, 'actions': ['order', 'order']}, {**raw, 'actions': []}, {**raw, 'localAppOrigins': ['https://evil.example']},
            {**raw, 'enabled': 'yes'}, {**raw, 'orderTypes': ['MARKET', 'LIMIT']}, {**raw, 'orderTypes': ['MARKET']},
            {**raw, 'maxRiskPct': True}, {**raw, 'pendingOrders': False}, {**raw, 'modifications': 'yes'},
            {**raw, 'partialClose': None}, {**raw, 'version': 'local-manual-v3'}, {**raw, 'schema': 'aurum-local-manual-execution-v1'},
            {**raw, 'environments': ['demo', 'live']}, {**raw, 'automaticEntries': None},
        ]
        with tempfile.TemporaryDirectory() as tmp:
            for index, variant in enumerate(variants):
                path = Path(tmp) / f'p{index}.json'
                path.write_text(json.dumps(variant))
                loaded = self.b._load_local_manual_policy(str(path))
                if loaded['enabled']:
                    self.fail(f'variant {index} should fail closed: {loaded}')
            bad = Path(tmp) / 'bad.json'
            bad.write_text('{not json')
            self.assertFalse(self.b._load_local_manual_policy(str(bad))['enabled'])
            self.assertFalse(self.b._load_local_manual_policy(str(Path(tmp) / 'missing.json'))['enabled'])

    def test_local_app_context_requires_loopback_peer_and_8788_origin(self):
        ctx = self.b._local_app_context
        marker = self.b._LOCAL_APP_PEER
        self.assertIs(ctx(('127.0.0.1', 5000), 'http://127.0.0.1:8788'), marker)
        self.assertIs(ctx(('::1', 5000), 'http://localhost:8788/'), marker)
        for peer, origin in [(('192.168.1.20', 1), LOCAL_ORIGIN), (('10.0.0.2', 1), LOCAL_ORIGIN),
                             (('127.0.0.1', 1), 'https://cloudflare-staging.frednjogu4.workers.dev'),
                             (('127.0.0.1', 1), 'http://127.0.0.1:5173'), (('127.0.0.1', 1), 'http://127.0.0.1:8787'),
                             (('127.0.0.1', 1), None), (('127.0.0.1', 1), ''), (None, LOCAL_ORIGIN), (('', 1), LOCAL_ORIGIN),
                             (('localhost', 1), LOCAL_ORIGIN)]:
            self.assertIsNone(ctx(peer, origin), (peer, origin))

    def test_capability_is_reported_only_to_the_local_app(self):
        local = self.b._transport_manual_capability({'_local_app': self.b._LOCAL_APP_PEER})
        self.assertTrue(local['enabled'])
        self.assertEqual(local['max_lots_per_order'], 0.10)
        self.assertFalse(local['automatic_entries'])
        self.assertFalse(local['automatic_closures'])
        self.assertFalse(local['one_click'])
        self.assertTrue(local['pending_orders'])
        self.assertTrue(local['modifications'])
        self.assertEqual(local['version'], 'local-manual-v2')
        for msg in [{}, {'_local_app': True}, {'_local_app': 'local'}, None]:
            self.assertFalse(self.b._transport_manual_capability(msg)['enabled'])

    # -- open + close in both modes ------------------------------------------
    def test_demo_and_real_preview_confirm_and_close_reach_the_fake_broker_once(self):
        for environment in ('demo', 'real'):
            with self.subTest(environment=environment):
                self.fixture.setUp()
                self.b.MT5_MANUAL_ORDER_EXECUTION_ENABLED = False
                self.b.MT5_MANUAL_CLOSE_ENABLED = False
                self.m.terminal_info.return_value.name = 'Exness MT5'
                self.use_mode(environment)
                preview = self.preview(environment)
                self.assertEqual(preview['type'], 'order_preview', preview)
                self.assertTrue(preview['local_manual'])
                self.assertEqual((preview['max_lots_per_order'], preview['max_risk_pct'], preview['max_daily_loss_pct']), (0.10, 1.0, 3.0))
                self.m.order_send.assert_not_called()
                filled = self.submit(environment, preview['preview_id'])
                self.assertEqual(filled['type'], 'filled', filled)
                self.assertEqual(filled['environment'], environment)
                self.assertFalse(filled['direct'])
                self.m.order_send.assert_called_once()
                sent = self.m.order_send.call_args.args[0]
                self.assertEqual((sent['volume'], sent['sl'], sent['tp']), (0.10, 50.0, 250.0))
                # Close the (fake) open position by ticket with explicit confirmation.
                self.m.order_send.reset_mock()
                self.m.positions_get.return_value = [types.SimpleNamespace(ticket=9001, symbol='US30Cash', volume=0.10, type=0,
                                                                           price_open=100.0, profit=1.0, swap=0.0, commission=0.0, fee=0.0)]
                closed = self.b.HANDLERS['close'](self.local(type='close', environment=environment, ticket=9001,
                                                             confirmed=True, intent_id=self.intent()))
                self.assertEqual(closed['type'], 'closed', closed)
                self.m.order_send.assert_called_once()
                self.assertEqual(self.m.order_send.call_args.args[0]['position'], 9001)
                self.m.positions_get.return_value = []

    # -- caps -------------------------------------------------------------------
    def test_lot_cap_is_refused_not_rounded(self):
        self.use_mode('demo')
        reply = self.preview('demo', lots=0.11)
        self.assertEqual(reply['type'], 'error')
        self.assertIn('0.1-lot per-order cap', reply['message'])
        reply = self.preview('demo', lots=None, volume=5000.0, sl=99.0, tp=103.0)  # ≈50 lots by notional
        self.assertEqual(reply['type'], 'error')
        self.assertIn('per-order cap', reply['message'])
        self.m.order_send.assert_not_called()

    def test_one_percent_risk_cap_applies_instead_of_the_quarter_percent_default(self):
        self.use_mode('real')
        within = self.preview('real', sl=50.0, tp=250.0)  # 0.10 lots × 50 = $5 → 0.625 % buffered
        self.assertEqual(within['type'], 'order_preview', within)
        self.assertGreater(within['risk_pct'], 0.25)
        over = self.preview('real', sl=10.0, tp=400.0)  # $9 → 1.125 % buffered
        self.assertEqual(over['type'], 'error')
        self.assertIn('1.00%', over['message'])
        self.m.order_send.assert_not_called()

    def owner_limits(self):
        """A temporary owner-limit journal (never the owner's bridge/owner_risk_limits.jsonl)."""
        import tempfile
        from pathlib import Path
        from ownerlimits import OwnerRiskLimits
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        old = self.b._OWNER_LIMITS
        self.b._OWNER_LIMITS = OwnerRiskLimits(Path(tmp.name) / 'owner_risk_limits.jsonl')
        self.addCleanup(setattr, self.b, '_OWNER_LIMITS', old)
        return self.b._OWNER_LIMITS

    def test_owner_set_risk_and_daily_loss_replace_the_manual_defaults(self):
        # Owner decision 18 Dec 2026: one owner-set risk per trade (0.1-5%) and daily loss stop (1-80%).
        lim = self.owner_limits()
        self.use_mode('real')
        self.assertEqual(self.b.local_manual_capability()['max_risk_pct'], 1.0, 'not set: the reviewed manual default')
        # 0.5 % is tighter than the manual 1 % but above automation's 0.25 %, so it counts as a raise.
        self.assertEqual(lim.set('risk_pct', 0.5, None, local_app=True)[1], 'CONFIRM_PHRASE_REQUIRED')
        self.assertTrue(lim.set('risk_pct', 0.5, 'SET RISK 0.5%', local_app=True)[0])
        tight = self.preview('real', sl=50.0, tp=250.0)  # 0.625 % buffered
        self.assertEqual(tight['type'], 'error')
        self.assertIn('0.50%', tight['message'])
        self.assertTrue(lim.set('daily_loss_pct', 5, 'SET DAILY LOSS 5%', local_app=True)[0])
        self.assertTrue(lim.set('risk_pct', 2, 'SET RISK 2%', local_app=True)[0])
        self.assertEqual((self.b.local_manual_capability()['max_risk_pct'], self.b.local_manual_capability()['max_daily_loss_pct']), (2.0, 5.0))
        wide = self.preview('real', sl=10.0, tp=400.0)  # 1.125 % buffered: refused at 1 %, allowed at 2 %
        self.assertEqual(wide['type'], 'order_preview', wide)
        self.assertEqual(wide['max_lots_per_order'] if 'max_lots_per_order' in wide else 0.10, 0.10)
        self.assertEqual(self.preview('real', lots=0.2)['type'], 'error', 'the 0.10-lot cap is not owner-set')
        self.m.history_deals_get.return_value = [types.SimpleNamespace(profit=-30.0, commission=0.0, swap=0.0, fee=0.0)]
        self.assertEqual(self.preview('real')['type'], 'order_preview')  # 3 % < 5 %
        self.m.history_deals_get.return_value = [types.SimpleNamespace(profit=-50.0, commission=0.0, swap=0.0, fee=0.0)]
        blocked = self.preview('real')
        self.assertIn('daily-loss limit reached (5.0%', blocked['message'])
        self.m.order_send.assert_not_called()

    def test_risk_limits_command_reads_freely_but_changes_only_locally_with_the_phrase(self):
        lim = self.owner_limits()
        h = self.b.HANDLERS['risk_limits']
        r = h({'type': 'risk_limits'})
        self.assertEqual((r['type'], r['ok'], r['risk_pct'], r['daily_loss_pct']), ('risk_limits', True, None, None))
        self.assertEqual(r['not_set_means']['manual'], {'risk_pct': 1.0, 'daily_loss_pct': 3.0})
        self.assertEqual(r['effective']['automation'], {'risk_pct': 0.25, 'daily_loss_pct': 1.0})
        self.assertEqual(r['max_lots_per_order'], 0.10)
        change = {'field': 'daily_loss_pct', 'value': 20, 'confirm_phrase': 'SET DAILY LOSS 20%'}
        self.assertEqual(h({'type': 'risk_limits', 'set': change})['code'], 'LOCAL_APP_REQUIRED')
        self.assertEqual(h(self.local(type='risk_limits', set={**change, 'confirm_phrase': None}))['code'], 'CONFIRM_PHRASE_REQUIRED')
        done = h(self.local(type='risk_limits', set=change))
        self.assertEqual((done['ok'], done['code'], done['daily_loss_pct']), (True, 'RAISE', 20.0))
        self.assertEqual(done['effective']['automation']['daily_loss_pct'], 20.0)
        self.assertEqual(done['effective']['manual'], {'risk_pct': 1.0, 'daily_loss_pct': 20.0})
        self.assertEqual(lim.current()['daily_loss_pct'], 20.0)
        self.assertIn('risk_limits', self.b._NEED_AUTH, 'reading still needs the bridge token')

    def test_new_orders_stop_after_three_percent_daily_loss_but_closes_still_work(self):
        self.use_mode('demo')
        self.m.history_deals_get.return_value = [types.SimpleNamespace(profit=-20.0, commission=0.0, swap=0.0, fee=0.0)]
        self.assertEqual(self.preview('demo')['type'], 'order_preview')  # 2 % < 3 %
        self.m.history_deals_get.return_value = [types.SimpleNamespace(profit=-30.0, commission=0.0, swap=0.0, fee=0.0)]
        blocked = self.preview('demo')
        self.assertEqual(blocked['type'], 'error')
        self.assertIn('daily-loss limit reached (3.0%', blocked['message'])
        self.m.positions_get.return_value = [types.SimpleNamespace(ticket=77, symbol='US30Cash', volume=0.05, type=1,
                                                                   price_open=100.0, profit=-1.0, swap=0.0, commission=0.0, fee=0.0)]
        closed = self.b.HANDLERS['close'](self.local(type='close', environment='demo', ticket=77, confirmed=True, intent_id=self.intent()))
        self.assertEqual(closed['type'], 'closed', closed)

    def test_override_one_click_and_unconfirmed_requests_never_send(self):
        self.use_mode('demo')
        preview = self.preview('demo')
        for extra in [{'confirmed': False}, {'direct': True}, {'demo_daily_loss_override': True}, {'preview_id': ''}]:
            fields = {'preview_id': preview['preview_id'], 'confirmed': True, **extra}
            reply = self.b.HANDLERS['order'](self.local(type='order', intent_id=self.intent(), **{**self.order_fields('demo'), **fields}))
            self.assertEqual(reply['type'], 'error', extra)
        unconfirmed_close = self.b.HANDLERS['close'](self.local(type='close', environment='demo', ticket=1, intent_id=self.intent()))
        self.assertEqual(unconfirmed_close['code'], 'MANUAL_CONFIRMATION_REQUIRED')
        self.m.order_send.assert_not_called()

    def test_client_mode_must_match_mt5_mode(self):
        self.use_mode('demo')
        reply = self.preview('real')
        self.assertEqual(reply['code'], 'ACCOUNT_MODE_MISMATCH')
        self.m.order_send.assert_not_called()

    # -- surfaces and automation --------------------------------------------------
    def test_non_local_callers_and_forged_markers_are_refused(self):
        self.use_mode('demo')
        for marker in [None, True, 'local', {'local': True}]:
            msg = {'_session': self.session, '_local_app': marker, 'type': 'preview_order', **self.order_fields('demo')}
            self.assertEqual(self.b.HANDLERS['preview_order'](msg)['code'], 'LOCAL_APP_REQUIRED')
        forged_grant = self.b.handle_order({**self.order_fields('demo'), 'confirmed': True, 'preview_id': 'x' * 20,
                                            'intent_id': self.intent(), '_local_manual': True})
        self.assertIn('disabled', forged_grant['message'])
        self.m.order_send.assert_not_called()

    def test_http_transport_admits_only_the_local_app_origin_on_loopback(self):
        b = self.b
        b._BRIDGE_TOKEN = 'FAKE_INSTALLATION_TOKEN'
        self.use_mode('demo')

        def send(peer, origin, sid='fixture-http', **fields):
            b._HTTP_SESSIONS[sid] = {'authed': True, 'fails': 0, 't': time.time()}
            from accountsession import identity, CONSENT
            b._ACCOUNT_SESSIONS.grant('http:' + sid, identity(self.m.account_info(), self.m.terminal_info(), 'demo'), CONSENT)
            body = json.dumps({'token': 'FAKE_INSTALLATION_TOKEN', **fields}).encode()
            return b._http_bridge_command(body, peer, sid, origin)

        fields = {'type': 'preview_order', **self.order_fields('demo'), '_local_app': True}
        self.assertEqual(send(('127.0.0.1', 4000), LOCAL_ORIGIN, **fields)['type'], 'order_preview')
        for peer, origin in [(('192.168.1.9', 4000), LOCAL_ORIGIN),
                             (('127.0.0.1', 4000), 'https://cloudflare-staging.frednjogu4.workers.dev'),
                             (('127.0.0.1', 4000), None)]:
            self.assertEqual(send(peer, origin, **fields).get('code'), 'LOCAL_APP_REQUIRED', (peer, origin))
        self.m.order_send.assert_not_called()

    def test_direct_cancel_sniper_and_coordinator_stay_disabled_locally(self):
        self.use_mode('demo')
        # v2 pending/management commands are covered in test_local_manual_v2.py; without a
        # preview they are refused before any broker call.
        for command in ['place_pending', 'management_submit']:
            reply = self.b.HANDLERS[command](self.local(type=command, environment='demo', confirmed=True,
                                                        order_type='BUY_LIMIT', entry_price=99.0, ticket=1, action='modify_position'))
            self.assertIn(reply.get('code'), {'MANUAL_PREVIEW_REQUIRED', 'MANUAL_CONFIRMATION_REQUIRED'}, command)
        for command in ['cancel_pending',
                        'sniper_arm', 'sniper_execute', 'sniper_preview', 'sniper_target', 'sniper_monitor',
                        'manual_grant', 'manual_preview', 'manual_submit']:
            reply = self.b.HANDLERS[command](self.local(type=command, environment='demo', confirmed=True,
                                                        order_type='BUY_LIMIT', entry_price=99.0, ticket=1))
            self.assertIn(reply.get('code'), {'FINANCIAL_TRANSACTIONS_DISABLED', 'RELEASE_EXECUTION_UNAVAILABLE'}, command)
        auto_close = self.b.HANDLERS['close'](self.local(type='close', environment='demo', ticket=1, confirmed=True,
                                                         intent_id=self.intent(), net_target_usd=5))
        self.assertEqual(auto_close['code'], 'AUTOMATIC_EXECUTION_DISABLED')
        sniper_intent = self.b.HANDLERS['close'](self.local(type='close', environment='demo', ticket=1, confirmed=True,
                                                            intent_id='snc_' + 'a' * 20))
        self.assertEqual(sniper_intent['code'], 'AUTOMATIC_EXECUTION_DISABLED')
        # Internal Sniper calls bypass the registry and carry no local grant: still refused.
        raw = self.b.handle_close({'environment': 'demo', 'ticket': 1, 'confirmed': True, 'intent_id': self.intent()})
        self.assertIn('disabled', raw['message'])
        self.m.order_send.assert_not_called()


if __name__ == '__main__':
    unittest.main()
