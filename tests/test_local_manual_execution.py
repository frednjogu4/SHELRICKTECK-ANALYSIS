"""Offline manual coordinator/ledger tests. No MT5, credentials or network.

All risk numbers and step-up success below are explicit fake-fixture values,
not approved owner limits or a production activation provider.
"""
import copy
import json
from pathlib import Path
import sqlite3
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'bridge'))
from manualexecution import (ManualExecution, ManualIntentJournal, ManualRejected,
                             ManualRiskPolicy, CONSENT, CHECKS)


class LocalManualExecutionTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name) / 'manual.sqlite3'
        self.clock = 1800000000.0
        self.session = 'fixture-session-123456789'
        self.allowed = True
        self.ctx = {'broker':'EXNESS', 'environment':'real', 'currency':'USD',
                    'verified':True, 'connected':True, 'permissions':True,
                    'local_persistent_transport':True, 'stopped':False, 'stop_generation':0,
                    'binding':'fixture-binding-123456789', 'session_ref':'fixture-reference-123456789',
                    'expires_at':self.clock+900}
        self.request = {'symbol':'EURUSD', 'side':'BUY', 'lots':0.01, 'sl':99.0, 'tp':104.0}
        self.facts = {**self.request, 'price':100.0, 'risk_cash':1.0, 'risk_pct':0.1,
                      'daily_loss_cash':0.0, 'daily_loss_pct':0.0, 'margin_fraction':0.1,
                      'spread_stop_ratio':0.01, 'net_rr':3.0,
                      'quote_at':self.clock, 'signal_expires_at':self.clock+100,
                      'signal_ref':'fixture-signal-123456789', 'checks':{k:True for k in CHECKS}}
        self.policy = ManualRiskPolicy(symbols=('EURUSD',), max_lots=0.01, max_risk_cash=2.0,
                                       max_risk_pct=0.25, max_daily_loss_cash=10.0,
                                       max_daily_loss_pct=1.0, max_margin_fraction=0.8,
                                       max_spread_stop_ratio=0.2, min_net_rr=2.0, max_quote_age=5.0)
        self.calls = []
        self.engine = self.make_engine()

    def make_engine(self, **extra):
        options = dict(journal=ManualIntentJournal(self.path), policy=self.policy,
                       context=lambda session:copy.deepcopy(self.ctx),
                       plan=lambda session, request:copy.deepcopy(self.facts),
                       dispatch=self.dispatch, step_up=lambda *args:args[1]=='fixture-factor',
                       release=lambda:self.allowed, clock=lambda:self.clock)
        options.update(extra)
        return ManualExecution(**options)

    def dispatch(self, plan, intent, request_hash):
        self.calls.append((plan, intent))
        # A committed reservation is observable from another SQLite connection
        # before the fake adapter can acknowledge the request.
        with sqlite3.connect(self.path) as db:
            self.assertEqual(db.execute('SELECT status FROM intents WHERE id=?', (intent,)).fetchone()[0], 'RESERVED')
        return {'outcome':'FILLED', 'intent_id':intent, 'request_hash':request_hash,
                'broker_ref':'fixture-deal-123456789', 'lots':plan['lots'], 'price':plan['price']}

    def grant(self):
        return self.engine.grant(self.session, consent=CONSENT, proof='fixture-factor')['grant']

    def preview(self, ref=None):
        ref = ref or self.grant()
        return ref, self.engine.preview(self.session, ref, self.request)['preview_id']

    def submit(self, ref, preview, confirmed=True):
        return self.engine.submit(self.session, ref, preview, confirmed=confirmed)

    def assert_code(self, code, callback):
        with self.assertRaises(ManualRejected) as caught:
            callback()
        self.assertEqual(caught.exception.code, code)

    def test_default_release_is_closed_and_creates_no_files(self):
        self.engine = ManualExecution(journal=ManualIntentJournal(self.path), policy=self.policy,
                                      context=lambda _:self.fail('must not read context'), plan=None,
                                      dispatch=lambda *_:self.fail('must not dispatch'), step_up=lambda *_:True)
        self.assert_code('MANUAL_RELEASE_DISABLED', self.grant)
        self.assertFalse(self.path.exists())

    def test_step_up_is_backend_owned_and_readonly_consent_is_not_authority(self):
        for consent, proof in [('EXNESS_READ_ONLY_SESSION','fixture-factor'), (True,'fixture-factor'), (CONSENT,True)]:
            self.assert_code('MANUAL_STEP_UP_REQUIRED' if consent != CONSENT else 'MANUAL_STEP_UP_REJECTED',
                             lambda:self.engine.grant(self.session, consent=consent, proof=proof))
        self.engine.step_up=None
        self.assert_code('MANUAL_STEP_UP_REQUIRED', self.grant)
        self.assertFalse(self.path.exists())

    def test_each_order_requires_preview_and_boolean_confirmation(self):
        ref, preview = self.preview()
        for confirmed in [False, None, 1, 'true']:
            self.assert_code('MANUAL_CONFIRMATION_REQUIRED', lambda:self.submit(ref, preview, confirmed))
        self.assert_code('MANUAL_PREVIEW_REQUIRED', lambda:self.submit(ref, 'not-a-preview-123456789'))
        self.assertEqual(self.calls, [])
        self.assertFalse(self.path.exists())

    def test_confirmed_preview_commits_before_one_dispatch_and_duplicate_is_cached(self):
        ref, preview = self.preview()
        result = self.submit(ref, preview)
        self.assertEqual(result['status'], 'ACKNOWLEDGED')
        again = self.submit(ref, preview)
        self.assertTrue(again['replayed'])
        self.assertEqual(again['intent_id'], result['intent_id'])
        self.assertEqual(len(self.calls), 1)
        data = self.path.read_bytes()
        self.assertNotIn(b'fixture-factor', data)
        self.assertNotIn(ref.encode(), data)
        self.assertNotIn(self.session.encode(), data)
        self.assertNotIn(self.ctx['binding'].encode(), data)

    def test_account_and_transport_mismatch_revoke_and_never_auto_resume(self):
        for field, value in [('environment','demo'), ('broker','DERIV'), ('currency','EUR'),
                             ('permissions',False), ('connected',False), ('local_persistent_transport',False),
                             ('binding','different-binding-123456789'), ('session_ref','different-session-123456789'),
                             ('stopped',True), ('stop_generation',1)]:
            with self.subTest(field=field):
                original=copy.deepcopy(self.ctx)
                self.engine=self.make_engine()
                ref, preview=self.preview()
                self.ctx[field]=value
                with self.assertRaises(ManualRejected):self.submit(ref,preview)
                self.ctx=original
                self.assert_code('MANUAL_AUTHORIZATION_EXPIRED_OR_CHANGED', lambda:self.submit(ref,preview))
        self.assertEqual(self.calls, [])

    def test_grant_and_preview_have_absolute_nonrenewing_expiry(self):
        ref, preview=self.preview()
        self.clock+=30
        self.assert_code('MANUAL_PREVIEW_EXPIRED', lambda:self.submit(ref,preview))
        self.clock+=271
        self.assert_code('MANUAL_AUTHORIZATION_EXPIRED_OR_CHANGED', lambda:self.engine.preview(self.session,ref,self.request))
        self.assertFalse(self.path.exists())

    def test_clock_rollback_permanently_withdraws_this_runtime(self):
        ref, preview=self.preview()
        self.clock-=1
        self.assert_code('MANUAL_CLOCK_INVALID', lambda:self.submit(ref,preview))
        self.clock+=2
        self.assert_code('MANUAL_RECONCILIATION_REQUIRED', self.grant)
        self.assertEqual(self.calls, [])

    def test_explicit_revoke_removes_previews_and_cannot_restore(self):
        ref, preview=self.preview()
        self.engine.revoke(self.session)
        self.assert_code('MANUAL_AUTHORIZATION_EXPIRED_OR_CHANGED', lambda:self.submit(ref,preview))
        ref2=self.grant()
        self.assert_code('MANUAL_PREVIEW_REQUIRED', lambda:self.submit(ref2,preview))
        self.assertEqual(self.calls, [])

    def test_client_cannot_supply_execution_flags_policy_or_replace_backend_facts(self):
        ref=self.grant()
        for extra in [{'enabled':True}, {'policy':{}}, {'environment':'real'}, {'action':'CLOSE'}, {'signal_context':{}}, {'direct':True}]:
            with self.subTest(extra=extra):
                self.assert_code('MANUAL_REQUEST_INVALID', lambda:self.engine.preview(self.session,ref,{**self.request,**extra}))
        for value in [True, float('nan'), float('inf'), -1, '0.01']:
            self.assert_code('MANUAL_REQUEST_INVALID', lambda:self.engine.preview(self.session,ref,{**self.request,'lots':value}))
        self.assertEqual(self.calls, [])

    def test_every_backend_check_is_mandatory(self):
        ref=self.grant()
        for check in CHECKS:
            self.facts['checks'][check]=False
            self.assert_code('MANUAL_BACKEND_CHECK_FAILED', lambda:self.engine.preview(self.session,ref,self.request))
            self.facts['checks'][check]=True
        self.assertFalse(self.path.exists())

    def test_risk_caps_include_prospective_stop_risk_and_daily_budget(self):
        ref=self.grant()
        for key,value in [('risk_cash',3.0),('risk_pct',0.3),('daily_loss_cash',9.5),('daily_loss_pct',0.95),
                          ('margin_fraction',0.9),('spread_stop_ratio',0.3),('net_rr',1.0)]:
            with self.subTest(key=key):
                old=self.facts[key];self.facts[key]=value
                self.assert_code('MANUAL_RISK_LIMIT', lambda:self.engine.preview(self.session,ref,self.request))
                self.facts[key]=old
        self.assertFalse(self.path.exists())

    def test_stale_future_signal_and_invalid_protection_are_rejected(self):
        ref=self.grant()
        for key,value,code in [('quote_at',self.clock-6,'MANUAL_MARKET_EVIDENCE_EXPIRED'),
                               ('quote_at',self.clock+1,'MANUAL_MARKET_EVIDENCE_EXPIRED'),
                               ('signal_expires_at',self.clock,'MANUAL_MARKET_EVIDENCE_EXPIRED'),
                               ('price',200,'MANUAL_PROTECTION_INVALID')]:
            old=self.facts[key];self.facts[key]=value
            self.assert_code(code, lambda:self.engine.preview(self.session,ref,self.request))
            self.facts[key]=old

    def test_final_revalidation_after_reservation_blocks_changed_quote(self):
        ref,preview=self.preview()
        self.facts['price']+=0.01
        self.assert_code('MANUAL_FINAL_VALIDATION_FAILED', lambda:self.submit(ref,preview))
        self.assertEqual(self.calls, [])
        with self.engine.journal.lease() as db:
            self.assertEqual(db.execute('SELECT status FROM intents').fetchone()[0],'REJECTED')
        self.assertEqual(self.submit(ref,preview)['status'],'REJECTED')

    def test_revocation_during_blocked_plan_does_not_wait_for_io_or_dispatch(self):
        ref,preview=self.preview()
        entered,proceed=threading.Event(),threading.Event()
        def blocked(*_):
            entered.set();self.assertTrue(proceed.wait(3));return copy.deepcopy(self.facts)
        self.engine.plan=blocked
        outcomes=[]
        def operation():
            try:self.submit(ref,preview)
            except ManualRejected as error:outcomes.append(error.code)
        worker=threading.Thread(target=operation);worker.start()
        try:
            self.assertTrue(entered.wait(3));self.engine.revoke(self.session)
        finally:proceed.set();worker.join(3)
        self.assertFalse(worker.is_alive());self.assertEqual(outcomes,['MANUAL_FINAL_VALIDATION_FAILED'])
        self.assertEqual(self.calls, [])

    def test_revocation_during_step_up_cannot_publish_late_grant(self):
        def factor(*_):
            self.engine.revoke(self.session);return True
        self.engine.step_up=factor
        self.assert_code('MANUAL_STEP_UP_REJECTED',self.grant)
        self.assertEqual(self.engine.grants,{})

    def test_changed_account_during_step_up_rejects_grant(self):
        def factor(*_):
            self.ctx['binding']='different-binding-123456789';return True
        self.engine.step_up=factor
        self.assert_code('MANUAL_IDENTITY_OR_POLICY_CHANGED',self.grant)

    def test_dispatch_exception_is_redacted_durable_unknown_and_never_retried(self):
        def fail(*_):
            self.calls.append('attempt');raise RuntimeError('SECRET_TOKEN_PASSWORD_SENTINEL')
        self.engine.dispatch=fail
        ref,preview=self.preview()
        result=self.submit(ref,preview)
        self.assertEqual(result['status'],'OUTCOME_UNKNOWN')
        self.assertNotIn('SECRET_TOKEN_PASSWORD_SENTINEL',json.dumps(result))
        self.engine=self.make_engine()
        ref,preview=self.preview()
        self.assert_code('MANUAL_RECONCILIATION_REQUIRED',lambda:self.submit(ref,preview))
        self.assertEqual(len(self.calls),1)

    def test_missing_mismatched_partial_or_pending_ack_is_never_success(self):
        for outcome in [None, {}, {'outcome':'FILLED'}, {'outcome':'PARTIAL'}, {'outcome':'PENDING'}]:
            with self.subTest(outcome=outcome):
                path=Path(self.tmp.name)/('ack-'+str(len(list(Path(self.tmp.name).glob('ack-*'))))+'.sqlite3')
                self.engine=self.make_engine(journal=ManualIntentJournal(path),dispatch=lambda *_:outcome)
                ref,preview=self.preview()
                self.assertEqual(self.submit(ref,preview)['status'],'OUTCOME_UNKNOWN')

    def test_restart_after_reserved_crash_blocks_all_new_intents(self):
        with self.engine.journal.lease() as db:
            self.engine.journal.reserve(db,'a'*64,'b'*64,'c'*64)
        self.engine=self.make_engine()
        ref,preview=self.preview()
        self.assert_code('MANUAL_RECONCILIATION_REQUIRED',lambda:self.submit(ref,preview))
        self.assertEqual(self.calls,[])

    def test_competing_journal_instances_cannot_dispatch_under_same_os_lease(self):
        second=ManualIntentJournal(self.path)
        with self.engine.journal.lease():
            self.assert_code('MANUAL_JOURNAL_UNAVAILABLE',lambda:self.enter_lease(second))
        self.assertEqual(self.calls,[])

    @staticmethod
    def enter_lease(journal):
        with journal.lease():pass

    def test_corrupt_journal_blocks_without_dispatch_or_overwriting_contents(self):
        self.path.write_bytes(b'NOT A DATABASE')
        ref,preview=self.preview()
        self.assert_code('MANUAL_JOURNAL_UNAVAILABLE',lambda:self.submit(ref,preview))
        self.assertEqual(self.path.read_bytes(),b'NOT A DATABASE')
        self.assertEqual(self.calls,[])

    def test_journal_failure_after_dispatch_latches_runtime_and_reservation(self):
        ref,preview=self.preview()
        with patch.object(self.engine.journal,'finish',side_effect=RuntimeError('PRIVATE_PATH')):
            self.assert_code('MANUAL_OUTCOME_UNKNOWN_JOURNAL_FAILED',lambda:self.submit(ref,preview))
        self.assert_code('MANUAL_RECONCILIATION_REQUIRED',self.grant)
        self.engine=self.make_engine();ref,preview=self.preview()
        self.assert_code('MANUAL_RECONCILIATION_REQUIRED',lambda:self.submit(ref,preview))
        self.assertEqual(len(self.calls),1)

    def test_policy_is_frozen_explicit_and_rejects_invalid_numbers(self):
        with self.assertRaises(Exception):self.policy.max_lots=1
        values=copy.deepcopy(self.policy.__dict__)
        for key,value in [('max_lots',True),('max_risk_cash',float('inf')),('max_margin_fraction',2),('symbols',[]),('max_quote_age',61)]:
            with self.subTest(key=key):
                self.assert_code('POLICY_INVALID',lambda:ManualRiskPolicy(**{**values,key:value}))

    def test_changed_policy_during_step_up_cannot_authorize_new_limits(self):
        from dataclasses import replace
        def factor(*_):
            self.engine.policy=replace(self.policy,max_lots=0.02);return True
        self.engine.step_up=factor
        self.assert_code('MANUAL_IDENTITY_OR_POLICY_CHANGED',self.grant)
        self.assertEqual(self.engine.grants,{})

    def test_changed_policy_invalidates_grant_and_preview(self):
        from dataclasses import replace
        ref,preview=self.preview()
        self.engine.policy=replace(self.policy,max_lots=0.02)
        self.assert_code('MANUAL_AUTHORIZATION_EXPIRED_OR_CHANGED',lambda:self.submit(ref,preview))
        self.assertEqual(self.calls,[])
        self.assertFalse(self.path.exists())

    def test_well_formed_broker_rejection_is_terminal_and_not_resent(self):
        def reject(plan,intent,request_hash):
            self.calls.append(intent)
            return {'outcome':'REJECTED','intent_id':intent,'request_hash':request_hash,'broker_ref':'fixture-rejection-123456789'}
        self.engine.dispatch=reject
        ref,preview=self.preview()
        self.assertEqual(self.submit(ref,preview)['status'],'REJECTED')
        self.assertTrue(self.submit(ref,preview)['replayed'])
        self.assertEqual(len(self.calls),1)

    def test_ack_must_match_intent_request_quantity_and_valid_price(self):
        for key,value in [('intent_id','wrong-intent'),('request_hash','wrong-hash'),('lots',0.02),('lots',True),('price',float('nan')),('price',True),('broker_ref','')]:
            with self.subTest(key=key,value=value):
                path=Path(self.tmp.name)/('mismatch-'+str(len(list(Path(self.tmp.name).glob('mismatch-*'))))+'.sqlite3')
                def dispatch(plan,intent,request_hash):
                    return {**{'outcome':'FILLED','intent_id':intent,'request_hash':request_hash,'broker_ref':'fixture-broker-123456789','lots':plan['lots'],'price':plan['price']},key:value}
                self.engine=self.make_engine(journal=ManualIntentJournal(path),dispatch=dispatch)
                ref,preview=self.preview()
                self.assertEqual(self.submit(ref,preview)['status'],'OUTCOME_UNKNOWN')

    def test_huge_integers_and_unhashable_policy_symbols_fail_closed(self):
        self.assert_code('POLICY_INVALID',lambda:ManualRiskPolicy(**{**self.policy.__dict__,'max_lots':10**10000}))
        self.assert_code('POLICY_INVALID',lambda:ManualRiskPolicy(**{**self.policy.__dict__,'symbols':([],)}))
        ref=self.grant()
        self.assert_code('MANUAL_REQUEST_INVALID',lambda:self.engine.preview(self.session,ref,{**self.request,'lots':10**10000}))

    def test_cross_process_lease_refuses_competing_writer(self):
        import subprocess
        code = "from manualexecution import ManualIntentJournal,ManualRejected; import sys\ntry:\n with ManualIntentJournal(sys.argv[1]).lease(): print('UNSAFE')\nexcept ManualRejected as e: print(e.code)"
        import os
        env={**os.environ,'PYTHONPATH':str(Path(__file__).resolve().parents[1]/'bridge'),'PYTHONDONTWRITEBYTECODE':'1'}
        with self.engine.journal.lease():
            result=subprocess.run([sys.executable,'-c',code,str(self.path)],env=env,text=True,capture_output=True,timeout=5)
        self.assertEqual(result.returncode,0,result.stderr)
        self.assertEqual(result.stdout.strip(),'MANUAL_JOURNAL_UNAVAILABLE')

    def test_journal_dedup_is_persistent_and_conflicting_reuse_is_rejected(self):
        journal=self.engine.journal
        with journal.lease() as db:
            journal.reserve(db,'a'*64,'b'*64,'c'*64)
            journal.finish(db,'a'*64,{'status':'REJECTED','code':'FINAL_VALIDATION_FAILED'})
        another=ManualIntentJournal(self.path)
        with another.lease() as db:
            self.assertEqual(another.reserve(db,'a'*64,'b'*64,'c'*64)['status'],'REJECTED')
            self.assert_code('MANUAL_INTENT_CONFLICT',lambda:another.reserve(db,'a'*64,'b'*64,'d'*64))
        self.assertEqual(self.calls,[])

    def test_unavailable_journal_prevents_dispatch(self):
        ref,preview=self.preview()
        with patch.object(self.engine.journal,'reserve',side_effect=ManualRejected('MANUAL_JOURNAL_UNAVAILABLE')):
            self.assert_code('MANUAL_JOURNAL_UNAVAILABLE',lambda:self.submit(ref,preview))
        self.assertEqual(self.calls,[])

    def test_wrong_session_cannot_consume_another_sessions_grant(self):
        ref,preview=self.preview()
        self.assert_code('MANUAL_AUTHORIZATION_EXPIRED_OR_CHANGED',lambda:self.engine.submit('another-session-123456789',ref,preview,confirmed=True))
        self.assertEqual(self.calls,[])

    def test_untrusted_provider_exception_details_are_suppressed(self):
        def fail(*_):raise RuntimeError('SECRET_SENTINEL')
        self.engine.step_up=fail
        self.assert_code('MANUAL_STEP_UP_REJECTED',self.grant)
        self.engine=self.make_engine(context=fail)
        self.assert_code('MANUAL_CONTEXT_UNAVAILABLE',self.grant)
        self.engine=self.make_engine(plan=fail)
        ref=self.grant()
        self.assert_code('MANUAL_PLAN_UNAVAILABLE',lambda:self.engine.preview(self.session,ref,self.request))


