import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

// Synthetic in-memory browser/cache transport. Never contacts a server or broker.
function worker({offline=false,networkBody='current network shell',networkHeaders={'content-type':'text/html; charset=utf-8'},network=null,failPut=false}={}) {
 const handlers={}, stores=new Map(),pending=[],reads=[],writes=[],fetchCalls=[];
 let online=!offline;
 const key=r=>{if(typeof r==='string')return r;const u=new URL(r.url);return u.pathname+u.search;};
 const cache=name=>{if(!stores.has(name))stores.set(name,new Map());const m=stores.get(name);return {
  async put(k,r){writes.push(key(k));if(failPut)throw Error('synthetic quota failure');m.set(key(k),new Response(await r.text(),{status:r.status,headers:r.headers}));},
  async match(k){reads.push(key(k));return m.get(key(k))?.clone();},
  async keys(){return [...m.keys()].map(k=>new Request(new URL(k,'https://app.test')));},
  async delete(k){return m.delete(key(k));}
 };};
 const caches={async open(n){return cache(n);},async keys(){return [...stores.keys()];},async delete(n){return stores.delete(n);},async match(k){for(const n of stores.keys()){const r=await cache(n).match(k);if(r)return r;}}};
 const self={location:{origin:'https://app.test'},addEventListener(n,fn){handlers[n]=fn;},clients:{async claim(){}},async skipWaiting(){}};
 vm.runInNewContext(readFileSync(new URL('../../public/sw.js',import.meta.url),'utf8'),{
  self,caches,URL,Response,Promise,fetch:async(request,options)=>{
   const path=key(request);fetchCalls.push({path,options});if(!online)throw Error('synthetic offline');
   if(network){const answer=network(path,options);if(answer)return answer;}
   return new Response(networkBody,{headers:networkHeaders});
  }
 });
 return {cache,stores,handlers,reads,writes,fetchCalls,get fetches(){return fetchCalls.length;},setOffline(value){online=!value;},
  async request(path='/app',{mode='navigate',method='GET'}={}){
   let response;
   handlers.fetch({request:{url:'https://app.test'+path,mode,method},respondWith(r){response=r;},waitUntil(p){pending.push(p);}});
   const r=await response;
   // Consume immediately, as a real navigation can, before all cache writes finish.
   const body=r&&r.type!=='error'?await r.text():null;
   await Promise.all(pending.splice(0));return {response:r,body};
  },
  async activate(){handlers.activate({waitUntil(p){pending.push(p);}});await Promise.all(pending.splice(0));}
 };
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
 const w=worker();for(const path of ['/api','/api/positions','/api/v2/execution/events','/bridge','/local-config','/local-config?probe=1','/build.json','/update-check','/sw.js','/sw.js?probe=1','/watch.html','/ready','/fresh','/fresh/'])assert.equal((await w.request(path)).response,undefined,path);
 assert.equal((await w.request('/app',{method:'POST'})).response,undefined);assert.equal(w.fetches,0);assert.equal(w.stores.size,0);
});
test('cache write failure cannot turn a valid online page into a failed navigation',async()=>{
 const w=worker({failPut:true});assert.equal((await w.request()).body,'current network shell');
});

test('credential requests never read or write cache, even if an old token is stored',async()=>{
 const w=worker({network:()=>new Response(JSON.stringify({bridgeToken:'synthetic-only-token'}),{headers:{'content-type':'application/json','cache-control':'no-store'}})});
 await w.cache('aurum-local-dev').put('/local-config',new Response('stale token'));
 const reads=w.reads.length,writes=w.writes.length;
 for(const path of ['/local-config','/local-config?old=1','/local-config/']){
  assert.equal((await w.request(path,{mode:'cors'})).response,undefined,path);
  assert.equal((await w.request(path,{mode:'navigate'})).response,undefined,path);
 }
 assert.equal(w.fetches,0);assert.equal(w.reads.length,reads);assert.equal(w.writes.length,writes);
});

test('utility and unknown navigations never poison the dashboard offline shell',async()=>{
 const w=worker({network:(path)=>new Response(path==='/ready'?'AURUM local app bridge ready':'Refreshing workspace',{headers:{'content-type':path==='/ready'?'text/plain':'text/html'}})});
 await w.cache('aurum-local-dev').put('/app',new Response('genuine dashboard',{headers:{'content-type':'text/html'}}));
 for(const path of ['/ready','/fresh','/fresh/','/unknown'])assert.equal((await w.request(path)).response,undefined,path);
 assert.equal(w.fetches,0);
 assert.equal((await w.cache('aurum-local-dev').match('/app')).status,200);
 w.setOffline(true);assert.equal((await w.request('/app')).body,'genuine dashboard');
});

test('only dashboard aliases refresh the shell, and non-HTML responses cannot replace it',async()=>{
 const w=worker({network:(path)=>new Response(path,{headers:{'content-type':'text/html'}})});
 for(const path of ['/','/app/','/index.html'])assert.equal((await w.request(path)).body,path);
 assert.deepEqual([...w.stores.get('aurum-local-dev').keys()],['/app']);
 assert.equal((await w.cache('aurum-local-dev').match('/app')).status,200);
 const bad=worker({networkBody:'not a dashboard',networkHeaders:{'content-type':'text/plain'}});
 await bad.cache('aurum-local-dev').put('/app',new Response('genuine dashboard',{headers:{'content-type':'text/html'}}));
 assert.equal((await bad.request('/app')).body,'not a dashboard');
 bad.setOffline(true);assert.equal((await bad.request('/app')).body,'genuine dashboard');
});

test('activation removes old credential and utility entries even when the release cache name is unchanged',async()=>{
 const w=worker();
 const c=w.cache('aurum-local-dev');
 for(const path of ['/app','/local-config','/local-config?old=1','/ready','/fresh','/icons/icon-192.png'])await c.put(path,new Response(path));
 await w.cache('aurum-local-old').put('/app',new Response('old'));
 await w.activate();
 assert.deepEqual([...w.stores.get('aurum-local-dev').keys()],['/app','/icons/icon-192.png']);
 assert.equal(w.stores.has('aurum-local-old'),false);
});
