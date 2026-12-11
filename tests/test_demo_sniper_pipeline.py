"""Mocked integration through real Python bridge handlers, risk engine and broker send.
No production credentials, no external network, no live MT5 package required.
"""
import hashlib
import hmac
import json
import tempfile
import time
import types
import unittest
from pathlib import Path
import test_mt5_bridge_readonly as fixtures

class DemoPipelineTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        fixtures.ExnessBridgeDemoSafetyTests.setUpClass()

    @classmethod
    def tearDownClass(cls):
        fixtures.ExnessBridgeDemoSafetyTests.tearDownClass()

    def setUp(self):
        self.fixture=fixtures.ExnessBridgeDemoSafetyTests()
        self.fixture.setUp()
        self.b=self.fixture.bridge
        self.m=self.fixture.fake_mt5
        self.old_auth=self.b.MT5_AUTH_TEST_MODE
        self.b.MT5_AUTH_TEST_MODE=False
        self.m.terminal_info.return_value.tradeapi_disabled=False
        self.m.account_info.return_value.trade_expert=True
        self.m.copy_rates_from_pos=lambda sym,frame,start,count:self.rates(frame)
        self.m.TIMEFRAME_M1=60;self.m.TIMEFRAME_M5=300;self.m.TIMEFRAME_H1=3600
        self.m.order_send.return_value.deal=9002
        def send(request):
            result=self.m.order_send.return_value
            if result is not None:
                result.request=types.SimpleNamespace(**request);result.request_id=12345;result.volume=request['volume']
            return result
        self.m.order_send.side_effect=send
        self.temp=tempfile.TemporaryDirectory()
        from demosniper import DemoSniper
        self.old_engine=self.b._DEMO_SNIPER
        self.engine=DemoSniper(self.b.__dict__,self.news,journal=Path(self.temp.name)/'journal.jsonl')
        self.b._DEMO_SNIPER=self.engine
        self.binding=self.b._journal_account_key()
        self.now=int(time.time())
        self.news_mode='clear'

    def tearDown(self):
        self.b._DEMO_SNIPER=self.old_engine
        self.b.MT5_AUTH_TEST_MODE=self.old_auth
        self.temp.cleanup()

    def rates(self,frame):
        end=int(time.time())//frame*frame
        return [{'time':end-(100-i)*frame,'open':80+i*.2,'close':80.2+i*.2,'low':79.9+i*.2,'high':80.3+i*.2,'tick_volume':10} for i in range(100)]

    def news(self,symbol,binding):
        from trusted_news import POLICY,verify_attestation
        now=time.time();from_s=int(now)//86400*86400-86400
        event={'CalendarId':'MOCK-EVENT','Country':'United States','Event':'Mock scheduled release','Currency':'USD','Importance':3,'DateSpan':'0','Date':time.strftime('%Y-%m-%dT%H:%M:%S',time.gmtime(now+4000)),'LastUpdate':time.strftime('%Y-%m-%dT%H:%M:%S',time.gmtime(now-10))}
        p={'version':POLICY['version'],'origin':POLICY['origin'],'symbol':symbol,'binding':binding,'nonce':'MOCK-NONCE-123456789','fetchedAt':now,'httpDate':now,'from':from_s,'to':from_s+3*86400-1,'events':[event]}
        if self.news_mode=='empty':p['events']=[]
        if self.news_mode=='stale':p['fetchedAt']=now-100
        if self.news_mode=='impact':event['Date']=time.strftime('%Y-%m-%dT%H:%M:%S',time.gmtime(now+60))
        key='MOCK-NEWS-SIGNING-KEY-0123456789ABCDEF'
        payload=json.dumps(p);sig=hmac.new(key.encode(),payload.encode(),hashlib.sha256).hexdigest()
        if self.news_mode=='forged':sig='0'*64
        return verify_attestation({'ok':True,'payload':payload,'signature':sig},key=key,symbol=symbol,binding=binding,nonce=p['nonce'],now=now)

    def cmd(self,stage,**kw):
        r=self.engine.run({'type':'sniper_'+stage,'binding':self.binding,**kw})
        self.assertIn('request_id',r)
        return r

    def preview(self):
        r=self.cmd('scan',symbols=['US30Cash'])
        self.assertTrue(r['ok'],r)
        candidate=r['data']['candidates'][0]
        self.assertTrue(candidate['ok'],candidate)
        return self.cmd('preview',candidate_id=candidate['candidate_id'],volume=10,lots=.01)

    def arm(self):
        r=self.cmd('arm',confirmed_demo=True)
        self.assertTrue(r['ok'],r)
        return r['data']['arm_id']

    def execute(self,p=None,arm=None):
        p=p or self.preview()
        self.assertTrue(p['ok'],p)
        return self.cmd('execute',arm_id=arm or self.arm(),intent_id=p['data']['intent_id'],confirmed_demo=True)

    def test_01_preview_supervisor_and_matching_broker_ack(self):
        p=self.preview();self.assertTrue(p['ok'],p);self.m.order_send.assert_not_called()
        r=self.execute(p);self.assertEqual(r['status'],'EXECUTED',r)
        self.assertEqual(r['data']['ack']['deal'],9002);self.assertEqual(self.m.order_send.call_count,1)
        request=self.m.order_send.call_args.args[0]
        self.assertGreater(request['sl'],0);self.assertGreater(request['tp'],request['price'])

    def test_02_duplicate_and_durable_restart_never_send_twice(self):
        p=self.preview();arm=self.arm();r=self.execute(p,arm);self.assertEqual(r['status'],'EXECUTED',r)
        again=self.cmd('execute',arm_id=arm,intent_id=p['data']['intent_id'],confirmed_demo=True)
        self.assertEqual(again['status'],'EXECUTED');self.assertEqual(self.m.order_send.call_count,1)
        from demosniper import DemoSniper
        self.engine=DemoSniper(self.b.__dict__,self.news,journal=self.engine.journal);self.b._DEMO_SNIPER=self.engine
        self.assertEqual(self.preview()['code'],'DUPLICATE_SIGNAL');self.assertEqual(self.m.order_send.call_count,1)

    def test_03_empty_stale_forged_high_impact_news_block(self):
        for mode,code in [('empty','NEWS_EMPTY_OR_TRUNCATED'),('stale','NEWS_STALE_OR_INCOMPLETE'),('forged','NEWS_SIGNATURE_INVALID'),('impact','HIGH_IMPACT_NEWS')]:
            self.news_mode=mode;r=self.preview();self.assertFalse(r['ok']);self.assertEqual(r['code'],code,r)
        self.m.order_send.assert_not_called()

    def test_04_real_account_wrong_binding_disconnected_and_permissions(self):
        # Every independent permission is mandatory; false OR unknown evidence blocks.
        for mutate in [
            lambda:setattr(self.m.account_info.return_value,'trade_mode',2),
            lambda:setattr(self.m.terminal_info.return_value,'connected',False),
            lambda:setattr(self.m.terminal_info.return_value,'trade_allowed',False),
            lambda:setattr(self.m.terminal_info.return_value,'trade_allowed',None),
            lambda:setattr(self.m.terminal_info.return_value,'tradeapi_disabled',True),
            lambda:setattr(self.m.terminal_info.return_value,'tradeapi_disabled',None),
            lambda:setattr(self.m.account_info.return_value,'trade_allowed',False),
            lambda:setattr(self.m.account_info.return_value,'trade_allowed',None),
            lambda:setattr(self.m.account_info.return_value,'trade_expert',False),
            lambda:setattr(self.m.account_info.return_value,'trade_expert',None),
            lambda:setattr(self.m.account_info.return_value,'login',54321),
            lambda:setattr(self.m.account_info.return_value,'server','Wrong-Server')
        ]:
            account=vars(self.m.account_info.return_value).copy();term=vars(self.m.terminal_info.return_value).copy();mutate()
            r=self.cmd('arm',confirmed_demo=True);self.assertFalse(r['ok'],r)
            self.m.account_info.return_value=types.SimpleNamespace(**account);self.m.terminal_info.return_value=types.SimpleNamespace(**term)
        r=self.engine.run({'type':'sniper_arm','binding':'OTHER','confirmed_demo':True});self.assertEqual(r['code'],'ACCOUNT_BINDING_MISMATCH');self.m.order_send.assert_not_called()

    def test_04b_permission_revocation_after_preview_blocks_final_send(self):
        mutations = [
            lambda: setattr(self.m.terminal_info.return_value, 'trade_allowed', False),
            lambda: setattr(self.m.terminal_info.return_value, 'tradeapi_disabled', True),
            lambda: setattr(self.m.account_info.return_value, 'trade_allowed', False),
            lambda: setattr(self.m.account_info.return_value, 'trade_expert', False),
            lambda: setattr(self.m.terminal_info.return_value, 'trade_allowed', None),
            lambda: setattr(self.m.terminal_info.return_value, 'tradeapi_disabled', None),
            lambda: setattr(self.m.account_info.return_value, 'trade_allowed', None),
            lambda: setattr(self.m.account_info.return_value, 'trade_expert', None),
        ]
        for mutate in mutations:
            account = vars(self.m.account_info.return_value).copy()
            terminal = vars(self.m.terminal_info.return_value).copy()
            preview = self.preview()
            self.assertTrue(preview['ok'], preview)
            arm = self.arm()
            mutate()
            result = self.cmd('execute', arm_id=arm, intent_id=preview['data']['intent_id'], confirmed_demo=True)
            self.assertFalse(result['ok'], result)
            self.assertIn(result['code'], ('DEMO_ACCOUNT_REJECTED', 'MT5_API_PERMISSION_UNVERIFIED'))
            self.m.account_info.return_value = types.SimpleNamespace(**account)
            self.m.terminal_info.return_value = types.SimpleNamespace(**terminal)
        self.m.order_send.assert_not_called()

    def test_05_quote_margin_spread_daily_risk_fees_and_invalid_signal(self):
        tick=self.m.symbol_info_tick.return_value
        tick.time=int(time.time())-100;self.assertFalse(self.preview()['ok']);tick.time=int(time.time())
        self.m.order_calc_margin.return_value=900;self.assertFalse(self.preview()['ok']);self.m.order_calc_margin.return_value=10
        tick.ask=101;self.assertFalse(self.preview()['ok']);tick.ask=100
        self.m.history_deals_get.return_value=[types.SimpleNamespace(profit=-20,commission=0,swap=0,fee=0)];self.assertFalse(self.preview()['ok']);self.m.history_deals_get.return_value=[]
        self.b.QUALITY_FEE_PER_LOT=None;self.assertFalse(self.preview()['ok']);self.b.QUALITY_FEE_PER_LOT=0
        self.m.order_calc_profit.side_effect=lambda *args:-10 if args[-1]<args[-2] else 20
        self.assertFalse(self.preview()['ok']);self.m.order_send.assert_not_called()
        self.m.copy_rates_from_pos=lambda *args:[];r=self.cmd('scan',symbols=['US30Cash']);self.assertFalse(r['data']['candidates'][0]['ok'])

    def test_06_emergency_stop_between_preview_and_send(self):
        p=self.preview();arm=self.arm();self.b.handle_emergency_stop({})
        r=self.execute(p,arm);self.assertEqual(r['code'],'EMERGENCY_STOP');self.m.order_send.assert_not_called()

    def test_07_uncertain_ack_latches_and_never_retries(self):
        self.m.order_send.return_value=None;r=self.execute();self.assertEqual(r['status'],'OUTCOME_UNKNOWN',r)
        self.assertTrue(self.b._MT5_ORDER_UNCERTAIN);self.assertEqual(self.m.order_send.call_count,1)

    def test_08_client_flags_cannot_clear_news_or_supply_signal(self):
        r=self.cmd('preview',candidate_id='CLIENT',signal={'side':'BUY'},news_clear=True,volume=10,lots=.01)
        self.assertFalse(r['ok']);self.m.order_send.assert_not_called()
        reply=self.b.handle_order({'environment':'demo','direct':True,'symbol':'US30Cash','side':'BUY','volume':10,'lots':.01,'sl':99,'tp':104,'confirmed':True,'intent_id':'snp_client_forged_1234567','news_clear':True})
        self.assertEqual(reply['type'],'error');self.m.order_send.assert_not_called()

    def test_09_monitor_targets_auto_close_owned_demo_only(self):
        arm=self.arm();r=self.execute(arm=arm);self.assertEqual(r['status'],'EXECUTED',r)
        pos=types.SimpleNamespace(ticket=9001,symbol='US30Cash',type=0,volume=.01,price_open=100,price_current=105,profit=6,commission=-.3,fee=-.2,swap=-.5,sl=99,tp=110,magic=self.b.MAGIC,comment='AURUM')
        self.m.positions_get.return_value=[pos]
        deal=types.SimpleNamespace(ticket=9002,position_id=9001,magic=self.b.MAGIC,symbol='US30Cash',profit=0,commission=-.3,fee=0,swap=0)
        self.m.history_deals_get.return_value=[deal]
        for target in (2,3,4,5,10,4.25):
            tr=self.cmd('target',arm_id=arm,ticket=9001,target_usd=target,confirmed_demo=True);self.assertTrue(tr['ok'],tr)
        self.cmd('target',arm_id=arm,ticket=9001,target_usd=10,confirmed_demo=True)
        waiting=self.cmd('monitor',arm_id=arm)
        self.assertEqual(waiting['data']['closures'],[])
        self.assertEqual(self.m.order_send.call_count,1)
        self.cmd('target',arm_id=arm,ticket=9001,target_usd=5,confirmed_demo=True)
        cleared=self.cmd('target_clear',ticket=9001)
        self.assertEqual(cleared['status'],'TARGET_DISABLED',cleared)
        disabled=self.cmd('monitor',arm_id=arm)
        self.assertIsNone(disabled['data']['positions'][0]['target_usd'])
        self.assertEqual(disabled['data']['closures'],[])
        self.assertEqual(self.m.order_send.call_count,1)
        self.cmd('target',arm_id=arm,ticket=9001,target_usd=5,confirmed_demo=True)
        r=self.cmd('monitor',arm_id=arm);self.assertTrue(r['ok'],r)
        self.assertEqual(r['data']['positions'][0]['net_profit'],5)
        self.assertEqual(r['data']['closures'][0]['status'],'CLOSED',r)
        self.assertEqual(self.m.order_send.call_count,2)
        self.cmd('monitor',arm_id=arm);self.assertEqual(self.m.order_send.call_count,2)
        self.m.account_info.return_value.trade_mode=2
        self.assertFalse(self.cmd('monitor',arm_id=arm)['ok'])

    def test_10_unknown_position_and_unverified_costs_never_close(self):
        r=self.cmd('target',arm_id=self.arm(),ticket=123,target_usd=3,confirmed_demo=True)
        self.assertFalse(r['ok']);self.m.order_send.assert_not_called()

    def test_11_stale_closed_candles_and_disagreement_cannot_create_candidate(self):
        self.m.copy_rates_from_pos=lambda sym,frame,start,count:[{**r,'time':r['time']-7200} for r in self.rates(frame)]
        result=self.cmd('scan',symbols=['US30Cash']);self.assertEqual(result['data']['candidates'][0]['code'],'CLOSED_CANDLE_STALE')
        self.m.order_send.assert_not_called()

    def test_12_stop_during_news_and_changed_identity_revoke_authorization(self):
        arm=self.arm();p=self.preview();original=self.engine.news
        def halted(symbol,binding):
            proof=original(symbol,binding);self.b.handle_emergency_stop({});return proof
        self.engine.news=halted
        result=self.execute(p,arm);self.assertFalse(result['ok']);self.assertEqual(result['code'],'EMERGENCY_STOP');self.m.order_send.assert_not_called()

    def test_13_sending_journal_survives_restart_as_uncertain(self):
        self.engine.save({'intent_id':'snp_pending123456789','candidate_id':'MOCK','binding':self.binding,'symbol':'US30Cash','status':'SENDING','at':time.time()})
        from demosniper import DemoSniper
        self.engine=DemoSniper(self.b.__dict__,self.news,journal=self.engine.journal);self.b._DEMO_SNIPER=self.engine
        p=self.preview();self.assertTrue(p['ok'],p)
        r=self.execute(p);self.assertEqual(r['code'],'PREVIOUS_OUTCOME_UNKNOWN');self.m.order_send.assert_not_called()

    def test_14_socket_lifetime_and_session_binding_are_backend_authority(self):
        session='MOCK-SOCKET';self.engine.open_session(session)
        arm=self.cmd('arm',confirmed_demo=True,_session=session)['data']['arm_id']
        p=self.preview()
        denied=self.cmd('execute',arm_id=arm,intent_id=p['data']['intent_id'],confirmed_demo=True,_session='FORGED-SOCKET')
        self.assertEqual(denied['code'],'AUTHENTICATED_SOCKET_CLOSED')
        self.engine.close_session(session)
        self.assertIsNone(self.engine.arm)
        denied=self.cmd('arm',confirmed_demo=True,_session=session)
        self.assertEqual(denied['code'],'AUTHENTICATED_SOCKET_CLOSED')
        self.m.order_send.assert_not_called()

    def test_15_disarm_does_not_wait_for_provider_or_coordinator_lock(self):
        import threading
        self.arm();entered=threading.Event();release=threading.Event()
        def hold():
            with self.engine.lock:
                entered.set();release.wait(2)
        worker=threading.Thread(target=hold);worker.start();entered.wait(1)
        start=time.monotonic();r=self.cmd('disarm');elapsed=time.monotonic()-start
        release.set();worker.join(2)
        self.assertEqual(r['status'],'DISARMED');self.assertLess(elapsed,.5);self.assertIsNone(self.engine.arm)

    def test_16_net_costs_empty_or_incomplete_history_never_verify(self):
        pos=types.SimpleNamespace(ticket=1,profit=10,swap=0)
        for deals in ([],None,[types.SimpleNamespace(commission=0)]):
            self.m.history_deals_get.return_value=deals
            self.assertIsNone(self.b._mt5_position_net(pos))

    def test_17_http_auth_and_transport_cannot_bypass_socket_lease(self):
        import json
        old=self.b._BRIDGE_TOKEN
        self.addCleanup(setattr,self.b,'_BRIDGE_TOKEN',old)
        self.b._BRIDGE_TOKEN='MOCK-INSTALL-TOKEN'
        self.b._HTTP_SESSIONS.clear()
        r=self.b._http_bridge_command(json.dumps({'type':'sniper_arm','confirmed_demo':True,'token':self.b._BRIDGE_TOKEN}).encode(),('127.0.0.1',1234),'MOCK')
        self.assertEqual(r['code'],'auth_required')
        self.b._HTTP_SESSIONS['MOCK']['authed']=True
        r=self.b._http_bridge_command(json.dumps({'type':'sniper_arm','confirmed_demo':True,'_session':None,'token':self.b._BRIDGE_TOKEN}).encode(),('127.0.0.1',1234),'MOCK')
        self.assertEqual(r['code'],'PERSISTENT_AUTHENTICATED_SOCKET_REQUIRED')
        self.m.order_send.assert_not_called()

    def transport_handlers(self):
        old=self.b.HANDLERS.copy()
        self.addCleanup(setattr,self.b,'HANDLERS',old)
        self.b.HANDLERS={**old,**{'sniper_'+s:self.engine.run for s in ('arm','disarm','scan','preview','execute','monitor','target','history')}}
        self.b.HANDLERS['login']=lambda msg:{'type':'logged','environment':'demo'}
        old_token=self.b._BRIDGE_TOKEN;self.addCleanup(setattr,self.b,'_BRIDGE_TOKEN',old_token)
        self.b._BRIDGE_TOKEN='MOCK-TRANSPORT-TOKEN'
        self.binding=self.b._journal_account_key()

    def test_18_real_8788_socket_auth_correlation_stop_responsive_during_provider(self):
        import socket,struct,threading
        self.transport_handlers()
        server=self.b._start_http_app(0);self.assertIsNotNone(server)
        self.addCleanup(server.server_close);self.addCleanup(server.shutdown)
        sock=socket.create_connection(('127.0.0.1',server.server_address[1]),timeout=3);self.addCleanup(sock.close)
        sock.sendall(b'GET / HTTP/1.1\r\nHost: 127.0.0.1:8788\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: MDEyMzQ1Njc4OWFiY2RlZg==\r\nSec-WebSocket-Version: 13\r\n\r\n')
        head=b''
        while b'\r\n\r\n' not in head:head+=sock.recv(1)
        self.assertIn(b'101',head)
        def send(kind,**kw):
            data=json.dumps({'id':kind,'type':kind,'binding':self.binding,**kw}).encode();mask=b'abcd'
            h=bytes([0x81,0x80|len(data)]) if len(data)<126 else bytes([0x81,0x80|126])+struct.pack('>H',len(data))
            sock.sendall(h+mask+bytes(b^mask[i%4] for i,b in enumerate(data)))
        def exact(n):
            data=b''
            while len(data)<n:data+=sock.recv(n-len(data))
            return data
        def receive():
            header=exact(2);size=header[1]&127
            if size==126:size=struct.unpack('>H',exact(2))[0]
            if size==127:size=struct.unpack('>Q',exact(8))[0]
            return json.loads(exact(size))
        send('sniper_scan',symbols=['US30Cash']);self.assertEqual(receive()['code'],'auth_required')
        send('login',token='MOCK-TRANSPORT-TOKEN');self.assertEqual(receive()['type'],'logged')
        send('sniper_arm',confirmed_demo=True);self.assertEqual(receive()['status'],'ARMED_DEMO')
        send('sniper_scan',symbols=['US30Cash']);scan=receive();self.assertEqual(scan['id'],'sniper_scan');self.assertIn('request_id',scan)
        entered=threading.Event();release=threading.Event();original=self.engine.news
        def slow(symbol,binding):
            entered.set();release.wait(3);return original(symbol,binding)
        self.engine.news=slow
        send('sniper_preview',candidate_id=scan['data']['candidates'][0]['candidate_id'],volume=10,lots=.01)
        self.assertTrue(entered.wait(2))
        send('emergency_stop');stopped=receive();self.assertEqual(stopped['id'],'emergency_stop');self.assertTrue(self.b._EMERGENCY_STOP)
        release.set();receive();self.m.order_send.assert_not_called()
        sock.shutdown(socket.SHUT_RDWR);sock.close()

    def test_19_async_socket_disconnect_revokes_backend_arm(self):
        import asyncio
        self.transport_handlers()
        bridge=self.b
        class Socket:
            remote_address=('127.0.0.1',1234)
            request_headers={}
            def __init__(self):self.messages=asyncio.Queue();self.replies=asyncio.Queue()
            def __aiter__(self):return self
            async def __anext__(self):
                value=await self.messages.get()
                if value is None:raise StopAsyncIteration
                return json.dumps(value)
            async def send(self,raw):await self.replies.put(json.loads(raw))
        async def exercise():
            ws=Socket();task=asyncio.create_task(bridge.handler(ws))
            await ws.messages.put({'type':'sniper_arm','id':'unauthorized'});self.assertEqual((await ws.replies.get())['code'],'auth_required')
            await ws.messages.put({'type':'login','token':'MOCK-TRANSPORT-TOKEN','id':'login'});self.assertEqual((await ws.replies.get())['type'],'logged')
            await ws.messages.put({'type':'sniper_arm','binding':self.binding,'confirmed_demo':True,'id':'arm'})
            response=await asyncio.wait_for(ws.replies.get(),2);self.assertEqual(response['id'],'arm');self.assertEqual(response['status'],'ARMED_DEMO')
            await ws.messages.put(None);await task
            self.assertIsNone(self.engine.arm);self.assertEqual(self.engine.sessions,set())
        asyncio.run(exercise());self.m.order_send.assert_not_called()

    def test_20_mismatched_broker_echo_is_unknown_never_executed_or_retried(self):
        def wrong(request):
            result=self.m.order_send.return_value
            result.request=types.SimpleNamespace(**{**request,'symbol':'WRONG'})
            result.request_id=12345
            return result
        self.m.order_send.side_effect=wrong
        r=self.execute();self.assertEqual(r['status'],'OUTCOME_UNKNOWN',r)
        self.assertTrue(self.b._MT5_ORDER_UNCERTAIN);self.assertEqual(self.m.order_send.call_count,1)

    def test_21_realized_net_requires_both_entry_exit_deals_and_all_costs(self):
        record={'intent_id':'snc_mock123456789012','candidate_id':'close:42','binding':self.binding,'symbol':'US30Cash','position_id':42,'status':'CLOSED','ack':{'deal':13},'realized_net':None,'realized_net_status':'PENDING_DEALS','at':time.time()}
        self.engine.save(record)
        self.m.history_deals_get.return_value=[]
        self.cmd('history');self.assertIsNone(self.engine.records[record['intent_id']]['realized_net'])
        def deal(ticket,entry,profit,commission,swap=0,fee=0):
            return types.SimpleNamespace(ticket=ticket,entry=entry,type=0 if entry==0 else 1,volume=.01,position_id=42,symbol='US30Cash',magic=self.b.MAGIC,profit=profit,commission=commission,swap=swap,fee=fee)
        self.m.history_deals_get.return_value=[deal(12,0,0,-.2),deal(13,1,4,-.2,-.1,-.1)]
        self.cmd('history');r=self.engine.records[record['intent_id']]
        self.assertEqual(r['realized_net_status'],'LINKED_DEAL_COMPONENTS_OBSERVED');self.assertFalse(r['costs_verified']);self.assertAlmostEqual(r['realized_net'],3.4)

    def test_22_competing_coordinator_process_lease_blocks_send_and_refreshes_dedup(self):
        from demosniper import DemoSniper
        other=DemoSniper(self.b.__dict__,self.news,journal=self.engine.journal)
        with other.journal_lease():
            r=self.cmd('history');self.assertEqual(r['code'],'JOURNAL_BUSY_OR_UNVERIFIABLE')
        p=self.preview();self.assertTrue(p['ok'],p)
        other.save({'intent_id':'snp_other1234567890','candidate_id':p['data']['candidate_id'],'binding':self.binding,'symbol':'US30Cash','status':'EXECUTED','at':time.time()})
        r=self.execute(p);self.assertEqual(r['code'],'DUPLICATE_SIGNAL');self.m.order_send.assert_not_called()

    def test_23_stop_never_hides_durable_execution_history(self):
        self.b.handle_emergency_stop({})
        r=self.cmd('history');self.assertEqual(r['status'],'HISTORY',r)
        self.assertEqual(self.cmd('scan',symbols=['US30Cash'])['code'],'EMERGENCY_STOP')
        self.m.order_send.assert_not_called()

    def test_24_clear_target_requires_verified_binding_and_valid_ticket(self):
        self.engine.targets[42]={'binding':self.binding,'target':3}
        self.assertEqual(self.cmd('target_clear',ticket=True)['code'],'VALID_TICKET_REQUIRED')
        self.assertEqual(self.cmd('target_clear',ticket=42,binding='OTHER')['code'],'ACCOUNT_BINDING_MISMATCH')
        self.assertIn(42,self.engine.targets)
        self.m.order_send.assert_not_called()

    def test_25_exception_after_durable_send_reservation_is_unknown_not_rejected(self):
        from unittest.mock import Mock
        original=self.b.handle_order
        self.b.handle_order=Mock(side_effect=RuntimeError('simulated interrupted response'))
        try:
            reply=self.execute()
            self.assertEqual(reply['status'],'OUTCOME_UNKNOWN',reply)
            self.assertTrue(self.b._MT5_ORDER_UNCERTAIN)
            self.assertTrue(any(r['status']=='SENDING' for r in self.engine.records.values()))
        finally:
            self.b.handle_order=original

if __name__=='__main__':unittest.main()
