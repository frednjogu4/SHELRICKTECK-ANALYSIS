"""Mocked MT5 authentication through the production registry and HTTP boundary. No orders/network."""
import json
import logging
import unittest
from unittest.mock import patch
import test_mt5_auth_service as auth_fixture


class ExnessAccountModeTests(unittest.TestCase):
    def setUp(self):
        self.fixture=auth_fixture.AuthenticationTests();self.fixture.setUp()
        self.b,self.m=self.fixture.bridge,self.fixture.mt5
        self.clock=[__import__('time').time()]
        from accountsession import AccountSessions,CONSENT
        self.consent=CONSENT
        self.b._ACCOUNT_SESSIONS=AccountSessions(clock=lambda:self.clock[0])
        self.request={**self.fixture.request,'type':'login','_session':'mock-connected-socket','session_consent':CONSENT}

    def tearDown(self):
        self.fixture.tearDown()

    def login(self,mode='real',**fields):
        self.fixture.account.trade_mode=0 if mode=='demo' else 2
        return self.b.HANDLERS['login']({**self.request,'environment':mode,**fields})

    def account(self,**fields):
        return self.b.HANDLERS['account']({'type':'account','_session':'mock-connected-socket',**fields})

    def test_real_and_demo_modes_come_from_mt5_not_names_or_frontend_labels(self):
        for mode in ['real','demo']:
            with self.subTest(mode=mode):
                result=self.login(mode)
                self.assertEqual(result['type'],'logged',result)
                self.assertEqual(result['broker'],'EXNESS');self.assertEqual(result['environment'],mode)
                self.assertEqual(result['demo'],mode=='demo');self.assertEqual(result['session']['environment'],mode)
                self.assertEqual(result['session']['consent'],'CONSENTED_READ_ONLY')
                self.assertTrue(result['account'].startswith('••••'));self.assertNotIn(str(self.fixture.account.login),json.dumps(result))
                snapshot=self.account();self.assertEqual(snapshot['type'],'account',snapshot)
                self.assertEqual(snapshot['environment'],mode);self.assertEqual(snapshot['currency'],'USD')
                self.assertEqual(snapshot['financial_transactions'],'DISABLED');self.assertEqual(snapshot['deriv_status'],'DISABLED')

    def test_no_consent_no_session_or_unknown_mode_cannot_submit_credentials(self):
        for fields in [{'session_consent':None},{'session_consent':True},{'_session':None},{'environment':''},{'environment':'REAL'}]:
            reply=self.b.HANDLERS['login']({**self.request,**fields})
            self.assertEqual(reply['type'],'error',reply)
        self.m.login.assert_not_called()

    def test_mode_spoofing_rejected_even_with_client_demo_and_trade_flags(self):
        result=self.b.HANDLERS['login']({**self.request,'environment':'demo','demo':True,'trade_mode':0})
        self.assertEqual(result['code'],'MODE_MISMATCH',result)
        self.assertEqual(self.account()['type'],'error')

    def test_explicit_http_disconnect_revokes_and_old_sid_cannot_resume(self):
        self.b._BRIDGE_TOKEN='FAKE_DISCONNECT_TOKEN'
        def send(kind, **fields):
            return self.b._http_bridge_command(json.dumps({'type':kind, 'token':'FAKE_DISCONNECT_TOKEN', **fields}), ('127.0.0.1',1), 'mock-http-disconnect')
        reply=send('login', **{k:v for k,v in self.request.items() if k not in ('type','_session')})
        self.assertEqual(reply['type'],'logged',reply)
        self.assertEqual(send('disconnect')['type'],'disconnected')
        self.assertEqual(send('account')['code'],'auth_required')
        self.assertNotIn('http:mock-http-disconnect',self.b._ACCOUNT_SESSIONS.rows)

    def test_unknown_or_boolean_account_modes_are_never_coerced(self):
        for value in [True,None,'2',1,99]:
            with self.subTest(value=value):
                self.fixture.account.trade_mode=value
                result=self.b.HANDLERS['login'](self.request)
                self.assertEqual(result['type'],'error',result)
        self.m.ACCOUNT_TRADE_MODE_DEMO=self.m.ACCOUNT_TRADE_MODE_REAL
        self.assertIsNone(self.b._account_environment(2))

    def test_server_company_currency_and_identity_are_validated(self):
        original=self.fixture.account
        for field,value in [('server','Other-Server'),('company','Other broker'),('currency',''),('currency','usd'),('currency',None),('login',123)]:
            with self.subTest(field=field,value=value):
                old=getattr(original,field);setattr(original,field,value)
                result=self.b.HANDLERS['login'](self.request)
                self.assertEqual(result['type'],'error',result)
                setattr(original,field,old)
                self.b._LOCKED_LOGIN=self.b._LOCKED_SERVER=None

    def test_readonly_currency_and_investor_permissions_are_not_trading_authority(self):
        self.fixture.account.currency='EUR';self.fixture.account.trade_allowed=False
        self.fixture.terminal.trade_allowed=False
        reply=self.login();self.assertEqual(reply['type'],'logged',reply)
        self.assertEqual(reply['currency'],'EUR');self.assertTrue(reply['read_only'])
        result=self.b.HANDLERS['order']({'type':'order','_session':self.request['_session'],'confirmed':True,'environment':'real'})
        self.assertEqual(result['code'],'LOCAL_APP_REQUIRED')
        result=self.b.HANDLERS['order']({'type':'order','_session':self.request['_session'],'confirmed':True,'environment':'real',
                                          'preview_id':'fixture-preview-12345','_local_app':self.b._LOCAL_APP_PEER})
        # Investor/read-only permissions and non-USD currency are never trading authority.
        self.assertEqual(result['code'],'ACCOUNT_MODE_MISMATCH')

    def test_expiry_is_absolute_and_account_reads_do_not_renew_consent(self):
        first=self.login();expiry=first['session']['expires_at']
        self.clock[0]+=600
        fresh=self.account();self.assertEqual(fresh['session']['expires_at'],expiry)
        self.clock[0]+=301
        self.assertEqual(self.account()['code'],'SESSION_EXPIRED')
        self.assertEqual(self.account()['code'],'SESSION_AUTHENTICATION_REQUIRED')

    def test_terminal_disconnection_withdraws_session_and_never_auto_resumes(self):
        self.login();self.fixture.terminal.connected=False
        self.assertEqual(self.account()['type'],'error')
        self.fixture.terminal.connected=True
        self.assertEqual(self.account()['code'],'SESSION_AUTHENTICATION_REQUIRED')
        self.assertEqual(self.login()['type'],'logged')

    def test_pc_local_session_survives_a_terminal_blip_but_nothing_is_read_or_sent_meanwhile(self):
        # Owner report 20 Dec 2026 ("Broker: Disconnected"): an MT5 terminal reconnect no longer ends the
        # PC-local session; every command is refused while offline and the same identity must come back.
        local=self.b._LOCAL_APP_PEER
        first=self.login(_local_app=local);self.assertEqual(first['type'],'logged',first)
        self.fixture.terminal.connected=False
        for _ in range(3):
            reply=self.account(_local_app=local)
            self.assertEqual((reply['type'],reply['code']),('error','MT5_TERMINAL_RECONNECTING'))
            self.assertNotIn('balance',reply)
        self.fixture.terminal.connected=True
        back=self.account(_local_app=local)
        self.assertEqual(back['type'],'account',back)
        self.assertEqual(back['session']['ref'],first['session']['ref'],'same session, no new password')
        # Back with a different account: the session ends.
        self.fixture.terminal.connected=False
        self.assertEqual(self.account(_local_app=local)['code'],'MT5_TERMINAL_RECONNECTING')
        self.fixture.account.login+=1;self.fixture.terminal.connected=True
        self.assertIn(self.account(_local_app=local)['code'],('SESSION_IDENTITY_CHANGED','SESSION_IDENTITY_OR_CONNECTION_CHANGED'))
        self.fixture.account.login-=1
        self.assertEqual(self.account(_local_app=local)['code'],'SESSION_AUTHENTICATION_REQUIRED')
        # Offline longer than the idle window: the session lapses (reconnecting reads never extend it).
        self.assertEqual(self.login(_local_app=local)['type'],'logged')
        self.fixture.terminal.connected=False
        self.clock[0]+=600;self.assertEqual(self.account(_local_app=local)['code'],'MT5_TERMINAL_RECONNECTING')
        self.clock[0]+=301
        self.assertNotEqual(self.account(_local_app=local)['code'],'MT5_TERMINAL_RECONNECTING')
        self.fixture.terminal.connected=True
        self.assertIn(self.account(_local_app=local)['code'],('SESSION_EXPIRED','SESSION_AUTHENTICATION_REQUIRED'))

    def test_login_server_broker_mode_and_currency_changes_withdraw_session(self):
        for field,new in [('login',456),('server','Exness-Other'),('company','Other broker'),('trade_mode',0),('currency','EUR')]:
            with self.subTest(field=field):
                self.login();old=getattr(self.fixture.account,field);setattr(self.fixture.account,field,new)
                self.assertEqual(self.account()['type'],'error')
                setattr(self.fixture.account,field,old)
                self.assertEqual(self.account()['code'],'SESSION_AUTHENTICATION_REQUIRED')

    def test_wrong_socket_and_disconnect_revoke_cannot_reuse_other_session(self):
        self.login()
        self.assertEqual(self.account(_session='different-socket')['code'],'SESSION_AUTHENTICATION_REQUIRED')
        self.b._ACCOUNT_SESSIONS.revoke(self.request['_session'])
        self.assertEqual(self.account()['code'],'SESSION_AUTHENTICATION_REQUIRED')

    def test_failed_reauthentication_revokes_old_consent(self):
        self.login();self.m.login.return_value=False
        result=self.b.HANDLERS['login'](self.request)
        self.assertEqual(result['code'],'AUTHORIZATION_FAILED')
        self.assertEqual(self.account()['code'],'SESSION_AUTHENTICATION_REQUIRED')

    def test_secrets_never_appear_in_response_or_auth_logs(self):
        self.m.login.return_value=False
        self.m.last_error.return_value=(-6,self.request['password']+' PRIVATE_TOKEN_SENTINEL')
        with self.assertLogs('aurum-bridge',logging.INFO) as records:
            result=self.b.HANDLERS['login']({**self.request,'token':'PRIVATE_TOKEN_SENTINEL'})
        output=json.dumps(result)+'\n'.join(records.output)
        self.assertNotIn(self.request['password'],output);self.assertNotIn('PRIVATE_TOKEN_SENTINEL',output)
        self.assertNotIn(str(self.fixture.account.login),output)

    def test_all_financial_registry_paths_and_previous_auto_entry_are_disabled(self):
        self.login()
        for command in self.b._FINANCIAL_COMMANDS:
            with self.subTest(command=command):
                result=self.b.HANDLERS[command]({'type':command,'_session':self.request['_session'],'environment':'demo','confirmed':True,'session_consent':self.consent,'executionAvailable':True})
                # Local manual order/close need the PC-local app transport; v2-only commands from a
                # non-local caller fall through to the closed path; everything else stays disabled.
                self.assertEqual(result['code'],'LOCAL_APP_REQUIRED' if command in set(self.b._LOCAL_MANUAL_COMMANDS)-self.b._LOCAL_MANUAL_V2_COMMANDS else 'FINANCIAL_TRANSACTIONS_DISABLED')
        # The previous DEMO auto-entry protocol is not shipped at all: no handler, no
        # financial registry entry, and the DEMO sniper cannot arm it via a raw stage.
        for stage in ['auto_arm','auto_cycle','auto_disarm']:
            self.assertNotIn('sniper_'+stage,self.b.HANDLERS)
            reply=self.b._DEMO_SNIPER.run({'type':'sniper_'+stage,'_session':self.request['_session']})
            self.assertFalse(reply.get('ok'));self.assertEqual(reply.get('status'),'REJECTED')
        self.assertFalse(self.b._demo_auto_scope())

    def test_pc_local_session_stays_connected_until_logout_or_disconnect(self):
        # Owner decision 18 Dec 2026: on the PC-local app there is no fixed 15-minute end.
        local=self.b._LOCAL_APP_PEER
        first=self.login(_local_app=local)
        self.assertEqual(first['type'],'logged',first)
        self.assertTrue(first['session']['persistent']);self.assertEqual(first['session']['ends_on'],'LOGOUT_DISCONNECT_OR_SHUTDOWN')
        for _ in range(8):  # two hours of normal use, a read every 15 minutes or less
            self.clock[0]+=899
            snap=self.account(_local_app=local)
            self.assertEqual(snap['type'],'account',snap)
            self.assertGreater(snap['session']['expires_at'],self.clock[0]+800)
            self.assertEqual(snap['session']['ref'],first['session']['ref'])
        # Disconnect / logout revokes at once.
        self.b._ACCOUNT_SESSIONS.revoke(self.request['_session'])
        self.assertEqual(self.account(_local_app=local)['code'],'SESSION_AUTHENTICATION_REQUIRED')
        # Identity change revokes too.
        self.assertEqual(self.login(_local_app=local)['type'],'logged')
        self.fixture.account.login+=1
        self.assertIn(self.account(_local_app=local)['code'],('SESSION_IDENTITY_CHANGED','SESSION_IDENTITY_OR_CONNECTION_CHANGED'))
        self.fixture.account.login-=1
        # The app gone silent for longer than the idle window (tab/PC closed) also ends it.
        self.assertEqual(self.login(_local_app=local)['type'],'logged')
        self.clock[0]+=901
        self.assertEqual(self.account(_local_app=local)['code'],'SESSION_EXPIRED')
        # A non-local transport keeps the fixed window.
        self.assertFalse(self.login()['session']['persistent'])

    def test_http_session_consent_auth_mode_drift_and_expiry_are_backend_enforced(self):
        self.b._BRIDGE_TOKEN='FAKE_INSTALLATION_TOKEN'
        def request(command,**fields):
            body=json.dumps({'type':command,'id':'fixture','token':'FAKE_INSTALLATION_TOKEN',**fields}).encode()
            return self.b._http_bridge_command(body,('127.0.0.1',123),'fixture-http-session')
        self.assertEqual(request('login',**self.fixture.request)['code'],'SESSION_CONSENT_REQUIRED')
        reply=request('login',**self.fixture.request,session_consent=self.consent)
        self.assertEqual(reply['type'],'logged',reply)
        self.assertEqual(request('account')['environment'],'real')
        self.clock[0]+=901
        self.assertEqual(request('account')['code'],'SESSION_EXPIRED')
        self.assertEqual(request('account')['type'],'error')


if __name__=='__main__':unittest.main()
