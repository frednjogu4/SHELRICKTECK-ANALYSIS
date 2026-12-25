import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {consumeSignalEvents,createSignalSubscription} from '../../src/snipersignalstream.js';
import {mountSniperSignalPanel} from '../../src/snipersignalpanel.js';
const encoder=new TextEncoder();
function sse(chunks){return new Response(new ReadableStream({start(c){for(const text of chunks)c.enqueue(encoder.encode(text));c.close();}}),{headers:{'content-type':'text/event-stream'}});}
const flush=async()=>{for(let i=0;i<100;i++)await Promise.resolve();};
const config={revision:1,enabled:true,symbols:['EUR/USD'],timeframes:['M1'],intervalMs:30000};
const row=(id='one',revision=1)=>({id,revision,side:'BUY',symbol:'EUR/USD',timeframe:'M1',strategy:'SYNTHETIC TEST ONLY',entry:100,stop_loss:99,tp1:102.1,tp2:103,rr:2.1,status:'ACTIVE',candleCloseAt:1800000000000,expiresAt:1800000180000,source:'SYNTHETIC — NOT LIVE',historyCursor:1});
test('SSE parser handles split CRLF, multiline data, comments and split UTF8 without fabricated events',async()=>{
 const received=[];await consumeSignalEvents(sse([': heartbeat\r','\n\r','\nid: 12\r\nevent: signal.created\r\ndata: {"source":\r','\ndata: "SYNTHETIC"}\r\n\r','\n']),e=>received.push(e));
 assert.deepEqual(received,[{type:'signal.created',seq:12,data:{source:'SYNTHETIC'}}]);
});
for(const payload of ['id: secret\nevent: signal.created\ndata: {}\n\n','id: 9999999999999999\ndata: {}\n\n','data: NOT JSON\n\n'])test('malformed SSE fails closed: '+payload.split('\n')[0],async()=>{
 await assert.rejects(consumeSignalEvents(sse([payload]),()=>assert.fail('No event allowed')));
});
test('bounded SSE buffers and non-stream responses fail closed',async()=>{
 await assert.rejects(consumeSignalEvents(sse(['x'.repeat(50)]),()=>{}, {maxBuffer:20}),/TOO_LARGE/);
 await assert.rejects(consumeSignalEvents(new Response('{}'),()=>{}),/UNAVAILABLE/);
});
test('subscription reconnects using applied cursor, skips duplicate delivery and preserves history through EOF',async()=>{
 const requests=[],events=[],timers=new Map();let seq=0,attempt=0;
 const sub=createSignalSubscription({request:async path=>{requests.push(path);if(path.endsWith('/snapshot'))return Response.json({cursor:1,signals:[row()],active:[],config});
  attempt++;return sse([`id: ${attempt===1?2:2}\nevent: signal.updated\ndata: ${JSON.stringify(row('one',2))}\n\n`,...(attempt===1?[]:[`id: 3\nevent: signal.created\ndata: ${JSON.stringify(row('two'))}\n\n`])]);},
 onSnapshot:()=>{},onEvent:e=>events.push(e.seq),onStatus:()=>{},setTimeoutImpl:(fn,ms)=>{timers.set(++seq,{fn,ms});return seq;},clearTimeoutImpl:id=>timers.delete(id)});
 try{sub.start();await flush();assert.deepEqual(events,[2]);const retry=[...timers].find(([,v])=>v.ms===1000);assert.ok(retry);timers.delete(retry[0]);retry[1].fn();await flush();assert.deepEqual(events,[2,3]);assert.ok(requests.includes('/api/sniper/signals/events?after=2'));assert.equal(sub.cursor(),3);}finally{sub.dispose();}
});
test('failed event application cannot advance cursor; later replay is safe',async()=>{
 const timers=[];let fail=true;const applied=[];
 const sub=createSignalSubscription({request:async p=>p.endsWith('/snapshot')?Response.json({cursor:0,signals:[],active:[],config}):sse(['id: 1\nevent: signal.created\ndata: {}\n\n']),onSnapshot:()=>{},onEvent:e=>{if(fail)throw Error('SYNTHETIC render failure');applied.push(e.seq);},onStatus:()=>{},setTimeoutImpl:(fn,ms)=>{timers.push({fn,ms});return timers.length;},clearTimeoutImpl:()=>{}});
 try{sub.start();await flush();assert.equal(sub.cursor(),0);fail=false;timers.find(t=>t.ms===1000).fn();await flush();assert.equal(sub.cursor(),1);assert.deepEqual(applied,[1]);}finally{sub.dispose();}
});
test('frontend renders multiple signals safely, status changes replace one row, heartbeat does not erase unsaved scope edits',async()=>{
 const dom=new JSDOM('<section id="signals"></section>'),root=dom.window.document.querySelector('section');let controller;const calls=[];
 const status={phase:'WAITING',cycle:1,inFlight:0,lastCycleCompletedAt:null,config,catalog:[{symbol:'EUR/USD',supported:true},{symbol:'US30',supported:false}],timeframes:{M1:60,M5:300},jobs:[]};
 const request=async(path,options={})=>{calls.push({path,options});
  if(path.endsWith('/snapshot'))return Response.json({cursor:2,config,signals:[row(),{...row('two'),source:'<img src=x onerror=alert(1)>'}],active:[]});
  if(path.includes('/events'))return new Response(new ReadableStream({start(c){controller=c;},cancel(){}}),{headers:{'content-type':'text/event-stream'}});
  return Response.json({config:{...config,revision:2,enabled:false}});
 };
 const panel=mountSniperSignalPanel({root,request,now:()=>1800000030000});
 const send=(type,data,id)=>controller.enqueue(encoder.encode(`${id?'id: '+id+'\n':''}event: ${type}\ndata: ${JSON.stringify(data)}\n\n`));
 try{await flush();send('scanner',status);await flush();assert.equal(root.querySelectorAll('tbody tr').length,2);assert.equal(root.querySelectorAll('img').length,0);
  const checkbox=root.querySelector('[data-signals="timeframes"] input[value="M5"]');checkbox.checked=true;send('scanner',status);await flush();assert.equal(checkbox.checked,true);
  send('signal.updated',{...row('one',2),status:'INVALIDATED'},3);await flush();assert.equal(root.querySelectorAll('tbody tr').length,2);assert.match(root.textContent,/INVALIDATED/);
  assert.equal(root.querySelector('[data-signals="instruments"] input[value="US30"]').disabled,true);
  root.querySelector('[data-signals="toggle"]').click();await flush();const mutation=calls.find(c=>c.options.method==='POST');assert.equal(mutation.options.body.enabled,false);assert.equal(mutation.options.headers['if-match'],'1');assert.ok(calls.every(c=>!c.path.includes('order')));
 }finally{panel.dispose();dom.window.close();}
});
test('backend unavailable is explicit and cannot display a fake running scanner',async()=>{
 const dom=new JSDOM('<section></section>'),root=dom.window.document.querySelector('section');const panel=mountSniperSignalPanel({root,request:async()=>new Response('{}',{status:503})});
 try{await flush();assert.match(root.textContent,/Durable scanner unavailable/);assert.equal(root.querySelector('[data-signals="toggle"]').disabled,true);assert.equal(root.querySelectorAll('tbody tr').length,0);}finally{panel.dispose();dom.window.close();}
});
test('disposing a local panel during configuration readback never repaints the replacement web UI',async()=>{
 const dom=new JSDOM('<section></section>'),root=dom.window.document.querySelector('section');let resolveSave;
 const panel=mountSniperSignalPanel({root,request:async(path,options={})=>{
  if(options.method==='POST')return new Promise(r=>resolveSave=r);
  if(path.endsWith('/snapshot'))return Response.json({cursor:0,signals:[],active:[],config});
  return new Response(new ReadableStream({start(c){c.enqueue(encoder.encode('event: heartbeat\ndata: {}\n\n'));}}),{headers:{'content-type':'text/event-stream'}});
 }});
 try{await flush();root.querySelector('[data-signals="toggle"]').click();await flush();assert.equal(typeof resolveSave,'function');panel.dispose();root.textContent='WEB · BROWSER-ONLY SCANNING';resolveSave(Response.json({config:{...config,revision:2,enabled:false}}));await flush();assert.equal(root.textContent,'WEB · BROWSER-ONLY SCANNING');}finally{panel.dispose();dom.window.close();}
});

