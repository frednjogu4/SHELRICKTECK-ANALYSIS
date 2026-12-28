import test from 'node:test';
import assert from 'node:assert/strict';
import { dedupeBody, rateLimit } from '../lib/limits.js';

const mk = (body) => ({ req: { body }, res: { statusCode: 0, payload: null, status(c) { this.statusCode = c; return this; }, json(o) { this.payload = o; return this; } } });

test('dedupeBody: no once key -> passes straight through (repeat orders never blocked)', () => {
  const mw = dedupeBody({ windowMs: 60000 });
  let called = 0;
  for (let i = 0; i < 5; i++) {
    const { req, res } = mk({ amount: 5, symbol: 'R_100' });
    mw(req, res, () => called++);
    assert.equal(res.statusCode, 0);
  }
  assert.equal(called, 5);
});

test('dedupeBody: SAME once key twice -> 409 duplicate_request; different key passes', () => {
  const mw = dedupeBody({ windowMs: 60000, name: 'test' });
  let called = 0;
  const a = mk({ amount: 5, once: 'intent-1' });
  mw(a.req, a.res, () => called++);
  assert.equal(called, 1); assert.equal(a.res.statusCode, 0);
  const b = mk({ amount: 5, once: 'intent-1' });
  mw(b.req, b.res, () => called++);
  assert.equal(called, 1, 'next() must NOT run for a replayed intent');
  assert.equal(b.res.statusCode, 409);
  assert.equal(b.res.payload.error, 'duplicate_request');
  const c = mk({ amount: 5, once: 'intent-2' });
  mw(c.req, c.res, () => called++);
  assert.equal(called, 2); assert.equal(c.res.statusCode, 0);
});

const rateRequest = (middleware, ip) => {
  const res={statusCode:0,headers:{},set(k,v){this.headers[k]=v;return this;},status(c){this.statusCode=c;return this;},json(v){this.payload=v;return this;}};
  middleware({ip},res,()=>{res.passed=true;});
  return res;
};

test('rateLimit expires stale keys and preserves the active allowance',()=>{
  let clock=1000;const mw=rateLimit({windowMs:1000,max:2,name:'fixture',now:()=>clock});
  assert.equal(rateRequest(mw,'a').passed,true);assert.equal(rateRequest(mw,'a').passed,true);
  const denied=rateRequest(mw,'a');assert.equal(denied.statusCode,429);assert.equal(denied.headers['Retry-After'],'1');assert.equal(denied.payload.scope,'fixture');
  clock=2000;assert.equal(rateRequest(mw,'a').passed,true);assert.equal(rateRequest(mw,'b').passed,true);
});

test('rateLimit bounds distinct keys without resetting active clients',()=>{
  let clock=1000;const mw=rateLimit({windowMs:1000,max:1,now:()=>clock});
  for(let i=0;i<5000;i++)assert.equal(rateRequest(mw,'ip-'+i).passed,true);
  assert.equal(rateRequest(mw,'overflow').statusCode,429);assert.equal(rateRequest(mw,'ip-0').statusCode,429);
  clock=2000;assert.equal(rateRequest(mw,'overflow').passed,true);assert.equal(rateRequest(mw,'ip-0').passed,true);
});
