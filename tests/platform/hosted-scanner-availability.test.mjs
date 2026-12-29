import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createReadOnlyWorker } from '../../cloudflare/worker.js';
import { mountSniperSignalPanel } from '../../src/snipersignalpanel.js';

/*
 * Phase 10 (hosted honesty): an ephemeral Worker has no durable scanner, so
 * the durable-signal APIs must say so explicitly — never a bare 404, never a
 * fake "running" state. The PC panel keeps its honest unavailable wording
 * and now carries the same explicit sentence.
 */

const ORIGIN = 'https://aurum-staging.example';
const SHELL_HTML = '<!doctype html><title>app shell</title>';

function workerSetup() {
  const worker = createReadOnlyWorker({
    requestImpl: async () => { throw new Error('stub provider is offline'); },
    fetchImpl: async () => { throw new Error('stub provider is offline'); },
    log: () => {}
  });
  const allow = { limit: async () => ({ success: true }) };
  const env = {
    ASSETS: { fetch: async () => new Response(SHELL_HTML, { headers: { 'content-type': 'text/html; charset=utf-8' } }) },
    AURUM_SIGNAL_LIMITER: allow,
    AURUM_MARKET_LIMITER: allow
  };
  const send = (path, init = {}) => worker.fetch(new Request(ORIGIN + path, init), env);
  return { send };
}

test('Worker answers durable-scanner APIs with 503 + CONTINUOUS SCANNER NOT AVAILABLE detail', async () => {
  const { send } = workerSetup();
  for (const [method, path] of [
    ['GET', '/api/sniper/signals/status'],
    ['GET', '/api/sniper/signals/snapshot'],
    ['GET', '/api/sniper/signals/history'],
    ['POST', '/api/sniper/signals/config'],
    ['GET', '/api/sniper/signals']
  ]) {
    const res = await send(path, { method });
    assert.equal(res.status, 503, method + ' ' + path);
    const body = await res.json();
    assert.equal(body.error, 'DURABLE_SCANNER_UNAVAILABLE');
    assert.equal(body.detail, 'CONTINUOUS SCANNER NOT AVAILABLE IN THIS ENVIRONMENT');
    assert.equal(body.supported, false);
    assert.equal(body.mode, 'SIGNALS_ONLY');
    assert.equal(body.executionEnabled, false);
    assert.equal(body.executionAvailable, false);
  }
});

test('Worker health stays honest and read-only alongside the scanner refusal', async () => {
  const { send } = workerSetup();
  const res = await send('/api/sniper/command/health');
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.mode, 'ANALYSIS_ONLY');
  assert.equal(body.executionEnabled, false);
});

const flush = async () => { for (let i = 0; i < 100; i++) await Promise.resolve(); };

test('panel unavailable state shows the explicit continuous-scanner sentence and cannot fake RUNNING', async () => {
  const dom = new JSDOM('<section></section>');
  const root = dom.window.document.querySelector('section');
  const panel = mountSniperSignalPanel({ root, request: async () => new Response('{}', { status: 503 }) });
  try {
    await flush();
    const text = root.querySelector('[data-signals="connection"]').textContent;
    assert.match(text, /Durable scanner unavailable/);
    assert.match(text, /CONTINUOUS SCANNER NOT AVAILABLE IN THIS ENVIRONMENT/);
    assert.doesNotMatch(text, /Stream connected/);
    assert.equal(root.querySelector('[data-signals="toggle"]').disabled, true);
    assert.equal(root.querySelectorAll('tbody tr').length, 0);
  } finally { panel.dispose(); dom.window.close(); }
});
