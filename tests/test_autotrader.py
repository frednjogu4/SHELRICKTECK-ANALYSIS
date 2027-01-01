"""Exness MT5 automation (bridge/autotrader.py). Fake MT5 only; never contacts a terminal or broker."""
import json
import tempfile
import types
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import test_mt5_bridge_readonly as fixtures


class AutoTraderTests(unittest.TestCase):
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
        from autotrader import AutoTrader
        self.AutoTrader = AutoTrader
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.journal = Path(self.tmp.name) / 'autotrade_journal.jsonl'
        # The production module must never be the one under test with a real journal.
        self.b.MT5_MANUAL_ORDER_EXECUTION_ENABLED = False
        self.T = (1_800_000_000 // 300) * 300 + 30
        m = self.m
        m.SYMBOL_TRADE_MODE_FULL = 4
        m.TRADE_ACTION_SLTP = 6
        m.account_info.return_value.trade_expert = True
        m.terminal_info.return_value = types.SimpleNamespace(connected=True, trade_allowed=True, tradeapi_disabled=False)
        m.symbol_info_tick = Mock(side_effect=lambda _s: types.SimpleNamespace(bid=100.0, ask=100.0, time=self.T))
        self.b.resolve_symbol = Mock(return_value='US30Cash')
        self.daily = patch.object(self.b, '_mt5_daily_net', Mock(return_value=0.0))
        self.daily.start()
        self.addCleanup(self.daily.stop)
        self.history = patch.object(self.b, 'handle_history', Mock(return_value={'type': 'history', 'candles': [
            {'time': self.T - 600 + i, 'open': 100.0, 'high': 101.0, 'low': 99.0, 'close': 100.0, 'volume': 5} for i in range(120)]}))
        self.history.start()
        self.addCleanup(self.history.stop)
        self.reading = self.signal('BUY')
        # Fail-closed news gate (phase 2): the server's verdict for the market; CLEAR unless a test says otherwise.
        self.news = {'status': 'CLEAR', 'basis': 'calendar-verified'}
        self.at = self.make()
        self.addCleanup(lambda: self.at.disable())

    def signal(self, side, **extra):
        base = {'engine': 'gold-card-technical-mtf-v1', 'symbol': 'US30', 'signal': side, 'confidence': 72,
                'entry': 100.0, 'stop_loss': 98.5 if side == 'BUY' else 101.5, 'tp1': 103.38 if side == 'BUY' else 96.62,
                'tp2': 104.0 if side == 'BUY' else 96.0, 'candle_close': (self.T // 300) * 300, 'candle_current': True,
                'votes': 'M5 +3 BUY, H1 +2 BUY'}
        if side in ('BUY', 'SELL'):
            # Phase 1: the server's signal-gate record (server/lib/gateddecision.js) for a direction that passed.
            base['gates'] = {'engine': 'signal-gates-v1', 'actionable': True, 'verdict': side, 'confluence_verdict': side, 'reasons': []}
        base.update(extra)
        return base

    def make(self):
        # Hypothetical authorized release for relay coverage: the committed
        # bridge/autotrade_policy.json defaults to enabled:false (Issue 1
        # release gate); refusal under the canonical policy is pinned in
        # server/tests/automation-release-gate.test.mjs.
        from autotrader import load_policy
        policy = load_policy(); policy['enabled'] = True
        return self.AutoTrader(self.b.__dict__, journal=self.journal, clock=lambda: self.T,
                               signal_source=lambda symbol, sets: dict(self.reading),
                               universe_source=lambda: ['US30'], start_thread=False, policy=policy,
                               news_source=lambda symbol: dict(self.news))

    def enable(self, env='demo', at=None, **extra):
        at = at or self.at
        msg = {'type': 'autotrade_enable', 'environment': env, 'confirmed': True, 'acknowledge_risk': True,
               'confirm_phrase': at.policy['confirmPhrases'][env], '_local_app': self.b._LOCAL_APP_PEER}
        msg.update(extra)
        return at.run(msg)

    def next_close(self, at=None):
        self.T += 300
        (at or self.at).tick()

    def events(self):
        return [json.loads(line)['event'] for line in self.journal.read_text().splitlines()]

    def open_position(self, side='BUY', ticket=9001, comment=None, **extra):
        return types.SimpleNamespace(ticket=ticket, magic=self.b.MAGIC, comment=comment or self.at.trade['comment'],
                                     type=0 if side == 'BUY' else 1, price_open=100.0, volume=self.at.trade['lots'],
                                     sl=98.5, tp=104.0, profit=0.0, swap=0.0, symbol='US30Cash', **extra)

    # ---------------------------------------------------------------- policy and maths
    def test_policy_is_capped_at_the_owner_limits(self):
        from autotrader import load_policy, CANONICAL_MAX_RISK_PCT, CANONICAL_MAX_DAILY_LOSS_PCT
        policy = load_policy()
        # Owner decision 17 Dec 2026: automation uses the canonical protected-entry limits.
        self.assertEqual((policy['maxRiskPct'], policy['maxDailyLossPct'], policy['maxAccountExposure']), (0.25, 1.0, 1))
        entry = json.loads(Path(self.b.__file__).with_name('entry_policy.json').read_text())
        self.assertEqual((CANONICAL_MAX_RISK_PCT, CANONICAL_MAX_DAILY_LOSS_PCT), (entry['maxRiskPct'], entry['maxDailyLossPct']))
        self.assertEqual(sorted(policy['environments']), ['demo', 'real'])
        raw = json.loads(Path(self.b.__file__).with_name('autotrade_policy.json').read_text())
        for bad in ({**raw, 'maxRiskPct': 0.3}, {**raw, 'maxRiskPct': 2.0}, {**raw, 'maxDailyLossPct': 1.5}, {**raw, 'maxDailyLossPct': 5.0}, {**raw, 'maxAccountExposure': 2},
                    {**raw, 'environments': ['demo', 'live']}, {**raw, 'enabled': 'yes'}):
            path = Path(self.tmp.name) / 'policy.json'
            path.write_text(json.dumps(bad))
            with self.assertRaises(ValueError):
                load_policy(path)

    def test_sizing_rounds_down_and_never_up_to_the_broker_minimum(self):
        from autotrader import size_position
        lots, code = size_position(equity=1000, risk_cap_usd=20, loss_per_lot=1.5, cost_per_lot=0.0, vmin=0.01, vmax=100, step=0.01)
        self.assertEqual((lots, code), (13.33, None))
        self.assertEqual(size_position(equity=1000, risk_cap_usd=20, loss_per_lot=3000, cost_per_lot=0, vmin=0.01, vmax=100, step=0.01),
                         (None, 'RISK_BELOW_BROKER_MIN_VOLUME'))
        self.assertEqual(size_position(equity=1000, risk_cap_usd=20, loss_per_lot=0.001, cost_per_lot=0, vmin=0.01, vmax=5, step=0.01)[0], 5.0)
        self.assertEqual(size_position(equity=1000, risk_cap_usd=float('nan'), loss_per_lot=1, cost_per_lot=0, vmin=0.01, vmax=5, step=0.01)[1],
                         'SIZING_INPUTS_UNVERIFIED')

    def test_plan_counts_costs_inside_the_two_percent_cap(self):
        from autotrader import evaluate_plan
        base = dict(side='BUY', bid=100, ask=100, entry=100, sl=98.5, tp=104, equity=1000, loss=-19, reward=50,
                    spread_cost=0, slippage_cost=0, fees=0, risk_cap_usd=20, min_net_rr=2.0, max_spread_stop_ratio=0.2)
        self.assertTrue(evaluate_plan(**base)['ok'])
        self.assertEqual(evaluate_plan(**{**base, 'fees': 1.5})['code'], 'RISK_CAP')
        self.assertEqual(evaluate_plan(**{**base, 'reward': 30})['code'], 'NET_RR')
        self.assertEqual(evaluate_plan(**{**base, 'ask': 100.5})['code'], 'WIDE_SPREAD')
        self.assertEqual(evaluate_plan(**{**base, 'sl': 101})['code'], 'INVALID_PROTECTION')
        self.assertEqual(evaluate_plan(**{**base, 'fees': None})['code'], 'UNKNOWN_COSTS')

    # ---------------------------------------------------------------- switch ON / OFF
    def test_enable_refuses_without_every_owner_check(self):
        cases = [
            ({'_local_app': None}, 'LOCAL_APP_REQUIRED'),
            ({'confirm_phrase': 'yes'}, 'CONFIRM_PHRASE_REQUIRED'),
            ({'confirmed': False}, 'CONFIRMATION_REQUIRED'),
            ({'acknowledge_risk': False}, 'CONFIRMATION_REQUIRED'),
            ({'environment': 'live'}, 'AUTOTRADE_MODE_NOT_ENABLED'),
        ]
        for extra, code in cases:
            r = self.enable(**extra)
            self.assertFalse(r['ok'], extra)
            self.assertEqual(r['code'], code, extra)
        self.assertEqual(self.enable(env='real')['code'], 'ACCOUNT_REJECTED')  # MT5 reports DEMO
        self.b._EMERGENCY_STOP = True
        self.assertEqual(self.enable()['code'], 'EMERGENCY_STOP')
        self.b._EMERGENCY_STOP = False
        self.b._MT5_ORDER_UNCERTAIN = True
        self.assertEqual(self.enable()['code'], 'PREVIOUS_OUTCOME_UNKNOWN')
        self.b._MT5_ORDER_UNCERTAIN = False
        self.b.QUALITY_FEE_PER_LOT = None
        self.assertEqual(self.enable()['code'], 'FEE_UNCONFIGURED')
        self.b.QUALITY_FEE_PER_LOT = 0.0
        self.m.terminal_info.return_value.tradeapi_disabled = True
        self.assertEqual(self.enable()['code'], 'MT5_API_PERMISSION_UNVERIFIED')
        self.assertFalse(self.at.on)
        self.assertFalse(self.journal.exists())
        self.m.order_send.assert_not_called()

    def test_demo_and_real_switch_on_and_off_with_their_own_phrases(self):
        r = self.enable()
        self.assertTrue(r['ok'], r)
        self.assertEqual(r['automation']['environment'], 'demo')
        self.assertEqual(self.at.disable()['automation']['state'], 'OFF')
        self.m.account_info.return_value.trade_mode = self.m.ACCOUNT_TRADE_MODE_REAL
        self.assertEqual(self.enable(env='real', confirm_phrase='ENABLE DEMO AUTO TRADING')['code'], 'CONFIRM_PHRASE_REQUIRED')
        r = self.enable(env='real')
        self.assertTrue(r['ok'], r)
        self.assertTrue(self.b.REAL_EXECUTION_DISABLED)  # the manual / legacy gate is unchanged
        self.assertEqual(self.events(), ['ENABLED', 'DISABLED', 'ENABLED'])

    def test_bridge_restart_starts_off(self):
        self.assertTrue(self.enable()['ok'])
        self.at.disable()
        again = self.make()
        self.assertIsNone(again.on)
        self.assertEqual(again.snapshot()['automation']['state'], 'OFF')

    # ---------------------------------------------------------------- entries
    def test_entry_uses_the_signal_levels_and_quarter_percent_sizing_once(self):
        self.assertTrue(self.enable()['ok'])
        self.at.tick()
        self.m.order_send.assert_not_called()  # the reading made before switch-on is never used
        self.next_close()
        self.assertEqual(self.m.order_send.call_count, 1)
        request = self.m.order_send.call_args.args[0]
        self.assertEqual((request['symbol'], request['type'], request['sl'], request['tp'], request['magic']),
                         ('US30Cash', self.m.ORDER_TYPE_BUY, 98.5, 104.0, self.b.MAGIC))
        self.assertEqual(request['volume'], 1.66)  # 0.25% of 1000 = 2.50 at a 1.5-point stop, rounded down
        self.assertTrue(request['comment'].startswith('AURUM-AT-DEMO-'))
        self.assertIn('ORDER_SENDING', self.events())
        self.assertIn('ORDER_FILLED', self.events())
        trade = self.at.trade
        self.assertEqual((trade['tp1'], trade['side']), (103.38, 'BUY'))
        sending = [json.loads(l) for l in self.journal.read_text().splitlines() if '"ORDER_SENDING"' in l][0]
        self.assertLessEqual(sending['risk_pct'], 0.25)
        # The same reading is never traded twice, and the open position blocks any new entry.
        self.m.positions_get.return_value = [self.open_position()]
        self.next_close()
        self.assertEqual(self.m.order_send.call_count, 1)

    def test_a_direction_the_signal_gates_did_not_pass_is_never_traded(self):
        # Phase 1 (owner 21 Dec: "gate AUTO too"): the server withholds a gated-out BUY as WAIT; AUTO
        # additionally refuses any BUY / SELL whose reply does not carry a passing gate record for that side.
        def gate_free():
            r = self.signal('BUY')
            r.pop('gates')
            return r
        for reading in (gate_free(),
                        self.signal('BUY', gates={'engine': 'signal-gates-v1', 'actionable': False, 'verdict': 'WAIT', 'reasons': ['overextended']}),
                        self.signal('BUY', gates={'engine': 'signal-gates-v1', 'actionable': True, 'verdict': 'SELL', 'reasons': []}),
                        self.signal('BUY', gates='passed')):
            self.reading = reading
            self.assertEqual(self.at.reading('US30', 'US30Cash'), {'symbol': 'US30', 'signal': None, 'error': 'GATES_NOT_CONFIRMED'})
        self.reading = gate_free()
        self.assertTrue(self.enable()['ok'])
        self.next_close()
        self.next_close()
        self.m.order_send.assert_not_called()
        # A gated WAIT (the server's own answer for a blocked direction) is a reading, simply not a trade.
        self.reading = self.signal('WAIT', gates={'engine': 'signal-gates-v1', 'actionable': False, 'verdict': 'WAIT', 'reasons': ['TF conflict']})
        self.assertEqual(self.at.reading('US30', 'US30Cash')['signal'], 'WAIT')

    def test_the_server_is_sent_the_m15_gate_context(self):
        from autotrader import GATE_CONTEXT_CANDLES
        self.assertEqual(GATE_CONTEXT_CANDLES, 240)
        seen = []
        self.at.signal_source = lambda symbol, sets: (seen.append(sets), dict(self.reading))[1]
        self.at.reading('US30', 'US30Cash')
        asked = {c.args[0]['timeframe']: c.args[0]['count'] for c in self.b.handle_history.call_args_list}
        self.assertEqual(asked['M15'], 240)
        self.assertEqual({asked['M1'], asked['M5'], asked['H1']}, {int(self.at.policy['candleCount'])})
        self.assertEqual(sorted(seen[0]), ['h1', 'm1', 'm15', 'm5'])

    def test_any_manual_position_or_pending_order_blocks_new_entries(self):
        self.assertTrue(self.enable()['ok'])
        self.m.positions_get.return_value = [types.SimpleNamespace(ticket=5, magic=0, comment='', profit=-1.0, swap=0.0)]
        self.next_close()
        self.m.positions_get.return_value = []
        self.m.orders_get.return_value = [types.SimpleNamespace(ticket=6)]
        self.next_close()
        self.m.order_send.assert_not_called()

    def test_daily_loss_limit_halts_entries_for_the_utc_day(self):
        self.assertTrue(self.enable()['ok'])
        self.b._mt5_daily_net.return_value = -12.0  # start balance 1012, 1% = 10.12
        self.next_close()
        self.m.order_send.assert_not_called()
        self.assertEqual(self.at.snapshot()['automation']['state'], 'HALTED_DAILY')
        self.assertIn('DAILY_LIMIT_HALT', self.events())
        self.b._mt5_daily_net.return_value = 0.0
        self.next_close()  # still the same UTC day
        self.m.order_send.assert_not_called()

    def test_trade_risk_never_exceeds_the_room_left_under_the_daily_limit(self):
        self.assertTrue(self.enable()['ok'])
        self.b._mt5_daily_net.return_value = -8.0  # start 1008, limit 10.08, room 2.08 (< 0.25% of equity = 2.50)
        self.next_close()
        request = self.m.order_send.call_args.args[0]
        self.assertLessEqual(request['volume'] * 1.5, 2.08 + 1e-9)
        self.assertEqual(request['volume'], 1.38)

    def test_unverifiable_evidence_never_sends(self):
        self.assertTrue(self.enable()['ok'])
        for setup in (lambda: setattr(self, 'reading', self.signal('BUY', candle_current=False)),
                      lambda: setattr(self, 'reading', self.signal('BUY', engine='other')),
                      lambda: setattr(self, 'reading', self.signal('WAIT')),
                      lambda: setattr(self, 'reading', self.signal('BUY', entry=100.6))):  # > 0.25R late
            setup()
            self.next_close()
        self.reading = self.signal('BUY')
        self.b._mt5_daily_net.return_value = None
        self.next_close()
        self.b._mt5_daily_net.return_value = 0.0
        self.m.positions_get.return_value = None
        self.next_close()
        self.m.order_send.assert_not_called()

    def test_unknown_outcome_is_never_retried_and_reconciles_from_mt5_after_restart(self):
        self.assertTrue(self.enable()['ok'])
        self.m.order_send.return_value = None
        self.next_close()
        self.assertTrue(self.b._MT5_ORDER_UNCERTAIN)
        self.assertIn('ORDER_UNKNOWN', self.events())
        self.next_close()
        self.assertEqual(self.m.order_send.call_count, 1)
        comment = self.at.pending['comment']
        self.at.disable()
        # Bridge restart: the global flag resets, the journal still holds the unresolved order.
        self.b._MT5_ORDER_UNCERTAIN = False
        self.at = self.make()
        self.assertIsNotNone(self.at.pending)
        self.assertTrue(self.enable()['ok'])
        self.m.positions_get.return_value = [types.SimpleNamespace(ticket=77, magic=self.b.MAGIC, comment=comment, type=0,
                                                                   price_open=100.0, volume=13.33, sl=98.5, tp=104.0, profit=0.0, swap=0.0)]
        self.at.tick()
        self.assertIsNone(self.at.pending)
        self.assertEqual(self.at.trade['position'], 77)
        self.assertEqual(self.m.order_send.call_count, 1)

    # ---------------------------------------------------------------- exits
    def test_break_even_at_tp1_and_close_on_the_opposite_signal(self):
        self.assertTrue(self.enable()['ok'])
        self.next_close()
        pos = self.open_position()
        self.m.positions_get.return_value = [pos]
        self.m.symbol_info_tick = Mock(side_effect=lambda _s: types.SimpleNamespace(bid=103.5, ask=103.5, time=self.T))
        self.T += 10
        self.at.tick()
        request = self.m.order_send.call_args.args[0]
        self.assertEqual((request['action'], request['position'], request['sl'], request['tp']), (6, 9001, 100.0, 104.0))
        self.assertTrue(self.at.trade['be_done'])
        self.reading = self.signal('SELL')
        self.next_close()
        close = self.m.order_send.call_args.args[0]
        self.assertEqual((close['action'], close['position'], close['type'], close['volume']),
                         (self.m.TRADE_ACTION_DEAL, 9001, self.m.ORDER_TYPE_SELL, pos.volume))
        self.assertIn('FLIP_CLOSED', self.events())
        self.assertIsNone(self.at.trade)

    def test_broker_side_exit_is_logged_with_broker_deals(self):
        self.assertTrue(self.enable()['ok'])
        self.next_close()
        self.m.positions_get.return_value = []
        self.m.history_deals_get = Mock(return_value=[
            types.SimpleNamespace(entry=0, profit=0.0, commission=-0.5, swap=0.0, fee=0.0),
            types.SimpleNamespace(entry=1, profit=-19.99, commission=-0.5, swap=0.0, fee=0.0)])
        self.T += 10
        self.at.tick()
        closed = [json.loads(l) for l in self.journal.read_text().splitlines() if '"CLOSED"' in l][-1]
        self.assertEqual((closed['net_usd'], closed['net_status']), (-20.99, 'BROKER_DEALS'))
        self.assertIsNone(self.at.trade)

    # ---------------------------------------------------------------- STOP, identity, journal
    def test_emergency_stop_switches_automation_off_and_keeps_it_off(self):
        original = self.b._AUTOTRADER
        self.b._AUTOTRADER = self.at
        self.addCleanup(setattr, self.b, '_AUTOTRADER', original)
        self.assertTrue(self.enable()['ok'])
        self.b.handle_emergency_stop({})
        self.assertIsNone(self.at.on)
        self.assertEqual(self.at.snapshot()['automation']['state'], 'STOPPED')
        self.assertIn('STOPPED', self.events())
        self.assertEqual(self.enable()['code'], 'EMERGENCY_STOP')
        self.next_close()
        self.m.order_send.assert_not_called()

    def test_stop_never_waits_for_a_running_scan(self):
        import threading, time as _time
        self.assertTrue(self.enable()['ok'])
        held, release = threading.Event(), threading.Event()
        def scan():
            with self.at.lock:
                held.set()
                release.wait(5)
        worker = threading.Thread(target=scan)
        worker.start()
        held.wait(5)
        started = _time.monotonic()
        self.at.halt('EMERGENCY_STOP')
        self.assertLess(_time.monotonic() - started, 2.0)
        self.assertIsNone(self.at.on)
        release.set()
        worker.join(5)
        for _ in range(50):
            if 'STOPPED' in self.events():
                break
            _time.sleep(0.05)
        self.assertIn('STOPPED', self.events())

    def test_account_identity_change_switches_off(self):
        self.assertTrue(self.enable()['ok'])
        self.at.on['binding'] = 'another-account'
        self.at.tick()
        self.assertIsNone(self.at.on)
        self.assertIn('AUTO_DISABLED', self.events())

    def test_journal_is_hash_chained_and_tampering_fails_closed(self):
        self.assertTrue(self.enable()['ok'])
        self.next_close()
        self.at.disable()
        rows = [json.loads(l) for l in self.journal.read_text().splitlines()]
        self.assertEqual([r['seq'] for r in rows], list(range(1, len(rows) + 1)))
        self.assertTrue(all(rows[i]['prev'] == rows[i - 1]['hash'] for i in range(1, len(rows))))
        rows[1]['lots'] = 99
        self.journal.write_text(''.join(json.dumps(r) + '\n' for r in rows))
        broken = self.make()
        self.assertEqual(broken.journal_error, 'JOURNAL_UNVERIFIABLE')
        self.assertEqual(self.enable(at=broken)['code'], 'JOURNAL_UNVERIFIABLE')

    def test_registry_and_transport_guards(self):
        for stage in ('status', 'log', 'enable', 'disable', 'settings'):
            self.assertIn('autotrade_' + stage, self.b.HANDLERS)
            self.assertIn('autotrade_' + stage, self.b._NEED_AUTH)
        # Without a verified account session only OFF is reachable.
        r = self.b.HANDLERS['autotrade_enable']({'type': 'autotrade_enable', '_session': 'none'})
        self.assertEqual(r['type'], 'error')
        self.assertEqual(self.b.HANDLERS['autotrade_disable']({'type': 'autotrade_disable'})['code'], 'DISABLED')
        # Legacy execution boundaries are unchanged.
        self.assertFalse(self.b._demo_auto_scope())
        self.assertFalse(self.b.RELEASE_POLICY['executionAvailable'])
        self.assertNotIn('autotrade_enable', self.b._MUTATING_COMMANDS)
        self.m.order_send.assert_not_called()

    # ---------------------------------------------------------------- MEGA PRO phase 1: consecutive losses + setup record
    def closed_trade(self, net, status='BROKER_DEALS', event='CLOSED'):
        """Journal one finished automatic trade on the bound account (the rows the bridge itself writes)."""
        import secrets
        tid = secrets.token_hex(4)
        binding = self.at.on['binding']
        self.at.log('ORDER_SENDING', trade_id=tid, candidate_id='c-' + tid, symbol='US30', mt5_symbol='US30Cash', side='BUY',
                    lots=0.1, sl=98.5, tp=104.0, comment='AURUM-AT-DEMO-' + tid, environment='demo', binding=binding)
        self.at.log('ORDER_FILLED', trade_id=tid, position=1, fill_price=100.0, lots=0.1)
        self.at.log(event, trade_id=tid, net_usd=net, net_status=status)

    def test_consecutive_loss_policy_can_only_tighten(self):
        from autotrader import load_policy, CANONICAL_MAX_CONSECUTIVE_LOSSES
        self.assertEqual((load_policy()['maxConsecutiveLosses'], CANONICAL_MAX_CONSECUTIVE_LOSSES), (3, 3))
        raw = json.loads(Path(self.b.__file__).with_name('autotrade_policy.json').read_text())
        path = Path(self.tmp.name) / 'policy.json'
        for bad in (4, 0, -1, 2.5, True, '3', None):
            path.write_text(json.dumps({**raw, 'maxConsecutiveLosses': bad}))
            with self.assertRaises(ValueError, msg=bad):
                load_policy(path)
        path.write_text(json.dumps({**raw, 'maxConsecutiveLosses': 2}))
        self.assertEqual(load_policy(path)['maxConsecutiveLosses'], 2)
        path.write_text(json.dumps({k: v for k, v in raw.items() if k != 'maxConsecutiveLosses'}))
        at = self.AutoTrader(self.b.__dict__, journal=Path(self.tmp.name) / 'j2.jsonl', policy=load_policy(path), start_thread=False)
        self.assertEqual(at.max_consecutive_losses(), 3)  # an absent key means the canonical 3, never unlimited

    def test_three_consecutive_losses_halt_new_entries_until_utc_midnight(self):
        self.assertTrue(self.enable()['ok'])
        self.closed_trade(-2.0)
        self.closed_trade(-1.5, event='FLIP_CLOSED')
        self.assertEqual(self.at.loss_streak()['count'], 2)
        self.closed_trade(-0.4)
        self.next_close()
        self.m.order_send.assert_not_called()
        auto = self.at.snapshot()['automation']
        self.assertEqual(auto['state'], 'HALTED_LOSS_STREAK')
        self.assertEqual(auto['limits']['max_consecutive_losses'], 3)
        self.assertTrue(auto['loss_streak']['halted'])
        self.assertEqual(self.events().count('LOSS_STREAK_HALT'), 1)
        self.next_close()  # same UTC day: still halted, logged once
        self.m.order_send.assert_not_called()
        self.assertEqual(self.events().count('LOSS_STREAK_HALT'), 1)
        # A restart replays the halt from the journal (the bridge never forgets it).
        self.at.disable()
        again = self.make()
        self.assertTrue(again.loss_streak(self.at.last_binding)['halted'])
        self.at = again
        self.assertTrue(self.enable()['ok'])
        self.next_close()
        self.m.order_send.assert_not_called()
        # Next UTC day: entries resume with a fresh count; risk per trade is unchanged (never raised to recover).
        self.T = (self.T // 86400 + 1) * 86400 + 330
        self.reading = self.signal('BUY')
        self.at.tick()
        self.assertEqual(self.m.order_send.call_count, 1)
        self.assertEqual(self.m.order_send.call_args.args[0]['volume'], 1.66)
        self.assertEqual(self.at.loss_streak()['count'], 0)

    def test_a_win_resets_the_streak_and_an_unverified_close_counts_as_a_loss(self):
        self.assertTrue(self.enable()['ok'])
        self.closed_trade(-2.0)
        self.closed_trade(-2.0)
        self.closed_trade(3.0)
        self.assertEqual(self.at.loss_streak()['count'], 0)
        self.closed_trade(0.0)  # exactly flat: neither a loss nor a win
        self.assertEqual(self.at.loss_streak()['count'], 0)
        self.closed_trade(None, status='UNVERIFIED')
        self.closed_trade(5.0, status='UNVERIFIED')  # a figure MT5 deals did not prove is not a win
        self.closed_trade(-1.0)
        self.next_close()
        self.m.order_send.assert_not_called()
        self.assertEqual(self.at.snapshot()['automation']['state'], 'HALTED_LOSS_STREAK')

    def test_a_real_broker_side_loss_counts_toward_the_streak(self):
        self.assertTrue(self.enable()['ok'])
        self.next_close()
        self.m.positions_get.return_value = []
        self.m.history_deals_get = Mock(return_value=[types.SimpleNamespace(entry=1, profit=-2.4, commission=-0.1, swap=0.0, fee=0.0)])
        self.T += 10
        self.at.tick()
        self.assertEqual(self.at.loss_streak()['count'], 1)

    def test_every_evaluated_setup_is_reported_with_its_fields_or_rejection(self):
        self.assertTrue(self.enable()['ok'])
        self.reading = self.signal('BUY', atr_m5=1.2)
        self.next_close()
        setups = self.at.snapshot()['automation']['setups']
        self.assertEqual(len(setups), 1)
        s = setups[0]
        self.assertEqual((s['outcome'], s['ok'], s['rejection']), ('ORDER_SENT', True, None))
        self.assertEqual((s['symbol'], s['side'], s['entry'], s['sl'], s['tp1'], s['tp2'], s['tp']), ('US30', 'BUY', 100.0, 98.5, 103.38, 104.0, 104.0))
        self.assertEqual((s['lots'], s['atr'], s['atr_timeframe'], s['confidence_is_probability']), (1.66, 1.2, 'M5', False))
        for k in ('rr_gross', 'net_rr', 'spread_points', 'costs_usd', 'max_loss_usd', 'risk_pct', 'margin', 'expires_at', 'min_net_rr'):
            self.assertIsNotNone(s[k], k)
        self.assertLessEqual(s['risk_pct'], 0.25)
        self.assertEqual(s['expires_at'], s['candle_close'] + 600)
        self.assertTrue(s['reasons'])
        # A rejected plan keeps the verified figures and names the rejection.
        self.m.positions_get.return_value = []
        self.at.trades = {}
        self.m.order_calc_margin = Mock(return_value=99999.0)
        self.reading = self.signal('BUY', candle_close=(self.T // 300) * 300 + 300)
        self.next_close()
        s = self.at.snapshot()['automation']['setups'][-1]
        self.assertEqual((s['outcome'], s['ok'], s['rejection']['code']), ('MARGIN', False, 'MARGIN'))
        self.assertIn('free margin', s['rejection']['reason'])
        self.assertIsNotNone(s['max_loss_usd'])
        self.assertIsNone(s['atr'])  # not supplied -> shown as unavailable, never estimated

    # ---------------------------------------------------------------- phase 2: fail-closed news gate
    def skipped_codes(self):
        return [json.loads(l).get('code') for l in self.journal.read_text().splitlines() if '"SKIPPED"' in l]

    def test_a_high_impact_release_blocks_the_entry(self):
        self.assertTrue(self.enable()['ok'])
        self.news = {'status': 'BLOCKED', 'basis': 'calendar-verified', 'code': 'NEWS_BLOCKED', 'event': 'US CPI'}
        self.next_close()
        self.m.order_send.assert_not_called()
        self.assertIn('NEWS_BLOCKED', self.skipped_codes())
        s = self.at.snapshot()['automation']['setups'][-1]
        self.assertEqual((s['outcome'], s['news']['event']), ('NEWS_BLOCKED', 'US CPI'))

    def test_an_unverifiable_calendar_blocks_the_entry(self):
        self.assertTrue(self.enable()['ok'])
        for bad in ({'status': 'BLOCKED', 'basis': 'calendar-unavailable-fail-closed'}, {'status': 'MAYBE'}, None):
            self.news = bad
            self.reading = self.signal('BUY', candle_close=(self.T // 300) * 300 + 300)
            self.next_close()
        self.m.order_send.assert_not_called()
        self.assertEqual(self.skipped_codes().count('NEWS_UNVERIFIED'), 3)
        # The production source fails closed when the local server cannot answer.
        self.b._proxy_api = Mock(side_effect=OSError('down'))
        at = self.AutoTrader(self.b.__dict__, journal=Path(self.tmp.name) / 'j3.jsonl', start_thread=False)
        self.assertEqual(at.news('US30')['status'], 'BLOCKED')
        self.b._proxy_api = Mock(return_value=(200, 'application/json', json.dumps({'news': {'status': 'CLEAR', 'basis': 'calendar-verified'}}).encode()))
        self.assertEqual(at.news('US30')['status'], 'CLEAR')
        self.b._proxy_api = Mock(return_value=(503, 'application/json', b'{}'))
        self.assertEqual(at.news('US30')['status'], 'BLOCKED')


if __name__ == '__main__':
    unittest.main()
