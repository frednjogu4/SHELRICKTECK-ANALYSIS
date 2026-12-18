import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
import {formatMt5ConnectionError} from '../../src/mt5connectionerror.js';
const main=readFileSync(new URL('../../src/main.js',import.meta.url),'utf8');
const pc={hostname:'127.0.0.1',protocol:'http:'};

test('broker timeout/blocked/closed/refused words never replace a returned rejection with bridge-down advice',()=>{
 for(const word of ['timeout','blocked','closed','refused','unreachable']){
  const message='Terminal '+word+' diagnostic: verify MT5 locally.';
  const result=formatMt5ConnectionError({message,bridgeResponse:true},pc);
  assert.equal(result.category,'unverified');assert.ok(result.text.includes(message));
  assert.doesNotMatch(result.text,/Bridge not reachable|bridge itself is fine|Insecure content|already on the PC/);
 }
});
test('typed transport failure recognizes the page is already local, without attributing it to HTTPS',()=>{
 const result=formatMt5ConnectionError({message:'No health pong',code:'BRIDGE_UNREACHABLE'},pc);
 assert.equal(result.category,'transport');assert.match(result.text,/already on the PC/);assert.match(result.text,/START_ALL_LOCAL.bat/);assert.match(result.text,/build.json/);
 assert.doesNotMatch(result.text,/HTTPS app is blocked|bridge itself is fine|Insecure content/);
 const remote=formatMt5ConnectionError({code:'BRIDGE_UNREACHABLE'}, {hostname:'viewer.example',protocol:'https:'});
 assert.match(remote.text,/possible, not proven/);assert.doesNotMatch(remote.text,/bridge itself is fine/);
});
test('mode, identity, authentication, busy, token, protocol and uncertain-login errors have distinct guidance',()=>{
 for(const [code,category] of [['MODE_MISMATCH','mode'],['IDENTITY_BOUND','identity'],['SERVER_MISMATCH','identity'],['AUTHORIZATION_FAILED','authentication'],['AUTH_BUSY','busy'],['BRIDGE_TOKEN_REJECTED','token'],['BRIDGE_PROTOCOL_ERROR','protocol'],['AUTH_TIMEOUT','uncertain'],['LOGIN_OUTCOME_UNVERIFIED','uncertain']]){
  const result=formatMt5ConnectionError({message:'Exact backend diagnostic',code,step:'login',bridgeResponse:true},pc);
  assert.equal(result.category,category);assert.equal(result.step,'login');assert.match(result.text,/Exact backend diagnostic/);assert.match(result.text,/Authentication alone never sends or authorizes an order/);assert.doesNotMatch(result.text,/REAL execution remains disabled/);
 }
 assert.match(formatMt5ConnectionError({code:'AUTH_TIMEOUT'},pc).text,/No automatic login replay/);
 assert.match(formatMt5ConnectionError({code:'MODE_MISMATCH'},pc).text,/cannot convert an account/);
});
test('generic or unknown exceptions do not establish transport failure or suggest automatic retry',()=>{
 for(const message of ['blocked','timeout','closed','Failed to fetch']){
  const result=formatMt5ConnectionError(new Error(message),pc);assert.equal(result.category,'unverified');assert.match(result.text,/does not establish/);
 }
});
test('the actual sign-in renderer displays exact rejection as text, not HTML; local-mode link is hidden on PC',()=>{
 const dom=new JSDOM('<div id="authErr"></div><div id="mt5AuthResult"></div><a id="openLocalMode"></a>');
 try{
  const fn=main.slice(main.indexOf('function paintMt5ConnectionFailure('),main.indexOf("$('#exnessForm').onsubmit"));
  const context=vm.createContext({formatMt5ConnectionError,document:dom.window.document,$:s=>dom.window.document.querySelector(s),location:pc});
  vm.runInContext(fn,context);
  const message='MT5 refused: <img src=x onerror="alert(1)">';
  context.paintMt5ConnectionFailure({message,code:'AUTHORIZATION_FAILED',bridgeResponse:true});
  assert.match(context.$('#authErr').textContent,/MT5 refused:/);assert.equal(context.$('#authErr').querySelector('img'),null);
  assert.equal(context.$('#mt5AuthResult').textContent,context.$('#authErr').textContent);
  assert.ok(context.$('#openLocalMode').classList.contains('hidden'));
  assert.doesNotMatch(main,/unreachable\|timeout\|refused\|closed\|blocked\/i\.test\(m\)/);
 }finally{dom.window.close();}
});

test('sign-in health button probes only transport even when credential fields are populated',async()=>{
 const dom=new JSDOM('<meta name="aurum-build" content="bMOCK"><div id="mt5AuthBuild"></div><button id="mt5AuthHealth"></button><div id="mt5AuthHealthResult"></div><input id="exnessLogin" value="MOCK"><input id="exnessPass" value="MOCK_SECRET">');
 try{
  let handler;dom.window.document.querySelector('#mt5AuthHealth').addEventListener=(_event,fn)=>handler=fn;
  const sent=[];
  const context=vm.createContext({formatMt5ConnectionError,document:dom.window.document,$:s=>dom.window.document.querySelector(s),location:pc,isCloudflareHostedApp:async()=>false,
    bridge:{localBridgeWs:()=> 'ws://127.0.0.1:8788',healthBridge:async(...args)=>{sent.push(args);return {ok:true,state:'running'};}}});
  vm.runInContext(main.slice(main.indexOf('const mt5AuthBuild='),main.indexOf("$('#exnessForm').onsubmit")),context);
  await handler();assert.deepEqual(sent,[['ws://127.0.0.1:8788']]);
  assert.equal(context.$('#mt5AuthBuild').textContent,'bMOCK');
  assert.match(context.$('#mt5AuthHealthResult').textContent,/NOT MT5 account authentication/);
  assert.equal(context.$('#mt5AuthHealth').disabled,false);
  context.isCloudflareHostedApp=async()=>true;await handler();assert.equal(sent.length,1);
 }finally{dom.window.close();}
});
