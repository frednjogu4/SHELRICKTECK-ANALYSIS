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
  assert.equal(doc.querySelector('#sniperExecToggle').disabled,true);
  assert.equal(doc.querySelector('#autoProfitCloseChk').disabled,true);
});
test('current terminal evidence is distinct from submitted versus process comparisons',()=>{
  const text=formatMt5Binding({...binding,terminal_freshness:'CURRENT',terminal_account_matches_bound:false,
    terminal_server_matches_bound:false,requested_account_matches_terminal:true,requested_server_matches_terminal:true},{mismatch:true});
  assert.match(text,/not the current MT5 terminal/);
  assert.match(text,/Terminal account matches binding: NO/);
  assert.match(text,/Submitted account matches terminal: YES/);
  assert.match(text,/Configured terminal installation matches: UNKNOWN/);
});
test('launchers never kill a port owner, discard configured path or continue after unverified path',()=>{
  for(const file of ['bridge/SETUP_AND_RUN.bat','bridge/AUTO_START.bat']){
    const source=readFileSync(file,'utf8');
    assert.doesNotMatch(source,/Stop-Process|taskkill/i);
    assert.match(source,/if errorlevel 1 (?:exit|\()/);
    assert.doesNotMatch(source,/if not exist[^\r\n]*set "AURUM_MT5_PATH="/);
  }
  const ps=readFileSync('bridge/START_MT5_IF_CLOSED.ps1','utf8');
  assert.doesNotMatch(ps,/Remove-Item|Stop-Process|taskkill/i);
  assert.match(ps,/Configured MT5 installation does not match/);
  assert.match(ps,/Configuration preserved; no fallback/);
  assert.match(ps,/Type YES/);
});
test('Test bridge UI does not read credentials or implicitly authenticate',()=>{
  const main=readFileSync('src/main.js','utf8');
  const doctor=main.slice(main.indexOf('/* ---- 20h: connection doctor'),main.indexOf("$('#guestBtn')"));
  assert.match(doctor,/bridge\.diagnoseBridge\(url, token\)/);
  assert.doesNotMatch(doctor,/mt5Pass|mt5Login|mt5Server/);
});
