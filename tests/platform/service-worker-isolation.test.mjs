import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

// Synthetic in-memory browser/cache transport. Never contacts a server or broker.
function worker({offline=false,networkBody='current network shell',failPut=false}={}) {
 const handlers={}, stores=new Map(),pending=[];
 const key=r=>typeof r==='string'?r:new URL(r.url).pathname;
 const cache=name=>{if(!stores.has(name))stores.set(name,new Map());const m=stores.get(name);return {
  async put(k,r){if(failPut)throw Error('synthetic quota failure');m.set(key(k),new Response(await r.text()));},
  async match(k){return m.get(key(k))?.clone();}
 };};
 const caches={async open(n){return cache(n);},async keys(){return [...stores.keys()];},async delete(n){return stores.delete(n);},async match(k){for(const n of stores.keys()){const r=await cache(n).match(k);if(r)return r;}}};
 const self={location:{origin:'https://app.test'},addEventListener(n,fn){handlers[n]=fn;},clients:{async claim(){}},async skipWaiting(){}};
 let fetches=0;
 vm.runInNewContext(readFileSync(new URL('../../public/sw.js',import.meta.url),'utf8'),{
  self,caches,URL,Response,Promise,fetch:async()=>{fetches++;if(offline)throw Error('synthetic offline');return new Response(networkBody);}
 });
 return {cache,stores,handlers,get fetches(){return fetches;},async request(path='/app',{mode='navigate',method='GET'}={}){
  let response;
  handlers.fetch({request:{url:'https://app.test'+path,mode,method},respondWith(r){response=r;},waitUntil(p){pending.push(p);}});
  const r=await response;
  // Consume immediately, as a real navigation can, before all cache writes finish.
  const body=r&&r.type!=='error'?await r.text():null;
  await Promise.all(pending.splice(0));return {response:r,body};
 }};
}

test('offline reload cannot downgrade to another release cache',async()=>{
 const w=worker({offline:true});
 await w.cache('aurum-local-old').put('/app',new Response('OLD dashboard'));
 await w.cache('aurum-local-dev').put('/app',new Response('CURRENT dashboard'));
 assert.equal((await w.request()).body,'CURRENT dashboard');
});
test('missing current offline shell fails rather than resurrecting an old dashboard',async()=>{
 const w=worker({offline:true});await w.cache('aurum-local-old').put('/app',new Response('OLD dashboard'));
 const r=await w.request();assert.equal(r.response.type,'error');assert.equal(r.body,null);
});
test('online reload reads the network and safely persists a clone after body consumption',async()=>{
 const w=worker();await w.cache('aurum-local-old').put('/app',new Response('OLD dashboard'));
 assert.equal((await w.request()).body,'current network shell');
 assert.equal(await (await w.cache('aurum-local-dev').match('/app')).text(),'current network shell');
});
test('static assets never use another release cache',async()=>{
 const w=worker({offline:true});await w.cache('aurum-local-old').put('/icons/icon-192.png',new Response('OLD icon'));
 assert.equal((await w.request('/icons/icon-192.png',{mode:'cors'})).body,null);
});
test('API, release and financial control requests bypass caches and worker fetch',async()=>{
 const w=worker();for(const path of ['/api/positions','/api/v2/execution/events','/bridge','/build.json','/update-check','/sw.js'])assert.equal((await w.request(path)).response,undefined);
 assert.equal((await w.request('/app',{method:'POST'})).response,undefined);assert.equal(w.fetches,0);assert.equal(w.stores.size,0);
});
test('cache write failure cannot turn a valid online page into a failed navigation',async()=>{
 const w=worker({failPut:true});assert.equal((await w.request()).body,'current network shell');
});
