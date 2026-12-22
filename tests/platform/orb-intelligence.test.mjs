/*
 * ORB Intelligence panel (src/orbintelligence.js) under jsdom.
 *
 * The payload is not a mock: it is produced by the real engines the server
 * mounts (analyzeCombined + buildSignalCard + resolveSessionWindows), so the
 * panel is checked against the contract it will actually receive. Checks:
 * every section renders, levels come from the engine and nowhere else,
 * uncomputed fields are named as missing instead of guessed, hostile strings
 * are escaped, a failed read clears the previous reading, the panel requests
 * only /api/orb/* read routes, and no order-placing language appears in the
 * markup, the static page or the wiring in index.html / src/main.js.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { analyzeCombined, buildSignalCard, REQUIRED_FIELDS } from '../../server/lib/orbsmc/index.js';
import { resolveSessionWindows, currentSessionLabel } from '../../server/lib/orb/sessions.js';
import { runOrbSmcBacktest } from '../../server/lib/orbsmc/backtest.js';
import { combinedOrbSmcSeries, dailySeries, flatSeries } from '../../server/tests/helpers/orb-fixtures.mjs';
import {
  mountOrbPanel, orbViewModel, orbPanelHtml, safeReason,
  ORB_UI_VERSION, ORB_UI_DISCLAIMERS, ORB_PANEL_SECTIONS
} from '../../src/orbintelligence.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const htmlFile = readFileSync(join(root, 'index.html'), 'utf8');
const mainFile = readFileSync(join(root, 'src/main.js'), 'utf8');

const DAY = Date.UTC(2026, 9, 14, 0, 0, 0);
const INST = { s: 'EUR/USD', c: 'forex', d: 5 };
const OPTS = { symbol: 'EUR/USD', instrument: INST, granularitySec: 300, durations: [15], sessionId: 'london', tickSize: 0.00001, decimals: 5 };

function realPayload() {
  const london = resolveSessionWindows(INST, DAY).windows.find((w) => w.id === 'london');
  const f = combinedOrbSmcSeries({ anchorSec: london.openSec, base: 1.08 });
  const args = Object.assign({}, OPTS, {
    candles: f.candles, anchorSec: london.openSec,
    nowSec: f.candles[f.candles.length - 1].time,
    daily: dailySeries({ endSec: london.openSec, count: 260, base: 1.078 })
  });
  const combined = analyzeCombined(args);
  const card = buildSignalCard(combined, { nowSec: args.nowSec, sourceModule: 'Backtesting Lab' });
  const atSec = london.openSec + 3600; /* one hour into the London window */
  /* exactly what POST /api/orb/combined answers */
  return {
    payload: { symbol: 'EUR/USD', category: 'forex', source: 'fixture feed', combined, card, analysisOnly: true, executionImplied: false },
    /* exactly what POST /api/orb/sessions answers for the same instrument */
    sessions: {
      symbol: 'EUR/USD', category: 'forex', atSec, ok: true,
      current: currentSessionLabel(INST, atSec),
      windows: resolveSessionWindows(INST, DAY).windows,
      definition: resolveSessionWindows(INST, DAY).definition,
      date: '2026-10-14', analysisOnly: true
    },
    combined, card, london
  };
}

const R = realPayload();
const ORDER_WORDS = /\b(place (an? )?order|buy now|sell now|execute (the |a )?(trade|order)|open (a|the) (position|trade)|auto[- ]?trad(e|ing)|one[- ]click|dealing desk instruction)\b/i;

/* --------------------------------------------------- 1) view model */

test('a real engine read fills every section of the panel', () => {
  const vm = orbViewModel({ combined: R.payload, sessions: R.sessions, status: 'ready' });
  assert.equal(vm.version, ORB_UI_VERSION);
  assert.equal(vm.state, 'ready');
  assert.equal(vm.symbol, 'EUR/USD');
  const present = vm.sections.filter((s) => s.present).map((s) => s.id);
  for (const id of ['classification', 'sessions', 'range', 'breakouts', 'bias', 'smc', 'card', 'evidence']) {
    assert.ok(present.includes(id), 'section should be present: ' + id + ' — got ' + present.join(','));
  }
  assert.deepEqual(ORB_PANEL_SECTIONS.slice(0, 3), ['status', 'classification', 'sessions']);
  assert.equal(vm.analysisOnly, true);
  assert.ok(vm.badges.some((b) => b.key === 'mode' && /analysis only/i.test(b.label)));
});

