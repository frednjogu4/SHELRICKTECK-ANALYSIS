"""OWNER WINDOWS ONLY. CI skips this suite; a skip is NOT broker acceptance.
Run alone with no competing bridge. Never paste the environment values in chat.
Read-only auth opt-in: AURUM_RUN_MT5_DEMO_INTEGRATION=DEMO_READONLY
One actual DEMO order additionally requires:
 AURUM_RUN_MT5_DEMO_EXECUTION=CONFIRM_ONE_DEMO_ENTRY
 AURUM_DEMO_SYMBOL, AURUM_DEMO_LOTS, AURUM_DEMO_NOTIONAL_USD
Private login uses AURUM_DEMO_LOGIN/PASSWORD/SERVER. Provider/signing/fee env
must be configured in both this process and local Node API. No REAL fallback.
"""
import os
import sys
import time
import unittest
from pathlib import Path

@unittest.skipUnless(sys.platform=='win32' and os.environ.get('AURUM_RUN_MT5_DEMO_INTEGRATION')=='DEMO_READONLY','OWNER_WINDOWS_MT5_DEMO_NOT_AVAILABLE: explicit owner opt-in required; not broker acceptance')
class OwnerMT5DemoIntegration(unittest.TestCase):
    def setUp(self):
        sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'bridge'))
        import mt5_bridge
        self.b=mt5_bridge
        for name in ('AURUM_DEMO_LOGIN','AURUM_DEMO_PASSWORD','AURUM_DEMO_SERVER'):
            self.assertTrue(os.environ.get(name),'Missing private owner environment variable '+name)
        reply=self.b.handle_login({'login':os.environ['AURUM_DEMO_LOGIN'],'password':os.environ['AURUM_DEMO_PASSWORD'],'server':os.environ['AURUM_DEMO_SERVER'],'environment':'demo'})
        self.assertEqual(reply.get('type'),'logged','DEMO authentication rejected; inspect redacted local diagnostics')
        self.assertEqual(reply.get('environment'),'demo')
        self.binding=self.b._journal_account_key()

    def tearDown(self):
        self.b.mt5.shutdown()
        sys.path.pop(0)

    def test_verified_demo_account_readonly(self):
        r=self.b.handle_account({});self.assertEqual(r.get('environment'),'demo');self.assertTrue(r.get('identity_verified'));self.assertTrue(r.get('terminal_connected'))

    @unittest.skipUnless(os.environ.get('AURUM_RUN_MT5_DEMO_EXECUTION')=='CONFIRM_ONE_DEMO_ENTRY','NO_DEMO_ORDER_AUTHORIZATION: read-only integration only')
    def test_one_demo_pipeline_acknowledgement(self):
        engine=self.b._DEMO_SNIPER
        def call(stage,**fields):
            r=engine.run({'type':'sniper_'+stage,'binding':self.binding,**fields});self.assertTrue(r['ok'],str(r.get('code')));return r['data']
        symbol=os.environ.get('AURUM_DEMO_SYMBOL');self.assertTrue(symbol,'Explicit broker symbol required')
        candidates=call('scan',symbols=[symbol])['candidates'];self.assertTrue(candidates[0]['ok'],'No current closed-candle setup: owner acceptance remains outstanding')
        preview=call('preview',candidate_id=candidates[0]['candidate_id'],volume=float(os.environ['AURUM_DEMO_NOTIONAL_USD']),lots=float(os.environ['AURUM_DEMO_LOTS']))
        arm=call('arm',confirmed_demo=True)
        try:
            ack=call('execute',intent_id=preview['intent_id'],arm_id=arm['arm_id'],confirmed_demo=True)
            self.assertEqual(ack['status'],'EXECUTED');self.assertGreater(ack['ack']['deal'],0)
            call('monitor',arm_id=arm['arm_id'])
            if os.environ.get('AURUM_RUN_MT5_DEMO_TARGET')=='CONFIRM_OWNED_DEMO_NET_TARGET':
                monitor=call('monitor',arm_id=arm['arm_id'])
                self.assertEqual(len(monitor['positions']),1,'Position ownership unresolved; no close authorized')
                ticket=monitor['positions'][0]['ticket']
                call('target',ticket=ticket,target_usd=float(os.environ['AURUM_DEMO_TARGET_USD']),arm_id=arm['arm_id'],confirmed_demo=True)
                deadline=time.monotonic()+min(900,float(os.environ.get('AURUM_DEMO_WAIT_SECONDS','120')))
                verified=False
                while time.monotonic()<deadline:
                    time.sleep(2);call('monitor',arm_id=arm['arm_id'])
                    history=call('history')['records']
                    verified=any(r.get('position_id')==ticket and r['status']=='CLOSED' and r.get('realized_net_status')=='VERIFIED' for r in history)
                    if verified:break
                self.assertTrue(verified,'No acknowledged DEMO target close with verified realized deals within owner window; target acceptance remains outstanding')
        finally:
            call('disarm')
        # Deliberately leaves broker SL/TP intact; never force-closes/changes permissions.
