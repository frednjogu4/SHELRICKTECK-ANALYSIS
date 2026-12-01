import test from 'node:test';
import assert from 'node:assert/strict';
import {confirmedEntry,appendEntry,reconcileEntries,journalStats,journalCsv} from '../../src/executionjournal.js';
const fill={type:'filled',journal_account_key:'account-hash',environment:'demo',deal:1,ticket:10,symbol:'EURUSD',side:'BUY',currency:'USD',lots:1,price:100,requested_price:99.99,execution_ts:1000,sl:99,tp:103,quality:{ok:true,policy:'protected-entry-v1',initial_risk:10,estimated_cost_reserve:1,net_rr:2}};
const entry=confirmedEntry(fill,{signalId:'signal-1',versionId:'reading1',strategyVersion:'strategy-v1',timeframe:'5m',entry:99.99,generatedAtMs:999000});
const deal=(id,kind,volume,profit,commission)=>({deal:id,position_id:20,entry_kind:kind,volume,profit,raw_commission:commission,raw_swap:0,raw_fee:0,price:kind==='IN'?100:103,time:1000+id,reason:'broker'});
const deals=[deal(1,'IN',1,0,-2),deal(2,'OUT',.4,4,-.4),deal(3,'OUT',.6,6,-.6)];
const sync=(changes={})=>reconcileEntries([entry],{accountKey:'account-hash',environment:'demo',deals,openPositions:[],...changes});
test('only confirmed fills with a verified policy are journalled; secrets never copied',()=>{
  assert.equal(confirmedEntry({...fill,type:'error'}),null);
  assert.equal(confirmedEntry({...fill,quality:null}),null);
  const safe=confirmedEntry({...fill,password:'SECRET',token:'TOKEN',account:12345});
  assert.doesNotMatch(JSON.stringify(safe),/SECRET|TOKEN|12345/);
  assert.equal(appendEntry([entry],entry).length,1);
});
test('partial exits aggregate once per completed position and allocate raw entry fees only once',()=>{
  const [row]=sync();assert.equal(row.status,'CLOSED');assert.equal(row.net,7);assert.equal(row.rMultiple,.7);
  assert.equal(journalStats([row]).expectancy,7);
  assert.equal(sync({deals:[...deals,deals[2]]})[0].net,7,'duplicate history replies cannot inflate outcomes');
});
test('account/mode isolation and unknown/truncated/open history never score as wins or zero costs',()=>{
  assert.equal(sync({accountKey:'other'}).length,0);assert.equal(sync({environment:'real'}).length,0);
  for(const change of [{truncated:true},{openPositions:null},{openPositions:[{ticket:20}]},{deals:deals.slice(0,2)},
    {deals:deals.map(d=>({...d,raw_fee:undefined}))}]){
    const rows=sync(change);assert.equal(rows[0].net,null);assert.equal(journalStats(rows).count,0);
  }
});
test('scale-ins and reversals stay unallocated instead of assigning full position P/L to each entry',()=>{
  assert.equal(sync({deals:[...deals,deal(4,'IN',1,0,-1)]})[0].status,'MULTI_ENTRY_UNALLOCATED');
  assert.equal(sync({deals:[...deals,deal(4,'INOUT',1,3,-1)]})[0].status,'UNSUPPORTED_REVERSAL');
});
test('expectancy counts breakeven and computes net drawdown/loss streak; small samples are not proof',()=>{
  const rows=[-10,0,20,-5,-6].map((net,i)=>({status:'CLOSED',net,closedAt:i,rMultiple:net/10}));
  const st=journalStats(rows);assert.equal(st.count,5);assert.equal(st.expectancy,-.2);assert.equal(st.winRate,.2);
  assert.equal(st.maxDrawdown,11);assert.equal(st.maxLossStreak,2);assert.match(st.evidence,/INSUFFICIENT/);
  assert.equal(journalStats([]).expectancy,null);
});
test('CSV exports attribution and protects spreadsheet formula injection',()=>{
  const csv=journalCsv([{...entry,symbol:'=HYPERLINK("evil")',source:'-cmd'}]);
  assert.match(csv,/strategyVersion/);assert.match(csv,/'=HYPERLINK/);assert.match(csv,/'-cmd/);
});

test('exact string deal and position identifiers are used beyond JS safe integer range',()=>{
  const exact='9007199254740993';
  const e=confirmedEntry({...fill,entry_deal_id:exact});
  const history=deals.map((d,i)=>({...d,deal_id:i===0?exact:String(i+10),position_key:exact}));
  const rows=reconcileEntries([e],{accountKey:'account-hash',environment:'demo',deals:history,openPositions:[{ticket:9007199254740992,position_key:exact}]});
  assert.equal(e.entryDeal,exact);assert.equal(rows[0].status,'OPEN_OR_PARTIAL');
});