test('the range levels are the engines, untouched', () => {
  const vm = orbViewModel({ combined: R.payload, sessions: R.sessions, status: 'ready' });
  const range = R.combined.orb.ranges[0].range;
  assert.equal(vm.range.high, range.high, 'ORH must not be rounded or recomputed');
  assert.equal(vm.range.low, range.low);
  assert.equal(vm.range.midpoint, range.midpoint);
  assert.equal(vm.range.durationMinutes, 15);
  assert.equal(vm.range.widthPct, range.widthPct);
  assert.ok(vm.range.quality, 'quality is part of the range block');
  assert.equal(vm.range.quality.reliable, R.combined.orb.ranges[0].quality.reliable);
});

test('sessions are resolved through the engine clock, not a hard-coded hour', () => {
  const vm = orbViewModel({ combined: R.payload, sessions: R.sessions, status: 'ready' });
  const london = vm.sessions.windows.find((w) => w.id === 'london');
  const tokyo = vm.sessions.windows.find((w) => w.id === 'asian');
  assert.equal(vm.sessions.current, 'London', 'the panel shows the label the engine resolved for that second');
  assert.equal(london.openLocal, '08:00', '08:00 London wall time');
  assert.equal(london.openUtc, '07:00Z', 'which is 07:00Z while British Summer Time is active');
  assert.equal(london.dst, true);
  assert.equal(london.active, true);
  assert.equal(tokyo.openLocal, '09:00');
  assert.equal(tokyo.openUtc, '00:00Z');
  assert.equal(tokyo.dst, false, 'Japan has no daylight saving, so its offset is stated as standard');
  assert.equal(tokyo.active, false);
});

test('the breakout ladder reports the same counts the engine kept', () => {
  const vm = orbViewModel({ combined: R.payload, sessions: R.sessions, status: 'ready' });
  const b = R.combined.orb.ranges[0].breakouts;
  assert.equal(vm.breakouts.attempts, b.breakouts.length);
  assert.equal(vm.breakouts.confirmed, b.counts.confirmed);
  assert.equal(vm.breakouts.wickOnly, b.counts.wickOnly);
  assert.equal(vm.breakouts.failed, b.counts.failed);
  assert.ok(vm.breakouts.ladder.length, 'at least one attempt is listed with its level and extreme');
  assert.ok(vm.breakouts.ladder.every((x) => x.time.endsWith('Z')));
});

test('the SMC block is kept separate from the ORB block and names the sequence state', () => {
  const vm = orbViewModel({ combined: R.payload, sessions: R.sessions, status: 'ready' });
  assert.equal(vm.smc.best.status, R.combined.smc.setups[0].status);
  assert.equal(vm.classification.code, 'COMBINED_ORB_SMC');
  assert.equal(vm.classification.agreement, 'ALIGNED');
  assert.equal(vm.smc.funnel.length, R.combined.smc.setups[0].sequence.stages.length, 'every mandatory stage is listed');
  assert.ok(vm.smc.funnel.some((s) => s.satisfied));
  assert.ok(vm.smc.plan, 'a confirmed sequence carries its plan');
  assert.equal(vm.smc.plan.stop, R.combined.smc.setups[0].plan.stop);
});

