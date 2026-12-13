import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {captureViewLease} from '../../src/viewlease.js';
import {mountChart,mountCommandTvLayout,mountWatchlist,tvSymbol} from '../../src/tradingview.js';

function fixture(t){
 const dom=new JSDOM('<main><section id="host"></section></main>');
 t.after(()=>dom.window.close());return {dom,doc:dom.window.document,host:dom.window.document.getElementById('host')};
}
function chartFixture(t){
 t.mock.timers.enable({apis:['setTimeout']});
 const f=fixture(t),saved={};
 for(const [key,value] of Object.entries({document:f.doc,navigator:{onLine:true}})){
  saved[key]=Object.getOwnPropertyDescriptor(globalThis,key);
  Object.defineProperty(globalThis,key,{configurable:true,value});
 }
 t.after(()=>{for(const [key,descriptor] of Object.entries(saved)){if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key];}});
 return f;
}
test('async host lease does not expire just because a panel or tab is hidden',t=>{
 const {host,doc}=fixture(t),owns=captureViewLease('host',doc);assert.equal(owns(),true);
 host.hidden=true;Object.defineProperty(doc,'hidden',{value:true,configurable:true});assert.equal(owns(),true);
});
test('exact host replacement revokes a lease; a new lease owns only the replacement',t=>{
 const {host,doc}=fixture(t),owns=captureViewLease('host',doc);host.replaceWith(host.cloneNode());
 assert.equal(owns(),false);assert.equal(captureViewLease('host',doc)(),true);
});
test('document close, detach and missing document fail closed without querying global document',t=>{
 const {host,dom,doc}=fixture(t),owns=captureViewLease('host',doc);host.remove();assert.equal(owns(),false);
 doc.body.append(host);const next=captureViewLease('host',doc);dom.window.close();assert.doesNotThrow(()=>next());assert.equal(next(),false);
 assert.equal(captureViewLease('missing',null)(),false);
});
test('BFCache restoration never revives old async work; new tasks can own restored document',t=>{
 const {dom,doc}=fixture(t),owns=captureViewLease('host',doc);dom.window.dispatchEvent(new dom.window.Event('pagehide'));
 assert.equal(owns(),false);assert.equal(captureViewLease('host',doc)(),false);
 dom.window.dispatchEvent(new dom.window.Event('pageshow'));assert.equal(owns(),false);assert.equal(captureViewLease('host',doc)(),true);
});
test('symbol mapping ignores all inherited properties, with no iframe for invalid symbols',async t=>{
 const {host}=chartFixture(t);
 for(const symbol of ['__proto__','constructor','toString','hasOwnProperty','<svg onload=alert(1)>',null]){
  assert.equal(tvSymbol(symbol),null);await mountChart(host,symbol);assert.equal(host.querySelectorAll('iframe,svg').length,0);
 }
});
test('remount removes old frame handlers/timers: late load/error cannot change new status',async t=>{
 const {host,dom}=chartFixture(t);await mountChart(host,'EUR/USD');const old=host.querySelector('iframe');
 await mountChart(host,'XAU/USD',{interval:'240'});const frame=host.querySelector('iframe');
 frame.dispatchEvent(new dom.window.Event('load'));assert.equal(frame.dataset.dataState,'UNKNOWN');
 old.dispatchEvent(new dom.window.Event('error'));old.dispatchEvent(new dom.window.Event('load'));t.mock.timers.tick(7001);
 assert.equal(frame.dataset.dataState,'UNKNOWN');assert.match(host.textContent,/cross-origin/);assert.equal(old.dataset.dataState,'CONNECTING');
});
test('all four panes keep load UNKNOWN and hide on device offline without asserting another feed works',t=>{
 const {host,dom}=chartFixture(t);mountCommandTvLayout(host,{symbol:'XAU/USD',layout:'quad'});
 const frames=[...host.querySelectorAll('iframe')];assert.equal(frames.length,4);
 for(const frame of frames){frame.dispatchEvent(new dom.window.Event('load'));assert.equal(frame.dataset.dataState,'UNKNOWN');}
 navigator.onLine=false;dom.window.dispatchEvent(new dom.window.Event('offline'));
 for(const frame of frames){assert.equal(frame.dataset.dataState,'UNAVAILABLE');assert.equal(frame.style.opacity,'0');}
 assert.doesNotMatch(host.textContent,/remain active|keep running|verified broker/i);assert.match(host.textContent,/offline/);
});
test('replaced frame and pagehide do not accept delayed frame events',async t=>{
 const {host,dom}=chartFixture(t);await mountChart(host,'EUR/USD');let frame=host.querySelector('iframe');
 frame.replaceWith(frame.cloneNode());frame.dispatchEvent(new dom.window.Event('load'));assert.equal(frame.dataset.dataState,'CONNECTING');
 await mountChart(host,'EUR/USD');frame=host.querySelector('iframe');dom.window.dispatchEvent(new dom.window.Event('pagehide'));
 frame.dispatchEvent(new dom.window.Event('load'));t.mock.timers.tick(7001);assert.equal(frame.dataset.dataState,'CONNECTING');
});

test('watchlist uses the same UNKNOWN transport model; a live flag cannot certify the external source',t=>{
 const {host,dom}=chartFixture(t);mountWatchlist(host,[{id:'EUR/USD',n:'Euro',tv:'FX:EURUSD',live:true}]);
 const frame=host.querySelector('iframe');assert.equal(frame.dataset.dataState,'CONNECTING');
 frame.dispatchEvent(new dom.window.Event('load'));assert.equal(frame.dataset.dataState,'UNKNOWN');
 assert.doesNotMatch(host.textContent,/Deriv live|verified broker/);assert.match(host.textContent,/source unverified/);
 mountWatchlist(host,[]);frame.dispatchEvent(new dom.window.Event('error'));t.mock.timers.tick(10001);
 assert.match(host.textContent,/Nothing pinned/);assert.equal(frame.dataset.dataState,'UNKNOWN');
});
