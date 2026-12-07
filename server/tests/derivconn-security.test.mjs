import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createDerivConn} from '../lib/derivconn.js';

// Entirely synthetic; no network, account, broker credentials or orders.
class Wire extends EventEmitter {
 static OPEN=1;
 static instances=[];
 constructor(url){super();this.url=url;this.readyState=0;this.sent=[];Wire.instances.push(this);}
 open(){this.readyState=1;this.emit('open');}
 send(raw){this.sent.push(JSON.parse(raw));}
 close(){this.readyState=3;this.emit('close');}
 reply(msg){this.emit('message',JSON.stringify(msg));}
}
const env={DERIV_APP_ID:'77',DERIV_API_TOKEN:'SYNTHETIC-SECRET',ENVIRONMENT:'demo'};
function setup(t,extra={}){
 const keepAlive=setInterval(()=>{},10000);t.after(()=>clearInterval(keepAlive));
 const c=createDerivConn({...env,...extra},{WebSocketImpl:Wire,backoffBaseMs:60000,pingIntervalMs:60000,requestTimeoutMs:1000});
 t.after(()=>c.stop());c.start();const w=Wire.instances.at(-1);w.open();return {c,w,id:w.sent[0].req_id};
}
function accept(w,id,extra={}){w.reply({req_id:id,msg_type:'authorize',authorize:{loginid:'SYNTHETIC-ACCOUNT',currency:'USD',is_virtual:1,...extra}});}
const tick=()=>new Promise(r=>setImmediate(r));

test('rejected authorization never publishes authorized, even transiently',async t=>{
 const {c,w,id}=setup(t),states=[];c.on('status',s=>states.push(s));
 w.reply({req_id:id,msg_type:'authorize',error:{code:'InvalidToken',message:'SYNTHETIC-SECRET'}});
 assert.equal(c.health().authorized,false);
 await tick();assert.ok(states.every(s=>!s.authorized));assert.notEqual(c.health().state,'authorized');
});
for(const [name,reply] of [
 ['missing payload',{msg_type:'authorize'}],
 ['wrong response kind',{msg_type:'balance',balance:{balance:10}}],
 ['empty identity',{msg_type:'authorize',authorize:{}}],
 ['wrong mode',{msg_type:'authorize',authorize:{loginid:'SYNTHETIC',currency:'USD',is_virtual:0}}]
])test(`authorization fails closed: ${name}`,async t=>{
 const {c,w,id}=setup(t);w.reply({...reply,req_id:id});assert.equal(c.health().authorized,false);await tick();
 assert.notEqual(c.health().state,'authorized');
});
test('wrong pending kind cannot elevate an unsolicited authorize reply',async t=>{
 const {c,w,id}=setup(t);accept(w,id);await tick();
 const p=c.request({balance:1});const rid=w.sent.at(-1).req_id;
 w.reply({req_id:rid,msg_type:'authorize',authorize:{loginid:'SYNTHETIC',currency:'USD',is_virtual:0}});
 await assert.rejects(p);assert.equal(c.health().environment,'demo');
});
test('account reads and raw authorization are blocked until internal authorization succeeds',async t=>{
 const {c,w,id}=setup(t);
 await assert.rejects(c.request({balance:1}));
 assert.equal(c._send({portfolio:1}),false);assert.equal(c._send({authorize:'INJECTED'}),false);
 assert.equal(c._send({ping:1,balance:1}),false);
 assert.equal(w.sent.length,1);accept(w,id);await tick();
 const p=c.request({balance:1});const rid=w.sent.at(-1).req_id;w.reply({req_id:rid,msg_type:'balance',balance:{balance:0}});await p;
});
test('subscription replay waits for authenticated reconnect',async t=>{
 const {c,w,id}=setup(t);c._internal.subscriptions.add({balance:1,subscribe:1});
 assert.equal(w.sent.length,1);accept(w,id);await tick();
 assert.ok(w.sent.some(m=>m.balance===1));
});
test('disconnect rejects outstanding requests immediately; stale frame cannot reauthorize',async t=>{
 const {c,w,id}=setup(t);accept(w,id);await tick();const p=c.request({balance:1});
 const rejected=assert.rejects(p);w.close();await rejected;
 assert.equal(c.health().authorized,false);accept(w,id);assert.equal(c.health().authorized,false);
});
test('stop while authorization is pending remains stopped after promise rejection',async t=>{
 const {c}=setup(t);c.stop();await tick();assert.equal(c.health().state,'stopped');
});
test('synthetic account auth response and secret echo are never relayed',async t=>{
 const {c,w,id}=setup(t);const frames=[];c.on('message',m=>frames.push(m));
 w.reply({req_id:id,msg_type:'authorize',authorize:{loginid:'SYNTHETIC-ACCOUNT',currency:'USD',is_virtual:1},echo_req:{authorize:env.DERIV_API_TOKEN}});
 await tick();assert.equal(frames.length,0);assert.ok(!JSON.stringify(c.health()).includes('SYNTHETIC-SECRET'));
});
test('transport never sends mutations even with DEMO and legacy trading flag',async t=>{
 const {c,w,id}=setup(t,{DERIV_TRADING_ENABLED:'true'});accept(w,id);await tick();
 for(const payload of [{buy:'SYNTHETIC',price:1},{sell:1},{transfer_between_accounts:1},{ticks:'X',buy:'SYNTHETIC'},{contract_update:1}]){
  assert.equal(c._send(payload),false);await assert.rejects(c.request(payload));
 }
 assert.equal(c.health().tradingEnabled,false);
});
test('public fallback never receives the server token on classic socket failure',async t=>{
 const {c,w}=setup(t);w.emit('error',new Error('ECONNRESET SYNTHETIC-SECRET'));
 assert.equal(c.health().endpointIsFallback,false);assert.ok(!JSON.stringify(c.health()).includes('SYNTHETIC-SECRET'));
});
test('custom endpoint credentials and socket errors do not leak through health or logs',async t=>{
 const lines=[],originalLog=console.log,originalError=console.error;
 console.log=(...a)=>lines.push(a.join(' '));console.error=(...a)=>lines.push(a.join(' '));
 try{
  const before=Wire.instances.length;
  const c=createDerivConn({...env,DERIV_WS_URL:'wss://SYNTHETIC-USER:SYNTHETIC-PASSWORD@example.invalid/private?token=SYNTHETIC-SECRET'},{WebSocketImpl:Wire});
  t.after(()=>c.stop());c.start();await tick();
  assert.equal(Wire.instances.length,before,'untrusted endpoint is not even dialed');
  assert.equal(c.health().state,'invalid_configuration');
  const text=JSON.stringify({health:c.health(),lines});
  for(const secret of ['SYNTHETIC-USER','SYNTHETIC-PASSWORD','SYNTHETIC-SECRET','SYNTHETIC-ACCOUNT'])assert.ok(!text.includes(secret),secret);
 }finally{console.log=originalLog;console.error=originalError;}
});

test('provider error details and codes do not escape through message subscribers',async t=>{
 const {c,w,id}=setup(t);accept(w,id);await tick();
 const frames=[];c.on('message',m=>frames.push(m));
 w.reply({msg_type:'balance',error:{code:'SYNTHETIC-SECRET',message:'SYNTHETIC-SECRET'},echo_req:{balance:1,passthrough:'SYNTHETIC-SECRET'}});
 assert.equal(frames.length,1);assert.ok(!JSON.stringify(frames).includes('SYNTHETIC-SECRET'));
});
