/*
 * Dashboard tests for the market data coverage panel and the canonical
 * signals panel (src/marketcoverage). The real panel bundle runs in jsdom;
 * its same-origin requests are answered by the real Cloudflare Worker code
 * (with every upstream provider offline) or by scripted failures, so the
 * loading, error, retry, unavailable and cancel states are exercised
 * end to end. No network.
 */
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { JSDOM, VirtualConsole } from 'jsdom';
import { createReadOnlyWorker } from '../../cloudflare/worker.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ORIGIN = 'https://aurum-staging.example.workers.dev';
let bundleCode = '';

before(async () => {
  const out = await build({
    stdin: {
      contents: "import { mountCoveragePanel, mountSignalsPanel } from './marketcoverage/mount.tsx'; window.__md = { mountCoveragePanel, mountSignalsPanel };",
      resolveDir: join(root, 'src'), sourcefile: 'md-test-entry.tsx', loader: 'tsx'
    },
    bundle: true, write: false, format: 'iife', jsx: 'automatic', absWorkingDir: root,
    define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"production"' }, logLevel: 'silent'
  });
  bundleCode = out.outputFiles[0].text;
});

const workerAnswer = () => {
  const worker = createReadOnlyWorker({
    requestImpl: async () => { throw new Error('stub provider is offline'); },
    fetchImpl: async () => { throw new Error('stub provider is offline'); },
    log: () => {}
  });
  const allow = { limit: async () => ({ success: true }) };
  const env = { AURUM_SIGNAL_LIMITER: allow, AURUM_MARKET_LIMITER: allow, ASSETS: { fetch: async () => new Response('shell') } };
  return (url, init) => worker.fetch(new Request(url, { method: init.method || 'GET', headers: init.headers }), env, { waitUntil() {} });
};

/* answer(url, init, n) -> Response | Promise<Response>; n counts requests to that path. */
function boot(answer) {
  const problems = [];
  const requests = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => problems.push('jsdomError: ' + ((e.detail && e.detail.stack) || e.message)));
  vc.on('error', (...a) => problems.push('console.error: ' + a.join(' ')));
  const dom = new JSDOM('<!doctype html><html><body><div id="cov"></div><div id="sig"></div></body></html>', {
    runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc, url: ORIGIN + '/',
    beforeParse(window) {
      const counts = new Map();
      window.fetch = async (input, init = {}) => {
        const url = new URL(String(input), ORIGIN);
        if (url.origin !== ORIGIN) { problems.push('cross-origin request: ' + url.href); throw new TypeError('no network'); }
        requests.push(url.pathname + url.search);
        const n = (counts.get(url.pathname) || 0) + 1; counts.set(url.pathname, n);
        if (init.signal?.aborted) throw new window.DOMException('aborted', 'AbortError');
        const res = answer(url.href, init, n, url);
        return init.signal ? Promise.race([res, new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(new window.DOMException('aborted', 'AbortError')), { once: true }))]) : res;
      };
    }
  });
  const script = dom.window.document.createElement('script');
  script.textContent = bundleCode;
  dom.window.document.body.appendChild(script);
  return { dom, window: dom.window, doc: dom.window.document, problems, requests };
}

async function waitFor(fn, what, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('timed out waiting for ' + what);
    await new Promise((r) => setTimeout(r, 20));
  }
}
const text = (el) => el.textContent.replace(/\s+/g, ' ');
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const button = (el, label) => [...el.querySelectorAll('button')].find((b) => b.textContent.trim() === label);

test('coverage panel: loading first, then the Worker\'s real providers and instruments; nothing is called live', async () => {
  const ui = boot(workerAnswer());
  const panel = ui.doc.getElementById('cov');
  const ctl = ui.window.__md.mountCoveragePanel(panel);
  assert.match(text(panel), /Loading/, 'loading state is shown before any answer');
  await waitFor(() => /Twelve Data/.test(text(panel)) && /EURUSD/.test(text(panel)), 'providers and instruments');
  const t = text(panel);
  assert.match(t, /Market data coverage/);
  assert.match(t, /Not configured/, 'keyed providers are not configured in the Worker');
  assert.ok(!/Live data validated/.test(t), 'no instrument is labelled live without a validated request');
  assert.ok(!/Connected/.test(t), 'no provider is shown connected without a successful request');
  for (const sym of ['XAUUSD', 'US30', 'GER40', 'WTIUSD', 'BTCUSD', 'AAPL']) assert.ok(t.includes(sym), sym + ' listed');
  assert.ok(ui.requests.every((p) => p.startsWith('/api/market/')), 'only market-data endpoints requested: ' + ui.requests.join(', '));
  ctl.dispose();
  assert.equal(panel.textContent, '', 'dispose unmounts');
  assert.deepEqual(ui.problems, []);
  ui.window.close();
});