test('card fields the engine did not compute are named missing, never guessed', () => {
  const vm = orbViewModel({ combined: R.payload, sessions: R.sessions, status: 'ready' });
  assert.deepEqual(vm.card.missing.slice().sort(), R.card.missing.slice().sort());
  const missing = vm.card.fields.filter((f) => f.missing);
  for (const f of missing) assert.equal(f.value, 'not available', f.key + ' must not be shown as 0 or blank');
  const withValue = vm.card.fields.filter((f) => !f.missing);
  assert.ok(withValue.length > 8, 'a confirmed sequence fills most of the card');
  assert.ok(R.card.tp3 === null && vm.card.fields.find((f) => f.key === 'tp3').missing, 'TP3 is only listed when the engine found pools for it');
  for (const field of REQUIRED_FIELDS) assert.ok(!/^_/.test(field));
  assert.match(vm.card.fields.find((f) => f.key === 'direction').value, /^(BUY|SELL|not available)$/, 'direction is an evidence label');
});

test('validation renders out-of-sample only, with the small-sample warning verbatim', () => {
  const series = flatSeries({ startSec: Math.floor(DAY / 1000) - 2400 * 300, count: 2400, base: 1.08 });
  const step = Math.round((series[1].time - series[0].time) || 300);
  const report = runOrbSmcBacktest({
    symbol: 'EUR/USD', instrument: INST, candles: series, granularitySec: step,
    durations: [15], methods: ['CLOSE'], strategies: ['ORB'], folds: 2, stepBars: 3, warmup: 240, holdBars: 8,
    nowSec: series[series.length - 1].time
  });
  const vm = orbViewModel({ combined: R.payload, sessions: R.sessions, validation: report, status: 'ready' });
  assert.ok(vm.sections.find((s) => s.id === 'validation').present);
  assert.ok(vm.validation.rows.length >= 1);
  const html = orbPanelHtml(vm);
  assert.ok(/out-of-sample/i.test(html));
  assert.ok(!/in-sample trades|selected from this fold/i.test(html), 'no in-sample figure is presented as a result');
  const warned = vm.validation.rows.find((r) => r.warning);
  if (warned) assert.match(html.replace(/&/g, '&').replace(/</g, '<'), new RegExp(warned.warning.slice(0, 40).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), 'the engine warning is shown, not dropped');
  assert.match(html, /stop is always resolved before the target/, 'the conservative resolution rule is stated');
});

