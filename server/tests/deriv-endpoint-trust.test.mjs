import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createDerivConn,trustedDerivAccountEndpoint,DEFAULT_SPEC_WS} from '../lib/derivconn.js';
class Wire extends EventEmitter{static OPEN=1;static instances=[];constructor(url){super();this.readyState=0;this.url=url;this.sent=[];Wire.instances.push(this);}send(s){this.sent.push(JSON.parse(s));}close(){this.readyState=3;this.emit('close');}open(){this.readyState=1;this.emit('open');}}
for(const url of ['wss://api.derivws.com/trading/v1/options/ws/public','wss://evil.invalid/websockets/v3?app_id=77','ws://ws.derivws.com/websockets/v3?app_id=77','wss://ws.derivws.com.evil.invalid/websockets/v3?app_id=77','wss://user:password@ws.derivws.com/websockets/v3?app_id=77','wss://ws.derivws.com/websockets/v3?app_id=99','wss://ws.derivws.com/websockets/v3?app_id=77&app_id=77','wss://ws.derivws.com:8443/websockets/v3?app_id=77'])test('untrusted endpoint rejected without socket or token send: '+url.replace('user:password@','REDACTED@'),()=>{
 assert.equal(trustedDerivAccountEndpoint(url,'77'),false);const before=Wire.instances.length;const c=createDerivConn({DERIV_APP_ID:'77',DERIV_API_TOKEN:'SYNTHETIC_ONLY',DERIV_WS_URL:url},{WebSocketImpl:Wire});try{c.start();assert.equal(c.health().state,'invalid_configuration');assert.equal(Wire.instances.length,before);assert.equal(c.health().authorized,false);}finally{c.stop();}
});
test('documented classic host with exact app ID is trusted, not an execution grant',()=>{assert.equal(trustedDerivAccountEndpoint(DEFAULT_SPEC_WS('77'),'77'),true);assert.equal(trustedDerivAccountEndpoint('wss://ws.binaryws.com/websockets/v3?app_id=77','77'),true);});
test('reconnect count records an actual new socket attempt; authentication is not replayed before open',async t=>{
 const c=createDerivConn({DERIV_APP_ID:'77',DERIV_API_TOKEN:'SYNTHETIC_ONLY'},{WebSocketImpl:Wire,backoffBaseMs:1,pingIntervalMs:60000});t.after(()=>c.stop());c.start();const first=Wire.instances.at(-1);first.open();first.close();
 await new Promise(r=>setTimeout(r,30));const second=Wire.instances.at(-1);assert.notEqual(second,first);assert.equal(second.sent.length,0);assert.equal(c.health().reconnects,1);assert.equal(c.health().authorized,false);
});
