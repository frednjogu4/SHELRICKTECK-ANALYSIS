"""Readiness/STOP regressions with faked MT5. No broker, credentials or live fills."""
import json
import tempfile
import time
import types
import unittest
from pathlib import Path
from unittest.mock import Mock, patch
import test_mt5_bridge_readonly as fixtures


class SupervisorGateTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        fixtures.ExnessBridgeDemoSafetyTests.setUpClass()

    @classmethod
    def tearDownClass(cls):
        fixtures.ExnessBridgeDemoSafetyTests.tearDownClass()

    def setUp(self):
        self.fixture = fixtures.ExnessBridgeDemoSafetyTests(); self.fixture.setUp()
        self.b, self.m = self.fixture.bridge, self.fixture.fake_mt5
        self.temp = tempfile.TemporaryDirectory(); self.addCleanup(self.temp.cleanup)
        for key in ('_STOP_FILE', '_SUPERVISOR', 'MT5_AUTH_TEST_MODE', '_SUPERVISOR_AUDIT', '_supervisor_audit', 'release_stop'):
            value = getattr(self.b, key); self.addCleanup(setattr, self.b, key, value)
        self.b._STOP_FILE = str(Path(self.temp.name)/'stop.json')
        self.b._SUPERVISOR_AUDIT = str(Path(self.temp.name)/'audit.jsonl')
        self.b._STOP_RECOVERY.clear()
        self.b.MT5_AUTH_TEST_MODE = False
        self.m.terminal_info.return_value.tradeapi_disabled = False
        self.m.account_info.return_value.trade_expert = True
        self.m.order_check = Mock(return_value=types.SimpleNamespace(retcode=0, margin=10.))
        from supervisorgate import SupervisorGate
        self.b._SUPERVISOR = SupervisorGate(context=self.b._supervisor_context, validate=self.b._supervisor_validate, audit=self.b._supervisor_audit)
        self.session = 'mock-authenticated-operator-socket'; self.b._DEMO_SNIPER.open_session(self.session)
        self.addCleanup(self.b._DEMO_SNIPER.close_session, self.session)
        self.request = {'symbol':'US30Cash','side':'BUY','lots':.01,'sl':99.,'tp':103.}

    def tearDown(self):
        self.m.order_send.assert_not_called(); self.m.symbol_select.assert_not_called()

    def command(self, stage, **kwargs):
        return self.b.handle_supervisor({'type':'supervisor_'+stage,'_session':self.session, **kwargs})

    def test_readiness_separates_release_stop_and_capabilities_on_fresh_boot(self):
        report = self.command('status')['data']
        self.assertEqual(report['connection'], 'CONNECTED'); self.assertEqual(report['state'], 'READ_ONLY')
        self.assertFalse(report['stop_latched']); self.assertFalse(report['bridge_latched']); self.assertFalse(report['node_stop_active']); self.assertFalse(report['execution_authorized'])
        self.assertIn('RELEASE_EXECUTION_UNAVAILABLE', report['blockers'])
        self.assertIn('EXECUTION_CAPABILITIES_INCOMPLETE', report['blockers'])
        self.assertNotIn('EMERGENCY_STOP', report['blockers'])
        self.assertFalse(Path(self.b._STOP_FILE).exists())

    def test_real_order_check_and_signoff_are_correlated_and_never_authorize_execution(self):
        result = self.command('review', **self.request); self.assertTrue(result['ok'], result)
        v = result['data']['validation']; self.assertEqual(v['retcode'], 0); self.assertFalse(v['order_sent'])
        self.m.order_check.assert_called_once(); request = self.m.order_check.call_args.args[0]
        self.assertEqual(request['symbol'], 'US30Cash'); self.assertEqual(request['type'], self.m.ORDER_TYPE_BUY)
        self.assertEqual(request['magic'], self.b.MAGIC); self.assertEqual(request['deviation'], 10)
        record = self.command('signoff', review_id=result['data']['review_id'], confirmed=True)
        self.assertTrue(record['ok'], record); self.assertFalse(record['data']['execution_authorized'])
        rows = [json.loads(line) for line in Path(self.b._SUPERVISOR_AUDIT).read_text().splitlines()]
        self.assertEqual([r['event'] for r in rows], ['ORDER_CHECK_PASSED','OPERATOR_DIAGNOSTIC_SIGNOFF'])
        self.assertNotIn(self.session, str(rows)); self.assertNotIn(str(self.b._LOCKED_LOGIN), str(rows))
        self.assertEqual(self.command('signoff', review_id=result['data']['review_id'], confirmed=True)['code'], 'FRESH_OPERATOR_REVIEW_REQUIRED')
        self.assertFalse(self.b.RELEASE_POLICY['executionAvailable'])

    def test_validation_bad_retcode_missing_permissions_unknown_costs_stale_quotes_and_exposure_fail_closed(self):
        cases = ['check_reject', 'wrong_success', 'permissions', 'costs', 'stale', 'position', 'pending', 'identity', 'real', 'missing_symbol']
        for case in cases:
            with self.subTest(case=case):
                self.fixture.setUp(); self.b.MT5_AUTH_TEST_MODE=False
                self.m.terminal_info.return_value.tradeapi_disabled=False; self.m.account_info.return_value.trade_expert=True
                self.m.order_check=Mock(return_value=types.SimpleNamespace(retcode=0,margin=10.))
                if case=='check_reject': self.m.order_check.return_value.retcode=10030
                if case=='wrong_success': self.m.order_check.return_value.retcode=10009
                if case=='permissions': self.m.terminal_info.return_value.trade_allowed=False
                if case=='costs': self.b.QUALITY_FEE_PER_LOT=None
                if case=='stale': self.m.symbol_info_tick.return_value.time=int(time.time())-100
                if case=='position': self.m.positions_get.return_value=[types.SimpleNamespace(ticket=123)]
                if case=='pending': self.m.orders_get.return_value=[types.SimpleNamespace(ticket=123)]
                if case=='identity': self.m.account_info.return_value.login=99999
                if case=='real': self.m.account_info.return_value.trade_mode=2
                if case=='missing_symbol': self.m.symbol_info.return_value=None
                result=self.command('review',**self.request); self.assertFalse(result['ok'],result)
                self.m.order_send.assert_not_called()

    def test_expired_changed_account_stopped_and_other_session_signoffs_rejected(self):
        for mode in ['expired','account','stop','session','unconfirmed']:
            with self.subTest(mode=mode):
                self.fixture.setUp(); self.m.terminal_info.return_value.tradeapi_disabled=False; self.m.account_info.return_value.trade_expert=True
                self.m.order_check=Mock(return_value=types.SimpleNamespace(retcode=0,margin=10.))
                proof=self.command('review',**self.request)['data']
                if mode=='expired': self.b._SUPERVISOR.reviews[proof['review_id']]['at']-=61
                if mode=='account': self.m.account_info.return_value.login=99999
                if mode=='stop': self.b.handle_emergency_stop({})
                session=self.session
                if mode=='session': session='another-authenticated-session'; self.b._DEMO_SNIPER.open_session(session); self.addCleanup(self.b._DEMO_SNIPER.close_session,session)
                reply=self.b.handle_supervisor({'type':'supervisor_signoff','_session':session,'review_id':proof['review_id'],'confirmed':mode!='unconfirmed'})
                self.assertFalse(reply['ok'],reply)

    def test_stop_review_release_is_deliberate_durable_and_does_not_arm(self):
        self.b.handle_emergency_stop({})
        self.assertTrue(self.b._EMERGENCY_STOP)
        proof=self.command('stop_review')['data']
        reply=self.command('stop_release',review_id=proof['review_id'],confirmed=True)
        self.assertTrue(reply['ok'],reply); self.assertFalse(self.b._EMERGENCY_STOP)
        from stopstate import read_stop
        self.assertFalse(read_stop(self.b._STOP_FILE)); self.assertIsNone(self.b._DEMO_SNIPER.arm)
        self.assertFalse(reply['data']['execution_authorized']); self.assertFalse(self.b.RELEASE_POLICY['executionAvailable'])
        self.assertTrue(reply['data']['bridge_released']); self.assertFalse(reply['data']['node_stop_active'])
        self.assertFalse(self.command('stop_release',review_id=proof['review_id'],confirmed=True)['ok'])

    def test_recovery_releases_bridge_first_without_clearing_independent_node_stop(self):
        from stopstate import read_stop
        self.b._persist_emergency_stop = lambda: self.b.persist_stop(self.b._STOP_FILE)
        node = Path(self.b._NODE_STOP_FILE)
        node.write_text(json.dumps({'schema': 'aurum-stop-v1', 'enabled': True}))
        self.b.handle_emergency_stop({})
        self.assertTrue(read_stop(self.b._STOP_FILE)); self.assertTrue(read_stop(node))
        report = self.command('status')['data']; self.assertTrue(report['bridge_latched']); self.assertTrue(report['node_stop_active'])
        proof = self.command('stop_review')['data']
        reply = self.command('stop_release', review_id=proof['review_id'], confirmed=True)
        self.assertTrue(reply['ok'], reply); self.assertTrue(reply['data']['bridge_released'])
        self.assertTrue(reply['data']['node_stop_active']); self.assertTrue(reply['data']['stop_latched'])
        self.assertEqual(reply['data']['code'], 'BRIDGE_STOP_RELEASED_NODE_STOP_ACTIVE')
        self.assertFalse(read_stop(self.b._STOP_FILE)); self.assertTrue(read_stop(node)); self.assertTrue(self.b._emergency_stopped())
        node.write_text(json.dumps({'schema': 'aurum-stop-v1', 'enabled': False}))
        self.assertFalse(self.b._emergency_stopped())
        self.assertFalse(self.command('status')['data']['execution_authorized'])

    def test_new_stop_during_confirmation_unknown_outcome_nonflat_or_failed_disk_cannot_clear(self):
        for mode in ['newstop','unconfirmed','unknown','nonflat','disk','busy','closed_session']:
            with self.subTest(mode=mode):
                self.fixture.setUp(); self.m.terminal_info.return_value.tradeapi_disabled=False; self.m.account_info.return_value.trade_expert=True
                self.b.handle_emergency_stop({}); proof=self.command('stop_review')['data']
                if mode=='newstop':self.b.handle_emergency_stop({})
                if mode=='unknown':self.b._MT5_ORDER_UNCERTAIN=True
                if mode=='nonflat':self.m.positions_get.return_value=[types.SimpleNamespace(ticket=123)]
                if mode=='busy':self.b._ORDER_LOCK.acquire()
                if mode=='closed_session':self.b._DEMO_SNIPER.close_session(self.session)
                with patch.object(self.b,'release_stop',return_value=False) if mode=='disk' else patch.object(self.b,'release_stop',wraps=self.b.release_stop):
                    reply=self.command('stop_release',review_id=proof['review_id'],confirmed=mode!='unconfirmed')
                if mode=='busy':self.b._ORDER_LOCK.release()
                if mode=='closed_session':self.b._DEMO_SNIPER.open_session(self.session)
                self.assertFalse(reply['ok'],reply);self.assertTrue(self.b._EMERGENCY_STOP)

    def test_new_commands_require_authenticated_persistent_socket_in_all_dispatchers(self):
        for stage in ['status','review','signoff','stop_review','stop_release']:
            name='supervisor_'+stage;self.assertIn(name,self.b._NEED_AUTH);self.assertIn(name,self.b.HANDLERS)
            self.assertEqual(self.b.handle_supervisor({'type':name})['code'],'PERSISTENT_AUTHENTICATED_SOCKET_REQUIRED')

    def test_audit_failure_does_not_record_signoff_or_clear_stop(self):
        proof=self.command('review',**self.request)['data']
        self.b._SUPERVISOR.audit=Mock(side_effect=OSError('disk full'))
        self.assertFalse(self.command('signoff',review_id=proof['review_id'],confirmed=True)['ok'])
        self.b.handle_emergency_stop({}); proof=self.command('stop_review')['data']
        self.b._supervisor_audit=Mock(side_effect=OSError('disk full'))
        self.assertFalse(self.command('stop_release',review_id=proof['review_id'],confirmed=True)['ok']);self.assertTrue(self.b._EMERGENCY_STOP)

    def test_durable_unknown_journal_record_blocks_recovery_even_after_memory_flag_reset(self):
        with patch.dict(self.b._DEMO_SNIPER.records, {'unknown-intent': {'status':'OUTCOME_UNKNOWN'}}, clear=True):
            self.b._MT5_ORDER_UNCERTAIN=False
            self.assertIn('OUTCOME_RECONCILIATION_REQUIRED', self.command('status')['data']['blockers'])
            self.assertEqual(self.command('stop_review')['code'], 'STOP_RECOVERY_REQUIRES_VERIFIED_FLAT_ACCOUNT')

    def test_stop_does_not_wait_for_order_check_and_invalidates_the_review(self):
        import threading
        entered, finish = threading.Event(), threading.Event()
        def held_check(request):
            entered.set()
            if not finish.wait(3):
                raise RuntimeError('test timed out')
            return types.SimpleNamespace(retcode=0,margin=10.)
        self.m.order_check.side_effect=held_check
        results=[]
        worker=threading.Thread(target=lambda:results.append(self.command('review',**self.request)))
        worker.start();self.assertTrue(entered.wait(2))
        self.b.handle_emergency_stop({})
        self.assertTrue(self.b._EMERGENCY_STOP)
        finish.set();worker.join(3);self.assertFalse(worker.is_alive())
        self.assertFalse(results[0]['ok']);self.assertFalse(self.b._SUPERVISOR.reviews)

    def test_stop_absent_at_boot_and_corruption_remains_latched_until_explicit_recovery(self):
        from stopstate import read_stop, persist_stop, release_stop
        path=Path(self.temp.name)/'corrupt-stop.json'
        self.assertFalse(read_stop(path));path.write_text('{corrupt');self.assertTrue(read_stop(path))
        self.assertTrue(persist_stop(path));self.assertTrue(read_stop(path))
        self.assertTrue(release_stop(path));self.assertFalse(read_stop(path))
