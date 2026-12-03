import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { mountSniperLoopPanel } from '../../src/sniperlooppanel.js';
function fixture(request) {
  const dom = new JSDOM(`<section id="panel">${['state','reason','trade','profit','cycles','signal','countdown','notice'].map(k => `<div data-loop="${k}"></div>`).join('')}<button data-loop="refresh">Refresh</button><button data-loop="stop">OFF</button></section>`);
  const root = dom.window.document.getElementById('panel'); let now = 50000;
  const panel = mountSniperLoopPanel({ root, request, now: () => now });
  return { dom, root, panel, text: k => root.querySelector(`[data-loop="${k}"]`).textContent, advance: ms => { now += ms; } };
}
const status = { contract: 'sniper-loop-v1', enabled: true, phase: 'MONITORING', reason: 'BROKER_CONFIRMED_ENTRY', completedCycles: 2, sessionProfitUsd: 5.95,
  active: { symbol: 'XAUUSD', direction: 'SELL', timeframe: 'M5', entryPrice: 2000, entryAt: 40000, netProfitUsd: 1.5, targetUsd: 3 },
  best: { symbol: 'XAUUSD', direction: 'SELL', strength: 92, timeframe: 'M5' }, nextCheckAt: 52000, serverTime: 50000 };
const turns = () => new Promise(resolve => setImmediate(resolve));
test('session panel shows acknowledged direction/entry/net target/counters and conditional check countdown', async () => {
  const f = fixture(async () => structuredClone(status)); await f.panel.refresh();
  assert.match(f.text('trade'), /XAUUSD · SELL · M5 · entry 2000/); assert.equal(f.text('profit'), '$1.50 / $3.00 net target');
  assert.match(f.text('cycles'), /2 cycles · \$5.95 broker-realized/); assert.match(f.text('signal'), /SELL 92%/);
  assert.match(f.text('countdown'), /2s — entry conditional/);
  f.advance(11000); f.panel.paint(); assert.match(f.text('state'), /STALE/); assert.equal(f.text('countdown'), 'No entry scheduled'); f.dom.window.close();
});
test('unavailable backend and unknown P/L are not presented as connected, zero profit or planned entry', async () => {
  const f = fixture(async () => { throw new Error('offline'); }); await f.panel.refresh();
  assert.equal(f.text('state'), 'UNAVAILABLE'); assert.equal(f.text('countdown'), 'No entry scheduled'); assert.equal(f.text('cycles'), 'Session totals unavailable'); f.dom.window.close();
  const g = fixture(async () => ({ ...status, active: { ...status.active, netProfitUsd: null } })); await g.panel.refresh(); assert.match(g.text('profit'), /Unverified/); g.dom.window.close();
});
test('OFF is revocation only; late status cannot repaint ON; failed OFF is never claimed successful', async () => {
  let finish, calls = [];
  const f = fixture(async (path, options) => { calls.push([path, options?.method]);
    if (options?.method === 'POST') return { ok: true, data: { ...status, enabled: false, phase: 'RECONCILE_REQUIRED' } };
    return new Promise(resolve => { finish = resolve; });
  });
  const pending = f.panel.refresh(); f.root.querySelector('[data-loop="stop"]').click(); await turns();
  finish(status); await pending; assert.match(f.text('state'), /^OFF/);
  assert.deepEqual(calls, [['/api/sniper/loop', undefined], ['/api/sniper/loop/stop', 'POST']]); f.dom.window.close();
  const g = fixture(async () => { throw new Error('timeout'); }); g.root.querySelector('[data-loop="stop"]').click(); await turns();
  assert.match(g.text('reason'), /OFF NOT CONFIRMED/); assert.equal(g.text('state'), 'UNAVAILABLE'); g.dom.window.close();
});
test('late panel replies do not paint a disposed/replacement view; provider strings are text only', async () => {
  let finish; const f = fixture(() => new Promise(resolve => { finish = resolve; }));
  const pending = f.panel.refresh(); const replacement = f.root.cloneNode(true); f.root.replaceWith(replacement); finish(status); await pending;
  assert.equal(replacement.querySelector('[data-loop="trade"]').textContent, 'No acknowledged loop-owned position'); f.panel.dispose(); f.dom.window.close();
  const g = fixture(async () => ({ ...status, reason: '<img src=x onerror=alert(1)>' })); await g.panel.refresh();
  assert.equal(g.root.querySelector('img'), null); assert.match(g.text('reason'), /<img/); g.dom.window.close();
});
