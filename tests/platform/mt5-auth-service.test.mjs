import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
let seq=0;
async function harness(run, reply) {
  const original={WebSocket:globalThis.WebSocket,fetch:globalThis.fetch};
  const sent=[], http=[];
  class WS {
    constructor(){this.readyState=1;queueMicrotask(()=>this.onopen?.());}
    send(raw){const m=JSON.parse(raw);sent.push(m);queueMicrotask(()=>{
      const result=reply(m,this);if(result)this.onmessage?.({data:JSON.stringify({id:m.id,...result})});
    });}
    close(){this.readyState=3;queueMicrotask(()=>this.onclose?.());}
  }
  globalThis.WebSocket=WS;
  globalThis.fetch=async (...args)=>{http.push(args);throw new Error('Unexpected HTTP replay');};
  const bridge=await import('../../src/bridge.js?auth-service='+seq++);
  try{await run(bridge,sent,http);}finally{bridge.disconnectBridge();Object.assign(globalThis,original);}
}
const creds={login:'9007199254740993',password:' leading and trailing ! ',server:'Exness-Exact',environment:'real',token:'local-secret'};
const logged={type:'logged',account:'••••0993',server:'Exness-Exact',environment:'real',balance:10,read_only:false};

test('account remains a string and password bytes/server/mode are unchanged',async()=>{
  await harness(async(b,sent)=>{
    const result=await b.connectBridge('ws://127.0.0.1:8788',creds);
    const request=sent.find(m=>m.type==='login');
    assert.equal(request.login,creds.login);assert.equal(request.password,creds.password);
    assert.equal(request.server,creds.server);assert.equal(request.environment,'real');
    assert.equal(result.environment,'real');assert.equal(b.bridgeStatus().status,'connected');
  },m=>m.type==='auth'?{type:'auth_ok'}:logged);
});
test('broker rejection has one credential submission, preserves diagnostics, no HTTP replay',async()=>{
  await harness(async(b,sent,http)=>{
    await assert.rejects(b.connectBridge('ws://127.0.0.1:8788',creds),e=>e.code==='AUTHORIZATION_FAILED'&&e.step==='login'&&e.diagnostics.last_error_code===-6);
    assert.equal(sent.filter(m=>m.type==='login').length,1);assert.equal(http.length,0);
    assert.equal(b.bridgeStatus().account,null);
  },m=>m.type==='auth'?{type:'auth_ok'}:{type:'error',message:'Authorization failed',code:'AUTHORIZATION_FAILED',step:'login',diagnostics:{last_error_code:-6}});
});
test('bridge-token rejection sends no broker password and cannot fall back',async()=>{
  await harness(async(b,sent,http)=>{
    await assert.rejects(b.connectBridge('ws://127.0.0.1:8788',creds));
    assert.equal(sent.length,1);assert.equal(sent[0].type,'auth');assert.equal(http.length,0);
  },()=>({type:'error',message:'bridge token rejected'}));
});
test('network loss after login submission fails closed without resubmission',async()=>{
  await harness(async(b,sent,http)=>{
    await assert.rejects(b.connectBridge('ws://127.0.0.1:8788',creds),e=>e.code==='LOGIN_OUTCOME_UNVERIFIED');
    assert.equal(sent.filter(m=>m.type==='login').length,1);assert.equal(http.length,0);
  },(m,ws)=>{if(m.type==='auth')return {type:'auth_ok'};ws.close();return null;});
});
test('mode mismatch never exposes a demo balance to a real connection',async()=>{
  await harness(async(b)=>{
    await assert.rejects(b.connectBridge('ws://127.0.0.1:8788',creds),/mode/);
    assert.equal(b.bridgeStatus().account,null);
  },m=>m.type==='auth'?{type:'auth_ok'}:{...logged,environment:'demo'});
});
test('private-bridge restriction prevents external credential transmission',async()=>{
  await harness(async(b,sent,http)=>{
    await assert.rejects(b.connectBridge('wss://example.com',creds),/private\/local/);
    assert.equal(sent.length,0);assert.equal(http.length,0);
  },()=>logged);
});
test('invalid numeric input is rejected without opening a credential request',async()=>{
  await harness(async(b,sent)=>{
    for(const login of ['1e6','12,345','-1','1.2','0'])await assert.rejects(b.connectBridge('ws://127.0.0.1:8788',{...creds,login}),/account number/);
    assert.equal(sent.length,0);
  },()=>logged);
});
test('legacy browser password persistence is removed and mode/password controls exist',()=>{
  const main=readFileSync('src/main.js','utf8');
  const section=main.slice(main.indexOf('const MT5_SESSION_KEY'),main.indexOf('function restoreBrokerCredentialFields'));
  assert.doesNotMatch(section,/setItem/);
  assert.match(section,/sessionStorage.removeItem\(MT5_SESSION_KEY\)/);
  const html=readFileSync('index.html','utf8');
  for(const id of ['exnessAccountMode','mt5AccountMode','mt5AuthResult','mt5AuthDiagnostics','mt5AuthDisconnect','mt5LastSuccess'])assert.ok(html.includes('id="'+id+'"'));
});

