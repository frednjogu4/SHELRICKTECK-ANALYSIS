import test from 'node:test';
import assert from 'node:assert/strict';
import { budgetedAiCall } from '../lib/aibudget.js';
function ledger(){const rows=[];return{rows,statsToday:()=>({cost:rows.reduce((s,r)=>s+r.cost,0)}),recordUsage:r=>(rows.push(r),r),flush(){}};}
test('paid request allowance is reserved synchronously across concurrent requests',async()=>{
 const store=ledger();let finish,calls=0;
 const options={store,config:{dailyBudgetUsd:.5},engine:'mock',promptBytes:100};
 const first=budgetedAiCall(options,()=>{calls++;return new Promise(r=>finish=r);});
 await assert.rejects(()=>budgetedAiCall(options,()=>{calls++;}),/budget/);
 assert.equal(calls,1);finish({tokens_in:100,tokens_out:10});await first;
 assert.equal(store.rows[0].billing,'conservative_estimate');
});
test('timeouts/unknown billing retain reservation and never store provider secrets',async()=>{
 const store=ledger();const options={store,config:{dailyBudgetUsd:.5}};
 await assert.rejects(()=>budgetedAiCall(options,()=>{throw new Error('private-provider-secret');}));
 assert.equal(store.rows[0].cost,.5);assert.equal(JSON.stringify(store.rows).includes('private'),false);
 await assert.rejects(()=>budgetedAiCall(options,()=>assert.fail('must not send')),/budget/);
});
test('invalid/empty budget or excessive prompt blocks before any external work',async()=>{
 for(const cap of [null,undefined,NaN,Infinity,-1,0,.49])await assert.rejects(()=>budgetedAiCall({store:ledger(),config:{dailyBudgetUsd:cap}},()=>assert.fail('must not send')),/budget/);
 await assert.rejects(()=>budgetedAiCall({store:ledger(),config:{dailyBudgetUsd:5},promptBytes:16001},()=>assert.fail('must not send')),/budget/);
});
