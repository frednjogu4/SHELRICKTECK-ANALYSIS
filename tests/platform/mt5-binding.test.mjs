import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {readFileSync} from 'node:fs';
import {formatMt5Binding} from '../../src/mt5binding.js';
const binding={bound:true,account_masked:'••••1234',server:'Exness-Exact',requested_account_matches:false,requested_server_matches:true};
test('binding recovery explains mismatch without authorizing switch or clearing identity',()=>{
  const text=formatMt5Binding(binding,{mismatch:true});
  assert.match(text,/••••1234/);assert.match(text,/Requested account matches: NO/);
  assert.match(text,/Requested server matches: YES/);
  assert.match(text,/Browser disconnect alone does not clear/);
  assert.match(text,/no automatic retry or account switch/);
  assert.match(text,/repair-locked OFF/);
});
test('unknown and unbound diagnostics do not claim another account was verified',()=>{
  assert.match(formatMt5Binding(null),/UNKNOWN/);
  assert.match(formatMt5Binding({bound:null,busy:true}),/UNKNOWN/);
  assert.match(formatMt5Binding({bound:false}),/not bound/);
});
test('binding presentation rejects unmasked ids and projects only known fields',()=>{
  const text=formatMt5Binding({...binding,account_masked:'123456789',password:'SECRET'});
  assert.doesNotMatch(text,/123456789|SECRET/);
});
test('both MT5 forms support browser-managed username/current-password without token autofill',()=>{
  const doc=new JSDOM(readFileSync('index.html','utf8')).window.document;
  assert.equal(doc.querySelector('#exnessForm').getAttribute('autocomplete'),'on');
  for(const prefix of ['exness','mt5']){
    assert.match(doc.querySelector('#'+prefix+'Login').getAttribute('autocomplete'),/ username$/);
    const password=doc.querySelector('#'+prefix+'Pass');
    assert.match(password.getAttribute('autocomplete'),/ current-password$/);
    assert.equal(password.type,'password');assert.ok(password.name);
    assert.equal(password.value,'');
  }
  assert.equal(doc.querySelector('#mt5Token').getAttribute('autocomplete'),'off');
  assert.equal(doc.querySelector('#sniperExecToggle'),null,'the old Sniper execution switch is gone');
  assert.equal(doc.querySelector('#autoProfitCloseChk'),null,'the old automatic close switch is gone');
});
