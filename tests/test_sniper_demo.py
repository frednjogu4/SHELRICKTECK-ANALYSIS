"""Sniper Entry DEMO automation (owner request 17 Dec 2026): the automatic DEMO path is the
validated Exness automation pipeline (bridge/autotrader.py) started with origin 'sniper' and
tightened by the Sniper DEMO controls. Fake MT5 only; never contacts a terminal or broker.

Each test prints the actual fake-broker reply it exercised (retcodes / journal codes) so the
technical report can quote them. Live Exness DEMO verification is a separate, manual step.
"""
import json
import types
import unittest
from unittest.mock import Mock

import test_autotrader as base


class SniperDemoTests(unittest.TestCase):
    setUpClass = classmethod(lambda cls: base.AutoTraderTests.setUpClass.__func__(cls))
    tearDownClass = classmethod(lambda cls: base.AutoTraderTests.tearDownClass.__func__(cls))
    setUp = base.AutoTraderTests.setUp
    signal = base.AutoTraderTests.signal
    make = base.AutoTraderTests.make
    next_close = base.AutoTraderTests.next_close
    events = base.AutoTraderTests.events
    open_position = base.AutoTraderTests.open_position

    def enable(self, env='demo', at=None, **extra):
        return base.AutoTraderTests.enable(self, env=env, at=at, **{'origin': 'sniper', **extra})

    def fresh_close(self, side='BUY'):
        """Advance one 5-minute close with a reading made on that close."""
        self.T += 300
        self.reading = self.signal(side, candle_close=(self.T // 300) * 300)
        self.at.tick()

    def settings(self, patch, env='demo', local=True, at=None):
        msg = {'type': 'autotrade_settings', 'environment': env, 'settings': patch}
        if local:
            msg['_local_app'] = self.b._LOCAL_APP_PEER
        return (at or self.at).run(msg)

    def rows(self, event=None):
        out = [json.loads(line) for line in self.journal.read_text().splitlines()]
        return [r for r in out if event is None or r['event'] == event]

    def skipped_codes(self):
        return [r['code'] for r in self.rows('SKIPPED')]

    # ------------------------------------------------------------- 1 / 15  connectivity + DEMO/REAL isolation
    def test_01_demo_connectivity_and_origin(self):
        r = self.enable()
        self.assertTrue(r['ok'], r)
        a = r['automation']
        self.assertEqual((a['environment'], a['origin'], a['state']), ('demo', 'sniper', 'ON'))
        self.assertEqual(a['sniper']['applies_to'], ['demo', 'sniper_real'])
        self.assertEqual(a['sniper']['ceilings']['risk_pct'], 0.25)
        self.assertEqual(self.rows('ENABLED')[0]['origin'], 'sniper')
        print('\n[01] enable origin=sniper ->', a['state'], a['environment'], 'effective', a['sniper']['effective'])

    def test_15_sniper_real_needs_its_own_phrase_and_keeps_the_real_safeguards(self):
        # Owner authorisation 18 Dec 2026: Sniper AUTO on REAL with the REAL automation safeguards.
        self.m.account_info.return_value.trade_mode = self.m.ACCOUNT_TRADE_MODE_REAL
        self.assertEqual(self.at.policy['confirmPhrases']['sniper_real'], 'ENABLE SNIPER REAL AUTO')
        # The generic REAL automation phrase does not switch Sniper REAL on, nor does a typo.
        for phrase in ('ENABLE REAL AUTO TRADING', 'ENABLE DEMO AUTO TRADING', 'enable sniper real auto'):
            r = self.enable(env='real', confirm_phrase=phrase)
            self.assertEqual(r['code'], 'CONFIRM_PHRASE_REQUIRED', phrase)
        self.assertEqual(self.enable(env='real', confirm_phrase='ENABLE SNIPER REAL AUTO', _local_app=None)['code'], 'LOCAL_APP_REQUIRED')
        self.assertEqual(self.enable(env='real', confirm_phrase='ENABLE SNIPER REAL AUTO', acknowledge_risk=False)['code'], 'CONFIRMATION_REQUIRED')
        self.assertIsNone(self.at.on)
        # A DEMO request against a REAL login is refused by the account gate (no silent switch).
        r2 = self.enable(env='demo')
        self.assertEqual(r2['code'], 'ACCOUNT_REJECTED')
        self.m.order_send.assert_not_called()
        r = self.enable(env='real', confirm_phrase='ENABLE SNIPER REAL AUTO')
        self.assertTrue(r['ok'], r)
        a = r['automation']
        self.assertEqual((a['environment'], a['origin'], a['limits']['max_risk_pct'], a['limits']['max_daily_loss_pct'], a['limits']['max_positions_account_wide']),
                         ('real', 'sniper', 0.25, 1.0, 1))
        self.assertEqual(a['sniper']['effective'], {'risk_pct': 0.25, 'daily_loss_pct': 1.0})
        self.next_close()
        self.assertEqual(self.m.order_send.call_count, 1)
        req = self.m.order_send.call_args.args[0]
        self.assertTrue(req['comment'].startswith('AURUM-AT-REAL-'))
        self.assertGreater(req['sl'], 0); self.assertGreater(req['tp'], 0)  # broker SL/TP on every order
        self.assertLessEqual(self.rows('ORDER_SENDING')[0]['risk_pct'], 0.25)
        # One position at a time: no second order while it is open.
        self.m.positions_get.return_value = [self.open_position()]
        self.fresh_close()
        self.assertEqual(self.m.order_send.call_count, 1)
        # Emergency STOP latches it OFF; a restart starts OFF.
        self.at.halt('EMERGENCY_STOP')
        self.assertIsNone(self.at.on)
        self.assertIsNone(self.make().on)
        print('\n[15] Sniper REAL ->', a['state'], '| DEMO-on-REAL ->', r2['code'], '| comment', req['comment'][:15])

    def test_15b_controls_apply_to_sniper_real_and_only_tighten(self):
        self.m.account_info.return_value.trade_mode = self.m.ACCOUNT_TRADE_MODE_REAL
        self.assertEqual(self.settings({'risk_pct': 0.3}, env='real')['code'], 'SETTINGS_RISK_ABOVE_POLICY')
        self.assertEqual(self.settings({'daily_loss_pct': 2.0}, env='real')['code'], 'SETTINGS_DAILY_LOSS_ABOVE_POLICY')
        self.assertTrue(self.settings({'risk_pct': 0.1}, env='real')['ok'])
        self.assertTrue(self.enable(env='real', confirm_phrase='ENABLE SNIPER REAL AUTO')['ok'])
        self.next_close()
        self.assertEqual(self.m.order_send.call_args.args[0]['volume'], 0.66)
        self.assertEqual(self.settings({'risk_pct': 0.1}, env='live')['code'], 'SNIPER_MODE_NOT_ENABLED')

    def owner_limits(self):
        """A temporary owner-limit journal (never the owner's bridge/owner_risk_limits.jsonl)."""
        from pathlib import Path
        from ownerlimits import OwnerRiskLimits
        old = self.b._OWNER_LIMITS
        self.b._OWNER_LIMITS = OwnerRiskLimits(Path(self.tmp.name) / 'owner_risk_limits.jsonl', clock=lambda: self.T)
        self.addCleanup(setattr, self.b, '_OWNER_LIMITS', old)
        return self.b._OWNER_LIMITS

    def test_15d_owner_set_limits_drive_real_and_sniper_automation(self):
        # Owner decision 18 Dec 2026: one owner-set risk per trade / daily loss stop for all automation.
        lim = self.owner_limits()
        self.assertEqual(self.at.owner_limits()['source'], 'POLICY_DEFAULT')
        self.assertTrue(lim.set('daily_loss_pct', 10, 'SET DAILY LOSS 10%', local_app=True)[0])
        self.assertTrue(lim.set('risk_pct', 0.5, 'SET RISK 0.5%', local_app=True)[0])
        a = self.at.snapshot()['automation']
        self.assertEqual((a['limits']['max_risk_pct'], a['limits']['max_daily_loss_pct'], a['limits']['source']), (0.5, 10.0, 'OWNER'))
        self.assertEqual(a['sniper']['ceilings']['risk_pct'], 0.5)
        # The Sniper control may tighten below the owner limit, never above it.
        self.assertEqual(self.settings({'risk_pct': 0.6})['code'], 'SETTINGS_RISK_ABOVE_POLICY')
        self.assertTrue(self.settings({'daily_loss_pct': 4.0})['ok'])
        # Generic REAL automation sizes at the owner's 0.5 %: twice the 0.25 % default volume (1.66 lots).
        self.m.account_info.return_value.trade_mode = self.m.ACCOUNT_TRADE_MODE_REAL
        r = base.AutoTraderTests.enable(self, env='real')
        self.assertTrue(r['ok'], r)
        self.assertEqual(self.rows('ENABLED')[-1]['max_risk_pct'], 0.5)
        self.next_close()
        req = self.m.order_send.call_args.args[0]
        self.assertEqual(req['volume'], 3.33)
        self.assertLessEqual(self.rows('ORDER_SENDING')[-1]['risk_pct'], 0.5)
        self.assertEqual(self.at.daily_loss_pct(), 10.0, 'Sniper controls do not apply to the generic REAL automation')
        self.at.disable()
        # Lowering needs no phrase and applies to the very next entry (Sniper on REAL: min(owner, control)).
        self.assertTrue(lim.set('risk_pct', 0.1, None, local_app=True)[0])
        self.m.positions_get.return_value = []
        self.at.trade = None
        self.assertTrue(self.enable(env='real', confirm_phrase='ENABLE SNIPER REAL AUTO')['ok'])
        self.assertEqual((self.at.risk_pct(), self.at.daily_loss_pct()), (0.1, 4.0))
        self.fresh_close()
        self.assertEqual(self.m.order_send.call_args.args[0]['volume'], 0.66)
        print('\n[15d] owner 0.5% -> REAL volume', req['volume'], '| owner 0.1% -> Sniper REAL volume 0.66')

    def test_sniper_demo_reenters_after_sl_when_daily_loss_limit_is_exceeded(self):
        self.assertTrue(self.enable()['ok'])
        self.fresh_close()
        self.assertEqual(self.m.order_send.call_count, 1)
        first = self.m.order_send.call_args.args[0]
        self.assertGreater(first['sl'], 0)
        self.assertGreater(first['tp'], 0)

        # The broker closes the first position at its SL and reports the outgoing deal.
        # Realized loss is above the 1% daily stop, but Sniper DEMO must rescan and re-enter.
        self.m.positions_get.return_value = []
        self.m.history_deals_get.return_value = [types.SimpleNamespace(
            profit=-12.0, commission=0.0, swap=0.0, fee=0.0, entry=3)]
        self.b._mt5_daily_net.return_value = -12.0  # start 1012, 1% = 10.12; no daily room
        self.fresh_close()

        self.assertEqual(self.rows('CLOSED')[-1]['net_usd'], -12.0)
        self.assertEqual(self.m.order_send.call_count, 2)
        second = self.m.order_send.call_args.args[0]
        self.assertEqual((second['sl'], second['tp']), (98.5, 104.0))
        self.assertEqual(second['volume'], 1.66, 'the 0.25% per-trade cap still sizes the new entry')
        self.assertEqual(self.at.last_scan['outcome'], 'ORDER_FILLED')
        self.assertNotEqual(self.at.snapshot()['automation']['state'], 'HALTED_DAILY')
        self.assertNotIn('DAILY_LIMIT_HALT', self.events())

    def test_sniper_real_daily_loss_still_halts_entries(self):
        self.m.account_info.return_value.trade_mode = self.m.ACCOUNT_TRADE_MODE_REAL
        self.assertTrue(self.enable(env='real', confirm_phrase='ENABLE SNIPER REAL AUTO')['ok'])
        self.b._mt5_daily_net.return_value = -12.0
        self.fresh_close()
        self.m.order_send.assert_not_called()
        self.assertEqual(self.at.snapshot()['automation']['state'], 'HALTED_DAILY')
        self.assertIn('DAILY_LIMIT_HALT', self.events())

    def test_15c_per_trade_target_and_next_market(self):
        from autotrader import validate_sniper_settings
        self.assertEqual(self.settings({'take_profit': 'TP3'})['code'], 'SETTINGS_INVALID_TAKE_PROFIT')
        self.assertEqual(self.settings({'next_market': 'random'})['code'], 'SETTINGS_INVALID_NEXT_MARKET')
        self.assertEqual(validate_sniper_settings({}, self.at.policy)['take_profit'], 'TP2')
        # TP1 target: the broker TP of the order is the reading's TP1.
        self.assertTrue(self.settings({'take_profit': 'TP1'})['ok'])
        self.assertTrue(self.enable()['ok'])
        self.next_close()
        self.assertEqual(self.m.order_send.call_args.args[0]['tp'], 103.38)
        # Trade closed at its TP: the desk scans again on the next close and re-enters.
        self.m.positions_get.return_value = []
        self.at.trade = None
        self.fresh_close()
        self.assertEqual(self.m.order_send.call_count, 2)
        self.assertEqual(self.at.snapshot()['automation']['sniper']['last_symbol'], 'US30')
        # next_market 'other': the market just traded is excluded, so no entry on the only market.
        self.assertTrue(self.settings({'next_market': 'other'})['ok'])
        self.at.trade = None
        self.fresh_close()
        self.assertEqual(self.m.order_send.call_count, 2)
        self.assertEqual(self.rows('SCAN')[-1]['markets'], 0)
        # next_market 'same': only the market just traded.
        self.assertTrue(self.settings({'next_market': 'same'})['ok'])
        self.fresh_close()
        self.assertEqual(self.m.order_send.call_count, 3)
        # Restart: the last market is recovered from the journal.
        self.assertEqual(self.make().last_symbol, 'US30')

    # ------------------------------------------------------------- 5 / 6 / 7  BUY, SELL, WAIT
    def test_05_buy_sends_one_protected_demo_order_and_verifies_the_position(self):
        self.assertTrue(self.enable()['ok'])
        self.next_close()
        self.assertEqual(self.m.order_send.call_count, 1)
        req = self.m.order_send.call_args.args[0]
        self.assertEqual((req['type'], req['sl'], req['tp'], req['volume']), (self.m.ORDER_TYPE_BUY, 98.5, 104.0, 1.66))
        self.assertTrue(req['comment'].startswith('AURUM-AT-DEMO-'))
        filled = self.rows('ORDER_FILLED')[0]
        self.assertEqual(filled['retcode'], 10009)
        print('\n[05] BUY -> retcode', filled['retcode'], 'evidence', filled['evidence'], 'lots', req['volume'])

    def test_06_sell(self):
        self.reading = self.signal('SELL')
        self.assertTrue(self.enable()['ok'])
        self.next_close()
        req = self.m.order_send.call_args.args[0]
        self.assertEqual((req['type'], req['sl'], req['tp']), (self.m.ORDER_TYPE_SELL, 101.5, 96.0))
        print('\n[06] SELL -> retcode', self.rows('ORDER_FILLED')[0]['retcode'], 'lots', req['volume'])

    def test_07_wait_never_executes(self):
        self.reading = self.signal('WAIT')
        self.assertTrue(self.enable()['ok'])
        self.next_close()
        self.next_close()
        self.m.order_send.assert_not_called()
        print('\n[07] WAIT -> no order; journal', self.events()[-1])

    # ------------------------------------------------------------- 8 / 9 / 10 / 11 / 12  pre-order checks
    def test_08_insufficient_free_margin_is_refused(self):
        self.m.order_calc_margin.return_value = 99999.0
        self.assertTrue(self.enable()['ok'])
        self.next_close()
        self.m.order_send.assert_not_called()
        self.assertIn('MARGIN', self.skipped_codes())
        print('\n[08] margin 99999 vs free margin -> SKIPPED', self.skipped_codes()[-1])

    def test_09_invalid_lot_is_never_rounded_up(self):
        self.m.symbol_info.return_value.volume_min = 50.0
        self.m.symbol_info.return_value.volume_step = 1.0
        self.assertTrue(self.enable()['ok'])
        self.next_close()
        self.m.order_send.assert_not_called()
        self.assertIn('RISK_BELOW_BROKER_MIN_VOLUME', self.skipped_codes())
        print('\n[09] min volume 50 -> SKIPPED', self.skipped_codes()[-1])

    def test_10_excessive_spread_against_the_desk_limit(self):
        self.assertTrue(self.settings({'max_spread_points': 5})['ok'])
        self.m.symbol_info_tick.side_effect = lambda _s: types.SimpleNamespace(bid=100.0, ask=100.1, time=self.T)
        self.assertTrue(self.enable()['ok'])
        self.next_close()
        self.m.order_send.assert_not_called()
        row = self.rows('SKIPPED')[-1]
        self.assertEqual((row['code'], row['spread_points'], row['max_spread_points']), ('SPREAD_ABOVE_LIMIT', 10.0, 5))
        print('\n[10] spread 10 pts, limit 5 -> SKIPPED', row['code'])

    def test_11_closed_market_or_close_only_symbol(self):
        self.m.symbol_info.return_value.trade_mode = 3  # CLOSE ONLY
        self.assertTrue(self.enable()['ok'])
        self.next_close()
        self.m.order_send.assert_not_called()
        scan = self.rows('SCAN')[-1]
        self.assertEqual(scan['skipped_markets'], {'US30': 'NOT_FULLY_TRADABLE'})
        print('\n[11] trade_mode 3 -> SCAN skipped_markets', scan['skipped_markets'])

    def test_12_stale_quote(self):
        self.assertTrue(self.enable()['ok'])
        self.T += 300
        stale = self.T - 3600
        self.m.symbol_info_tick.side_effect = lambda _s: types.SimpleNamespace(bid=100.0, ask=100.0, time=stale)
        self.at.tick()
        self.m.order_send.assert_not_called()
        self.assertIn('STALE_QUOTE', self.skipped_codes())
        print('\n[12] tick 1 h old -> SKIPPED', self.skipped_codes()[-1])

    # ------------------------------------------------------------- 13 / 14  rejection + duplicates
    def test_13_broker_rejection_is_recorded_and_never_retried(self):
        self.m.order_send.return_value = types.SimpleNamespace(retcode=10019, order=0, price=0.0, comment='No money')
        self.assertTrue(self.enable()['ok'])
        self.next_close()
        rej = self.rows('ORDER_REJECTED')[0]
        self.assertEqual((rej['retcode'], rej['broker_comment']), (10019, 'No money'))
        self.next_close()  # same reading again: never resent
        self.assertEqual(self.m.order_send.call_count, 1)
        self.assertIsNone(self.at.trade)
        print('\n[13] broker retcode', rej['retcode'], rej['broker_comment'], '-> ORDER_REJECTED, sends', self.m.order_send.call_count)

    def test_14_duplicate_signal_and_order_prevention(self):
        self.assertTrue(self.enable()['ok'])
        self.next_close()
        self.assertEqual(self.m.order_send.call_count, 1)
        self.m.positions_get.return_value = [self.open_position()]
        self.next_close()
        self.next_close()
        self.assertEqual(self.m.order_send.call_count, 1)
        cids = [r['candidate_id'] for r in self.rows('ORDER_SENDING')]
        self.assertEqual(len(cids), len(set(cids)))
        print('\n[14] duplicate reading/open position -> sends', self.m.order_send.call_count)

    # ------------------------------------------------------------- 16 / 17  sync + restart recovery
    def test_16_position_sync_after_unknown_outcome(self):
        self.assertTrue(self.enable()['ok'])
        self.m.order_send.return_value = None
        self.next_close()
        self.assertTrue(self.b._MT5_ORDER_UNCERTAIN)
        comment = self.at.pending['comment']
        self.at.disable()
        self.b._MT5_ORDER_UNCERTAIN = False
        self.at = self.make()
        self.assertTrue(self.enable()['ok'])
        self.m.positions_get.return_value = [types.SimpleNamespace(ticket=88, magic=self.b.MAGIC, comment=comment, type=0, price_open=100.0,
                                                                   volume=1.66, sl=98.5, tp=104.0, profit=0.0, swap=0.0)]
        self.at.tick()
        self.assertEqual(self.at.trade['position'], 88)
        self.assertEqual(self.m.order_send.call_count, 1)
        print('\n[16] unknown outcome -> reconciled position', self.at.trade['position'])

    def test_17_restart_recovery_keeps_controls_and_starts_off(self):
        self.assertTrue(self.settings({'risk_pct': 0.1, 'max_trades_per_day': 2, 'sessions': ['london', 'newyork']})['ok'])
        again = self.make()
        self.assertIsNone(again.on)
        st = again.snapshot()['automation']['sniper']['settings']
        self.assertEqual((st['risk_pct'], st['max_trades_per_day'], st['sessions']), (0.1, 2, ['london', 'newyork']))
        print('\n[17] after restart: OFF, controls', st)

    # ------------------------------------------------------------- controls
    def test_controls_only_tighten_and_need_the_local_app(self):
        for patch, code in (({'risk_pct': 0.3}, 'SETTINGS_RISK_ABOVE_POLICY'), ({'daily_loss_pct': 1.5}, 'SETTINGS_DAILY_LOSS_ABOVE_POLICY'),
                            ({'risk_pct': 0.25, 'daily_loss_pct': 0.1}, 'SETTINGS_DAILY_BELOW_RISK'), ({'max_positions': 3}, 'CONFIRM_PHRASE_REQUIRED'), ({'max_positions': 11}, 'SETTINGS_INVALID_MAX_POSITIONS'), ({'max_positions': 0}, 'SETTINGS_INVALID_MAX_POSITIONS'), ({'max_positions': True}, 'SETTINGS_INVALID_MAX_POSITIONS'), ({'max_spread_points': 0, 'bogus': 1}, 'SETTINGS_UNKNOWN_FIELD'),
                            ({'sessions': ['mars']}, 'SETTINGS_INVALID_SESSIONS'), ({'symbols': ['bad sym!']}, 'SETTINGS_INVALID_SYMBOLS'),
                            ({'paused': 'yes'}, 'SETTINGS_INVALID_PAUSED'), ({'max_spread_points': 0}, 'SETTINGS_INVALID_MAX_SPREAD')):
            r = self.settings(patch)
            self.assertFalse(r['ok'], patch)
            self.assertEqual(r['code'], code, patch)
        self.assertEqual(self.settings({'risk_pct': 0.1}, local=False)['code'], 'LOCAL_APP_REQUIRED')
        self.assertIsNone(self.at.sniper['risk_pct'], 'unset Sniper control = follow the owner limit')
        self.assertEqual(self.at.risk_pct(), 0.25)

    # ------------------------------------------------------------- several positions (owner request 21 Dec 2026)
    MARKETS = {'US30': 'US30Cash', 'XAU/USD': 'XAUUSDm', 'EUR/USD': 'EURUSDm', 'GBP/USD': 'GBPUSDm', 'BTC/USD': 'BTCUSDm', 'US500': 'US500Cash'}

    def multi(self, markets=3):
        """A fake broker book that fills market orders, and `markets` resolvable app markets."""
        names = dict(list(self.MARKETS.items())[:markets])
        self.b.resolve_symbol = lambda s: names.get(s)
        info = self.m.symbol_info.return_value
        self.m.symbol_info = Mock(side_effect=lambda n: types.SimpleNamespace(**{**vars(info), 'name': n}))
        self.book = []
        def send(req):
            if req.get('action') != self.m.TRADE_ACTION_DEAL or req.get('position'):
                return types.SimpleNamespace(retcode=self.m.TRADE_RETCODE_DONE, order=0, price=100.0, comment='done')
            ticket = 7000 + len(self.book) + 1
            self.book.append(types.SimpleNamespace(ticket=ticket, magic=self.b.MAGIC, comment=req['comment'], symbol=req['symbol'],
                                                   type=0 if req['type'] == self.m.ORDER_TYPE_BUY else 1, price_open=100.0, price_current=100.0,
                                                   volume=req['volume'], sl=req['sl'], tp=req['tp'], profit=0.0, swap=0.0))
            return types.SimpleNamespace(retcode=self.m.TRADE_RETCODE_DONE, order=ticket, deal=ticket, price=100.0, comment='done')
        self.m.order_send = Mock(side_effect=send)
        self.m.positions_get = Mock(side_effect=lambda *a, **k: list(self.book))
        from autotrader import load_policy as _load_policy
        _policy = _load_policy(); _policy['enabled'] = True  # hypothetical authorized release (see test_autotrader.make)
        at = self.AutoTrader(self.b.__dict__, journal=self.journal, clock=lambda: self.T,
                             signal_source=lambda symbol, sets: dict(self.reading), universe_source=lambda: list(names), start_thread=False, policy=_policy,
                             news_source=lambda symbol: dict(self.news))
        self.at.disable()
        self.at = at
        return at

    def allow_positions(self, n, phrase=True):
        msg = {'type': 'autotrade_settings', 'environment': 'demo', 'settings': {'max_positions': n}, '_local_app': self.b._LOCAL_APP_PEER}
        if phrase:
            msg['confirm_phrase'] = 'SET POSITIONS %d' % n
        return self.at.run(msg)

    def test_20_max_positions_needs_the_typed_phrase_to_raise_and_none_to_lower(self):
        self.multi()
        r = self.allow_positions(3, phrase=False)
        self.assertEqual((r['ok'], r['code']), (False, 'CONFIRM_PHRASE_REQUIRED'))
        self.assertIn('SET POSITIONS 3', r['message'])
        bad = self.at.run({'type': 'autotrade_settings', 'environment': 'demo', 'settings': {'max_positions': 3},
                           '_local_app': self.b._LOCAL_APP_PEER, 'confirm_phrase': 'SET POSITIONS 4'})
        self.assertEqual(bad['code'], 'CONFIRM_PHRASE_REQUIRED')
        self.assertEqual(self.at.sniper['max_positions'], 1)
        self.assertTrue(self.allow_positions(3)['ok'])
        self.assertEqual(self.at.sniper['max_positions'], 3)
        self.assertTrue(self.allow_positions(2, phrase=False)['ok'], 'lowering never needs a phrase')
        a = self.at.snapshot()['automation']['sniper']
        self.assertEqual(a['max_positions_range'], [1, 10])
        print('\n[20] max_positions: no phrase ->', r['code'], '| SET POSITIONS 3 -> ok | lower to 2 -> ok')

    def test_21_several_markets_in_one_scan_one_position_each_and_a_freed_slot_is_refilled(self):
        self.multi(markets=4)
        self.assertTrue(self.allow_positions(3)['ok'])
        self.assertTrue(self.enable()['ok'])
        self.fresh_close()
        sent = self.rows('ORDER_SENDING')
        self.assertEqual(len(sent), 3, 'three free slots filled on one finished candle')
        self.assertEqual(len({r['mt5_symbol'] for r in sent}), 3, 'one position per market')
        self.assertEqual(len(self.at.trades), 3)
        self.assertEqual(self.at.snapshot()['automation']['limits']['max_positions_account_wide'], 3)
        self.assertEqual(len(self.at.snapshot()['automation']['open_trades']), 3)
        self.fresh_close()
        self.assertEqual(len(self.rows('ORDER_SENDING')), 3, 'no fourth position while three are open')
        self.assertIn('3 of 3', self.at.snapshot()['automation']['reason'])
        closed = self.book.pop(0)        # its broker take-profit was hit
        self.fresh_close()
        sent = self.rows('ORDER_SENDING')
        self.assertEqual(len(sent), 4)
        self.assertIn('CLOSED', self.events())
        held = {p.symbol for p in self.book}
        self.assertEqual(len(held), 3, 'still one position per market after the refill')
        self.assertNotIn(sent[-1]['mt5_symbol'], {r['mt5_symbol'] for r in sent[1:3]})
        # A restart replays every open trade from the journal (and starts OFF).
        again = self.make()
        self.assertEqual(len(again.trades), 3)
        self.assertIsNone(again.on)
        print('\n[21] 3 positions in one scan:', sorted(r['mt5_symbol'] for r in sent[:3]), '| refill after', closed.symbol, '->', sent[-1]['mt5_symbol'])

    def test_22_sniper_real_combined_worst_case_stays_inside_the_daily_stop(self):
        self.multi(markets=6)
        self.assertTrue(self.allow_positions(6)['ok'])
        self.m.account_info.return_value.trade_mode = self.m.ACCOUNT_TRADE_MODE_REAL
        self.assertTrue(self.enable(env='real', confirm_phrase='ENABLE SNIPER REAL AUTO')['ok'])
        self.fresh_close()
        sent = self.rows('ORDER_SENDING')
        limit = 1000 * self.at.daily_loss_pct() / 100
        worst = sum(abs(p.price_open - p.sl) * p.volume for p in self.book)
        self.assertLessEqual(worst, limit + 1e-6, 'REAL still respects the aggregate daily loss stop')
        self.assertLess(len(sent), 6, 'the REAL daily stop, not the slot count, limits the sixth entry')
        self.assertTrue(set(self.skipped_codes()) & {'RISK_BELOW_BROKER_MIN_VOLUME', 'DAILY_ROOM_USED_BY_OPEN_POSITIONS'}, self.skipped_codes())
        for r in sent[1:]:
            self.assertIn('open_risk_usd', r)
        print('\n[22] REAL 6 slots ->', len(sent), 'entries; worst case %.2f <= daily stop %.2f' % (worst, limit))

    def test_22b_sniper_demo_ignores_daily_room_but_keeps_per_trade_risk_and_stops(self):
        self.multi(markets=6)
        self.assertTrue(self.allow_positions(6)['ok'])
        self.assertTrue(self.enable()['ok'])
        self.b._mt5_daily_net.return_value = -12.0  # daily limit already exceeded before this scan
        self.fresh_close()

        sent = self.rows('ORDER_SENDING')
        self.assertEqual(len(sent), 6, 'all free Sniper DEMO slots can be filled after the daily limit')
        self.assertNotIn('DAILY_ROOM_USED_BY_OPEN_POSITIONS', self.skipped_codes())
        for row in sent:
            self.assertLessEqual(row['risk_pct'], 0.25)
            self.assertGreater(row['sl'], 0)
            self.assertGreater(row['tp'], 0)
        for row in sent[1:]:
            self.assertIn('open_risk_usd', row)
        limit = 1000 * self.at.daily_loss_pct() / 100
        worst = sum(abs(p.price_open - p.sl) * p.volume for p in self.book)
        self.assertGreater(worst, limit, 'the fixture proves aggregate daily room no longer caps Sniper DEMO entries')
        self.assertNotEqual(self.at.snapshot()['automation']['state'], 'HALTED_DAILY')

    def test_23_an_open_position_without_a_stop_blocks_new_entries(self):
        self.multi(markets=3)
        self.assertTrue(self.allow_positions(3)['ok'])
        self.assertTrue(self.enable()['ok'])
        self.book.append(types.SimpleNamespace(ticket=1, magic=0, comment='manual', symbol='EURUSDm', type=0, price_open=100.0,
                                               price_current=100.0, volume=0.1, sl=0.0, tp=0.0, profit=0.0, swap=0.0))
        self.fresh_close()
        self.assertEqual(self.rows('ORDER_SENDING'), [])
        self.assertIn('OPEN_POSITION_RISK_UNVERIFIED', self.skipped_codes())

    def test_24_generic_real_automation_keeps_one_position(self):
        self.multi(markets=3)
        self.assertTrue(self.allow_positions(3)['ok'])
        self.m.account_info.return_value.trade_mode = self.m.ACCOUNT_TRADE_MODE_REAL
        self.assertTrue(base.AutoTraderTests.enable(self, env='real')['ok'])
        self.assertEqual(self.at.max_positions(), 1)
        self.fresh_close()
        self.fresh_close()
        self.assertEqual(len(self.rows('ORDER_SENDING')), 1, 'the Sniper control never applies to the generic REAL automation')

    def test_tighter_risk_gives_smaller_volume(self):
        self.assertTrue(self.settings({'risk_pct': 0.1})['ok'])
        self.assertTrue(self.enable()['ok'])
        self.next_close()
        req = self.m.order_send.call_args.args[0]
        self.assertEqual(req['volume'], 0.66)  # 0.10% of 1000 = 1.00 at a 1.5 stop, rounded down
        self.assertLessEqual(self.rows('ORDER_SENDING')[0]['risk_pct'], 0.1)

    def test_pause_stop_new_entries_and_trade_cap(self):
        self.assertTrue(self.enable()['ok'])
        self.assertTrue(self.settings({'paused': True})['ok'])
        self.fresh_close()
        self.assertEqual(self.at.snapshot()['automation']['state'], 'PAUSED')
        self.m.order_send.assert_not_called()
        self.assertTrue(self.settings({'paused': False, 'no_new_entries': True})['ok'])
        self.fresh_close()
        self.assertIn('NO_NEW_ENTRIES', self.skipped_codes())
        self.m.order_send.assert_not_called()
        self.assertTrue(self.settings({'no_new_entries': False, 'max_trades_per_day': 1})['ok'])
        self.fresh_close()
        self.assertEqual(self.m.order_send.call_count, 1)
        self.m.positions_get.return_value = []
        self.at.trade = None
        self.fresh_close()
        self.assertEqual(self.m.order_send.call_count, 1)
        self.assertIn('MAX_TRADES_PER_DAY', self.skipped_codes())

    def test_symbol_filter_and_sessions(self):
        from autotrader import SNIPER_SESSIONS
        self.assertTrue(self.settings({'symbols': ['EURUSD']})['ok'])
        self.assertTrue(self.enable()['ok'])
        self.fresh_close()
        self.m.order_send.assert_not_called()  # US30 is outside the selected instruments
        hour = __import__('time').gmtime(self.T + 300).tm_hour
        outside = [k for k, (a, b) in SNIPER_SESSIONS.items() if not a <= hour < b]
        inside = [k for k, (a, b) in SNIPER_SESSIONS.items() if a <= hour < b]
        self.assertTrue(self.settings({'symbols': None, 'sessions': outside[:1]})['ok'])
        self.fresh_close()
        self.m.order_send.assert_not_called()
        self.assertIn('Outside the allowed Sniper sessions', self.at.snapshot()['automation']['reason'])
        self.assertTrue(self.settings({'sessions': inside or None})['ok'])
        self.fresh_close()
        self.assertEqual(self.m.order_send.call_count, 1)

    def test_controls_do_not_change_real_automation(self):
        self.assertTrue(self.settings({'risk_pct': 0.1, 'paused': True})['ok'])
        self.m.account_info.return_value.trade_mode = self.m.ACCOUNT_TRADE_MODE_REAL
        r = base.AutoTraderTests.enable(self, env='real')  # the separate owner-enabled automation module
        self.assertTrue(r['ok'], r)
        self.assertEqual(r['automation']['sniper']['effective']['risk_pct'], 0.25)
        self.next_close()
        self.assertEqual(self.m.order_send.call_count, 1)

    def test_registry(self):
        self.assertIn('autotrade_settings', self.b.HANDLERS)
        self.assertIn('autotrade_settings', self.b._NEED_AUTH)
        self.assertNotIn('autotrade_settings', self.b._MUTATING_COMMANDS)
        r = self.b.HANDLERS['autotrade_settings']({'type': 'autotrade_settings', '_session': 'none'})
        self.assertEqual(r['type'], 'error')


if __name__ == '__main__':
    unittest.main()