test('diagnostics cannot transmit credentials to a public or lookalike private hostname',async()=>{
  await harness(async(b,sent,http)=>{
    for(const url of ['wss://example.com','wss://127.evil.example','wss://10.attacker.example']){
      const steps=await b.diagnoseBridge(url,creds.token,creds);
      assert.equal(steps[0].ok,false);
    }
    assert.equal(sent.length,0);assert.equal(http.length,0);
  },()=>logged);
});

test('permission refresh sends diagnostics only on the existing authenticated transport',async()=>{
  await harness(async(b,sent,http)=>{
    await b.connectBridge('ws://127.0.0.1:8788',creds);
    sent.length=0;
    const result=await b.bridgeDiagnostics();
    assert.equal(result.type,'diagnostics');
    assert.equal(sent.length,1);
    assert.equal(sent[0].type,'diagnostics');
    assert.equal(sent[0].password,undefined);
    assert.equal(sent[0].login,undefined);
    assert.equal(http.length,0);
  },m=>m.type==='auth'?{type:'auth_ok'}:m.type==='diagnostics'?{type:'diagnostics',diagnostics:{permissions:{freshness:'CURRENT'}}}:logged);
});

test('health requires a pong, not merely a correlated reply; never sends login credentials',async()=>{
  await harness(async(b,sent)=>{
    const result=await b.healthBridge('ws://127.0.0.1:8788');
    assert.equal(result.ok,false);assert.equal(result.state,'protocol');
    assert.ok(sent.length>0);assert.ok(sent.every(m=>m.type==='ping'));
    assert.ok(sent.every(m=>!('login' in m)&&!('password' in m)&&!('token' in m)));
  },()=>({...logged}));
});
test('health pong is transport evidence only and does not authenticate or attach account data',async()=>{
  await harness(async(b,sent)=>{
    const result=await b.healthBridge('ws://127.0.0.1:8788');assert.equal(result.ok,true);
    assert.notEqual(b.bridgeStatus().status,'connected');assert.equal(b.bridgeStatus().account,null);
    assert.deepEqual(sent.map(m=>m.type),['ping']);
  },()=>({type:'pong'}));
});

test('autofilled visible form, stored identity and wire payload agree; stale binding is not retried',async()=>{
  const {JSDOM}=await import('jsdom');
  const {snapshotMt5Form,saveMt5Identity,readMt5Identity}=await import('../../src/mt5identity.js');
  for(const prefix of ['exness','mt5']){
    const dom=new JSDOM(readFileSync('index.html','utf8'),{url:'http://127.0.0.1:8788/app'});
    const doc=dom.window.document,storage=dom.window.sessionStorage;
    saveMt5Identity('111111','Exness-Stale',storage);
    // Programmatic/autofill update: deliberately no input/change events.
    doc.getElementById(prefix+'Login').value=creds.login;
    doc.getElementById(prefix+'Server').value=creds.server;
    doc.getElementById(prefix+'Pass').value=creds.password;
    const snapshot=snapshotMt5Form(prefix,doc,storage);
    await harness(async(b,sent,http)=>{
      await assert.rejects(b.connectBridge('ws://127.0.0.1:8788',{...creds,...snapshot}),e=>e.code==='IDENTITY_BOUND');
      const requests=sent.filter(m=>m.type==='login');
      assert.equal(requests.length,1);assert.equal(http.length,0);
      assert.equal(requests[0].login,doc.getElementById(prefix+'Login').value);
      assert.equal(requests[0].server,doc.getElementById(prefix+'Server').value);
      assert.deepEqual(readMt5Identity(storage),{login:creds.login,server:creds.server});
      for(const target of ['exness','mt5']){
        assert.equal(doc.getElementById(target+'Login').value,creds.login);
        assert.equal(doc.getElementById(target+'Server').value,creds.server);
      }
      assert.doesNotMatch(storage.getItem('aurum_mt5_account_server'),/password|local-secret|leading/);
    },m=>m.type==='auth'?{type:'auth_ok'}:{type:'error',code:'IDENTITY_BOUND',message:'Already bound',diagnostics:{binding:{bound:true}}});
    dom.window.close();
  }
});