/* ------------------------------------------------ activation repair (acceptance 1–8) */
const NOWP=1800000030000;
const heldStream=()=>{let c;const stream=new ReadableStream({start(x){c=x;},cancel(){}});return {stream,send:(t,d,id)=>c.enqueue(encoder.encode(`${id?'id: '+id+'\n':''}event: ${t}\ndata: ${JSON.stringify(d)}\n\n`))};};
const statusPayload=(over={})=>({phase:'WAITING',reason:null,cycle:3,inFlight:0,lastCycleCompletedAt:NOWP-5000,config:{...config,enabled:true},catalog:[{symbol:'EUR/USD',supported:true}],timeframes:{M1:60},jobs:[],...over});

test('failed activation/deactivation shows the backend error and re-enables the toggle (never a fake RUNNING)',async()=>{
 const dom=new JSDOM('<section></section>'),root=dom.window.document.querySelector('section');const held=heldStream();
 const request=async(path,options={})=>{
  if(options.method==='POST')return Response.json({error:'SIGNAL_CONFIGURATION_CONFLICT',mode:'SIGNALS_ONLY'},{status:409});
  if(path.endsWith('/snapshot'))return Response.json({cursor:0,signals:[],active:[],config});
  if(path.endsWith('/status'))return Response.json(statusPayload());
  return held.stream;
 };
 const panel=mountSniperSignalPanel({root,request,now:()=>NOWP});
 try{await flush();const toggle=root.querySelector('[data-signals="toggle"]');
  assert.equal(toggle.dataset.state,'RUNNING');assert.match(toggle.textContent,/RUNNING — switch OFF/);
  toggle.click();await flush();
  assert.equal(toggle.disabled,false,'toggle re-enabled after failure');
  assert.equal(toggle.dataset.state,'RUNNING','state still reflects the last verified backend status');
  assert.match(root.querySelector('[data-signals="connection"]').textContent,/deactivation failed/);
  assert.match(root.querySelector('[data-signals="connection"]').textContent,/SIGNAL_CONFIGURATION_CONFLICT/);
  assert.match(root.querySelector('[data-signals="connection"]').textContent,/409/);
 }finally{panel.dispose();dom.window.close();}
});

