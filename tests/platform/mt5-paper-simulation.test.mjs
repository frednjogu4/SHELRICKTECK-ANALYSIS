import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { runMt5PaperSimulation } from '../../scripts/lib/mt5-paper-simulation.mjs';
import { RELEASE_POLICY } from '../../server/lib/releasepolicy.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const fixture = () => JSON.parse(readFileSync(new URL('../../scripts/fixtures/mt5-paper-session.json',import.meta.url),'utf8'));
const entries = r => r.ledger.filter(e=>e.type==='PAPER_ENTRY');
const closes = r => r.ledger.filter(e=>e.type==='PAPER_CLOSE');

test('offline synthetic MT5 adapter exercises automatic scan, risk review, entry, close and final history',async()=>{
  const input=fixture(),before=structuredClone(input),r=await runMt5PaperSimulation(input);
  assert.deepEqual(input,before,'runner never mutates supplied fixture/settings');
  assert.equal(r.simulationOnly,true);assert.equal(r.executionAuthorized,false);
  assert.match(r.provenance,/Synthetic fixture only/);assert.equal(r.virtualSessionEnabled,false);
  assert.equal(r.result,'SIMULATED_CYCLE_COMPLETED');assert.equal(r.simulatedCycles,1);
  assert.equal(r.simulatedNetUsd,3.1,'scripted settlement, not trigger 3.5 or guaranteed target 3');
  assert.equal(r.scheduledChecks,2);assert.equal(r.openPaperPositions,0);
  assert.equal(entries(r).length,1);assert.equal(closes(r).length,1);
  assert.equal(entries(r)[0].symbol,'PAPER_XAUUSD');assert.equal(entries(r)[0].direction,'SELL');
  assert.deepEqual(r.ledger.find(e=>e.type==='PAPER_SCAN').symbols,['PAPER_EURUSD','PAPER_XAUUSD']);
  assert.equal(r.riskReview.riskBudgetUsd,20,'2% of synthetic $1000 equity, no separate $5 cap');
  assert.equal(r.riskReview.executionAuthorized,false);
  assert.ok(r.ledger.every(e=>e.simulationOnly===true));
  assert.ok(r.ledger.findIndex(e=>e.type==='PAPER_JOURNAL'&&e.pending==='ENTER')<r.ledger.findIndex(e=>e.type==='PAPER_ENTRY'));
  assert.ok(r.ledger.findIndex(e=>e.type==='PAPER_JOURNAL'&&e.pending==='CLOSE')<r.ledger.findIndex(e=>e.type==='PAPER_CLOSE'));
  assert.equal(r.journalKind,'VOLATILE_SYNTHETIC_ONLY');
});
test('any existing position anywhere on the synthetic account or pending order blocks entry',async()=>{
  for(const patch of [{openPositionCount:1},{openPositionCount:2},{pendingOrderCount:1}]){
    const s=fixture();Object.assign(s.account,patch);const r=await runMt5PaperSimulation(s);
    assert.equal(entries(r).length,0);assert.equal(r.simulatedCycles,0);assert.equal(r.virtualSessionEnabled,false);
  }
});
test('stricter risk cap, saved/protected daily loss and remaining budget block synthetic entry',async()=>{
  for(const change of [s=>s.settings.protectedMaxRiskPercent=1,s=>s.settings.maxDailyLossUsd=10,
    s=>s.settings.protectedMaxDailyLossUsd=10,s=>s.account.dailyNetPnlUsd=-31,
    s=>delete s.settings.maxDailyLossUsd,s=>s.settings.maxDailyLossUsd=0]){
    const s=fixture();change(s);const r=await runMt5PaperSimulation(s);
    assert.equal(entries(r).length,0);assert.equal(r.simulatedCycles,0);assert.equal(r.executionAuthorized,false);
  }
});
test('STOP, missing permissions/news/margin, stale snapshots and non-USD currency fail closed',async()=>{
  for(const patch of [{stopped:true},{stopped:undefined},{permissionsVerified:false},{snapshotComplete:false},
    {newsVerified:false},{marginVerified:undefined},{observedAt:1799999994000},{currency:'KES'},{dailyNetVerified:false}]){
    const s=fixture();Object.assign(s.account,patch);const r=await runMt5PaperSimulation(s);
    assert.equal(entries(r).length,0,JSON.stringify(patch));assert.equal(r.virtualSessionEnabled,false);
  }
});
test('all-market scanning excludes unsupported/non-tradable symbols rather than bypassing eligibility',async()=>{
  for(const field of ['appSupported','brokerTradable']){
    const s=fixture();s.markets[1][field]=false;const r=await runMt5PaperSimulation(s);
    assert.deepEqual(r.ledger.find(e=>e.type==='PAPER_SCAN').symbols,['PAPER_EURUSD']);
    assert.equal(entries(r)[0].symbol,'PAPER_EURUSD');
  }
});
test('WAIT, incomplete scans and stale signals produce no synthetic trade',async()=>{
  for(const change of [s=>s.markets.forEach(m=>m.direction='WAIT'),s=>s.fault='partial-scan',
    s=>s.markets.forEach(m=>m.observedAt-=6000),s=>s.markets.forEach(m=>m.expiresAt=s.observedAt)]){
    const s=fixture();change(s);const r=await runMt5PaperSimulation(s);
    assert.equal(entries(r).length,0);assert.equal(closes(r).length,0);
  }
});
test('OFF or a latched synthetic STOP after entry prevents close and further entry; no automatic restart',async()=>{
  for(const action of ['OFF','STOP']){
    const s=fixture();s.steps[1]={at:1800000002000,action};
    s.steps.push({at:1800000003000,action:'TICK',netProfitUsd:10,costsVerified:true,closeable:true});
    const r=await runMt5PaperSimulation(s);
    assert.equal(entries(r).length,1);assert.equal(closes(r).length,0);
    assert.equal(r.requiresReconciliation,true);assert.equal(r.virtualSessionEnabled,false);
    assert.equal(r.openPaperPositions,1);
  }
});
test('unknown entry/close acknowledgements retain reconciliation and never blindly replay',async()=>{
  for(const fault of ['unknown-entry','unknown-close']){
    const s=fixture();s.fault=fault;
    s.steps.push({at:1800000003000,action:'TICK',netProfitUsd:10,costsVerified:true,closeable:true});
    const r=await runMt5PaperSimulation(s);
    assert.equal(entries(r).length,1);assert.equal(closes(r).length,fault==='unknown-close'?1:0);
    assert.equal(r.requiresReconciliation,true);assert.equal(r.virtualSessionEnabled,false);
    assert.match(r.reason,/OUTCOME_UNKNOWN/);assert.equal(r.simulatedCycles,0);
  }
});
test('unverified/pending history never counts a completed cycle or permits re-entry',async()=>{
  for(const change of [s=>s.fault='pending-settlement',s=>s.settlement.costsVerified=false]){
    const s=fixture();change(s);const r=await runMt5PaperSimulation(s);
    assert.equal(entries(r).length,1);assert.equal(closes(r).length,1);
    assert.equal(r.simulatedCycles,0);assert.equal(r.simulatedNetUsd,0);assert.equal(r.requiresReconciliation,true);
  }
});
test('input cannot select a real identity, transport, credential, arbitrary symbol or disk journal',async()=>{
  for(const change of [s=>s.synthetic=false,s=>s.account.accountId='not-accepted',s=>s.account.environment='real',
    s=>s.account.token='not-a-secret-canary',s=>s.transport='ws://not-accepted.invalid',s=>s.journalPath='not-accepted',
    s=>s.markets[0].symbol='EURUSD',s=>s.markets.push({...s.markets[0]}),
    s=>s.steps[1].at=s.steps[0].at-1,s=>s.steps[0].netProfitUsd=NaN]){
    const s=fixture();change(s);await assert.rejects(()=>runMt5PaperSimulation(s));
  }
});
test('standalone command has no account options, ignores private cwd files and writes no runtime files',()=>{
  const dir=mkdtempSync(join(tmpdir(),'aurum-paper-only-'));
  try{
    writeFileSync(join(dir,'.env'),'PAPER_TEST_CANARY=not-a-secret\n');
    const args=['--import',resolve(root,'scripts/test-network-guard.mjs'),resolve(root,'scripts/simulate-local-mt5.mjs')];
    const result=spawnSync(process.execPath,args,{cwd:dir,encoding:'utf8'});
    assert.equal(result.status,0,result.stderr);const r=JSON.parse(result.stdout);
    assert.equal(r.result,'SIMULATED_CYCLE_COMPLETED');assert.equal(r.simulationOnly,true);
    assert.doesNotMatch(result.stdout,/PAPER_TEST_CANARY|not-a-secret/);
    assert.deepEqual(readdirSync(dir),['.env']);
    const rejected=spawnSync(process.execPath,[...args,'--account=not-accepted'],{cwd:dir,encoding:'utf8'});
    assert.equal(rejected.status,1);assert.equal(rejected.stdout,'');assert.match(rejected.stderr,/fixed synthetic fixture only/);
    assert.equal(readFileSync(join(dir,'.env'),'utf8'),'PAPER_TEST_CANARY=not-a-secret\n');
  }finally{rmSync(dir,{recursive:true,force:true});}
});
test('release is immutable and manual-only; simulation module exposes no reusable execution adapter',async()=>{
  // The simulation must stay a simulation. Manual execution being authorised does
  // not make this module an order path, and automation stays closed either way.
  assert.equal(RELEASE_POLICY.automaticEntries,false);assert.equal(RELEASE_POLICY.automaticClosures,false);
  assert.throws(()=>{RELEASE_POLICY.realExecution=false;},TypeError,'the release cannot be rewritten at run time');
  assert.equal(RELEASE_POLICY.automaticEntries,false);assert.equal(RELEASE_POLICY.automaticClosures,false);
  const exports=await import('../../scripts/lib/mt5-paper-simulation.mjs');
  assert.deepEqual(Object.keys(exports),['runMt5PaperSimulation']);
  const source=readFileSync(new URL('../../scripts/lib/mt5-paper-simulation.mjs',import.meta.url),'utf8');
  const imports=[...source.matchAll(/from\s+['"]([^'"]+)['"]/g)].map(m=>m[1]);
  assert.deepEqual(imports,['../../server/lib/sniperloop.js','../../server/lib/sniperautomationplan.js']);
  assert.doesNotMatch(source,/\bfetch\s*\(|new\s+WebSocket\b|process\.env|node:child_process/);
});
