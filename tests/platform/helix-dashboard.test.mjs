import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { HELIX_INSTRUMENTS, HELIX_SIGNALS, initHelix, isHelixRoute } from '../../src/helix/helix.js';

const shell = '<!doctype html><html><head><title>Shelricktech — Trading Workspace</title></head><body><div id="helixDashboard" hidden></div><div id="authScreen"><a href="#/helix" data-helix-open>Open HELIX</a></div><div id="appShell"><button data-view="overview">Overview</button></div></body></html>';

function setup(url = 'https://example.test/#/helix') {
  const dom = new JSDOM(shell, { url });
  const { window } = dom;
  window.scrollTo = () => {};
  window.HTMLElement.prototype.scrollIntoView = () => {};
  const calls = [];
  const controller = initHelix({ doc: window.document, win: window, onWorkspace: (hash) => calls.push(hash) });
  return { dom, window, document: window.document, controller, calls };
}

function click(document, selector) {
  const button = document.querySelector(selector);
  assert.ok(button, selector);
  button.dispatchEvent(new document.defaultView.MouseEvent('click', { bubbles: true, cancelable: true }));
  return button;
}

function key(window, value, modifiers = {}) {
  window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: value, bubbles: true, ...modifiers }));
}

test('HELIX routes are separate from explicit workspace and PC routes', () => {
  for (const url of ['https://5173-demo.e2b.app/', 'https://5173-demo.e2b.app/#', 'http://localhost:5173/', 'http://127.0.0.1:5173/', 'https://x.test/#/helix', 'https://x.test/#/helix/', 'https://x.test/helix', 'https://x.test/helix/', 'https://x.test/app#/helix']) assert.equal(isHelixRoute(new URL(url)), true, url);
  for (const url of ['https://x.test/', 'https://x.test/#', 'https://x.test/#/overview', 'https://x.test/#/markets', 'https://x.test/#section', 'https://x.test/app', 'https://x.test/index.html', 'https://x.test/helix#/overview', 'http://127.0.0.1:8788/', 'https://aurum-test.workers.dev/']) assert.equal(isHelixRoute(new URL(url)), false, url);
});

test('the home view renders HELIX, sample data and the six reference signals without a fetch', () => {
  const { dom, window, document, controller } = setup();
  let network = 0;
  window.fetch = () => { network++; throw new Error('HELIX must not fetch'); };
  assert.equal(controller.isActive(), true);
  assert.equal(document.body.dataset.helixActive, 'true');
  assert.equal(document.title, 'HELIX — SteelySystems Trading Dashboard');
  assert.equal(document.querySelector('#helixDashboard').hidden, false);
  assert.match(document.querySelector('.hx-brand-name').textContent, /HELIX/);
  assert.match(document.querySelector('.hx-brand-sub').textContent, /STEELYSYSTEMS/);
  assert.match(document.querySelector('.hx-feed-label').textContent, /SAMPLE DATA/);
  assert.match(document.querySelector('.hx-feed-label').title, /not a live feed/);
  assert.equal(document.querySelectorAll('.hx-feed-item').length, 6);
  assert.equal(document.querySelector('[data-helix-count]').textContent, '6 signals');
  assert.equal(document.querySelectorAll('.hx-confidence-row').length, 4);
  assert.equal(document.querySelector('.hx-gauge').getAttribute('aria-label'), 'Master conviction: 8.2 out of 10');
  assert.equal(document.querySelector('[data-helix-field="entry"]').textContent, '26,825');
  assert.equal(document.querySelector('[data-helix-field="t1"]').textContent, '19,500');
  assert.equal(document.querySelector('[data-helix-field="t2"]').textContent, '27,500');
  assert.equal(document.querySelector('[data-helix-field="stop"]').textContent, '26,600');
  assert.equal(network, 0);
  assert.equal(document.querySelector('.hx-brand a a'), null, 'brand and workspace links are not nested');
  dom.window.close();
});

test('filters, clear and restore update the feed and accessible count', () => {
  const { dom, document } = setup();
  click(document, '[data-helix-filter="GEX"]');
  assert.equal(document.querySelectorAll('.hx-feed-item').length, 2);
  assert.equal(document.querySelector('[data-helix-count]').textContent, '2 signals');
  assert.equal(document.querySelector('[data-helix-filter="GEX"]').getAttribute('aria-pressed'), 'true');
  assert.equal(document.querySelector('[data-helix-filter="ALL"]').getAttribute('aria-pressed'), 'false');
  click(document, '[data-helix-filter="FLOW"]');
  assert.equal(document.querySelectorAll('.hx-feed-item').length, 1);
  assert.match(document.querySelector('.hx-feed-item').textContent, /S2 IB Extension/);
  click(document, '[data-helix-action="clear"]');
  assert.equal(document.querySelector('[data-helix-count]').textContent, '0 signals');
  assert.match(document.querySelector('.hx-empty').textContent, /No signals to display/);
  click(document, '[data-helix-action="restore"]');
  assert.equal(document.querySelectorAll('.hx-feed-item').length, 6);
  assert.equal(document.querySelector('[data-helix-filter="ALL"]').getAttribute('aria-pressed'), 'true');
  dom.window.close();
});

