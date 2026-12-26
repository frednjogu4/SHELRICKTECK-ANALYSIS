import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {BROKER_SCOPE} from '../../server/lib/brokerscope.js';
/* Shape of a verified read-only Exness login reply (bridge/accountsession.py). */
function verifiedLogged(environment='real',account='••••0993',server='Exness-Exact') {
  const t=Date.now()/1000;
  return {type:'logged',broker:'EXNESS',authentication:'verified',identity_verified:true,terminal_connected:true,environment,
    trade_mode:environment==='demo'?0:2,demo:environment==='demo',currency:'USD',server,account,journal_account_key:'mock-journal-binding',balance:10,read_only:false,
    session:{contract:BROKER_SCOPE.sessionContract,consent:'CONSENTED_READ_ONLY',ref:'mock-session-ref',environment,currency:'USD',started_at:t-1,verified_at:t,expires_at:t+899}};
}
let seq=0;
async function harness(run, reply, httpReply) {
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
  globalThis.fetch=async (...args)=>{http.push(args);if(httpReply)return httpReply(...args);throw new Error('Unexpected HTTP replay');};
  const bridge=await import('../../src/bridge.js?auth-service='+seq++);
  try{await run(bridge,sent,http);}finally{bridge.disconnectBridge();Object.assign(globalThis,original);}
}
const creds={login:'9007199254740993',password:' leading and trailing ! ',server:'Exness-Exact',environment:'real',token:'local-secret',sessionConsent:BROKER_SCOPE.sessionConsent};

test('account remains a string and password bytes/server/mode are unchanged',async()=>{
  await harness(async(b,sent)=>{
    const result=await b.connectBridge('ws://127.0.0.1:8788',creds);
    const request=sent.find(m=>m.type==='login');
    assert.equal(request.login,creds.login);assert.equal(request.password,creds.password);
    assert.equal(request.server,creds.server);assert.equal(request.environment,'real');
    assert.equal(result.environment,'real');assert.equal(b.bridgeStatus().status,'connected');
  },m=>m.type==='auth'?{type:'auth_ok'}:verifiedLogged());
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
  },m=>m.type==='auth'?{type:'auth_ok'}:{...verifiedLogged(),environment:'demo'});
});
test('private-bridge restriction prevents external credential transmission',async()=>{
  await harness(async(b,sent,http)=>{
    await assert.rejects(b.connectBridge('wss://example.com',creds),/private\/local/);
    assert.equal(sent.length,0);assert.equal(http.length,0);
  },()=>verifiedLogged());
});
test('invalid numeric input is rejected without opening a credential request',async()=>{
  await harness(async(b,sent)=>{
    for(const login of ['1e6','12,345','-1','1.2','0'])await assert.rejects(b.connectBridge('ws://127.0.0.1:8788',{...creds,login}),/account number/);
    assert.equal(sent.length,0);
  },()=>verifiedLogged());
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
  },()=>verifiedLogged());
});

test('permission refresh sends diagnostics only on the existing authenticated transport',async()=>{
  await harness(async(b,sent,http)=>{
    await b.connectBridge('ws://127.0.0.1:8788',creds);
    sent.length=0;
    const result=await b.bridgeDiagnostics();
    assert.equal(result.type,'diagnostics');
    assert.equal(sent.length,1);
    assert.equal(sent[0].type,'diagnostics');
    assert.equal(sent[0].token,creds.token,'same in-memory token required by diagnostic backend');
    assert.equal(sent[0].password,undefined);
    assert.equal(sent[0].login,undefined);
    assert.equal(http.length,0);
  },m=>m.type==='auth'?{type:'auth_ok'}:m.type==='diagnostics'?{type:'diagnostics',diagnostics:{permissions:{freshness:'CURRENT'}}}:verifiedLogged());
});

