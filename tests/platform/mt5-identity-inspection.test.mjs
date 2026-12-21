import test from 'node:test';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {BROKER_SCOPE} from '../../server/lib/brokerscope.js';
/* Shape of a verified read-only Exness login reply (bridge/accountsession.py). */
function verifiedLogged(environment='real',account='••••0993',server='Exness-Exact') {
  const t=Date.now()/1000;
  return {type:'logged',broker:'EXNESS',authentication:'verified',identity_verified:true,terminal_connected:true,environment,
    trade_mode:environment==='demo'?0:2,demo:environment==='demo',currency:'USD',server,account,journal_account_key:'mock-journal-binding',balance:10,read_only:false,
    session:{contract:BROKER_SCOPE.sessionContract,consent:'CONSENTED_READ_ONLY',ref:'mock-session-ref',environment,currency:'USD',started_at:t-1,verified_at:t,expires_at:t+899}};
}
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { mountMt5IdentityInspector } from '../../src/mt5identityinspector.js';

let sequence=0;
const diagnostic={type:'diagnostics',diagnostics:{binding:{bound:true,account_masked:'••••6789',server:'Exness-Mock'},password:'NEVER_RETURN_ME'}};
async function harness(run,reply){
  const previous={WebSocket:globalThis.WebSocket,fetch:globalThis.fetch};
  const sent=[],sockets=[],http=[];
  class WS{
    constructor(url){this.url=url;this.readyState=1;this.closed=false;sockets.push(this);queueMicrotask(()=>this.onopen?.());}
    send(raw){const m=JSON.parse(raw);sent.push(m);queueMicrotask(()=>{const result=reply(m,this);if(result)this.onmessage?.({data:typeof result==='string'?result:JSON.stringify({id:m.id,...result})});});}
    close(){this.closed=true;this.readyState=3;queueMicrotask(()=>this.onclose?.());}
  }
  globalThis.WebSocket=WS;globalThis.fetch=async(...args)=>{http.push(args);throw new Error('No HTTP fallback permitted');};
  const bridge=await import('../../src/bridge.js?identity-inspector='+sequence++);
  try{await run(bridge,sent,sockets,http);}finally{bridge.disconnectBridge();Object.assign(globalThis,previous);}
}
test('pre-login inspection sends token auth and diagnostics only, masks/project fields, and never connects an account',async()=>{
  await harness(async(b,sent,sockets,http)=>{
    const result=await b.inspectBridgeIdentity('ws://127.0.0.1:8788','mock-local-token');
    assert.deepEqual(sent.map(m=>m.type),['auth','diagnostics']);
    for(const m of sent){assert.deepEqual(Object.keys(m).sort(),['id','token','type']);assert.equal(m.token,'mock-local-token');}
    assert.equal(result.diagnostics.binding.account_masked,'••••6789');assert.equal(result.diagnostics.binding.server,'Exness-Mock');
    assert.doesNotMatch(JSON.stringify(result),/NEVER_RETURN_ME|mock-local-token/);
    assert.notEqual(b.bridgeStatus().status,'connected');assert.equal(b.bridgeStatus().account,null);
    assert.equal(sockets[0].closed,true);assert.equal(http.length,0);
  },m=>m.type==='auth'?{type:'auth_ok'}:diagnostic);
});
test('inspection leaves an existing authenticated account/socket intact',async()=>{
  await harness(async(b,sent,sockets)=>{
    await b.connectBridge('ws://127.0.0.1:8788',{login:'123456789',password:'MOCK_PASSWORD',server:'Exness-Mock',environment:'real',token:'mock-local-token',sessionConsent:BROKER_SCOPE.sessionConsent});
    const before=b.bridgeStatus();sent.length=0;
    await b.inspectBridgeIdentity('ws://127.0.0.1:8788','mock-local-token');
    assert.deepEqual(b.bridgeStatus(),before);assert.equal(sockets[0].closed,false);assert.equal(sockets[1].closed,true);
    assert.deepEqual(sent.map(m=>m.type),['auth','diagnostics']);
  },m=>m.type==='auth'?{type:'auth_ok'}:m.type==='login'?verifiedLogged('real','••••6789','Exness-Mock'):diagnostic);
});
test('missing token and public/lookalike/credentialed bridge URLs never open a socket',async()=>{
  await harness(async(b,sent,sockets,http)=>{
    for(const url of ['wss://example.com','wss://127.evil.example','ws://user:pass@127.0.0.1:8788','ws://127.0.0.1:8788/?token=x'])
      await assert.rejects(b.inspectBridgeIdentity(url,'mock-token'),e=>e.code==='BRIDGE_DESTINATION_REJECTED');
    await assert.rejects(b.inspectBridgeIdentity('ws://127.0.0.1:8788',' '),e=>e.code==='BRIDGE_TOKEN_REQUIRED');
    await assert.rejects(b.inspectBridgeIdentity('ws://127.0.0.1:8788','mock-token',{timeoutMs:5001}),e=>e.code==='BRIDGE_PROTOCOL_ERROR');
    assert.equal(sockets.length,0);assert.equal(sent.length,0);assert.equal(http.length,0);
  },()=>diagnostic);
});
test('token rejection, transport loss and timeout never send login or retry/fallback',async()=>{
  for(const kind of ['rejected','closed','timeout'])await harness(async(b,sent,sockets,http)=>{
    await assert.rejects(b.inspectBridgeIdentity('ws://127.0.0.1:8788','mock-token',{timeoutMs:15}),e=>
      e.code===({rejected:'BRIDGE_TOKEN_REJECTED',closed:'BRIDGE_TRANSPORT_UNAVAILABLE',timeout:'BRIDGE_DIAGNOSTIC_TIMEOUT'})[kind]);
    assert.deepEqual(sent.map(m=>m.type),['auth']);assert.equal(http.length,0);assert.equal(sockets.length,1);assert.equal(sockets[0].closed,true);
  },(m,ws)=>kind==='rejected'?{type:'error',message:'NEVER_ECHO_TOKEN'}:kind==='closed'?(ws.close(),null):null);
});
test('unexpected/logged/malformed replies cannot become account authentication; unmasked IDs and arbitrary diagnostics are stripped',async()=>{
  for(const mode of ['logged','json','wrong-id'])await harness(async(b)=>{
    await assert.rejects(b.inspectBridgeIdentity('ws://127.0.0.1:8788','mock-token',{timeoutMs:15}));
    assert.equal(b.bridgeStatus().account,null);
  },()=>mode==='logged'?{type:'logged',account:'999999999'}:mode==='json'?'not JSON':{id:'wrong',type:'auth_ok'});
  await harness(async b=>{
    const result=await b.inspectBridgeIdentity('ws://127.0.0.1:8788','mock-token');
    assert.equal(result.diagnostics.binding.account_masked,null);assert.doesNotMatch(JSON.stringify(result),/999999999|SECRET/);
  },m=>m.type==='auth'?{type:'auth_ok'}:{type:'diagnostics',diagnostics:{binding:{bound:true,account_masked:'999999999',server:'Exness-Mock',password:'SECRET'},password:'SECRET'}});
});

