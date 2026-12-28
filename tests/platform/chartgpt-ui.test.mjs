import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));
const dom = new JSDOM('<!doctype html><html><head></head><body><div id="chartGPTRoot"></div></body></html>', { url: 'http://127.0.0.1:8788/app' });
for (const key of ['window','document','navigator','HTMLElement','Element','Node','Event','MouseEvent','KeyboardEvent','getComputedStyle','requestAnimationFrame','cancelAnimationFrame']) {
  if (!(key in globalThis) || key === 'window' || key === 'document') Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true, writable: true });
}
Object.defineProperty(globalThis, 'navigator', { configurable: true, writable: true, value: dom.window.navigator });
const copied = [];
Object.defineProperty(globalThis.navigator, 'clipboard', { configurable: true, value: { writeText: async (text) => { copied.push(text); } } });
globalThis.IS_REACT_ACT_ENVIRONMENT = false;
dom.window.matchMedia = () => ({ matches: false });
dom.window.HTMLElement.prototype.scrollIntoView = () => {};
const dir = mkdtempSync(join(tmpdir(), 'chartgpt-ui-'));
const entry = join(dir, 'entry.ts');
writeFileSync(entry, `export { mountChartGPT } from ${JSON.stringify(join(root, 'src/chartgpt/mount.tsx'))};\nexport { ChartGPTStore, HISTORY_KEY } from ${JSON.stringify(join(root, 'src/chartgpt/store.ts'))};\nexport { Markdown } from ${JSON.stringify(join(root, 'src/chartgpt/markdown.tsx'))};\nexport { chartContext } from ${JSON.stringify(join(root, 'src/chartgpt/context.ts'))};\n`);
const out = join(dir, 'm.mjs');
await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'browser', outfile: out, jsx: 'automatic', logLevel: 'silent', define: { 'process.env.NODE_ENV': '"production"' }, nodePaths: [join(root, 'node_modules')] });
const M = await import(pathToFileURL(out).href);
test.after(() => { rmSync(dir, { recursive: true, force: true }); dom.window.close(); });
const settle = (ms = 35) => new Promise((r) => setTimeout(r, ms));
const NOW = Date.parse('2026-12-25T12:00:00Z');
const memStorage = () => { const m = new Map(); return { getItem: (k) => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const health = (over = {}) => ({ schema: 'chartgpt-health-v1', ok: true, runtime: 'local', available: true, configured: true, model: 'gpt-4o', modelValid: true, authorization: { required: true, configured: true, authorized: true }, provider: { status: 'not_checked', checkedAt: null }, ...over });
const diagnostics = () => ({ schema: 'chartgpt-diagnostics-v1', observedAt: new Date(NOW).toISOString(), runtime: 'local', findings: [{ id: 'chart_data_stale', severity: 'warning', component: 'Chart / freshness', issue: 'Chart data is stale.', evidence: 'Browser reported an old candle.', remediation: 'Check the market session.', verification: 'A fresh verified candle appears.', source: 'browser' }] });
function harness({ h = health(), chat = { schema: 'chartgpt-chat-v1', message: 'RSI is **momentum**.\n\n```js\nconst a = 1;\n```\n\n[unsafe](javascript:alert(1)) [safe](https://example.com)', tools: ['get_chart_metadata'], truncated: false, id: 'answer' }, storage = memStorage(), request: custom } = {}) {
  const calls = []; const el = document.getElementById('chartGPTRoot'); el.innerHTML = '';
  const request = async (path, init = {}) => { calls.push({ path, method: init.method || 'GET', headers: init.headers, body: init.body ? JSON.parse(init.body) : null }); if (custom) return custom(path, init); if (path === '/api/chartgpt/health') return new Response(JSON.stringify(h), { status: 200 }); if (path === '/api/chartgpt/chat') return new Response(JSON.stringify(chat), { status: 200 }); if (path === '/api/chartgpt/diagnostics') return new Response(JSON.stringify(diagnostics()), { status: 200 }); return new Response('{}', { status: 404 }); };
  const ctl = M.mountChartGPT(el, { request, storage, now: () => NOW, context: () => ({ pageBuild: 'b123456789abc', feed: { status: 'live', lastTickAt: NOW } }), setInterval: () => 1, clearInterval: () => {} });
  return { el, ctl, calls, storage };
}
const button = (el, text) => [...el.querySelectorAll('button')].find((b) => b.textContent.trim() === text);
function type(el, value) { const field = el.querySelector('textarea'); const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value').set; setter.call(field, value); field.dispatchEvent(new dom.window.Event('input', { bubbles: true })); }

test('browser chart timestamps distinguish Desk and Command sources and never call a candle close a fetch', () => {
  const sec = Math.floor(NOW / 1000), close = sec + 300, fetched = NOW - 1000;
  const desk = { cfg: { symbol: 'XAUUSD', tf: 'M5' }, inst: { appSymbol: 'XAU/USD' }, series: { status: 'OK', bars: [{ t: sec }], fetchedAt: fetched, lastCloseEnd: close, rejected: 2, note: '' } };
  const command = { symbol: 'EUR/USD', tf: 'H1', state: 'ready', bars: [{ t: sec * 1000 }], analysis: { status: 'AVAILABLE', fetchedAtMs: fetched, analysedAt: close * 1000 } };
  assert.deepEqual(M.chartContext(desk, command), { chart: { symbol: 'XAU/USD', timeframe: 'M5', status: 'OK', candleCount: 1, lastCandleAt: sec, fetchedAt: fetched, rejected: 2, error: '' }, timestamps: [{ id: 'chart-last-close', value: close, unit: 'seconds' }] });
  for (const status of ['IDLE','LOADING','QUEUED']) assert.deepEqual(M.chartContext({ ...desk, series: { ...desk.series, status } }, command), { chart: { symbol: 'EUR/USD', timeframe: 'H1', status: 'OK', candleCount: 1, lastCandleAt: sec, fetchedAt: fetched, rejected: null, error: '' }, timestamps: [{ id: 'chart-last-close', value: close, unit: 'seconds' }] });
  const noFetch = M.chartContext(null, { ...command, analysis: { status: 'STALE', analysedAt: close * 1000 } }); assert.equal(noFetch.chart.status, 'STALE'); assert.equal(noFetch.chart.fetchedAt, null); assert.equal(noFetch.timestamps[0].value, close);
  const unavailable = M.chartContext(null, { ...command, state: 'failed', analysis: { status: 'UNAVAILABLE', detail: 'provider failed' } }); assert.equal(unavailable.chart.status, 'UNAVAILABLE'); assert.equal(unavailable.chart.error, 'provider failed');
  const weekly = M.chartContext(null, { ...command, tf: 'W1', analysis: { timeframe: 'D1', status: 'AVAILABLE', fetchedAtMs: fetched, analysedAt: close * 1000 } }); assert.equal(weekly.chart.fetchedAt, null); assert.deepEqual(weekly.timestamps, []);
  assert.deepEqual(M.chartContext(null, { ...command, state: 'idle' }), { chart: null, timestamps: [] });
});

test('native workspace is read-only and distinguishes configuration, authorization and OpenAI testing', async () => {
  const { el, ctl, calls } = harness({ h: health({ available: false, authorization: { required: true, configured: true, authorized: false } }) }); ctl.start(); await settle();
  assert.match(el.textContent, /ChartGPT/); assert.match(el.textContent, /READ-ONLY/); assert.match(el.textContent, /Model key: configured · Authorization: required; not authorized · OpenAI: not tested/); assert.equal(button(el, 'Check OpenAI').disabled, true); assert.deepEqual(calls.map((c) => [c.path,c.method]), [['/api/chartgpt/health','GET']]); assert.ok(![...el.querySelectorAll('button')].some((b) => /^(buy|sell|place order|execute|deploy)(?:\s|$)/i.test(b.textContent.trim()))); ctl.dispose();
  const missing = harness({ h: health({ available: false, configured: false }) }); missing.ctl.start(); await settle(); assert.match(missing.el.textContent, /Model key: missing/); assert.match(missing.el.textContent, /API key missing/); missing.ctl.dispose();
});

test('composer sends bounded history/context, renders safe Markdown and copies responses/code', async () => {
  const { el, ctl, calls } = harness(); ctl.start(); await settle(); type(el, 'Explain RSI'); await settle(); el.querySelector('form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true })); await settle();
  const chat = calls.find((c) => c.path === '/api/chartgpt/chat'); assert.equal(chat.method, 'POST'); assert.equal(chat.headers['content-type'], 'application/json'); assert.equal(chat.body.message, 'Explain RSI'); assert.deepEqual(chat.body.history, []); assert.equal(chat.body.context.pageBuild, 'b123456789abc');
  assert.match(el.textContent, /RSI is momentum/); assert.ok(el.querySelector('strong')); assert.equal(el.querySelector('pre code').textContent, 'const a = 1;'); assert.equal(el.querySelector('a[href^="javascript:"]'), null); assert.equal(el.querySelector('a').getAttribute('rel'), 'noopener noreferrer nofollow'); assert.match(el.textContent, /get_chart_metadata/); assert.match(el.textContent, /OpenAI connected/);
  el.querySelector('[aria-label="Copy response"]').click(); await settle(); assert.ok(copied.some((v) => v.includes('RSI is'))); el.querySelector('[aria-label="Copy code"]').click(); await settle(); assert.ok(copied.includes('const a = 1;')); ctl.dispose();
});

test('history is tab-session only, new/select work and clearing requires confirmation', async () => {
  const storage = memStorage(); const { el, ctl } = harness({ storage }); ctl.start(); await settle(); await ctl.store.send('First question'); await settle(); assert.equal(ctl.store.active().title, 'First question'); button(el, '＋ New conversation').click(); await settle(); assert.equal(ctl.store.getSnapshot().conversations.length, 2); const first = ctl.store.getSnapshot().conversations.find((c) => c.title === 'First question'); const row = [...el.querySelectorAll('.cg-history-item')].find((x) => x.textContent.includes('First question')); row.click(); await settle(); assert.equal(ctl.store.active().id, first.id); button(el, 'Clear conversation').click(); await settle(); assert.ok(el.querySelector('[role="dialog"]')); button(el, 'Cancel').click(); await settle(); assert.equal(ctl.store.active().id, first.id); button(el, 'Clear conversation').click(); await settle(); el.querySelector('.cg-danger').click(); await settle(); assert.equal(ctl.store.active().messages.length, 0); assert.equal(ctl.store.getSnapshot().conversations.length, 1); assert.ok(storage.getItem(M.HISTORY_KEY)); ctl.dispose();
  const restored = harness({ storage }); assert.equal(restored.ctl.store.getSnapshot().conversations.length, 1); assert.equal(restored.ctl.store.active().title, 'New conversation'); restored.ctl.dispose();
});

test('System Doctor shows evidence, software remediation, verification and explicit permissions', async () => {
  const { el, ctl, calls } = harness(); ctl.start(); await settle(); button(el, 'System Doctor').click(); await settle(); button(el, 'Run diagnostics↻').click(); await settle(); const c = calls.find((x) => x.path === '/api/chartgpt/diagnostics'); assert.equal(c.method, 'POST'); assert.equal(c.body.context.feed.status, 'live'); for (const label of ['Chart data is stale.','Browser reported an old candle.','Check the market session.','A fresh verified candle appears.','Explicit read-only tool permissions','No database, shell, arbitrary URL, account control or trading permission.']) assert.ok(el.textContent.includes(label), label); ctl.dispose();
});

test('failed and cancelled requests remain honest and do not fabricate responses', async () => {
  const failed = harness({ request: async (path) => path === '/api/chartgpt/health' ? new Response(JSON.stringify(health()), { status: 200 }) : new Response(JSON.stringify({ error: 'provider_unavailable', detail: 'OpenAI could not be reached.' }), { status: 502 }) }); failed.ctl.start(); await settle(); await failed.ctl.store.send('hello'); await settle(); assert.match(failed.el.textContent, /OpenAI could not be reached/); assert.equal(failed.ctl.store.active().messages.length, 1); assert.match(failed.el.textContent, /OpenAI check failed/); failed.ctl.dispose();
  const pending = harness({ request: async (path, init) => path === '/api/chartgpt/health' ? new Response(JSON.stringify(health()), { status: 200 }) : new Promise((_, reject) => { init.signal.addEventListener('abort', () => reject(new DOMException('cancelled','AbortError')), { once: true }); }) }); pending.ctl.start(); await settle(); const p = pending.ctl.store.send('hello'); pending.ctl.store.cancel(); await p; await settle(); assert.equal(pending.ctl.store.getSnapshot().loading, false); assert.match(pending.el.textContent, /Response cancelled/); pending.ctl.dispose();
});
