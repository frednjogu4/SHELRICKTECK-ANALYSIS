import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {JSDOM} from 'jsdom';
import {formatMt5ConnectionError} from '../../src/mt5connectionerror.js';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..','..');
const html=readFileSync(resolve(root,'index.html'),'utf8');

test('both connect forms expose a visible, unchecked read-only consent box',()=>{
  const doc=new JSDOM(html).window.document;
  for(const id of ['mt5SessionConsent','exnessSessionConsent']){
    const box=doc.getElementById(id);
    assert.ok(box,id+' must exist or the gate can never be satisfied');
    assert.equal(box.type,'checkbox',id+' must be a checkbox');
    assert.equal(box.checked,false,id+' must never default to consented');
    assert.ok(box.hasAttribute('data-mt5-session-consent'),id+' must carry the reset hook');
    assert.match(box.closest('label').textContent,/read-only/i,id+' label must say what is consented');
    assert.match(box.closest('label').textContent,/places no order/i,id+' must state it authorises no order');
  }
});

test('a consent refusal is reported as an instruction, not a connection failure',()=>{
  const e=Object.assign(new Error('Explicit read-only session consent is required before connecting.'),{code:'SESSION_CONSENT_REQUIRED',step:'consent'});
  const out=formatMt5ConnectionError(e,{hostname:'127.0.0.1'});
  assert.equal(out.category,'consent');
  assert.match(out.text,/Read-only session consent not given yet/);
  assert.match(out.text,/Nothing was sent to MT5/);
  assert.match(out.text,/Tick "I consent to a read-only MT5 session"/);
  assert.doesNotMatch(out.text,/does not establish whether the bridge or MT5 failed/);
});

test('the consent gate runs before any credential is handled',()=>{
  const main=readFileSync(resolve(root,'src','main.js'),'utf8');
  const start=main.indexOf('async function connectMt5(');
  assert.ok(start>0,'connectMt5 must exist');
  const body=main.slice(start,main.indexOf('\nasync function ',start+10));
  const gate=body.indexOf('SESSION_CONSENT_REQUIRED');
  assert.ok(gate>0,'the gate must exist');
  for(const later of ['connectBridge','healthBridge']){
    const at=body.indexOf(later);
    assert.ok(at>gate,`${later} must come after the consent gate, or consent is decorative`);
  }
  // and both forms must have a box that can satisfy it
  for(const id of ['mt5SessionConsent','exnessSessionConsent']){
    assert.ok(main.includes(`$('#${id}')`),id+' must be read by the gate call site');
  }
});