test('hostile text from the API cannot escape into markup', () => {
  const evil = JSON.parse(JSON.stringify({ symbol: '<img src=x onerror=alert(1)>', combined: R.combined, card: R.card }));
  evil.combined.classification = 'X<script>bad()</script>';
  evil.combined.reasons = ['<svg onload=alert(2)>'];
  evil.combined.orb.ranges[0].breakouts.breakouts[0].evidence = '</b><b id="pwned">x';
  evil.card.tp1 = 'javascript:alert(3)';
  const vm = orbViewModel({ combined: { symbol: evil.symbol, combined: evil.combined, card: evil.card, analysisOnly: true }, sessions: R.sessions, status: 'ready' });
  const html = orbPanelHtml(vm);
  /* parse it the way a browser would: markup that got through shows up as nodes */
  const doc = new JSDOM('<body><div id="c"></div></body>').window.document;
  const c = doc.getElementById('c');
  c.innerHTML = html;
  assert.equal(c.querySelectorAll('script').length, 0, 'no script element was created');
  assert.equal(c.querySelectorAll('img,svg,iframe,object').length, 0, 'no embedded element was created');
  assert.equal(c.querySelector('#pwned'), null, 'an id cannot be injected through evidence text');
  assert.ok(c.textContent.includes('<img src=x onerror=alert(1)>'), 'the hostile string is still readable as text');
  assert.ok(c.textContent.includes('X<script>bad()</script>'), 'a hostile classification is shown, not parsed');
  assert.equal((html.match(/href="javascript:/i) || []).length, 0);
  assert.ok(!/<b[^>]*><\/b>/.test(html), 'no attribute context was opened by unbalanced input');
});

test('a failed read shows the reason and clears the previous reading', () => {
  const vm = orbViewModel({ status: 'error', message: 'not enough closed candles were available for a range' });
  const html = orbPanelHtml(vm);
  assert.match(html, /The reading failed/);
  assert.match(html, /not enough closed candles/);
  assert.ok(!/class="oi-sec"/.test(html), 'no stale levels, badges or classifications survive a failure');
  assert.match(html, /no level, no classification and no fallback estimate/);
});

test('the standing disclaimers are always rendered', () => {
  const html = orbPanelHtml(orbViewModel({ combined: R.payload, sessions: R.sessions, status: 'ready' }));
  for (const line of ORB_UI_DISCLAIMERS) assert.ok(html.includes(line), line);
  assert.match(html, /not a probability of profit/);
});

test('no order-placing language appears anywhere in the panel', () => {
  const html = orbPanelHtml(orbViewModel({ combined: R.payload, sessions: R.sessions, status: 'ready' }));
  assert.ok(!ORDER_WORDS.test(html), html.match(ORDER_WORDS));
  const validationHtml = orbPanelHtml(orbViewModel({
    combined: R.payload, sessions: R.sessions, status: 'ready',
    validation: { status: 'OK', guards: { lookAhead: 'a', leakage: 'b', survivorship: 'c' }, resolutionRule: 'd', configurations: [{ configuration: { strategy: 'ORB', durationMinutes: 15, confirmMethod: 'CLOSE' }, metricsOos: { trades: 4, winRatePct: 50, expectancyR: 0.2, maxDrawdownR: -1 }, warning: 'Only 4 out-of-sample trades.' }] }
  }));
  assert.ok(!ORDER_WORDS.test(validationHtml));
  assert.ok(!ORDER_WORDS.test(orbPanelHtml(orbViewModel({ status: 'idle' }))));
});

test('the classification block shows the label with the reasons that produced it', () => {
  const vm = orbViewModel({ combined: R.payload, sessions: R.sessions, status: 'ready' });
  const html = orbPanelHtml(vm);
  assert.match(html, /id="oi-classification"/);
  assert.match(html, /COMBINED_ORB_SMC/);
  assert.match(html, /ENGINES|Engines/, 'the agreement between the two engines is stated');
  assert.match(html, /Setup <span class="mono">/);
  for (const reason of vm.classification.reasons.slice(0, 3)) {
    assert.ok(html.includes(reason.slice(0, 30).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])), 'reason text is rendered: ' + reason.slice(0, 40));
  }
  const idle = orbPanelHtml(orbViewModel({ status: 'idle' }));
  assert.match(idle, /No reading yet/);
  assert.ok(!/oi-sec oi-status[^]*COMBINED/.test(idle));
});

test('an empty validation result reports nothing as a result', () => {
  const html = orbPanelHtml(orbViewModel({
    combined: R.payload, sessions: R.sessions, status: 'ready',
    validation: { status: 'INSUFFICIENT_HISTORY', required: 900, supplied: 240, configurations: [] }
  }));
  assert.match(html, /No configuration produced out-of-sample trades \(INSUFFICIENT_HISTORY\)/);
  assert.match(html, /Nothing is reported as a result/);
  assert.ok(!/Expectancy R/.test(html), 'no metric table is drawn for a run that produced no trades');
});

test('overlapping sessions are named rather than blended into one range', () => {
  const overlapping = Object.assign({}, R.sessions, { current: { label: 'London', overlaps: ['london', 'newyork'] } });
  const vm = orbViewModel({ combined: R.payload, sessions: overlapping, status: 'ready' });
  assert.deepEqual(vm.sessions.overlaps, ['london', 'newyork']);
  assert.equal(vm.sessions.current, 'London');
  const html = orbPanelHtml(vm);
  assert.match(html, /Sessions overlap here: london, newyork/);
  assert.match(html, /not to an average of them/);
});

test('a printed price keeps the decimals that matter, on both scales', () => {
  const html = orbPanelHtml(orbViewModel({ combined: R.payload, sessions: R.sessions, status: 'ready' }));
  const range = R.combined.orb.ranges[0].range;
  assert.ok(html.includes(range.high.toFixed(5)), 'an FX-scale quote is printed to five decimals, not two: ' + range.high);
  assert.ok(html.includes(range.low.toFixed(5)), 'and so is the other side of the range');
  const gold = JSON.parse(JSON.stringify(R.payload));
  gold.combined.orb.ranges[0].range.high = 2031.47;
  gold.combined.orb.ranges[0].range.low = 2028.11;
  const gh = orbPanelHtml(orbViewModel({ combined: gold, sessions: R.sessions, status: 'ready' }));
  assert.ok(gh.includes('2031.470') || gh.includes('2031.47'), 'a metal quote is printed at its own scale');
  assert.ok(!/\b2031\.4700000/.test(gh), 'and not with six digits of noise');
});

/* --------------------------------------------------- 2) mounting */

const dom = new JSDOM('<!doctype html><html><body><section class="view active" id="view-state"><div id="orbIntelRoot"></div></section></body></html>', { url: 'http://127.0.0.1:8788/app' });
for (const key of ['window', 'document', 'HTMLElement', 'Element', 'Node', 'Event']) Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true, writable: true });

