"""Real DEMO management handlers with fake MT5; zero live broker access."""
import copy
import tempfile
import time
import types
import unittest
from pathlib import Path
from unittest.mock import Mock, patch
import test_mt5_bridge_readonly as fixtures


class OrderManagementTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        fixtures.ExnessBridgeDemoSafetyTests.setUpClass()

    @classmethod
    def tearDownClass(cls):
        fixtures.ExnessBridgeDemoSafetyTests.tearDownClass()

    def setUp(self):
        self.fixture=fixtures.ExnessBridgeDemoSafetyTests();self.fixture.setUp()
        self.b,self.m=self.fixture.bridge,self.fixture.fake_mt5
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup)
        self.path=Path(self.temp.name)/'management.jsonl'
        self.policy=self.b.RELEASE_POLICY
        self.b.RELEASE_POLICY={**self.policy,'executionAvailable':True}
        self.addCleanup(setattr,self.b,'RELEASE_POLICY',self.policy)
        self.old_auth=self.b.MT5_AUTH_TEST_MODE;self.b.MT5_AUTH_TEST_MODE=False;self.addCleanup(setattr,self.b,'MT5_AUTH_TEST_MODE',self.old_auth)
        self.m.terminal_info.return_value.tradeapi_disabled=False;self.m.account_info.return_value.trade_expert=True
        self.m.symbol_info.return_value.trade_freeze_level=0
        self.m.TRADE_ACTION_SLTP=6;self.m.TRADE_ACTION_MODIFY=7;self.m.TRADE_ACTION_REMOVE=8
        self.m.TRADE_ACTION_PENDING=5;self.m.ORDER_TIME_SPECIFIED=2
        self.m.ORDER_TYPE_BUY_LIMIT=2;self.m.ORDER_TYPE_SELL_LIMIT=3;self.m.ORDER_TYPE_BUY_STOP=4;self.m.ORDER_TYPE_SELL_STOP=5
        self.pos=types.SimpleNamespace(ticket=1001,symbol='US30Cash',magic=self.b.MAGIC,type=self.m.POSITION_TYPE_BUY,volume=.03,price_open=100.,sl=99.,tp=103.)
        self.pending=types.SimpleNamespace(ticket=2001,symbol='US30Cash',magic=self.b.MAGIC,type=self.m.ORDER_TYPE_BUY_LIMIT,volume_current=.03,price_open=99.,sl=98.,tp=102.,time_expiration=int(time.time())+120)
        self.m.positions_get.return_value=[self.pos];self.m.orders_get.return_value=[self.pending]
        self.m.order_check=Mock(return_value=types.SimpleNamespace(retcode=0))
        self.m.order_send.side_effect=lambda request:types.SimpleNamespace(retcode=self.m.TRADE_RETCODE_DONE,request=types.SimpleNamespace(**request),request_id=123,price=request.get('price',0.),volume=request.get('volume',0.),deal=9002,order=request.get('order',9001))
        self.session='mock-management-session';self.b._DEMO_SNIPER.open_session(self.session);self.addCleanup(self.b._DEMO_SNIPER.close_session,self.session)
        from ordermanagement import DemoOrderManagement
        self.manager=DemoOrderManagement(self.b.__dict__,self.path)
        self.binding=self.b._journal_account_key()

    def call(self, stage, **kwargs):
        return self.manager.run({'type':'management_'+stage,'binding':self.binding,'environment':'demo','_session':self.session,**kwargs})

    def plan(self, action):
        return dict(action=action,ticket=2001 if action in ('modify_pending','cancel_pending') else 1001,
                    **{'modify_position':{'sl':99.5,'tp':103.},'modify_pending':{'entry_price':98.9,'sl':98.,'tp':102.,'expiration':self.pending.time_expiration},
                       'partial_close':{'lots':.01},'close_position':{},'cancel_pending':{}}[action])

    def preview(self, action):
        result=self.call('preview',**self.plan(action));self.assertTrue(result['ok'],result);self.m.order_send.assert_not_called();return result['data']

    def test_all_five_management_actions_check_preview_confirm_and_exact_done(self):
        for action in self.manager.ACTIONS:
            with self.subTest(action=action):
                proof=self.preview(action)
                result=self.call('submit',intent_id=proof['intent_id'],confirmed=True)
                self.assertTrue(result['ok'],result);row=result['data'];self.assertEqual(row['status'],'ACKNOWLEDGED',row)
                self.assertEqual(row['retcode'],10009);self.assertEqual(row['symbol'],'US30Cash')
                self.assertEqual(row['binding'],self.binding);self.assertEqual(row['action'],action)
                request=self.m.order_send.call_args.args[0];self.assertEqual(request['magic'],self.b.MAGIC)
                self.assertEqual(request.get('position',request.get('order')),self.plan(action)['ticket'])
                if 'close' in action:
                    self.assertEqual(request['type'],self.m.ORDER_TYPE_SELL,'exact BUY position closes with a SELL deal bound by position ID')
                    self.assertEqual(row['position_side'],'BUY');self.assertEqual(request['deviation'],10)
                before=self.m.order_send.call_count
                duplicate=self.call('submit',intent_id=proof['intent_id'],confirmed=True)
                self.assertEqual(duplicate['data']['status'],'ACKNOWLEDGED');self.assertEqual(self.m.order_send.call_count,before)
                text=self.path.read_text();self.assertLess(text.index('SENDING'),text.index('ACKNOWLEDGED'))
                self.m.order_send.reset_mock()

    def test_sell_position_closes_with_position_bound_buy_not_a_new_buy_entry(self):
        self.pos.type=self.m.POSITION_TYPE_SELL;self.pos.sl=101.;self.pos.tp=97.
        proof=self.preview('partial_close');r=self.call('submit',intent_id=proof['intent_id'],confirmed=True)
        self.assertEqual(r['data']['status'],'ACKNOWLEDGED');request=self.m.order_send.call_args.args[0]
        self.assertEqual(request['type'],self.m.ORDER_TYPE_BUY);self.assertEqual(request['position'],1001);self.assertEqual(r['data']['position_side'],'SELL')

    def test_unconfirmed_expired_wrong_session_changed_account_and_new_stop_never_send(self):
        for case in ['unconfirmed','expired','session','binding','newstop']:
            proof=self.preview('partial_close')
            if case=='expired':self.manager.previews[proof['intent_id']]['at']-=31
            if case=='newstop':self.b._STOP_GENERATION+=1
            result=self.call('submit',intent_id=proof['intent_id'],confirmed=case!='unconfirmed',
                             **({'_session':'other'} if case=='session' else {'binding':'other'} if case=='binding' else {}))
            self.assertFalse(result['ok'],result);self.m.order_send.assert_not_called()

    def test_foreign_magic_missing_metadata_unknown_exposure_permissions_release_and_real_fail_closed(self):
        for field in ['magic','snapshot','freeze','symbol','permission','api','release','real']:
            with self.subTest(field=field):
                if field=='magic':self.pos.magic=0
                if field=='snapshot':self.m.orders_get.return_value=None
                if field=='freeze':self.m.symbol_info.return_value.trade_freeze_level=None
                if field=='symbol':self.m.symbol_info.return_value.name='DIFFERENT'
                if field=='permission':self.m.account_info.return_value.trade_expert=False
                if field=='api':self.m.terminal_info.return_value.tradeapi_disabled=True
                if field=='release':self.b.RELEASE_POLICY['executionAvailable']=False
                result=self.call('preview',**{**self.plan('partial_close'),**({'environment':'real'} if field=='real' else {})})
                self.assertFalse(result['ok'],result);self.m.order_send.assert_not_called()
                self.pos.magic=self.b.MAGIC;self.m.orders_get.return_value=[self.pending]
                self.m.symbol_info.return_value.trade_freeze_level=0;self.m.symbol_info.return_value.name='US30Cash'
                self.m.account_info.return_value.trade_expert=True;self.m.terminal_info.return_value.tradeapi_disabled=False;self.b.RELEASE_POLICY['executionAvailable']=True

    def test_close_can_reduce_risk_when_free_margin_or_equity_has_fallen(self):
        self.m.account_info.return_value.margin_free=-10.;self.m.account_info.return_value.equity=-5.
        proof=self.preview('close_position');r=self.call('submit',intent_id=proof['intent_id'],confirmed=True)
        self.assertEqual(r['data']['status'],'ACKNOWLEDGED')

    def test_partial_volume_and_dust_never_round_up_or_close_full_position_implicitly(self):
        for lots in [0,.001,.015,.025,.03,.04,True,float('nan')]:
            result=self.call('preview',**{**self.plan('partial_close'),'lots':lots});self.assertFalse(result['ok'],(lots,result))
        self.m.order_send.assert_not_called()

    def test_stop_removal_widening_freeze_and_expiry_extension_are_rejected(self):
        for change in [{'sl':0},{'sl':98.5},{'tp':0},{'sl':100.}]:
            result=self.call('preview',**{**self.plan('modify_position'),**change});self.assertFalse(result['ok'],result)
        for change in [{'expiration':self.pending.time_expiration+1},{'entry_price':99.5,'sl':97.},{'lots':1.}]:
            plan={**self.plan('modify_pending'),**change}
            # Extra lots cannot amend volume: request always retains the exact broker volume.
            result=self.call('preview',**plan)
            if 'lots' in change:
                self.assertTrue(result['ok']);self.assertNotIn('volume',result['data']['request'])
            else:self.assertFalse(result['ok'],result)
        self.m.order_send.assert_not_called()

    def test_changed_position_or_quoted_price_requires_a_new_preview(self):
        proof=self.preview('partial_close');self.pos.volume=.02
        self.assertEqual(self.call('submit',intent_id=proof['intent_id'],confirmed=True)['code'],'POSITION_OR_PENDING_ORDER_CHANGED')
        self.pos.volume=.03;proof=self.preview('close_position');self.m.symbol_info_tick.return_value.bid=99.
        self.assertEqual(self.call('submit',intent_id=proof['intent_id'],confirmed=True)['code'],'CLOSE_QUOTE_MOVED')
        self.m.order_send.assert_not_called()

    def test_changes_during_order_check_are_rechecked_before_send(self):
        proof=self.preview('partial_close')
        def check(request):self.pos.volume=.02;return types.SimpleNamespace(retcode=0)
        self.m.order_check.side_effect=check
        self.assertEqual(self.call('submit',intent_id=proof['intent_id'],confirmed=True)['code'],'MANAGEMENT_EVIDENCE_CHANGED_DURING_CHECK');self.m.order_send.assert_not_called()

    def test_unknown_partial_pending_mismatched_and_exception_ack_never_retry_and_survive_restart(self):
        from ordermanagement import DemoOrderManagement
        for mode in ['none','partial','pending','mismatch','exception']:
            with self.subTest(mode=mode):
                self.path=Path(self.temp.name)/(mode+'.jsonl');self.manager=DemoOrderManagement(self.b.__dict__,self.path)
                self.b._MT5_ORDER_UNCERTAIN=False;self.m.order_send.reset_mock()
                proof=self.preview('partial_close')
                def send(request):
                    if mode=='exception':raise RuntimeError('connector failure with private contents')
                    if mode=='none':return None
                    echo=copy.deepcopy(request)
                    if mode=='mismatch':echo['position']=9999
                    return types.SimpleNamespace(retcode=10010 if mode=='partial' else 10008 if mode=='pending' else 10009,request=types.SimpleNamespace(**echo),request_id=1,volume=.01,price=100.,deal=1)
                self.m.order_send.side_effect=send
                result=self.call('submit',intent_id=proof['intent_id'],confirmed=True)
                self.assertEqual(result['data']['status'],'OUTCOME_UNKNOWN',result)
                self.assertTrue(self.b._MT5_ORDER_UNCERTAIN);self.call('submit',intent_id=proof['intent_id'],confirmed=True);self.assertEqual(self.m.order_send.call_count,1)
                self.b._MT5_ORDER_UNCERTAIN=False;self.manager=DemoOrderManagement(self.b.__dict__,self.path)
                self.assertEqual(self.call('preview',**self.plan('close_position'))['code'],'OUTCOME_RECONCILIATION_REQUIRED')
                self.assertNotIn('private contents',self.path.read_text())

    def test_explicit_requote_is_logged_as_rejected_and_never_automatically_retried(self):
        proof=self.preview('close_position')
        self.m.order_send.side_effect=lambda request:types.SimpleNamespace(retcode=10004,request=types.SimpleNamespace(**request),request_id=1)
        r=self.call('submit',intent_id=proof['intent_id'],confirmed=True);self.assertEqual(r['data']['status'],'REJECTED');self.assertEqual(r['data']['retcode'],10004)
        self.call('submit',intent_id=proof['intent_id'],confirmed=True);self.assertEqual(self.m.order_send.call_count,1)

    def test_write_before_send_failure_is_fail_closed(self):
        proof=self.preview('partial_close')
        with patch.object(self.manager,'save',side_effect=OSError('disk full')):
            result=self.call('submit',intent_id=proof['intent_id'],confirmed=True)
        self.assertFalse(result['ok']);self.m.order_send.assert_not_called()

    def test_public_registry_is_release_guarded_and_authenticated(self):
        for command in ('management_preview','management_submit','management_history'):
            self.assertIn(command,self.b._NEED_AUTH);self.assertIn(command,self.b.HANDLERS)
        self.b.RELEASE_POLICY['executionAvailable']=False
        for command in ('management_preview','management_submit'):
            self.assertIn(self.b.HANDLERS[command]({'type':command})['code'],{'FINANCIAL_TRANSACTIONS_DISABLED','RELEASE_EXECUTION_UNAVAILABLE'})
        self.m.order_send.assert_not_called()

    def test_corrupt_journal_and_competing_process_lock_fail_closed(self):
        from ordermanagement import DemoOrderManagement
        self.path.write_text('{torn');self.manager=DemoOrderManagement(self.b.__dict__,self.path)
        self.assertFalse(self.call('preview',**self.plan('close_position'))['ok']);self.m.order_send.assert_not_called()
        other=Path(self.temp.name)/'other.jsonl';first=DemoOrderManagement(self.b.__dict__,other);second=DemoOrderManagement(self.b.__dict__,other)
        with first.lease():
            result=second.run({'type':'management_preview','binding':self.binding,'environment':'demo','_session':self.session,**self.plan('close_position')})
            self.assertEqual(result['code'],'MANAGEMENT_JOURNAL_BUSY')

    def test_stop_or_expiry_during_durable_reservation_blocks_send(self):
        original = self.manager.save
        for case in ('stop', 'expiry', 'position'):
            proof = self.preview('partial_close')
            def save(row):
                original(row)
                if row['status'] == 'SENDING':
                    if case == 'stop': self.b._STOP_GENERATION += 1
                    elif case == 'position': self.pos.volume = .02
                    else: self.manager.previews.clear()
            # Advance the clock only after the SENDING fsync in the expiry case.
            def expire(row):
                save(row)
                if row['status'] == 'SENDING': self.manager.now = lambda: time.time() + 31
            with patch.object(self.manager, 'save', side_effect=expire if case == 'expiry' else save):
                result = self.call('submit', intent_id=proof['intent_id'], confirmed=True)
            self.assertFalse(result['ok'], result); self.m.order_send.assert_not_called()
            self.assertEqual(self.manager.records[proof['intent_id']]['status'], 'REJECTED')
            self.manager.now = time.time

    def test_terminal_journal_write_failure_keeps_durable_sending_and_shared_unknown_latch(self):
        from ordermanagement import DemoOrderManagement
        proof = self.preview('partial_close'); original = self.manager.save
        def save(row):
            if row['status'] != 'SENDING':
                self.manager.error = 'MANAGEMENT_JOURNAL_WRITE_FAILED'
                self.b._MT5_ORDER_UNCERTAIN = True
                raise OSError('disk unavailable')
            original(row)
        with patch.object(self.manager, 'save', side_effect=save):
            result = self.call('submit', intent_id=proof['intent_id'], confirmed=True)
        self.assertFalse(result['ok']); self.assertEqual(self.m.order_send.call_count, 1)
        self.b._MT5_ORDER_UNCERTAIN = False
        restarted = DemoOrderManagement(self.b.__dict__, self.path)
        self.assertTrue(restarted.unresolved()); self.assertTrue(self.b._MT5_ORDER_UNCERTAIN)
        self.assertEqual(restarted.records[proof['intent_id']]['status'], 'SENDING')

    def test_unknown_sniper_journal_blocks_management_even_if_memory_latch_was_reset(self):
        with patch.object(self.b._DEMO_SNIPER, 'records', {'other': {'status': 'OUTCOME_UNKNOWN'}}):
            result = self.call('preview', **self.plan('close_position'))
        self.assertEqual(result['code'], 'OUTCOME_RECONCILIATION_REQUIRED'); self.m.order_send.assert_not_called()

    def test_login_attempt_revokes_management_proofs_even_for_same_account(self):
        self.preview('partial_close')
        with patch.object(self.b, '_ORDER_MANAGEMENT', self.manager):
            self.b.handle_login({})  # Invalid credentials are local fakes; no broker login/order.
        self.assertEqual(self.manager.previews, {}); self.m.order_send.assert_not_called()
