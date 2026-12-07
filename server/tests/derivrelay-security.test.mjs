import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {EventEmitter,once} from 'node:events';
import WebSocket from 'ws';
import {attachDerivWs} from '../derivproxy.js';

// Loopback-only integration with a synthetic connection, not a broker.
async function setup(t,send){
 const conn=new EventEmitter();Object.assign(conn,{wsOpen:true,_send:send,forget(){}});
 const server=createServer();const wss=attachDerivWs(server,conn,{localApiToken:'SYNTHETIC-LOCAL-TOKEN'});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const ws=new WebSocket(`ws://127.0.0.1:${server.address().port}/api/deriv`,{headers:{'x-aurum-local-api-token':'SYNTHETIC-LOCAL-TOKEN'}});
 t.after(async()=>{ws.terminate();for(const client of wss.clients)client.terminate();wss.close();await new Promise(r=>server.close(r));});
 await once(ws,'open');return {ws,conn};
}
test('relay returns an explicit denial when open transport refuses unauthenticated read',{timeout:5000},async t=>{
 const {ws}=await setup(t,()=>false);const response=once(ws,'message');ws.send(JSON.stringify({balance:1,req_id:7}));
 const [raw]=await response;const m=JSON.parse(raw);assert.equal(m.req_id,7);assert.equal(m.error.code,'ProxyNotAuthorized');
});
test('numeric request IDs correlate authenticated read-only response',{timeout:5000},async t=>{
 let conn;const fixture=await setup(t,msg=>{setImmediate(()=>conn.emit('message',{msg_type:'balance',req_id:msg.req_id,balance:{balance:0}}));return true;});conn=fixture.conn;
 const response=once(fixture.ws,'message');fixture.ws.send(JSON.stringify({balance:1,req_id:7}));
 const [raw]=await response;assert.equal(JSON.parse(raw).balance.balance,0);
});
test('relay refuses mixed read and mutation without invoking the transport',{timeout:5000},async t=>{
 let sends=0;const {ws}=await setup(t,()=>{sends++;return true;});
 const response=once(ws,'message');ws.send(JSON.stringify({ticks:'SYNTHETIC',buy:'SYNTHETIC',req_id:8}));
 const [raw]=await response;assert.equal(JSON.parse(raw).error.code,'RELEASE_EXECUTION_UNAVAILABLE');assert.equal(sends,0);
});
