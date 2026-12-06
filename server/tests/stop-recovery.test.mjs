import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createKillSwitch } from '../lib/killswitch.js';

test('API STOP is independent of release availability, absent by default and durable until explicit recovery',()=>{
 const dir=mkdtempSync(join(tmpdir(),'supervisor-stop-'));try{
  const storage=join(dir,'stop.json'),k=createKillSwitch({storage,env:{}});
  assert.equal(k.isTradingKilled(),false);k.setTradingKilled(true);assert.equal(createKillSwitch({storage,env:{}}).isTradingKilled(),true);
  const proof=k.reviewStopRecovery('operator',1000);assert.equal(k.releaseStopRecovery({operator:'operator',reviewId:proof.reviewId,confirmed:true,now:1001}).ok,true);
  assert.equal(k.isTradingKilled(),false);assert.equal(createKillSwitch({storage,env:{}}).isTradingKilled(),false);
  writeFileSync(storage,'corrupt');assert.equal(createKillSwitch({storage,env:{}}).isTradingKilled(),true);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('API recovery challenge requires same operator, fresh clock, explicit confirmation and no newer STOP',()=>{
 for(const mode of ['different','expired','future','unconfirmed','newstop','unknown']){
  const k=createKillSwitch({env:{}});k.setTradingKilled(true);const proof=k.reviewStopRecovery('operator',1000);
  if(mode==='newstop')k.setTradingKilled(true);
  const result=k.releaseStopRecovery({operator:mode==='different'?'another':'operator',reviewId:mode==='unknown'?'invalid':proof.reviewId,
   confirmed:mode!=='unconfirmed',now:mode==='expired'?32000:mode==='future'?999:1001});
  assert.equal(result.ok,false,mode);assert.equal(k.isTradingKilled(),true,mode);
 }
});
test('API recovery preserves diagnostics-key policy and one-use challenge; failure never clears STOP',()=>{
 const k=createKillSwitch({env:{AURUM_DIAG_KEY:'test-owner-key'}});k.setTradingKilled(true);
 const proof=k.reviewStopRecovery('operator',1000);
 assert.equal(k.releaseStopRecovery({operator:'operator',reviewId:proof.reviewId,confirmed:true,now:1001}).ok,false);assert.equal(k.isTradingKilled(),true);
 assert.equal(k.releaseStopRecovery({operator:'operator',reviewId:proof.reviewId,confirmed:true,diagKey:'test-owner-key',now:1001}).ok,false);
 const second=k.reviewStopRecovery('operator',1002);assert.equal(k.releaseStopRecovery({operator:'operator',reviewId:second.reviewId,confirmed:true,diagKey:'test-owner-key',now:1003}).ok,true);
 assert.equal(k.isTradingKilled(),false);
});
