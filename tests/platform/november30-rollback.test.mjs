import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {JSDOM} from 'jsdom';
import {installReadOnlyControls,RELEASE_POLICY} from '../../src/releasepolicy.js';
const sha=data=>createHash('sha256').update(data).digest('hex');
const read=p=>readFileSync(p,'utf8');
test('rollback is pinned to the owner-selected November 30 commit and restores its application sources with declared safety adaptations only',()=>{
 const manifest=JSON.parse(read('docs/verification/rollback-november30/source-manifest.json'));
 assert.equal(manifest.targetCommit,'26f40a6b29dd5c7dd2c8f3f49a9120b9b352e57e');
 assert.equal(manifest.mode,'HISTORICAL_APP_WITH_RETAINED_SAFETY_BACKEND');
 assert.ok(manifest.restored.length>30);
 for(const entry of manifest.restored){let content=read(entry.path);for(const patch of entry.adaptations||[]){assert.ok(content.includes(patch.after),entry.path+': missing declared safety adaptation');content=content.replace(patch.after,patch.before);}assert.equal(sha(content),entry.sourceSha256,entry.path+': not the declared historical source');}
});
test('rollback retains backend and broker protections byte for byte except explicitly declared follow-up safety hardening',()=>{
 const manifest=JSON.parse(read('docs/verification/rollback-november30/source-manifest.json'));
 for(const entry of manifest.retainedSafety){
  const amendment=(manifest.safetyAmendments||[]).find(a=>a.path===entry.path);let bytes=readFileSync(entry.path);
  if(amendment){assert.equal(amendment.baselineSha256,entry.sha256,entry.path+': original baseline must not be rewritten');assert.equal(sha(bytes),amendment.afterSha256,entry.path);let text=bytes.toString('utf8');assert.ok(amendment.reason&&amendment.evidence&&amendment.changes.length);for(const patch of amendment.changes){assert.ok(text.includes(patch.after),entry.path+': declared hardening missing');text=text.replace(patch.after,patch.before);}bytes=Buffer.from(text);}
  assert.equal(sha(bytes),entry.sha256,entry.path+': all undeclared changes are forbidden');
 }
 assert.equal(RELEASE_POLICY.mode,'ANALYSIS_ONLY');for(const k of ['executionAvailable','automaticEntries','automaticClosures','realExecution'])assert.equal(RELEASE_POLICY[k],false,k);
});
test('historical dashboard keeps execution controls unavailable and exposes an honest rollback/read-only notice',()=>{
 const html=read('index.html');assert.match(html,/30 November 2026/);assert.match(html,/READ-ONLY/);
 const dom=new JSDOM(html);const remove=installReadOnlyControls(dom.window.document);
 try{/* Automation stays locked in the historical dashboard; the manual order controls described on that page remain live under the current release. */for(const selector of ['#sniperExecToggle','#autoProfitCloseChk']){const node=dom.window.document.querySelector(selector);if(node){assert.equal(node.disabled,true,selector);assert.equal(node.getAttribute('aria-disabled'),'true',selector);}}}finally{remove();dom.window.close();}
 const main=read('src/main.js');assert.match(main,/installReadOnlyControls\(document\)/);assert.match(main,/AUTOMATION_REPAIR_LOCK = true/);
});
