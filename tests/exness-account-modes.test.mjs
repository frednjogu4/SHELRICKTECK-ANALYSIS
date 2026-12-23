import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
import {verifyExnessSnapshot,accountPresentation,mountExnessAccountStatus,DERIV_ACCOUNT_LABEL} from '../src/exnessaccount.js';
import {BROKER_SCOPE} from '../server/lib/brokerscope.js';
import {createDerivConn} from '../server/lib/derivconn.js';
import {createPatModule} from '../server/lib/derivpat.js';
import {derivRequest} from '../server/lib/derivfeed.js';
import {PublicFeed} from '../server/v2/data.js';
import {createReadOnlyWorker} from '../cloudflare/worker.js';
const now=1800000000;
function snapshot(mode='real') {return {type:'logged',broker:'EXNESS',authentication:'verified',identity_verified:true,terminal_connected:true,environment:mode,trade_mode:mode==='demo'?0:2,demo:mode==='demo',currency:'USD',server:'Exness-MT5-Exact',account:'••••3456',journal_account_key:'mock-journal-binding',session:{contract:BROKER_SCOPE.sessionContract,consent:'CONSENTED_READ_ONLY',ref:'mock-session-ref',environment:mode,currency:'USD',started_at:now-10,verified_at:now,expires_at:now+890}};}
for(const mode of ['real','demo'])test(`${mode}: verified snapshot and prominent read-only projection`,()=>{
 const s=snapshot(mode);assert.equal(verifyExnessSnapshot(s,{expectedMode:mode,now}).environment,mode);
 const v=accountPresentation({status:'connected',account:s},now);assert.equal(v.mode,mode.toUpperCase());assert.equal(v.identity,'••••3456');assert.equal(v.deriv,DERIV_ACCOUNT_LABEL);assert.equal(DERIV_ACCOUNT_LABEL,BROKER_SCOPE.derivConnectivity?'SEPARATE CONNECTION':'DISABLED');assert.equal(v.transactions,'DISABLED');
});
for(const [label,patch] of Object.entries({mismatchedMode:s=>s.environment='demo',contradictoryEnum:s=>s.trade_mode=0,unknownEnum:s=>s.trade_mode=1,missingEvidence:s=>s.identity_verified=false,disconnected:s=>s.terminal_connected=false,spoofedBroker:s=>s.broker='DERIV',unmaskedID:s=>s.account='123456',badCurrency:s=>s.currency='usd',missingConsent:s=>s.session.consent=false,expired:s=>s.session.expires_at=now,stale:s=>s.session.verified_at=now-46,future:s=>s.session.verified_at=now+6,renewedLease:s=>s.session.expires_at=now+901}))test(`${label} rejected and never rendered as verified`,()=>{
 const s=snapshot();patch(s);assert.throws(()=>verifyExnessSnapshot(s,{expectedMode:'real',now}));assert.equal(accountPresentation({status:'connected',account:s},now).mode,'UNVERIFIED');
});
test('identity, server, currency, mode and session drift require new consent',()=>{
 const previous=snapshot();for(const mutate of [s=>s.journal_account_key='different',s=>s.server='Exness-Other',s=>{s.currency='EUR';s.session.currency='EUR';},s=>s.session.ref='new-ref']){const s=snapshot();mutate(s);assert.throws(()=>verifyExnessSnapshot(s,{expectedMode:'real',previous,now}),{code:'SESSION_IDENTITY_CHANGED'});}
 assert.throws(()=>verifyExnessSnapshot(snapshot('demo'),{expectedMode:'demo',previous,now}),{code:'SESSION_IDENTITY_CHANGED'});
});
test('PC-local session (owner, 18 Dec): no fixed 15-minute end, the bridge slides it; hosted keeps 15 minutes',()=>{
 const long=snapshot();long.session={...long.session,started_at:now-4*3600,verified_at:now-2,expires_at:now+898,persistent:true,ends_on:'LOGOUT_DISCONNECT_OR_SHUTDOWN'};
 assert.equal(verifyExnessSnapshot(long,{expectedMode:'real',now}).session.persistent,true,'four hours in, still connected');
 assert.match(accountPresentation({status:'connected',account:long},now).consent,/CONNECTED UNTIL LOGOUT, DISCONNECT OR PC SHUTDOWN/);
 const fixed=snapshot();fixed.session={...fixed.session,started_at:now-4*3600,verified_at:now-2,expires_at:now+898};
 assert.throws(()=>verifyExnessSnapshot(fixed,{expectedMode:'real',now}),{code:'SESSION_EXPIRED'},'a non-persistent session can never span more than 15 minutes');
 const stretched=snapshot();stretched.session={...stretched.session,verified_at:now-2,expires_at:now+3600,persistent:true};
 assert.throws(()=>verifyExnessSnapshot(stretched,{expectedMode:'real',now}),{code:'SESSION_EXPIRED'},'even a local window is at most 15 minutes past the last verified read');
 const stale=snapshot();stale.session={...stale.session,started_at:now-3600,verified_at:now-60,expires_at:now+840,persistent:true};
 assert.throws(()=>verifyExnessSnapshot(stale,{expectedMode:'real',now}),{code:'SESSION_EXPIRED'},'a stale read still withdraws authority');
});
test('disconnection and stale snapshots withdraw display authority; startup is restricted',()=>{
 assert.equal(accountPresentation({status:'connected',account:snapshot()},now+46).mode,'UNVERIFIED');
 assert.equal(accountPresentation({status:'error',account:snapshot()},now).mode,'UNVERIFIED');
 assert.equal(accountPresentation({status:'not_running',account:null},now).identity,'WITHHELD');
});
test('real DOM status is text-only; both forms require separate unchecked consent',()=>{
 const dom=new JSDOM(readFileSync('index.html','utf8'));const d=dom.window.document;
 const root=d.querySelector('#exnessAccountStatus');assert.ok(root);let tick;
 const status={status:'connected',account:snapshot('demo')};/* one whole-second reading: separate readings a millisecond apart made this exact 900 s lease 900.001 s and rejected it */const at=Math.floor(Date.now()/1000);status.account.session.started_at=at-10;status.account.session.verified_at=at;status.account.session.expires_at=at+890;
 const view=mountExnessAccountStatus({root,status:()=>status,interval:fn=>(tick=fn,1),clear:()=>{}});
 assert.equal(root.dataset.mode,'DEMO');assert.equal(root.querySelector('[data-account=deriv]').textContent,DERIV_ACCOUNT_LABEL);
 status.status='error';tick();assert.equal(root.dataset.mode,'UNVERIFIED');
 const consents=[...d.querySelectorAll('[data-mt5-session-consent]')];assert.equal(consents.length,2);for(const n of consents)assert.equal(n.checked,false);
 assert.equal(d.querySelector('#exnessDemoAutoEntry'),null,'the hidden DEMO-auto panel was removed with the old Sniper deck');view.dispose();dom.window.close();
});
test('superseded DEMO-auto is not shipped: not mounted, no client command, no bridge handler',async()=>{
 const main=readFileSync('src/main.js','utf8'),bridge=readFileSync('src/bridge.js','utf8'),py=readFileSync('bridge/mt5_bridge.py','utf8');
 assert.doesNotMatch(main,/exnessdemoauto|mountExnessDemoAuto/);assert.doesNotMatch(bridge,/demoAutoCommand/);
 assert.doesNotMatch(py,/from demoautoentry import|"sniper_auto_(arm|cycle|disarm)":/);
 const b=await import('../src/bridge.js');await assert.rejects(()=>b.sniperCommand('auto_arm'),/Unsupported Sniper stage/);
});
test('server Deriv boundaries open zero sockets and send zero REST calls even with injected adapters',{skip:BROKER_SCOPE.derivConnectivity&&'Deriv account connection is kept in this release (BROKER_SCOPE.derivConnectivity)'},async()=>{
 let sockets=0,requests=0;class Socket{constructor(){sockets++;throw Error('must not connect');}}
 const c=createDerivConn({DERIV_APP_ID:'123',DERIV_TOKEN:'mock-only'},{WebSocketImpl:Socket,allowUnconfigured:true});c.start();assert.equal(c.health().state,'disabled');c.stop();
 const f=new PublicFeed({journal:{append(){}},appId:'123',Socket});f.start();assert.equal(f.status,'DISABLED');f.stop();
 const pat=createPatModule({fetchImpl:async()=>{requests++;throw Error('must not fetch');},wsImpl:Socket});await assert.rejects(()=>pat.createSession('pat_mock','123'),{code:'DERIV_CONNECTIVITY_DISABLED'});
 await assert.rejects(()=>derivRequest({ping:1}),{code:'DERIV_CONNECTIVITY_DISABLED'});assert.equal(sockets,0);assert.equal(requests,0);
});
test('browser Deriv public, account, candle and relay APIs make zero network attempts',{skip:BROKER_SCOPE.derivConnectivity&&'Deriv account connection is kept in this release (BROKER_SCOPE.derivConnectivity)'},async()=>{
 let calls=0;const oldWS=globalThis.WebSocket,oldFetch=globalThis.fetch;globalThis.WebSocket=class{constructor(){calls++;throw Error('must not connect');}};globalThis.fetch=async()=>{calls++;throw Error('must not fetch');};
 try{
 const market=await import('../src/marketdata.js');assert.equal(market.startFeed(),'disabled');await assert.rejects(()=>market.fetchPublicCandles('EUR/USD',60,120),{code:'DERIV_CONNECTIVITY_DISABLED'});market.stopFeed();
 const ws=await import('../src/derivws.js');await assert.rejects(()=>ws.derivWsAuthorize('123','mock'),{code:'DERIV_CONNECTIVITY_DISABLED'});
 const proxy=await import('../src/derivproxy.js');assert.equal((await proxy.derivHealth()).state,'disabled');await assert.rejects(()=>proxy.derivCandles('EUR/USD'),{code:'DERIV_CONNECTIVITY_DISABLED'});await assert.rejects(()=>proxy.derivProposal({}),{code:'DERIV_CONNECTIVITY_DISABLED'});proxy.tickFeed('EUR/USD',()=>{});
 const {createCandleClient}=await import('../src/derivhistory.js');const client=createCandleClient();await assert.rejects(()=>client.fetchCandlesByCode('frxEURUSD',60,120),/DERIV_CONNECTIVITY_DISABLED/);
 const {browserCandles}=await import('../src/patterns.js');await assert.rejects(()=>browserCandles('EUR/USD'),{code:'DERIV_CONNECTIVITY_DISABLED'});assert.equal(calls,0);
 }finally{globalThis.WebSocket=oldWS;globalThis.fetch=oldFetch;}
});
test('Worker refuses Deriv namespaces and cannot bypass scope through an injected request adapter',{skip:BROKER_SCOPE.derivConnectivity&&'Deriv account connection is kept in this release (BROKER_SCOPE.derivConnectivity)'},async()=>{
 let calls=0;const w=createReadOnlyWorker({requestImpl:async()=>{calls++;throw Error('must not call');},log:()=>{}});
 for(const p of ['/api/deriv/connect','/api/markets/deriv','/api/markets/deriv/tick']){const r=await w.fetch(new Request('https://fixture.test'+p),{});assert.equal(r.status,403);assert.equal((await r.json()).error,'DERIV_CONNECTIVITY_DISABLED');}assert.equal(calls,0);
});
test('HTTP browser transport requires consent, rejects changed identity, and never auto-reconnects',async()=>{
 const b=await import('../src/bridge.js');const old=globalThis.fetch;const sent=[];let current;const initial=snapshot('real');const t=Date.now()/1000;Object.assign(initial.session,{started_at:t-1,verified_at:t,expires_at:t+899});current=initial;
 globalThis.fetch=async(_url,init)=>{const m=JSON.parse(init.body);sent.push(m);return {json:async()=>m.type==='disconnect'?{type:'disconnected'}:{...structuredClone(current),type:m.type==='login'?'logged':'account'}};};
 const input={login:'123456',password:'mock-password',server:'Exness-MT5-Exact',environment:'real',transport:'http'};
 try{
 await assert.rejects(()=>b.connectBridge('ws://127.0.0.1:8788',input),{code:'SESSION_CONSENT_REQUIRED'});assert.equal(sent.length,0);
 await b.connectBridge('ws://127.0.0.1:8788',{...input,sessionConsent:BROKER_SCOPE.sessionConsent});assert.equal(b.bridgeStatus().status,'connected');assert.equal(sent[0].session_consent,BROKER_SCOPE.sessionConsent);assert.match(sent[0]._sid,/^s[0-9a-f]{48}$/);
 current={...initial,currency:'EUR',session:{...initial.session,currency:'EUR'}};await assert.rejects(()=>b.bridgeAccount(),{code:'SESSION_IDENTITY_CHANGED'});assert.equal(b.bridgeStatus().account,null);
 const logins=sent.filter(m=>m.type==='login').length;await assert.rejects(()=>b.bridgeAccount(),{code:'SESSION_AUTHENTICATION_REQUIRED'});assert.equal(sent.filter(m=>m.type==='login').length,logins);assert.ok(sent.some(m=>m.type==='disconnect'));
 }finally{b.disconnectBridge();globalThis.fetch=old;}
});
test('WebSocket browser transport revokes UI authority on close without login replay',async()=>{
 const b=await import('../src/bridge.js');const old=globalThis.WebSocket;let socket;const sent=[];
 class Socket{constructor(){socket=this;this.readyState=1;queueMicrotask(()=>this.onopen?.());}send(raw){const m=JSON.parse(raw);sent.push(m);const r=snapshot('demo');const t=Date.now()/1000;Object.assign(r.session,{started_at:t-1,verified_at:t,expires_at:t+899});queueMicrotask(()=>this.onmessage?.({data:JSON.stringify({...r,id:m.id})}));}close(){this.readyState=3;this.onclose?.();}}
 globalThis.WebSocket=Socket;
 try{await b.connectBridge('ws://127.0.0.1:8788',{login:'123456',password:'mock-password',server:'Exness-MT5-Exact',environment:'demo',sessionConsent:BROKER_SCOPE.sessionConsent});assert.equal(b.bridgeStatus().account.environment,'demo');socket.close();assert.equal(b.bridgeStatus().account,null);assert.equal(sent.filter(m=>m.type==='login').length,1);}finally{b.disconnectBridge();globalThis.WebSocket=old;}
});