class NativeManualBoundaryTests(unittest.TestCase):
    def setUp(self):
        import test_mt5_auth_service as fixtures
        self.fixture=fixtures.AuthenticationTests();self.fixture.setUp()
        self.addCleanup(self.fixture.tearDown)
        self.b,self.mt5=self.fixture.bridge,self.fixture.mt5
        self.session='native-fixture-session-123456789'
        self.login={**self.fixture.request,'type':'login','_session':self.session,'session_consent':'EXNESS_READ_ONLY_SESSION'}

    def test_actual_registry_keeps_new_mutations_closed_with_spoofed_browser_flags(self):
        result=self.b.HANDLERS['login'](self.login)
        self.assertEqual(result['type'],'logged',result)
        for stage in ['grant','preview','submit']:
            result=self.b.HANDLERS['manual_'+stage]({'type':'manual_'+stage,'_session':self.session,
                    'enabled':True,'executionAvailable':True,'confirmed':True,'policy':{},'environment':'real'})
            self.assertEqual(result['code'],'FINANCIAL_TRANSACTIONS_DISABLED')
        self.mt5.order_send.assert_not_called()
        self.assertIsNone(self.b._MANUAL_EXECUTION)

    def test_status_requires_authentication_and_does_not_claim_live_readiness(self):
        denied=self.b.HANDLERS['manual_status']({'type':'manual_status','_session':self.session})
        self.assertEqual(denied['type'],'error')
        self.b.HANDLERS['login'](self.login)
        status=self.b.HANDLERS['manual_status']({'type':'manual_status','_session':self.session})
        self.assertEqual(status['state'],'DISABLED')
        self.assertFalse(status['execution_enabled'])
        self.assertEqual(status['operational_actions'],[])
        self.assertEqual(status['session']['consent'],'CONSENTED_READ_ONLY')

    def test_edited_release_flags_alone_cannot_install_a_live_adapter_or_factor(self):
        self.assertEqual(self.b.HANDLERS['login'](self.login)['type'],'logged')
        with patch.object(self.b,'ACCOUNT_MODE_ONLY',False),patch.object(self.b,'REAL_EXECUTION_DISABLED',False),patch.object(self.b,'MT5_MANUAL_ORDER_EXECUTION_ENABLED',True),patch.object(self.b,'MT5_AUTH_TEST_MODE',False),patch.dict(self.b.RELEASE_POLICY,{'executionAvailable':True,'realExecution':True}):
            result=self.b.HANDLERS['manual_grant']({'type':'manual_grant','_session':self.session,'consent':CONSENT,'proof':True})
        self.assertEqual(result['code'],'MANUAL_ACTIVATION_PREREQUISITES_UNVERIFIED')
        self.mt5.order_send.assert_not_called()

    def test_explicit_disconnect_and_reauthentication_revoke_future_runtime(self):
        from unittest.mock import Mock
        runtime=Mock()
        self.b._MANUAL_EXECUTION=runtime
        self.b._BRIDGE_TOKEN='FAKE_TEST_ONLY'
        send=lambda kind,**fields:self.b._http_bridge_command(json.dumps({'type':kind,'token':'FAKE_TEST_ONLY',**fields}),('127.0.0.1',1),'native-manual-test')
        self.assertEqual(send('login',**self.fixture.request,session_consent='EXNESS_READ_ONLY_SESSION')['type'],'logged')
        runtime.revoke.assert_called_with('http:native-manual-test')
        runtime.reset_mock()
        self.assertEqual(send('disconnect')['type'],'disconnected')
        runtime.revoke.assert_called_once_with('http:native-manual-test')

    def test_stop_remains_latched_and_revokes_future_runtime_without_send(self):
        from unittest.mock import Mock
        runtime=Mock();self.b._MANUAL_EXECUTION=runtime
        self.b._persist_emergency_stop=Mock(return_value=True)
        result=self.b.handle_emergency_stop({})
        self.assertEqual(result['type'],'emergency_stopped')
        self.assertTrue(self.b._EMERGENCY_STOP)
        runtime.revoke.assert_called_once_with(None)
        self.mt5.order_send.assert_not_called()


if __name__=='__main__':unittest.main()
