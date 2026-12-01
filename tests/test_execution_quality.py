"""Mock-only protected-entry arithmetic and bridge regression tests."""
import importlib
import sys
import time
import unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'bridge'))
from execution_quality import evaluate_quality
legacy = importlib.import_module('test_mt5_bridge_readonly')


class QualityArithmeticTests(unittest.TestCase):
    def check(self, **changes):
        args=dict(side='BUY',bid=100,ask=100.01,entry=100.01,sl=99,tp=104,equity=10000,
                  loss=-10.1,reward=39.9,spread_cost=.1,slippage_cost=.2,fees=1)
        args.update(changes)
        return evaluate_quality(**args)

    def test_ready_does_not_claim_profit_probability(self):
        result=self.check()
        self.assertTrue(result['ok'])
        self.assertAlmostEqual(result['initial_risk'],11.4)
        self.assertGreater(result['net_rr'],1.5)
        self.assertNotIn('win_probability',result)

    def test_unknown_or_negative_costs_fail_closed(self):
        for value in [None,float('nan'),float('inf'),-1,True]:
            self.assertFalse(self.check(fees=value)['ok'])

    def test_sl_tp_spread_risk_and_net_reward(self):
        for args,code in [({'sl':0},'PROTECTION_REQUIRED'),({'tp':99},'INVALID_PROTECTION'),
                          ({'bid':99,'ask':100.01},'WIDE_SPREAD'),({'equity':100},'RISK_CAP'),
                          ({'reward':15},'NET_RR')]:
            with self.subTest(code=code):self.assertEqual(self.check(**args)['code'],code)

    def test_signal_expiry_drift_direction_invalidation_and_missing_times(self):
        signal=dict(side='BUY',entry=100,stop_loss=99,issued_at=1000,expires_at=1300)
        self.assertTrue(self.check(signal=signal,now=1100)['ok'])
        self.assertEqual(self.check(signal=signal,now=1301)['code'],'EXPIRED_SIGNAL')
        self.assertEqual(self.check(signal={**signal,'side':'SELL'},now=1100)['code'],'EXPIRED_SIGNAL')
        self.assertEqual(self.check(signal={**signal,'invalidated':True},now=1100)['code'],'EXPIRED_SIGNAL')
        self.assertEqual(self.check(signal={**signal,'entry':99.5,'stop_loss':98.5},now=1100)['code'],'LATE_ENTRY')
        self.assertEqual(self.check(signal={},now=1100)['code'],'INVALID_SIGNAL')