test('mountOrbPanel paints the sections into the host and re-reads on a control change', async () => {
  const host = dom.window.document.getElementById('orbIntelRoot');
  const asked = [];
  const panel = mountOrbPanel(host, {
    symbols: () => [{ s: 'EUR/USD', n: 'Euro / US Dollar' }, { s: 'XAU/USD', n: 'Gold' }],
    post: async (path, body) => {
      asked.push([path, body.symbol, body.timeframe, JSON.stringify(body.durations || body.durationMinutes || null)]);
      if (path === '/api/orb/sessions') return R.sessions;
      if (path === '/api/orb/backtest') return { status: 'INSUFFICIENT_HISTORY', configurations: [] };
      return R.payload;
    }
  });
  assert.ok(host.classList.contains('oi-root'));
  assert.ok(host.querySelector('#oiSym'), 'instrument selector');
  assert.equal(host.querySelectorAll('#oiSym option').length, 2);
  assert.ok(host.querySelector('#oiValidate'), 'validation control');
  await panel.read();
  assert.ok(host.querySelector('#oi-range'), 'range section mounted');
  assert.ok(host.querySelector('#oi-sessions'));
  assert.ok(host.querySelector('#oi-card'));
  assert.equal(host.querySelectorAll('#oi-missing').length, host.querySelector('#oi-missing') ? 1 : 0);
  assert.match(host.querySelector('#oiFeed').textContent, /EUR\/USD/);
  assert.deepEqual(asked.map((a) => a[0]).filter((p) => p === '/api/orb/combined').length, 1, 'one combined read per refresh');
  assert.ok(asked.every((a) => /^\/api\/orb\//.test(a[0])), 'the panel only ever calls the ORB routes: ' + asked.map((a) => a[0]).join(','));
  assert.equal(asked[0][2], '5M', 'chart selector value is sent as the timeframe label');
  assert.equal(host.querySelectorAll('[data-oi-section]').length, host.querySelectorAll('.oi-sec').length);
  const conf = host.querySelector('#oi-confidence');
  assert.ok(conf && /not a probability of profit/.test(conf.textContent));
  host.querySelector('#oiDur').value = '30';
  host.querySelector('#oiDur').dispatchEvent(new dom.window.Event('change'));
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(asked.map((a) => a[0]), ['/api/orb/combined', '/api/orb/sessions', '/api/orb/combined', '/api/orb/sessions']);
  panel.dispose();
  assert.equal(host.innerHTML, '', 'dispose clears the host');
});

test('a transport failure is reported, and no numbers are left on screen', async () => {
  const host = dom.window.document.createElement('div');
  const panel = mountOrbPanel(host, { symbols: () => [{ s: 'EUR/USD' }], post: async (p) => { if (p === '/api/orb/combined') throw new Error('insufficient_history'); return R.sessions; } });
  await panel.read();
  assert.match(host.querySelector('#oiBody').textContent, /The reading failed/);
  assert.match(host.querySelector('#oiBody').textContent, /not enough closed candles/);
  assert.equal(host.querySelector('.oi-sec'), null);
  assert.match(host.querySelector('#oiFeed').textContent, /Reading failed/);
  panel.dispose();
});

test('validate waits for a reading and then adds only the validation section', async () => {
  const host = dom.window.document.createElement('div');
  let n = 0;
  const report = { status: 'OK', guards: { lookAhead: 'x', leakage: 'y', survivorship: 'z' }, resolutionRule: 'stop first', configurations: [{ configuration: { strategy: 'COMBINED', durationMinutes: 15, confirmMethod: 'CLOSE' }, metricsOos: { trades: 3, winRatePct: 33.3, expectancyR: -0.2, maxDrawdownR: -1.4 }, warning: 'Only 3 out-of-sample trades. Below the 30-trade floor this is NOT statistically meaningful and must not be presented as an edge.' }] };
  const panel = mountOrbPanel(host, { symbols: () => [{ s: 'EUR/USD' }], post: async (p) => { if (p === '/api/orb/combined') { n++; return R.payload; } if (p === '/api/orb/backtest') return report; return R.sessions; } });
  await panel.validate();
  assert.equal(n, 0, 'validation refuses to run before the instrument has been read');
  assert.match(host.querySelector('#oiFeed').textContent, /Read the instrument first/);
  await panel.read();
  await panel.validate();
  assert.match(host.querySelector('#oiFeed').textContent, /Validated out-of-sample/);
  const sec = host.querySelector('#oi-validation');
  assert.ok(sec, 'the validation block appears after the call');
  assert.match(sec.textContent, /Only 3 out-of-sample trades/);
  assert.match(sec.textContent, /30-trade floor/, 'the engine warning is repeated, not softened');
  assert.match(sec.textContent, /Resolution rule: stop first/, 'the engine rule is shown as the engine states it');
  assert.match(sec.textContent, /COMBINED/);
  assert.ok(!ORDER_WORDS.test(sec.textContent), 'the validation block places no language of execution');
  await panel.read(); /* a fresh read drops the validation block rather than leaving it looking current */
  assert.equal(host.querySelector('#oi-validation'), null);
  panel.dispose();
});

test('safeReason translates the API codes and never repeats raw text', () => {
  assert.match(safeReason('429 Too Many Requests'), /too many analysis requests/);
  assert.match(safeReason('orb_disabled'), /switched off/);
  assert.match(safeReason('invalid_symbol'), /not recognised/);
  assert.match(safeReason('invalid_granularity'), /not offered/);
  assert.match(safeReason('insufficient_history'), /not enough closed candles/);
  assert.match(safeReason('orb_policy_mismatch'), /analysis-only/);
  assert.ok(safeReason('x'.repeat(400)).length <= 160, 'a raw error cannot be pasted wholesale');
  assert.match(safeReason('orb_upstream_timeout'), /analysis service reported/);
  const secret2 = 'failed for account 12345 / login demo-9';
  assert.ok(!/12345|demo-9/.test(safeReason(secret2)));
  const secret = 'failed for account 12345 / login demo-9 / place order rejected';
  assert.ok(!/12345|demo-9/.test(safeReason(secret)), 'provider detail is not echoed');
});

/* --------------------------------------------------- 3) static wiring */

test('the panel lives inside an existing view and adds no top-level view', () => {
  const open = htmlFile.indexOf('<section class="view" id="view-backtest"');
  const section = htmlFile.slice(htmlFile.indexOf('>', open) + 1, htmlFile.indexOf('</section>', open));
  assert.ok(open > 0);
  assert.ok(section.includes('id="orbIntelHost"'), 'host is inside #view-state');
  assert.ok(section.includes('id="orbIntelRoot"'), 'mount root is inside the host');
  assert.ok(section.includes('id="oiFallback"'), 'a fallback line exists for deployments without the service');
  const inner = section.slice(section.indexOf('>') + 1);
  assert.equal((inner.match(/<section class="view"/g) || []).length, 0, 'no nested view');
  assert.equal((htmlFile.match(/id="view-orb[^"]*"/g) || []).length, 0, 'no new ORB view anywhere in the page');
  assert.equal((htmlFile.match(/id="orbIntelHost"/g) || []).length, 1);
  /* the Market state page keeps its single-control rule untouched */
  const stateOpen = htmlFile.indexOf('<section class="view" id="view-state"');
  const stateSection = htmlFile.slice(stateOpen, htmlFile.indexOf('<!-- ======= SIGNAL ANALYZER', stateOpen));
  assert.ok(!stateSection.includes('orbIntelHost'), 'no ORB panel on the Market state page');
  assert.equal((stateSection.match(/<button/g) || []).length, 1, 'Market state still has exactly its own Read again button');
});

test('the page copy states the analysis-only limits and avoids order language', () => {
  const i = htmlFile.indexOf('id="orbIntelHost"');
  const block = htmlFile.slice(i, htmlFile.indexOf('</style>', i));
  assert.match(block, /analysis only/i);
  assert.match(block, /No order can be placed from this panel/);
  assert.match(block, /never counted as a breakout/);
  assert.match(block, /not a probability of profit/);
  assert.match(block, /no intraday|Index markets that trade close to continuously/, '24/7 products are called out');
  assert.ok(!ORDER_WORDS.test(block.replace(/No order can be placed from this panel/g, '')), block.match(ORDER_WORDS));
  assert.equal((block.match(/<button/g) || []).length, 0, 'the static markup has no button at all');
});

test('main.js mounts the panel on the Backtesting Lab page with the read-only route allowlist', () => {
  assert.ok(mainFile.includes("from './orbintelligence.js'"), 'the module is imported');
  assert.match(mainFile, /case 'backtest': syncOrbIntelligence\('backtest'\); break;/, 'rendered when the backtesting view is shown');
  assert.ok(!/case 'state':[^\n]*syncOrbIntelligence/.test(mainFile), 'the market state page is left alone');
  const fn = mainFile.slice(mainFile.indexOf('function orbIntelPost'), mainFile.indexOf('function ensureOrbIntelligence'));
  assert.match(fn, /\\\/api\\\/orb\\/);
  assert.ok(!/\/api\/(trade|orders|positions|deriv\/buy|deriv\/sell)/.test(fn), 'no trading route is reachable from the panel helper');
  assert.match(mainFile.slice(mainFile.indexOf('function ensureOrbIntelligence'), mainFile.indexOf('function syncOrbIntelligence')), /mountOrbPanel/);
  const sync = mainFile.slice(mainFile.indexOf('function syncOrbIntelligence'), mainFile.indexOf('/* Pro Scalper'));
  assert.match(sync, /view==='backtest'/, 'it only reads while its page is on screen');
  const wiring = mainFile.slice(mainFile.indexOf('function orbIntelPost'), mainFile.indexOf('/* Pro Scalper'));
  assert.ok(!/\bms[A-Z]\w*\b/.test(wiring), 'the panel calls nothing declared in the Market state block: ' + (wiring.match(/\bms[A-Z]\w*\b/g) || []).join(','));
  assert.ok(!/\bmarketState\w*\b/.test(wiring), 'no dependency on the market-state centre either');
});

test('the panel module needs no bundler step and imports nothing', () => {
  const src = readFileSync(join(root, 'src/orbintelligence.js'), 'utf8');
  assert.ok(!/^import /m.test(src), 'a leaf module with no imports');
  assert.ok(!/require\(/.test(src));
  assert.match(src, /export function mountOrbPanel/);
  assert.match(src, /export function orbViewModel/);
  assert.match(src, /export function orbPanelHtml/);
  assert.match(src, /export const ORB_UI_VERSION/);
});

test('the engines are used, never duplicated in the browser module', () => {
  const src = readFileSync(join(root, 'src/orbintelligence.js'), 'utf8');
  for (const local of ['function computeOpeningRange', 'function analyzeBreakouts', 'function detectBos', 'function analyzeSmcFlow', 'function buildSignalCard']) {
    assert.ok(!src.includes(local), 'the panel must not re-implement ' + local);
  }
  assert.ok(!/new Date\(\)\.getTime\(\)/.test(src), 'no clock of its own: every timestamp comes from the payload');
});