test('instrument selection updates parameters, component values and the gauge consistently', () => {
  const { dom, document } = setup();
  click(document, '[data-helix-instrument="ES"]');
  assert.equal(document.querySelector('[data-helix-symbol]').textContent, 'ES');
  assert.equal(document.querySelector('[data-helix-field="entry"]').textContent, HELIX_INSTRUMENTS.ES.entry);
  assert.equal(document.querySelector('[data-helix-field="rr"]').textContent, '1:2.00');
  assert.equal(document.querySelector('[data-helix-score]').textContent, '7.6');
  assert.equal(document.querySelector('.hx-gauge').getAttribute('aria-label'), 'Master conviction: 7.6 out of 10');
  assert.equal(document.querySelector('[data-helix-gauge="progress"]').getAttribute('stroke-dasharray'), '76 100');
  assert.equal(document.querySelector('[data-component="0"] .hx-component-value').textContent, '7.2');
  assert.equal(document.querySelector('[data-helix-instrument="ES"]').getAttribute('aria-pressed'), 'true');
  click(document, '[data-helix-instrument="MNQ"]');
  assert.equal(document.querySelector('[data-helix-symbol]').textContent, 'MNQ');
  assert.equal(document.querySelector('[data-helix-field="entry"]').textContent, '26,825');
  assert.equal(document.querySelector('[data-helix-instrument="ES"]').getAttribute('aria-pressed'), 'false');
  dom.window.close();
});

test('local display controls, drawer, keyboard and toast are usable', () => {
  const { dom, window, document } = setup();
  const root = document.querySelector('#helixDashboard');
  click(document, '[data-helix-action="focus"]');
  assert.equal(root.dataset.focus, 'true');
  assert.equal(document.querySelector('[data-helix-action="focus"]').getAttribute('aria-pressed'), 'true');
  click(document, '[data-helix-action="brightness"]');
  assert.equal(root.dataset.bright, 'true');
  click(document, '[data-helix-action="density"]');
  assert.equal(root.dataset.density, 'large');
  click(document, '[data-helix-action="layout"]');
  assert.equal(root.dataset.layout, 'stack');
  click(document, '[data-helix-action="pulse"]');
  assert.equal(document.querySelector('[data-helix-pulse-text]').hidden, true);
  assert.equal(document.querySelector('[data-helix-action="pulse"]').getAttribute('aria-expanded'), 'false');
  click(document, '[data-helix-panel="help"]');
  assert.equal(document.querySelector('.hx-drawer').hidden, false);
  assert.equal(document.querySelector('#hxDrawerTitle').textContent, 'About HELIX');
  assert.match(document.querySelector('[data-helix-drawer-body]').textContent, /No broker connection or order placement/);
  key(window, 'Escape');
  assert.equal(document.querySelector('.hx-drawer').hidden, true);
  key(window, 'k', { ctrlKey: true });
  assert.equal(document.querySelector('#hxDrawerTitle').textContent, 'Command palette');
  click(document, '[data-helix-action="close-drawer"]');
  click(document, '[data-helix-action="dismiss-toast"]');
  assert.equal(document.querySelector('.hx-toast').hidden, true);
  dom.window.close();
});

test('opening and leaving HELIX preserves the original shell and restores its title', () => {
  const { dom, window, document, controller, calls } = setup('https://example.test/#/overview');
  assert.equal(controller.isActive(), false);
  assert.equal(document.querySelector('#helixDashboard').hidden, true);
  click(document, '#authScreen [data-helix-open]');
  assert.equal(window.location.hash, '#/helix');
  assert.equal(controller.isActive(), true);
  click(document, '.hx-brand [data-helix-exit]');
  assert.equal(window.location.hash, '#/overview');
  assert.equal(controller.isActive(), false);
  assert.equal(document.querySelector('#helixDashboard').hidden, true);
  assert.equal(document.body.hasAttribute('data-helix-active'), false);
  assert.equal(document.title, 'Shelricktech — Trading Workspace');
  assert.deepEqual(calls, ['#/overview']);
  assert.equal(document.querySelector('#appShell button').dataset.view, 'overview');
  dom.window.close();
});

test('the application shell exposes the separate view without changing the canonical workspace navigation', () => {
  const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  assert.match(html, /id="helixDashboard" class="helix-dashboard" hidden/);
  assert.match(html, /href="\/src\/helix\/helix\.css"/);
  assert.match(html, /id="guestBtn"[^>]*>[^<]+<\/button>\s*<a class="helix-entry helix-auth-entry" href="#\/helix" data-helix-open/);
  assert.match(html, /<\/nav>\s*<a class="helix-entry" href="#\/helix" data-helix-open/);
  assert.match(html, /id="view-overview"/);
  assert.equal(HELIX_SIGNALS.length, 6);
  assert.deepEqual(Object.keys(HELIX_INSTRUMENTS), ['NQ', 'ES', 'MNQ', 'MES']);
});
