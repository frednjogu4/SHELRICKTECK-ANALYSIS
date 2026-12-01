import test from 'node:test';
import assert from 'node:assert/strict';
import {derivWsBuy} from '../../src/derivws.js';
test('direct Classic compatibility path also rejects REAL, unknown mode and missing scope before buy',async()=>{
 const old=globalThis.WebSocket;
 try{for(const patch of [{is_virtual:false},{is_virtual:undefined},{scopes:['read']}]){
  const frames=[];globalThis.WebSocket=class{constructor(){queueMicrotask(()=>this.onopen?.());}close(){}send(raw){const m=JSON.parse(raw);frames.push(m);queueMicrotask(()=>this.onmessage?.({data:JSON.stringify({msg_type:'authorize',authorize:{loginid:'MOCK1234',currency:'USD',is_virtual:true,scopes:['read','trade'],...patch}})}));}};
  await assert.rejects(derivWsBuy('MOCK-APP','MOCK-TOKEN','MOCK-PROPOSAL',1));assert.equal(frames.length,1);assert.equal(frames[0].buy,undefined);
 }}finally{globalThis.WebSocket=old;}
});
