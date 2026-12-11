"""Injected native evidence only. No MetaTrader5 import, terminal or order sends."""
import copy
import dataclasses
import json
from pathlib import Path
import sys
import types
import unittest
from unittest.mock import Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'bridge'))
from exnessmt5evidence import ExnessBinding, EntryIntent, EvidenceRejected, ExnessMT5Evidence


class ExnessEvidenceTests(unittest.TestCase):
    def setUp(self):
        self.time = 1800000000.0
        self.binding = ExnessBinding(123456, 'Exness-MT5-Test', 'real', (('EUR/USD', 'EURUSDm'),))
        self.intent = EntryIntent('a'*64, 'b'*64, self.binding.key, 'EUR/USD', 'BUY', .01, 1.19, 1.23,
                                  1.2, 1.201, self.time-1, 991001)
        self.account = types.SimpleNamespace(login=123456, server='Exness-MT5-Test', trade_mode=2,
                                             company='Exness Test Fixture', currency='USD',
                                             trade_allowed=True, trade_expert=True)
        self.terminal = types.SimpleNamespace(connected=True, trade_allowed=True, tradeapi_disabled=False)
        self.info = types.SimpleNamespace(name='EURUSDm', visible=True, point=.00001)
        self.tick = types.SimpleNamespace(bid=1.2, ask=1.2001, time=self.time, time_msc=int(self.time*1000))
        self.position = dict(ticket=9001, identifier=9001, symbol='EURUSDm', magic=self.intent.magic,
                             comment=self.intent.comment, type=0, volume=.01, price_open=1.2001,
                             sl=self.intent.sl, tp=self.intent.tp)
        self.entry = dict(ticket=8001, order=7001, position_id=9001, symbol='EURUSDm',
                          magic=self.intent.magic, comment=self.intent.comment, type=0, entry=0,
                          price=1.2001, volume=.01, time_msc=int((self.time-.5)*1000),
                          profit=0.0, commission=-.04, swap=0.0, fee=0.0)
        self.exit = dict(self.entry, ticket=8002, order=7002, type=1, entry=1, price=1.205,
                         comment='broker exit', time_msc=int((self.time-.1)*1000),
                         profit=4.9, commission=-.04, swap=-.01, fee=-.02)
        self.positions, self.orders, self.history = [self.position], [], [self.entry]
        self.result = dict(retcode=10009, order=7001, deal=8001, volume=.01, price=1.2001,
                           request=dict(action=1, type=0, symbol='EURUSDm', volume=.01,
                                        sl=self.intent.sl, tp=self.intent.tp, magic=self.intent.magic,
                                        comment=self.intent.comment))
        self.sdk = types.SimpleNamespace(
            account_info=Mock(side_effect=lambda: self.account), terminal_info=Mock(side_effect=lambda: self.terminal),
            symbols_get=Mock(side_effect=lambda: (self.info,)), symbol_info=Mock(side_effect=lambda **_: self.info),
            symbol_info_tick=Mock(side_effect=lambda **_: self.tick), positions_get=Mock(side_effect=lambda **_: self.positions),
            orders_get=Mock(side_effect=lambda: self.orders), history_deals_get=Mock(side_effect=lambda **_: self.history))
        self.forbidden = ('initialize', 'login', 'shutdown', 'symbol_select', 'order_check', 'order_send')
        for name in self.forbidden:
            setattr(self.sdk, name, Mock(side_effect=AssertionError('No native mutation permitted')))
        self.adapter = ExnessMT5Evidence(self.sdk, self.binding, clock=lambda: self.time)

    def tearDown(self):
        for name in self.forbidden:
            getattr(self.sdk, name).assert_not_called()

    def denied(self, fn, code):
        with self.assertRaises(EvidenceRejected) as caught:
            fn()
        self.assertEqual(caught.exception.code, code)

    def unknown(self):
        result = self.adapter.verify_entry(self.intent, self.result)
        self.assertEqual(result['outcome'], 'OUTCOME_UNKNOWN')
        self.assertEqual(set(result), {'outcome', 'intent_id', 'request_hash', 'code'})
        self.assertNotIn('broker_ref', result)

    def test_exact_real_and_demo_context_without_authority(self):
        for mode, enum in [('real', 2), ('demo', 0)]:
            with self.subTest(mode=mode):
                self.account.trade_mode = enum
                binding = dataclasses.replace(self.binding, environment=mode)
                result = ExnessMT5Evidence(self.sdk, binding, clock=lambda:self.time).context()
                self.assertEqual(result['environment'], mode)
                self.assertFalse(result['execution_authorized'])
                self.assertEqual(result['operator_authentication'], 'NOT_VERIFIED_BY_THIS_COMPONENT')
                self.assertNotIn('login', result); self.assertNotIn('server', result)

    def test_unknown_mode_wrong_identity_currency_and_broker_rejected(self):
        for field, value in [('trade_mode', 0), ('trade_mode', 1), ('trade_mode', True), ('login', True),
                             ('login', 987654), ('server', 'Exness-Other'), ('company', 'Other Broker'), ('currency', 'EUR')]:
            with self.subTest(field=field, value=value):
                original = getattr(self.account, field); setattr(self.account, field, value)
                try: self.denied(self.adapter.context, 'EXNESS_IDENTITY_OR_MODE_UNVERIFIED')
                finally: setattr(self.account, field, original)

    def test_disconnected_terminal_is_not_connected_account(self):
        self.terminal.connected=False
        self.denied(self.adapter.context, 'EXNESS_TERMINAL_DISCONNECTED')

    def test_permission_flags_do_not_authorize_or_modify_terminal(self):
        self.terminal.trade_allowed=False;self.account.trade_expert=False
        result=self.adapter.context()
        self.assertFalse(result['permission_flags']['terminal_trade_allowed'])
        self.assertFalse(result['permission_flags']['account_trade_expert'])
        self.assertFalse(result['execution_authorized'])

    def test_missing_position_or_order_snapshot_fails_closed(self):
        for name in ['positions', 'orders']:
            with self.subTest(name=name):
                old=getattr(self,name);setattr(self,name,None)
                try:self.denied(self.adapter.context,'EXNESS_SNAPSHOT_INCOMPLETE')
                finally:setattr(self,name,old)

    def test_identity_drift_during_read_discards_entire_snapshot(self):
        changed=copy.copy(self.account);changed.login=987654
        self.sdk.account_info.side_effect=[self.account,changed]
        self.denied(self.adapter.context,'EXNESS_IDENTITY_OR_MODE_UNVERIFIED')

    def test_provider_exceptions_are_redacted(self):
        self.sdk.account_info.side_effect=RuntimeError('private-password-token-and-path')
        self.denied(self.adapter.context,'EXNESS_NATIVE_READ_UNAVAILABLE')
        self.unknown()

    def test_clock_rollback_latches_and_read_deadline_is_checked_after_native_io(self):
        self.adapter.context();self.time-=1
        self.denied(self.adapter.context,'EXNESS_CLOCK_UNSAFE');self.time+=10
        self.denied(self.adapter.context,'EXNESS_CLOCK_UNSAFE')
        adapter=ExnessMT5Evidence(self.sdk,self.binding,clock=lambda:self.time)
        def slow():self.time+=6;return []
        self.sdk.orders_get.side_effect=slow
        self.denied(adapter.context,'EXNESS_READ_EXPIRED')

    def test_nonfinite_and_huge_clocks_rejected(self):
        for stamp in [True, float('nan'), float('inf'), 10**1000]:
            with self.subTest(stamp_type=type(stamp).__name__):
                self.denied(ExnessMT5Evidence(self.sdk,self.binding,clock=lambda:stamp).context,'EXNESS_CLOCK_UNSAFE')

    def test_explicit_symbol_map_no_suffix_guessing_or_market_watch_selection(self):
        c=self.adapter.catalogue();self.assertEqual(c['symbols'][0]['native_symbol'],'EURUSDm')
        self.assertTrue(c['symbols'][0]['available']);self.assertFalse(c['execution_authorized'])
        self.info.name='EURUSD'
        self.assertFalse(self.adapter.catalogue()['symbols'][0]['available'])
        self.denied(lambda:self.adapter.quote('EUR/USD'),'EXNESS_SYMBOL_UNAVAILABLE')
        self.denied(lambda:self.adapter.quote('EURUSDm'),'EXNESS_SYMBOL_NOT_CONFIGURED')

    def test_duplicate_or_incomplete_catalogue_is_rejected(self):
        self.sdk.symbols_get.side_effect=lambda:[self.info,self.info]
        self.denied(self.adapter.catalogue,'EXNESS_CATALOGUE_INVALID')
        self.sdk.symbols_get.side_effect=lambda:None
        self.denied(self.adapter.catalogue,'EXNESS_SNAPSHOT_INCOMPLETE')

    def test_fresh_bid_ask_quote_not_a_fill(self):
        q=self.adapter.quote('EUR/USD');self.assertEqual(q['bid'],1.2);self.assertEqual(q['ask'],1.2001)
        self.assertEqual(q['quote_at'],self.time);self.assertFalse(q['execution_authorized'])

    def test_bad_quotes_and_timestamps_rejected(self):
        for field,v in [('bid',0),('bid',True),('ask',1.1),('ask',float('nan')),
                        ('time_msc',int((self.time-6)*1000)),('time_msc',int((self.time+1)*1000)),
                        ('time_msc',float('nan')),('time_msc',True)]:
            with self.subTest(field=field):
                old=getattr(self.tick,field);setattr(self.tick,field,v)
                try:self.denied(lambda:self.adapter.quote('EUR/USD'),'EXNESS_QUOTE_STALE_OR_INVALID')
                finally:setattr(self.tick,field,old)

    def test_missing_millisecond_timestamp_uses_bounded_provider_seconds(self):
        self.tick.time_msc=0
        self.assertEqual(self.adapter.quote('EUR/USD')['quote_at'],self.time)
        self.tick.time=self.time-6
        self.denied(lambda:self.adapter.quote('EUR/USD'),'EXNESS_QUOTE_STALE_OR_INVALID')

    def test_entry_matches_raw_echo_exact_deal_and_owned_live_position(self):
        result=self.adapter.verify_entry(self.intent,self.result)
        self.assertEqual(result['outcome'],'FILLED');self.assertEqual(result['lots'],.01)
        self.assertEqual(result['price'],1.2001);self.assertRegex(result['broker_ref'],r'^[a-f0-9]{64}$')
        self.assertFalse(result['execution_authorized']);self.assertNotIn('deal',result)
        self.sdk.history_deals_get.assert_called_once_with(ticket=8001)

    def test_sell_entry_also_requires_matching_broker_direction(self):
        self.intent=dataclasses.replace(self.intent,side='SELL',sl=1.21,tp=1.17)
        self.result['request'].update(type=1,sl=1.21,tp=1.17)
        self.entry.update(type=1);self.position.update(type=1,sl=1.21,tp=1.17)
        self.assertEqual(self.adapter.verify_entry(self.intent,self.result)['outcome'],'FILLED')

    def test_success_retcode_alone_partial_fills_and_missing_result_are_unknown(self):
        original=self.result
        for result in [None,{'retcode':10009},dict(original,retcode=10010),dict(original,retcode=10008),
                       dict(original,retcode=10006),dict(original,retcode=True)]:
            with self.subTest(retcode=None if result is None else result.get('retcode')):
                self.result=result;self.unknown()
        self.result=original

    def test_request_echo_tampering_is_unknown(self):
        for field,v in [('symbol','EURUSD'),('volume',.02),('magic',991002),('comment','other'),
                        ('sl',0),('tp',0),('type',True),('action',True)]:
            with self.subTest(field=field):
                old=self.result['request'][field];self.result['request'][field]=v
                try:self.unknown()
                finally:self.result['request'][field]=old

    def test_missing_duplicate_mismatched_deals_and_raw_fill_volume_are_unknown(self):
        original=self.history
        for rows in [None,[],[self.entry,self.entry],[dict(self.entry,order=7)],
                     [dict(self.entry,position_id=True)],[dict(self.entry,volume=.005)],
                     [dict(self.entry,magic=True)],[dict(self.entry,price=1.25)],
                     [dict(self.entry,comment='other')],[dict(self.entry,time_msc=int((self.time+1)*1000))]]:
            with self.subTest(rows_count=None if rows is None else len(rows)):
                self.history=rows;self.unknown()
        self.history=original;self.result['volume']=.005;self.unknown()

    def test_open_position_protection_owner_mode_size_and_exposure_are_required(self):
        for field,v in [('sl',0),('tp',0),('identifier',9002),('ticket',9002),('magic',991002),
                        ('comment','manual'),('type',1),('volume',.02),('price_open',1.205)]:
            with self.subTest(field=field):
                old=self.position[field];self.position[field]=v
                try:self.unknown()
                finally:self.position[field]=old
        self.orders=[{'ticket':5}];self.unknown();self.orders=[]
        self.positions=[self.position,self.position];self.unknown()

    def test_old_ack_and_identity_drift_never_become_rejection_or_fill(self):
        self.time+=6;self.unknown();self.time-=6
        # New instance: clock rollback itself also fails closed on the old one.
        self.adapter=ExnessMT5Evidence(self.sdk,self.binding,clock=lambda:self.time)
        changed=copy.copy(self.account);changed.trade_mode=0
        self.sdk.account_info.side_effect=[self.account,changed];self.unknown()

    def test_closed_history_sums_all_explicit_components_without_full_net_claim(self):
        self.positions=[];self.history=[self.entry,self.exit]
        result=self.adapter.settlement(self.intent,entry_ticket=8001,position_id=9001)
        self.assertEqual(result['status'],'POSITION_CLOSED_HISTORY_OBSERVED')
        self.assertAlmostEqual(result['attributed_net_usd'],4.79)
        self.assertFalse(result['costs_verified']);self.assertFalse(result['execution_authorized'])
        self.assertEqual(result['deal_count'],2);self.assertTrue(result['flat_observed'])
        self.assertNotIn('realizedNetUsd',result)

    def test_partial_exits_must_balance_full_original_volume(self):
        self.positions=[]
        self.history=[self.entry,dict(self.exit,volume=.004),dict(self.exit,ticket=8003,volume=.006)]
        self.assertEqual(self.adapter.settlement(self.intent,entry_ticket=8001,position_id=9001)['deal_count'],3)
        self.history.pop()
        self.denied(lambda:self.adapter.settlement(self.intent,entry_ticket=8001,position_id=9001),'EXNESS_HISTORY_INCOMPLETE')

    def test_open_or_pending_account_blocks_closed_history_projection(self):
        self.history=[self.entry,self.exit]
        self.denied(lambda:self.adapter.settlement(self.intent,entry_ticket=8001,position_id=9001),'EXNESS_ACCOUNT_NOT_FLAT')
        self.positions=[];self.orders=[{'ticket':5}]
        self.denied(lambda:self.adapter.settlement(self.intent,entry_ticket=8001,position_id=9001),'EXNESS_ACCOUNT_NOT_FLAT')

    def test_missing_duplicate_or_foreign_history_is_not_settlement(self):
        self.positions=[]
        for rows in [[],[self.entry],[self.entry,self.exit,self.exit],
                     [self.entry,dict(self.exit,position_id=9002)],
                     [self.entry,dict(self.exit,magic=991002)],
                     [self.entry,dict(self.exit,type=0)],
                     [self.entry,dict(self.exit,entry=2)]]:
            with self.subTest(rows_count=len(rows)):
                self.history=rows
                with self.assertRaises(EvidenceRejected):self.adapter.settlement(self.intent,entry_ticket=8001,position_id=9001)

    def test_absent_nonfinite_costs_not_zero_filled(self):
        self.positions=[]
        for field,v in [('fee',None),('commission',float('nan')),('profit',float('inf')),('swap',True)]:
            with self.subTest(field=field):
                self.history=[self.entry,dict(self.exit,**{field:v})]
                self.denied(lambda:self.adapter.settlement(self.intent,entry_ticket=8001,position_id=9001),'EXNESS_COST_COMPONENTS_UNVERIFIED')

    def test_bad_constructor_or_intent_has_no_native_side_effect(self):
        for patch in [dict(environment='unknown'),dict(login=True),dict(server='Other'),dict(currency='EUR'),
                      dict(symbols=(('EUR/USD','EURUSDm'),('EUR/USD','EURUSDx')))]:
            with self.subTest(fields=tuple(patch)):
                with self.assertRaises(EvidenceRejected):dataclasses.replace(self.binding,**patch)
        for patch in [dict(lots=True),dict(minimum_price=1.22),dict(sent_at=float('nan')),dict(intent_id='x'),dict(magic=True)]:
            with self.subTest(fields=tuple(patch)):
                with self.assertRaises(EvidenceRejected):dataclasses.replace(self.intent,**patch)
        for age in [0,6,float('nan'),True]:
            with self.assertRaises(EvidenceRejected):ExnessMT5Evidence(self.sdk,self.binding,max_quote_age=age)
        self.sdk.account_info.assert_not_called()

    def test_no_authorization_or_mutation_entrypoints_and_no_native_import(self):
        for name in ['enter','close','start','submit','login','initialize','order_send']:
            self.assertFalse(hasattr(self.adapter,name))
        text=Path(__file__).resolve().parents[1].joinpath('bridge/exnessmt5evidence.py').read_text()
        self.assertNotIn('import MetaTrader5',text)
        import ast
        mutations={n.func.attr for n in ast.walk(ast.parse(text)) if isinstance(n,ast.Call) and isinstance(n.func,ast.Attribute)}
        self.assertTrue(mutations.isdisjoint(self.forbidden))
        self.assertNotIn('123456',repr(self.binding))
        self.assertNotIn(self.intent.intent_id,repr(self.intent))

    def test_intent_cannot_be_reused_on_another_account(self):
        self.intent=dataclasses.replace(self.intent,account_key='c'*64)
        self.unknown()
        self.positions=[];self.history=[self.entry,self.exit]
        self.denied(lambda:self.adapter.settlement(self.intent,entry_ticket=8001,position_id=9001),'EXNESS_INTENT_ACCOUNT_MISMATCH')
        self.sdk.account_info.assert_not_called()

    def test_final_identity_read_cannot_publish_a_now_stale_quote_or_ack(self):
        self.tick.time_msc=int((self.time-4)*1000)
        calls=[0]
        def slow_identity():
            calls[0]+=1
            if calls[0] % 2 == 0:self.time+=4
            return self.account
        self.sdk.account_info.side_effect=slow_identity
        self.denied(lambda:self.adapter.quote('EUR/USD'),'EXNESS_QUOTE_STALE_OR_INVALID')
        self.intent=dataclasses.replace(self.intent,sent_at=self.time-4)
        self.entry['time_msc']=int((self.time-1)*1000)
        self.unknown()
