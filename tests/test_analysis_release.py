"""Analysis-release boundaries. Faked MT5 only; never contact a terminal/broker."""
import json
import socket
import struct
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock
import test_mt5_bridge_readonly as fixtures


class AnalysisReleaseTests(unittest.TestCase):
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

    def tearDown(self):
        self.m.order_send.assert_not_called()

    def test_every_external_execution_handler_refuses_when_the_policy_is_closed(self):
        # This is the operator's emergency brake, and it is the most important
        # invariant in the bridge: with executionAvailable false, EVERY mutating
        # command must refuse at the shared registry, whatever the internal engine
        # flags say. No code path may bypass it.
        self.assertTrue(self.b.MT5_MANUAL_ORDER_EXECUTION_ENABLED)
        saved = self.b.RELEASE_POLICY.get('executionAvailable')
        try:
            self.b.RELEASE_POLICY['executionAvailable'] = False
            for command in self.b._MUTATING_COMMANDS:
                result = self.b.HANDLERS[command]({'type': command, 'confirmed': True, 'confirmed_demo': True})
                self.assertEqual(result['code'], 'RELEASE_EXECUTION_UNAVAILABLE', command)
                self.assertNotIn('ticket', result)
        finally:
            self.b.RELEASE_POLICY['executionAvailable'] = saved

    def test_an_open_policy_never_bypasses_the_per_order_gates(self):
        # Opening the release authorises the ROUTE, not any particular order.
        # With execution authorized these messages are still refused, because they
        # carry no intent id, no account mode and no valid sizing.
        self.assertTrue(self.b.RELEASE_POLICY.get('executionAvailable'))
        for command in self.b._MUTATING_COMMANDS:
            result = self.b.HANDLERS[command]({'type': command, 'confirmed': True, 'confirmed_demo': True})
            self.assertNotIn('ticket', result, command)
            self.assertNotEqual(result.get('type'), 'filled', command)

    def test_account_advertises_automation_locked_and_manual_execution_honestly(self):
        # The account snapshot must never overstate what is possible. Automation
        # (Sniper arming, automatic net-target closes) stays locked; manual
        # one-click entries/closes are reported from the same derived flags the
        # registry enforces, so the UI can never show a capability the bridge
        # would refuse.
        result = self.b.handle_account({})
        self.assertFalse(result['sniper_arming_supported'])
        self.assertFalse(result['net_target_close_supported'])
        self.assertEqual(result['manual_entries_enabled'], self.b.MT5_MANUAL_ORDER_EXECUTION_ENABLED)
        self.assertEqual(result['manual_closes_enabled'], self.b.MT5_MANUAL_CLOSE_ENABLED)
        self.assertTrue(result['automation_locked'])
        self.assertEqual(result['release_policy']['executionAvailable'], self.b.RELEASE_POLICY['executionAvailable'])

    def test_analysis_does_not_require_trade_permissions_or_clear_stop(self):
        from demosniper import DemoSniper
        self.b._EMERGENCY_STOP = True
        self.m.account_info.return_value.trade_allowed = False
        self.m.terminal_info.return_value.trade_allowed = False
        with tempfile.TemporaryDirectory() as tmp:
            engine = DemoSniper(self.b.__dict__, Mock(side_effect=AssertionError('No news attestation for analysis')), journal=Path(tmp)/'journal.jsonl')
            engine.signal = Mock(return_value={'symbol':'EURUSD','strategy':'MOCK-ANALYSIS-FIXTURE'})
            result = engine.run({'type':'sniper_analysis','binding':self.b._journal_account_key(),'symbols':['EURUSD']})
            self.assertTrue(result['ok'], result)
            self.assertEqual(result['status'], 'ANALYSIS_ONLY')
            self.assertTrue(result['data']['analysis_only'])
            self.assertIsNone(engine.arm)
            self.assertFalse(Path(tmp,'journal.jsonl').exists())
        self.assertTrue(self.b._EMERGENCY_STOP)

    def test_analysis_rejects_identity_mismatch_and_closed_socket(self):
        from demosniper import DemoSniper
        with tempfile.TemporaryDirectory() as tmp:
            engine=DemoSniper(self.b.__dict__, Mock(), journal=Path(tmp)/'journal.jsonl')
            engine.signal=Mock(side_effect=AssertionError('No candle access after rejected identity'))
            result=engine.run({'type':'sniper_analysis','binding':'wrong','symbols':['EURUSD']})
            self.assertEqual(result['code'],'ACCOUNT_BINDING_MISMATCH')
            result=engine.run({'type':'sniper_analysis','binding':self.b._journal_account_key(),'symbols':['EURUSD'],'_session':'closed'})
            self.assertEqual(result['code'],'AUTHENTICATED_SOCKET_CLOSED')
            engine.signal.assert_not_called()

    def test_net_rr_boundary_is_two_after_reserves(self):
        from execution_quality import evaluate_quality, MIN_NET_RR
        self.assertEqual(MIN_NET_RR,2)
        base=dict(side='BUY',bid=100,ask=100,entry=100,sl=99,tp=104,equity=10000,loss=-10,spread_cost=0,slippage_cost=0,fees=0)
        self.assertEqual(evaluate_quality(**base,reward=19.999)['code'],'NET_RR')
        self.assertTrue(evaluate_quality(**base,reward=20)['ok'])
        self.assertEqual(evaluate_quality(**{**base,'fees':1},reward=21)['code'],'NET_RR')

    def test_real_8788_diagnostic_token_rejection_is_correlated_and_never_logs_in(self):
        old=self.b._BRIDGE_TOKEN
        self.b._BRIDGE_TOKEN='MOCK-NEGATIVE-DIAGNOSTIC-TOKEN'
        self.addCleanup(setattr,self.b,'_BRIDGE_TOKEN',old)
        server=self.b._start_http_app(0)
        self.assertIsNotNone(server)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        with socket.create_connection(('127.0.0.1',server.server_address[1]),timeout=3) as sock:
            sock.sendall(b'GET / HTTP/1.1\r\nHost: 127.0.0.1:8788\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: MDEyMzQ1Njc4OWFiY2RlZg==\r\nSec-WebSocket-Version: 13\r\n\r\n')
            header=b''
            while b'\r\n\r\n' not in header:
                header+=sock.recv(1)
            self.assertIn(b'101',header)
            def exact(n):
                data=b''
                while len(data)<n:
                    part=sock.recv(n-len(data))
                    if not part:
                        raise RuntimeError('Socket closed')
                    data+=part
                return data
            def command(msg):
                data=json.dumps(msg).encode();mask=b'abcd'
                header=bytes([0x81,0x80|len(data)]) if len(data)<126 else bytes([0x81,0x80|126])+struct.pack('>H',len(data))
                sock.sendall(header+mask+bytes(v^mask[i%4] for i,v in enumerate(data)))
                head=exact(2);size=head[1]&127
                if size==126:
                    size=struct.unpack('>H',exact(2))[0]
                if size==127:
                    size=struct.unpack('>Q',exact(8))[0]
                return json.loads(exact(size))
            result=command({'id':'missing-token','type':'diagnostics'})
            self.assertEqual(result['id'],'missing-token')
            self.assertEqual(result['code'],'BRIDGE_TOKEN_REJECTED')
            result=command({'id':'with-token','type':'diagnostics','token':self.b._BRIDGE_TOKEN})
            self.assertEqual(result['id'],'with-token')
            self.assertEqual(result['type'],'diagnostics')
            # Read-only diagnostics is allowed before login but is not authorization.
            self.assertFalse(result['diagnostics']['permissions']['entry_authorized'])

    def test_stop_persists_across_reload_and_corruption_fails_closed(self):
        from stopstate import read_stop, persist_stop
        with tempfile.TemporaryDirectory() as tmp:
            path=Path(tmp)/'stop.json'
            self.assertFalse(read_stop(path))
            self.assertTrue(persist_stop(path))
            self.assertTrue(read_stop(path))
            path.write_text('not-json')
            self.assertTrue(read_stop(path))
            self.assertTrue(persist_stop(path))
            self.assertTrue(read_stop(path))

    def test_generated_bridge_release_policy_matches_canonical_source(self):
        root=Path(__file__).resolve().parents[1]
        self.assertEqual((root/'bridge/release_policy.json').read_bytes(),(root/'server/lib/release_policy.json').read_bytes())