test('coverage panel: a server error shows an alert with Retry, and Retry recovers', async () => {
  const real = workerAnswer();
  const ui = boot((url, init, n, u) => (u.pathname === '/api/market/providers' && n === 1 ? json({ error: 'boom', detail: 'Provider registry failed.' }, 500) : real(url, init)));
  const panel = ui.doc.getElementById('cov');
  ui.window.__md.mountCoveragePanel(panel);
  const alert = await waitFor(() => panel.querySelector('[role="alert"]'), 'error alert');
  assert.match(text(alert), /Provider registry failed\./);
  button(alert, 'Retry').click();
  await waitFor(() => /Twelve Data/.test(text(panel)) && !panel.querySelector('[role="alert"]'), 'recovery after retry');
  assert.deepEqual(ui.problems, []);
  ui.window.close();
});

test('coverage panel: a route missing in this environment says so instead of failing silently', async () => {
  const ui = boot(() => json({ error: 'unsupported_service', detail: 'x' }, 501));
  const panel = ui.doc.getElementById('cov');
  ui.window.__md.mountCoveragePanel(panel);
  await waitFor(() => /not available in this environment/.test(text(panel)), 'unavailable message');
  assert.ok(panel.querySelectorAll('[role="alert"] button').length >= 1, 'retry offered');
  ui.window.close();
});

test('signals panel: Analyse through the real Worker gives honest DATA_UNAVAILABLE rows, never a direction', async () => {
  const ui = boot(workerAnswer());
  const panel = ui.doc.getElementById('sig');
  ui.window.__md.mountSignalsPanel(panel);
  await waitFor(() => /md-confluence-v1/.test(text(panel)), 'signal service status');
  assert.match(text(panel), /press Analyse/, 'empty state before the first run');
  const input = panel.querySelector('input[aria-label="Markets"]');
  const setter = Object.getOwnPropertyDescriptor(ui.window.HTMLInputElement.prototype, 'value').set;
  setter.call(input, 'EURUSD,GER40');
  input.dispatchEvent(new ui.window.Event('input', { bubbles: true }));
  button(panel, 'Analyse').click();
  await waitFor(() => panel.querySelectorAll('tbody tr').length === 2, 'two result rows');
  const rows = [...panel.querySelectorAll('tbody tr')].map(text);
  assert.ok(rows.every((r) => !/\b(Buy|Sell)\b/.test(r)), 'no direction from unavailable data: ' + rows.join(' | '));
  assert.ok(rows.every((r) => /unavailable/i.test(r)), 'rows say the data is unavailable: ' + rows.join(' | '));
  assert.ok(ui.requests.some((p) => p.startsWith('/api/signals?') && /symbols=EURUSD(%2C|,)GER40/.test(p)), ui.requests.join(', '));
  assert.deepEqual(ui.problems, []);
  ui.window.close();
});

test('signals panel: a hanging analysis can be cancelled and the panel stays usable', async () => {
  const real = workerAnswer();
  const ui = boot((url, init, n, u) => (u.pathname === '/api/signals' && u.search ? new Promise(() => {}) : real(url, init)));
  const panel = ui.doc.getElementById('sig');
  ui.window.__md.mountSignalsPanel(panel);
  await waitFor(() => /md-confluence-v1/.test(text(panel)), 'signal service status');
  button(panel, 'Analyse').click();
  await waitFor(() => button(panel, 'Cancel'), 'cancel button while analysing');
  assert.equal(button(panel, 'Analysing…').disabled, true);
  button(panel, 'Cancel').click();
  await waitFor(() => button(panel, 'Analyse') && !button(panel, 'Cancel'), 'idle again after cancel');
  assert.match(text(panel), /press Analyse/);
  assert.deepEqual(ui.problems, []);
  ui.window.close();
});

test('signals panel: rate limiting is explained and retryable', async () => {
  const real = workerAnswer();
  const ui = boot((url, init, n, u) => (u.pathname === '/api/signals' && u.search ? json({ error: 'rate_limited' }, 429) : real(url, init)));
  const panel = ui.doc.getElementById('sig');
  ui.window.__md.mountSignalsPanel(panel);
  await waitFor(() => /md-confluence-v1/.test(text(panel)), 'signal service status');
  button(panel, 'Analyse').click();
  const alert = await waitFor(() => panel.querySelector('[role="alert"]'), 'rate-limit alert');
  assert.match(text(alert), /Too many requests/);
  assert.ok(button(alert, 'Retry'));
  ui.window.close();
});
