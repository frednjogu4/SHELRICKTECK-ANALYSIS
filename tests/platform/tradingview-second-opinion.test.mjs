/*
 * TradingView second opinion: TradingView's free Technical Analysis widget beside the
 * Signal Analyzer, following the analyzer's market and timeframe. It is a cross-origin
 * display only: the app never reads the rating and it never feeds an app signal.
 * Also covers the embed form shared by the TradingView news and calendar widgets.
 */
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { SA_TIMEFRAMES } from '../../src/signalanalyzermodel.js';
import { mountSignalAnalyzer } from '../../src/signalanalyzer.js';

const root = new URL('../../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const html = read('index.html');
const main = read('src/main.js');

/* src/tradingview.js uses the page globals; load it inside a jsdom window. */
async function withDom(fn, { theme = 'dark' } = {}) {
  const dom = new JSDOM('<!doctype html><html><body><div id="host" style="height:460px"></div><div id="news"></div><div id="cal"></div></body></html>', { url: 'http://127.0.0.1:8788/app' });
  const saved = { window: globalThis.window, document: globalThis.document };
  globalThis.window = dom.window; globalThis.document = dom.window.document;
  dom.window.document.documentElement.setAttribute('data-theme', theme);
  mock.timers.enable({ apis: ['setTimeout'] }); /* the 15 s load watchdog runs on demand */
  try {
    const tv = await import('../../src/tradingview.js?second-opinion=' + Math.random());
    return await fn(tv, dom.window.document, dom);
  } finally {
    mock.timers.reset();
    globalThis.window = saved.window; globalThis.document = saved.document;
    dom.window.close();
  }
}
const embed = (host) => host.querySelector('script[src*="embed-widget-technical-analysis.js"]');

test('every Signal Analyzer timeframe has a TradingView rating interval', async () => {
  await withDom((tv) => {
    for (const tf of Object.keys(SA_TIMEFRAMES)) assert.ok(tv.TA_INTERVALS[tf], tf + ' is mapped');
    assert.deepEqual({ ...tv.TA_INTERVALS }, { M1: '1m', M5: '5m', M15: '15m', M30: '30m', H1: '1h', H2: '2h', H4: '4h', D1: '1D' });
    assert.equal(tv.TA_WIDGET_URL, 'https://s3.tradingview.com/external-embedding/embed-widget-technical-analysis.js');
  });
});

test('the rating widget uses TradingView\'s documented embed form for the analyzer\'s market and timeframe', async () => {
  await withDom((tv, doc) => {
    const host = doc.getElementById('host');
    assert.equal(tv.mountTechnicalAnalysis(host, 'XAU/USD', 'M15'), 'MOUNTED');
    const script = embed(host);
    assert.ok(script, 'embed script present');
    assert.equal(script.async, true);
    const config = JSON.parse(script.text);
    assert.equal(config.symbol, tv.tvSymbol('XAU/USD'));
    assert.equal(config.interval, '15m');
    assert.equal(config.displayMode, 'multiple', 'summary, oscillators and moving averages');
    assert.equal(config.showIntervalTabs, true);
    assert.equal(config.colorTheme, 'dark');
    assert.ok(host.querySelector('.tradingview-widget-container .tradingview-widget-container__widget'));
    assert.equal(host.querySelectorAll('script[type="application/json"]').length, 0, 'no separate JSON element (TradingView ignores it)');
    /* same market, timeframe and theme: nothing reloads */
    assert.equal(tv.mountTechnicalAnalysis(host, 'XAU/USD', 'M15'), 'UNCHANGED');
    assert.equal(host.querySelectorAll('script').length, 1);
    /* a new timeframe or market replaces the widget, never stacks a second one */
    assert.equal(tv.mountTechnicalAnalysis(host, 'XAU/USD', 'H4'), 'MOUNTED');
    assert.equal(JSON.parse(embed(host).text).interval, '4h');
    assert.equal(tv.mountTechnicalAnalysis(host, 'EUR/USD', 'H4'), 'MOUNTED');
    assert.equal(JSON.parse(embed(host).text).symbol, tv.tvSymbol('EUR/USD'));
    assert.equal(host.querySelectorAll('script').length, 1);
    assert.match(tv.technicalsUrl('EUR/USD'), /^https:\/\/www\.tradingview\.com\/symbols\/[A-Z]+-EURUSD\/technicals\/$/);
  });
});

test('a rating widget that never loads is replaced by an honest notice; a replaced one stays quiet', async () => {
  await withDom((tv, doc) => {
    const host = doc.getElementById('host');
    tv.mountTechnicalAnalysis(host, 'EUR/USD', 'H1');
    mock.timers.tick(5000);
    tv.mountTechnicalAnalysis(host, 'EUR/USD', 'M5'); /* the first load is superseded */
    mock.timers.tick(10000);
    assert.ok(embed(host), 'the superseded watchdog did not paint over the new widget');
    mock.timers.tick(5000);
    assert.equal(embed(host), null);
    assert.match(host.textContent, /TradingView rating for EUR\/USD could not be loaded/);
    assert.match(host.textContent, /app's own analysis does not depend on it/);
  });
});

test('a theme change reloads the widget in the matching colours', async () => {
  await withDom((tv, doc) => {
    const host = doc.getElementById('host');
    tv.mountTechnicalAnalysis(host, 'EUR/USD', 'H1');
    doc.documentElement.setAttribute('data-theme', 'light');
    assert.equal(tv.mountTechnicalAnalysis(host, 'EUR/USD', 'H1'), 'MOUNTED');
    assert.equal(JSON.parse(embed(host).text).colorTheme, 'light');
  });
});

test('a market TradingView does not list gets an honest notice, never another symbol', async () => {
  await withDom((tv, doc) => {
    const host = doc.getElementById('host');
    assert.equal(tv.mountTechnicalAnalysis(host, 'NOT/LISTED', 'H1'), 'NO_SYMBOL');
    assert.equal(embed(host), null);
    assert.match(host.textContent, /no symbol mapped for NOT\/LISTED/);
    assert.match(host.textContent, /app's own analysis above is unaffected/);
    assert.equal(tv.technicalsUrl('NOT/LISTED'), null);
  });
});

test('every market the analyzer can show that TradingView lists maps to one TradingView symbol', async () => {
  await withDom((tv) => {
    for (const sym of ['EUR/USD', 'GBP/USD', 'USD/JPY', 'XAU/USD', 'XAG/USD', 'BTC/USD', 'ETH/USD', 'US30', 'NAS100', 'GER40'])
      assert.match(String(tv.tvSymbol(sym)), /^[A-Z0-9_]+:[A-Z0-9_.!]+$/, sym);
  });
});

test('news and calendar widgets carry their settings in the embed script itself', async () => {
  await withDom(async (tv, doc) => {
    const news = doc.getElementById('news'), cal = doc.getElementById('cal');
    void tv.mountNews(news); void tv.mountCalendar(cal);
    const n = news.querySelector('script[src*="embed-widget-timeline.js"]');
    const c = cal.querySelector('script[src="' + tv.CALENDAR_WIDGET_URL + '"]');
    assert.equal(JSON.parse(n.text).feedMode, 'all_symbols');
    assert.equal(JSON.parse(c.text).importanceFilter, '-1,0,1');
    assert.equal(doc.querySelectorAll('script[type="application/json"]').length, 0);
  });
});

test('the page allows the frames TradingView embed widgets open, and nothing broader', () => {
  const policy = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/)[1];
  const frame = policy.split(';').map((p) => p.trim()).find((p) => p.startsWith('frame-src ')).split(/\s+/).slice(1);
  assert.deepEqual(frame, ["'self'", 'https://www.tradingview.com', 'https://s.tradingview.com', 'https://s3.tradingview.com', 'https://www.tradingview-widget.com']);
});

test('the Signal Analyzer page shows the second opinion as a labelled, display-only card', () => {
  const start = html.indexOf('<section class="view" id="view-signals"');
  const page = html.slice(start, html.indexOf('<!-- ======= SNIPER ALERTS ======= -->', start));
  assert.ok(page.includes('id="tvSecondOpinion"') && page.includes('id="tvTechnicalAnalysis"'));
  assert.match(page, /TradingView second opinion/);
  assert.match(page, /Display only: the app cannot read this rating, and it never changes the app's signals/);
  assert.match(page, /id="tvTechnicalsLink"[^>]*target="_blank" rel="noopener noreferrer"/);
  /* wiring: the analyzer announces its selection; the widget mounts only while the page is shown */
  assert.match(main, /onSelection: \(symbol, timeframe\) => paintTvSecondOpinion\(symbol, timeframe\)/);
  const fn = main.slice(main.indexOf('function paintTvSecondOpinion('), main.indexOf('function initSignalAnalyzer('));
  assert.match(fn, /if\(state\.view!=='signals'\|\|!tvSecondOpinion\.symbol\)return;/);
  assert.match(fn, /tv\.mountTechnicalAnalysis\(host,tvSecondOpinion\.symbol,tvSecondOpinion\.timeframe\)/);
  assert.doesNotMatch(fn, /signalAnalyzerController\.(refresh|select)|fetch\(|localFetch/, 'the rating never feeds the analysis');
});

test('the Signal Analyzer announces its market and timeframe on start and on every change', async () => {
  const start = html.indexOf('<section class="view" id="view-signals"');
  const dom = new JSDOM(`<body>${html.slice(start, html.indexOf('<!-- ======= SNIPER ALERTS ======= -->', start))}</body>`, { url: 'http://127.0.0.1:8788/app' });
  const doc = dom.window.document;
  const seen = [];
  const controller = mountSignalAnalyzer({
    root: doc.getElementById('signalAnalyzer'),
    instruments: [{ s: 'EUR/USD', n: 'Euro' }, { s: 'XAU/USD', n: 'Gold spot' }],
    scan: async () => [], candles: async () => ({ candles: [] }), request: async () => ({ ok: false, status: 503, json: async () => ({}) }),
    storage: null, onSelection: (s, tf) => seen.push(s + '|' + tf),
    timers: { setInterval: () => 1, clearInterval: () => {} }
  });
  assert.deepEqual(seen, ['EUR/USD|H1'], 'announced once on start');
  assert.equal(controller.select('XAU/USD'), true);
  assert.equal(seen.at(-1), 'XAU/USD|H1');
  doc.querySelector('#signalAnalyzer button[data-tf="M15"]').click();
  assert.equal(seen.at(-1), 'XAU/USD|M15');
  controller.dispose();
  dom.window.close();
});