class ProtectedBridgeTests(unittest.TestCase):
    setUpClass=classmethod(legacy.ExnessBridgeDemoSafetyTests.setUpClass.__func__)
    tearDownClass=classmethod(legacy.ExnessBridgeDemoSafetyTests.tearDownClass.__func__)
    setUp=legacy.ExnessBridgeDemoSafetyTests.setUp
    demo_request=legacy.ExnessBridgeDemoSafetyTests.demo_request

    def direct(self,**changes):
        return self.demo_request(direct=True,confirmed=True,intent_id='protectedEntry123456789',**changes)

    def test_no_protection_direct_path_cannot_bypass_preview_risk_rules(self):
        for sl,tp in [(0,0),(99.9,0),(0,100.3)]:
            self.assertEqual(self.bridge.handle_order(self.direct(sl=sl,tp=tp))['type'],'error')
        self.fake_mt5.order_send.assert_not_called()

    def test_direct_high_risk_and_unknown_fee_config_never_send(self):
        result=self.bridge.handle_order(self.direct(lots=50,sl=99,tp=103))
        self.assertIn('0.25%',result['message'])
        self.bridge.QUALITY_FEE_PER_LOT=None
        self.assertIn('Unknown fees',self.bridge.handle_order(self.direct())['message'])
        self.fake_mt5.order_send.assert_not_called()

    def test_signal_rechecked_when_preview_is_confirmed(self):
        now=time.time()
        context=dict(side='BUY',entry=100,stop_loss=99.9,issued_at=now-1,expires_at=now+60)
        req=self.demo_request(signal_context=context)
        preview=self.bridge.handle_order_preview(req)
        self.assertEqual(preview['type'],'order_preview',preview)
        changed={**req,'signal_context':None,'preview_id':preview['preview_id'],'confirmed':True,'intent_id':'protectedConfirm123456'}
        self.assertIn('Signal context changed',self.bridge.handle_order(changed)['message'])
        self.fake_mt5.order_send.assert_not_called()

    def test_pending_exposure_and_daily_cap_cannot_be_bypassed(self):
        self.fake_mt5.orders_get.return_value=[object()]
        self.assertIn('one account-wide',self.bridge.handle_order(self.direct())['message'])
        self.fake_mt5.orders_get.return_value=[]
        import types
        self.fake_mt5.history_deals_get.return_value=[types.SimpleNamespace(profit=-10,commission=0,swap=0,fee=0)]
        result=self.bridge.handle_order(self.direct(demo_daily_loss_override=True))
        self.assertIn('Protected daily-loss',result['message'])
        self.fake_mt5.order_send.assert_not_called()

    def test_final_send_tick_is_rechecked_not_only_the_preview_tick(self):
        req=self.direct()
        self.fake_mt5.symbol_info_tick.side_effect=[
            self.fake_mt5.symbol_info_tick.return_value,
            type('Tick',(),dict(bid=100,ask=100,time=int(time.time())-120))()]
        self.assertIn('fresh broker tick',self.bridge.handle_order(req)['message'])
        self.fake_mt5.order_send.assert_not_called()

    def test_pending_missing_expiry_and_ambiguous_send_fail_closed(self):
        from types import SimpleNamespace
        self.fake_mt5.symbol_info.return_value.expiration_mode=0
        req=dict(confirmed=True,environment='demo',intent_id='pendingQuality123456789',symbol='EURUSD',
                 order_type='BUY_LIMIT',entry_price=99,sl=98.9,tp=99.3,lots=.01)
        blocked=self.bridge.handle_place_pending(req)
        self.assertIn('expiry',blocked['message'])
        self.fake_mt5.order_send.assert_not_called()
        self.fake_mt5.symbol_info.return_value.expiration_mode=4
        self.fake_mt5.order_send.side_effect=RuntimeError('simulated uncertain IPC result')
        result=self.bridge.handle_place_pending(req)
        self.assertIn('uncertain',result['message'])
        self.assertEqual(self.bridge.handle_place_pending(req),result)
        self.fake_mt5.order_send.assert_called_once()
        self.assertTrue(self.bridge._MT5_ORDER_UNCERTAIN)

    def test_fill_has_protected_risk_and_raw_deals_have_no_duplicate_entry_costs(self):
        fill=self.bridge.handle_order(self.direct())
        self.assertEqual(fill['type'],'filled',fill)
        self.assertTrue(fill['quality']['ok'])
        self.assertEqual(len(fill['journal_account_key']),32)
        import types
        rows=[types.SimpleNamespace(ticket=i+1,position_id=9,entry=e,type=0,symbol='EURUSD',volume=v,
                    profit=p,commission=c,swap=0,fee=0,time=1700000000+i,price=100)
              for i,(e,v,p,c) in enumerate([(0,1,0,-2),(1,.4,4,-.4),(1,.6,6,-.6)])]
        self.fake_mt5.history_deals_get.return_value=rows
        result=self.bridge.handle_deals_history({})
        outs=[d for d in result['deals'] if d['entry_kind']=='OUT']
        self.assertAlmostEqual(sum(d['commission'] for d in outs),-3)
        self.assertAlmostEqual(sum(d['raw_commission'] for d in result['deals']),-3)


if __name__=='__main__':unittest.main()