function ui(options={}){
  const dom=new JSDOM('<section id="root"><button type="button" data-identity="inspect"></button><pre data-identity="result"></pre></section><input id="token" type="password"><input id="exnessPass" type="password">');
  const doc=dom.window.document,calls=[],root=doc.getElementById('root'),field=doc.getElementById('token');field.value='mock-token';
  Object.defineProperty(doc.getElementById('exnessPass'),'value',{get(){throw new Error('Must never read broker password');}});
  const controller=mountMt5IdentityInspector({root,getUrl:()=> 'ws://127.0.0.1:8788',getToken:()=>field.value,
    isHosted:async()=>false,inspect:async(...args)=>{calls.push(args);return diagnostic;},fields:[field],timeoutMs:30,...options});
  return{dom,doc,controller,root,field,calls,text:()=>root.querySelector('[data-identity="result"]').textContent,
    button:root.querySelector('button'),close(){controller.dispose();dom.window.close();}};
}
test('sign-in inspector renders masked recovery steps safely without reading a broker password or submitting a login',async()=>{
  const f=ui({inspect:async()=>({type:'diagnostics',diagnostics:{binding:{bound:true,account_masked:'••••6789',server:'<img src=x onerror=alert(1)>'}}})});
  try{
    await f.controller.run();assert.match(f.text(),/••••6789/);assert.match(f.text(),/NOT account authentication/);
    assert.match(f.text(),/Browser disconnect alone does not clear/);assert.match(f.text(),/select REAL explicitly/);
    assert.equal(f.root.querySelector('img'),null);assert.equal(f.button.disabled,false);
  }finally{f.close();}
});
test('hosted page or missing token sends no diagnostic request',async()=>{
  const hosted=ui({isHosted:async()=>true,getToken:()=>{throw new Error('Hosted must not read token');}});
  try{await hosted.controller.run();assert.equal(hosted.calls.length,0);assert.match(hosted.text(),/No token or local probe/);}finally{hosted.close();}
  const missing=ui();try{missing.field.value='';await missing.controller.run();assert.equal(missing.calls.length,0);assert.match(missing.text(),/Automatic local configuration did not provide a bridge token/);assert.match(missing.text(),/Optional manual fallback/);}finally{missing.close();}
});
test('automatic local token bootstrap is awaited before any diagnostic request',async()=>{
  let release;const bootstrap=new Promise(resolve=>{release=resolve;});
  const f=ui({getToken:()=>bootstrap,timeoutMs:1000});
  try{
    const pending=f.controller.run();await new Promise(resolve=>setImmediate(resolve));
    assert.equal(f.calls.length,0);assert.equal(f.button.disabled,true);
    release('mock-automatic-token');await pending;
    assert.deepEqual(f.calls,[['ws://127.0.0.1:8788','mock-automatic-token']]);
    assert.match(f.text(),/••••6789/);assert.doesNotMatch(f.text(),/mock-automatic-token/);
    assert.equal(f.button.disabled,false);
  }finally{f.close();}
});
test('changed details cancel a pending automatic bootstrap without a late diagnostic',async()=>{
  let release;const bootstrap=new Promise(resolve=>{release=resolve;});
  const f=ui({getToken:()=>bootstrap,timeoutMs:1000});
  try{
    const pending=f.controller.run();await new Promise(resolve=>setImmediate(resolve));
    f.field.value='manual-fallback';f.field.dispatchEvent(new f.dom.window.Event('input'));
    release('late-automatic-token');await pending;await new Promise(resolve=>setImmediate(resolve));
    assert.equal(f.calls.length,0);assert.match(f.text(),/Details changed/);
    assert.doesNotMatch(f.text(),/6789|late-automatic-token/);assert.equal(f.button.disabled,false);
  }finally{f.close();}
});
test('failed or hanging inspection/host discovery/token bootstrap releases the button and never echoes exception secrets',async()=>{
  for(const options of [{inspect:async()=>{throw new Error('SECRET');}},{inspect:()=>new Promise(()=>{})},{isHosted:()=>new Promise(()=>{})},{getToken:()=>new Promise(()=>{})}]){
    const f=ui({...options,timeoutMs:10});try{await f.controller.run();assert.equal(f.button.disabled,false);assert.match(f.text(),/Identity could not be inspected/);assert.doesNotMatch(f.text(),/SECRET/);}finally{f.close();}
  }
});
test('token changes invalidate pending/late results and do not automatically replay a diagnostic',async()=>{
  let resolve;const f=ui({inspect:()=>new Promise(r=>resolve=r)});
  try{
    const pending=f.controller.run();await new Promise(r=>setImmediate(r));
    f.field.value='changed-token';f.field.dispatchEvent(new f.dom.window.Event('input'));await pending;
    resolve(diagnostic);await new Promise(r=>setImmediate(r));
    assert.match(f.text(),/Details changed/);assert.doesNotMatch(f.text(),/6789/);assert.equal(f.button.disabled,false);
  }finally{f.close();}
});
test('missing legacy binding diagnostics remain UNKNOWN, never a successful/unbound account claim',async()=>{
  const f=ui({inspect:async()=>({type:'diagnostics',diagnostics:{}})});
  try{await f.controller.run();assert.match(f.text(),/No verified bound identity/);assert.match(f.text(),/UNKNOWN/);assert.doesNotMatch(f.text(),/account authenticated|not bound to a verified account/);}finally{f.close();}
});