test('successful permission diagnostics redact nested account data and omit secrets on WebSocket and HTTP',async()=>{
  const secret='synthetic-diagnostic-password', reference='diag-'+'a'.repeat(24);
  const fixture={type:'diagnostics',diagnostics:{permissions:{freshness:'CURRENT',account:1234567890,server:'Exness-Exact',nested:{password:secret,token:'synthetic-diagnostic-token',stack:'private stack'}},binding:{account_masked:'1234567890'},status:creds.token},diagnostic:{code:'AUTHORIZATION_FAILED',diagnostic_id:reference,description:creds.token,evidence:{login:'1234567890',password:secret}},diagnostic_id:reference,password:secret,token:'synthetic-diagnostic-token'};
  const check=result=>{
    assert.equal(result.type,'diagnostics');assert.equal(result.diagnostics.permissions.freshness,'CURRENT');assert.equal(result.diagnostics.permissions.account,'••••7890');assert.equal(result.diagnostics.permissions.server,'Exness-Exact');assert.equal(result.diagnostics.binding.account_masked,'••••7890');assert.equal(result.diagnostics.status,'[REDACTED]');assert.equal(result.diagnostics.permissions.nested.password,undefined);assert.equal(result.diagnostics.permissions.nested.token,undefined);assert.equal(result.diagnostics.permissions.nested.stack,undefined);assert.equal(result.diagnostic.diagnostic_id,reference);assert.equal(result.diagnostic.evidence.login,'••••7890');assert.equal(result.diagnostic.evidence.password,'[REDACTED]');assert.equal(result.password,undefined);assert.equal(result.token,undefined);assert.doesNotMatch(JSON.stringify(result),/1234567890|synthetic-diagnostic|private stack/);
  };
  await harness(async(b)=>{await b.connectBridge('ws://127.0.0.1:8788',{...creds,password:secret});check(await b.bridgeDiagnostics());},m=>m.type==='auth'?{type:'auth_ok'}:m.type==='diagnostics'?fixture:verifiedLogged());
  await harness(async(b,sent,http)=>{
    await b.connectBridge('ws://127.0.0.1:8788',{...creds,transport:'http',password:secret});
    check(await b.bridgeDiagnostics());assert.equal(sent.length,0);assert.deepEqual(http.slice(0,3).map(x=>JSON.parse(x[1].body).type),['auth','login','diagnostics']);assert.ok(http.every(x=>x[1].headers['content-type']==='application/json'));
  },()=>null,(_url,options)=>{const m=JSON.parse(options.body);return Promise.resolve({json:async()=>({id:m.id,...(m.type==='auth'?{type:'auth_ok'}:m.type==='diagnostics'?fixture:verifiedLogged())})});});
});

test('health requires a pong, not merely a correlated reply; never sends login credentials',async()=>{
  await harness(async(b,sent)=>{
    const result=await b.healthBridge('ws://127.0.0.1:8788');
    assert.equal(result.ok,false);assert.equal(result.state,'protocol');
    assert.ok(sent.length>0);assert.ok(sent.every(m=>m.type==='ping'));
    assert.ok(sent.every(m=>!('login' in m)&&!('password' in m)&&!('token' in m)));
  },()=>(verifiedLogged()));
});
test('health pong is transport evidence only and does not authenticate or attach account data',async()=>{
  await harness(async(b,sent)=>{
    const result=await b.healthBridge('ws://127.0.0.1:8788');assert.equal(result.ok,true);
    assert.notEqual(b.bridgeStatus().status,'connected');assert.equal(b.bridgeStatus().account,null);
    assert.deepEqual(sent.map(m=>m.type),['ping']);
  },()=>({type:'pong'}));
});


test('a legacy backend read_only=false cannot override the analysis-only application state',async()=>{
  await harness(async(b)=>{
    const result=await b.connectBridge('ws://127.0.0.1:8788',creds);
    assert.equal(result.readOnly,true);
    assert.equal(result.environment,'real');
  },m=>m.type==='auth'?{type:'auth_ok'}:verifiedLogged());
});