test('blank submitted fields never fall back to stale storage or the hidden form',async()=>{
  const {JSDOM}=await import('jsdom');
  const {snapshotMt5Form,saveMt5Identity}=await import('../../src/mt5identity.js');
  const dom=new JSDOM(readFileSync('index.html','utf8'),{url:'http://127.0.0.1:8788/app'});
  saveMt5Identity('111111','Exness-Stale',dom.window.sessionStorage);
  dom.window.document.getElementById('mt5Login').value='222222';
  const snapshot=snapshotMt5Form('exness',dom.window.document,dom.window.sessionStorage);
  assert.deepEqual(snapshot,{login:'',server:'',password:''});
  await harness(async(b,sent)=>{
    await assert.rejects(b.connectBridge('ws://127.0.0.1:8788',{...creds,...snapshot}));
    assert.equal(sent.length,0);
  },()=>logged);
  dom.window.close();
});

test('reported server and synthetic 1523 suffix serialize losslessly from both submitted forms',async()=>{
  const {JSDOM}=await import('jsdom');
  const {snapshotMt5Form}=await import('../../src/mt5identity.js');
  const login='9007199254741523',server='ExnessKE-MT5Trial10'; // synthetic, not owner account
  for(const prefix of ['exness','mt5']){
    const dom=new JSDOM(readFileSync('index.html','utf8'),{url:'http://127.0.0.1:8788/app'});
    const doc=dom.window.document;
    doc.getElementById(prefix+'Login').value='  '+login+'  ';
    doc.getElementById(prefix+'Server').value='  '+server+'  ';
    doc.getElementById(prefix+'Pass').value=creds.password;
    const snapshot=snapshotMt5Form(prefix,doc,dom.window.sessionStorage);
    await harness(async(b,sent,http)=>{
      const result=await b.connectBridge('ws://127.0.0.1:8788',{...creds,...snapshot,environment:'demo'});
      const request=sent.find(m=>m.type==='login');
      assert.equal(typeof request.login,'string');
      assert.equal(request.login,login);assert.equal(request.server,server);
      assert.equal(BigInt(request.login),9007199254741523n);
      assert.equal(result.readOnly,true);assert.equal(http.length,0);
      assert.equal(sent.filter(m=>m.type==='login').length,1);
    },m=>m.type==='auth'?{type:'auth_ok'}:{...logged,account:'••••1523',server,environment:'demo',read_only:true});
    dom.window.close();
  }
});

test('unsafe numeric account cannot silently round into another requested identity',async()=>{
  await harness(async(b,sent)=>{
    await assert.rejects(b.connectBridge('ws://127.0.0.1:8788',{...creds,login:Number('9007199254741523')}),/account number/);
    assert.equal(sent.length,0);
  },()=>logged);
});

test('explicit HTTP transport also preserves full account string and exact reported server',async()=>{
  await harness(async(b,sent)=>{
    const frames=[];
    globalThis.fetch=async(_url,options)=>{
      const m=JSON.parse(options.body);frames.push(m);
      return {json:async()=>m.type==='auth'?{id:m.id,type:'auth_ok'}:
        {...logged,id:m.id,account:'••••1523',server:'ExnessKE-MT5Trial10',environment:'demo',read_only:true}};
    };
    await b.connectBridge('ws://127.0.0.1:8788',{...creds,login:'9007199254741523',server:'ExnessKE-MT5Trial10',environment:'demo',transport:'http'});
    const request=frames.find(m=>m.type==='login');
    assert.equal(request.login,'9007199254741523');assert.equal(typeof request.login,'string');
    assert.equal(request.server,'ExnessKE-MT5Trial10');
    assert.equal(frames.filter(m=>m.type==='login').length,1);assert.equal(sent.length,0);
  },()=>logged);
});