test('public-hosted browser origins cannot use the inspector even if a local destination is supplied',async()=>{
  const old=globalThis.location;
  globalThis.location={origin:'https://public-viewer.example',href:'https://public-viewer.example/app'};
  try{
    await harness(async(b,sent,sockets)=>{
      await assert.rejects(b.inspectBridgeIdentity('ws://127.0.0.1:8788','mock-token'),e=>e.code==='BRIDGE_DESTINATION_REJECTED');
      assert.equal(sent.length,0);assert.equal(sockets.length,0);
    },()=>diagnostic);
  }finally{if(old===undefined)delete globalThis.location;else globalThis.location=old;}
});

test('the actual sign-in page mounts its no-login inspector without submitting or reading the MT5 password',async()=>{
  const html=readFileSync(new URL('../../index.html',import.meta.url),'utf8');
  const main=readFileSync(new URL('../../src/main.js',import.meta.url),'utf8');
  const dom=new JSDOM(html),doc=dom.window.document,form=doc.getElementById('exnessForm'),root=doc.getElementById('mt5IdentityInspector');
  assert.ok(form&&root&&form.contains(root),'inspector must be inside the real MT5 sign-in form');
  assert.equal(doc.querySelectorAll('#mt5IdentityInspector').length,1);
  const button=root.querySelector('[data-identity="inspect"]'),token=doc.getElementById('mt5AuthBridgeToken'),result=root.querySelector('[data-identity="result"]');
  assert.equal(button?.type,'button','inspection must never submit the login form');
  assert.equal(token?.type,'password');assert.equal(result?.getAttribute('aria-live'),'polite');
  assert.match(main,/import \{\s*mountMt5IdentityInspector\s*\} from '\.\/mt5identityinspector\.js';/);
  const mountAt=main.indexOf('mountMt5IdentityInspector({');
  assert.ok(mountAt>main.indexOf("$('#exnessForm').onsubmit"),'main must retain the independent login wiring');
  assert.ok(mountAt<main.lastIndexOf('window.__aurumAppStarted=true;'),'main must mount the actual inspector before startup completes');
  assert.match(main,/inspect:bridge\.inspectBridgeIdentity/);
  const mountConfig=main.slice(mountAt);
  assert.match(mountConfig,/getToken:async\(\)=>\{/);
  assert.match(mountConfig,/await localBridgeHydration;\s*return enteredMt5BridgeToken\(\);/);
  assert.match(html,/filled automatically on this PC — nothing to type; never your MT5 password/);
  assert.match(html,/inspection waits for the same-origin local configuration/);

  token.value='mock-token';
  const password=doc.getElementById('exnessPass');
  Object.defineProperty(password,'value',{get(){throw new Error('Inspector read the MT5 password');}});
  let submissions=0;form.addEventListener('submit',event=>{submissions++;event.preventDefault();});
  const calls=[];
  const controller=mountMt5IdentityInspector({root,inspect:async(...args)=>{calls.push(args);return diagnostic;},
    getUrl:()=> 'ws://127.0.0.1:8788',getToken:()=>token.value,isHosted:async()=>false,fields:[token],timeoutMs:30});
  try{
    button.click();await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(calls,[['ws://127.0.0.1:8788','mock-token']]);
    assert.equal(submissions,0);assert.equal(button.disabled,false);
    assert.match(result.textContent,/••••6789/);assert.match(result.textContent,/NOT account authentication/);
    assert.doesNotMatch(result.textContent,/NEVER_RETURN_ME|mock-token/);
  }finally{controller.dispose();dom.window.close();}
});

test('sign-in token cleanup clears the field and emits input to invalidate pending inspection',()=>{
  const main=readFileSync(new URL('../../src/main.js',import.meta.url),'utf8');
  const start=main.indexOf('function clearMt5AuthBridgeToken(){'),end=main.indexOf('function localApiProxyToken()',start);
  assert.ok(start>=0&&end>start);
  const dom=new JSDOM('<input id="mt5AuthBridgeToken" type="password">'),field=dom.window.document.getElementById('mt5AuthBridgeToken');
  field.value='mock-token';let inputs=0;field.addEventListener('input',()=>{inputs++;});
  const context=vm.createContext({document:dom.window.document,Event:dom.window.Event});
  try{
    vm.runInContext(main.slice(start,end),context);context.clearMt5AuthBridgeToken();
    assert.equal(field.value,'');assert.equal(inputs,1);
    assert.ok(main.split('clearMt5AuthBridgeToken();').length-1>=6,'all existing MT5 clear/disconnect paths use the cleanup helper');
  }finally{dom.window.close();}
});