test('repeated clicks during a pending save send exactly one configuration request',async()=>{
 const dom=new JSDOM('<section></section>'),root=dom.window.document.querySelector('section');const held=heldStream();let posts=0,resolveSave;
 const request=async(path,options={})=>{
  if(options.method==='POST'){posts++;return new Promise(r=>resolveSave=r);}
  if(path.endsWith('/snapshot'))return Response.json({cursor:0,signals:[],active:[],config});
  if(path.endsWith('/status'))return Response.json(statusPayload());
  return held.stream;
 };
 const panel=mountSniperSignalPanel({root,request,now:()=>NOWP});
 try{await flush();const toggle=root.querySelector('[data-signals="toggle"]');
  toggle.click();toggle.click();toggle.click();await flush();
  assert.equal(posts,1,'duplicate clicks are ignored while saving');assert.equal(toggle.disabled,true);assert.equal(toggle.dataset.state,'STOPPING');
  resolveSave(Response.json({config:{...config,revision:2,enabled:false}}));await flush();
  assert.equal(posts,1);assert.equal(toggle.disabled,false);assert.equal(toggle.dataset.state,'OFF');
 }finally{panel.dispose();dom.window.close();}
});

test('REST status fallback drives the toggle when the SSE stream is unavailable',async()=>{
 const dom=new JSDOM('<section></section>'),root=dom.window.document.querySelector('section');
 const panel=mountSniperSignalPanel({root,now:()=>NOWP,request:async(path)=>{
  if(path.endsWith('/status'))return Response.json(statusPayload());
  return new Response('{}',{status:503});
 }});
 try{await flush();const toggle=root.querySelector('[data-signals="toggle"]');
  assert.equal(toggle.disabled,false,'toggle usable from verified REST status');assert.equal(toggle.dataset.state,'RUNNING');assert.match(toggle.textContent,/RUNNING/);
 }finally{panel.dispose();dom.window.close();}
});

test('a stale worker is reported as ERROR, never RUNNING',async()=>{
 const dom=new JSDOM('<section></section>'),root=dom.window.document.querySelector('section');
 const stale={...statusPayload(),lastCycleCompletedAt:NOWP-20*60000};
 const panel=mountSniperSignalPanel({root,now:()=>NOWP,request:async(path)=>{
  if(path.endsWith('/status'))return Response.json(stale);
  return new Response('{}',{status:503});
 }});
 try{await flush();const toggle=root.querySelector('[data-signals="toggle"]');
  assert.equal(toggle.dataset.state,'ERROR');assert.match(toggle.textContent,/ERROR/);assert.match(root.textContent,/Scanner state: ERROR/);
 }finally{panel.dispose();dom.window.close();}
});

test('switching ON shows STARTING, then confirms RUNNING from the backend worker phase',async()=>{
 const dom=new JSDOM('<section></section>'),root=dom.window.document.querySelector('section');const held=heldStream();let backendEnabled=false;const timers=[];
 const cfg=()=>({revision:backendEnabled?2:1,enabled:backendEnabled,symbols:['EUR/USD'],timeframes:['M1'],intervalMs:30000});
 const request=async(path,options={})=>{
  if(options.method==='POST'){backendEnabled=true;return Response.json({config:cfg()});}
  if(path.endsWith('/snapshot'))return Response.json({cursor:0,signals:[],active:[],config:cfg()});
  if(path.endsWith('/status'))return Response.json({phase:backendEnabled?'WAITING':'OFF',reason:null,cycle:backendEnabled?1:0,inFlight:0,lastCycleCompletedAt:backendEnabled?NOWP-1000:null,config:cfg(),catalog:[{symbol:'EUR/USD',supported:true}],timeframes:{M1:60},jobs:[]});
  return held.stream;
 };
 const panel=mountSniperSignalPanel({root,request,now:()=>NOWP,setTimeoutImpl:(fn,ms)=>{timers.push({fn,ms});return timers.length;},clearTimeoutImpl:()=>{}});
 try{await flush();const toggle=root.querySelector('[data-signals="toggle"]');
  assert.equal(toggle.dataset.state,'OFF');
  toggle.click();await flush();
  assert.equal(toggle.dataset.state,'STARTING','activation in progress, RUNNING not claimed before the worker cycles');
  const confirm=timers.find(t=>t.ms===800);assert.ok(confirm,'confirmation poll scheduled');confirm.fn();await flush();
  assert.equal(toggle.dataset.state,'RUNNING','backend phase confirms the worker is cycling');
  assert.match(toggle.textContent,/RUNNING — switch OFF/);
 }finally{panel.dispose();dom.window.close();}
});
