/*
 * AI Market Intelligence core (src/intel): the reasoning engine builds a brief
 * that passes schema validation and equals the engine's numbers; missing data
 * reads INSUFFICIENT DATA / UNAVAILABLE instead of a guess; scenarios carry no
 * probabilities or targets; history is append-only with integrity checks and
 * keeps old engine versions; settings are validated and logged; stale / fresh
 * mixing in comparisons raises a warning; the assistant refuses trade
 * instructions and admits missing data; health never reports OK without an
 * operation. Candles below are synthetic TEST fixtures, never shown in the app.
 * Bundled with esbuild as Vite does.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'intel-core-'));
const entry = join(dir, 'entry.ts');
const src = (p) => JSON.stringify(join(root, 'src/intel', p));
writeFileSync(entry, ['types.ts', 'universe.ts', 'technical.ts', 'fundamentals.ts', 'overview.ts', 'reason.ts', 'schema.ts', 'history.ts', 'settings.ts', 'reports.ts', 'compare.ts', 'assistant.ts', 'health.ts', 'store.ts'].map(f => `export * from ${src(f)};`).join('\n'));
const out = join(dir, 'intel.mjs');
await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'neutral', outfile: out, logLevel: 'silent' });
const I = await import(pathToFileURL(out).href);
test.after(() => rmSync(dir, { recursive: true, force: true }));

const NOW = Date.UTC(2026, 10, 18, 14, 7, 0); /* Wednesday */
const CATALOGUE = [
  { s: 'XAU/USD', n: 'Gold', c: 'metals', d: 2, deriv: 'frxXAUUSD' }, { s: 'XAG/USD', n: 'Silver', c: 'metals', d: 3, deriv: 'frxXAGUSD' },
  { s: 'EUR/USD', n: 'Euro / US Dollar', c: 'forex', d: 5, deriv: 'frxEURUSD' }, { s: 'GBP/USD', n: 'Pound / US Dollar', c: 'forex', d: 5, deriv: 'frxGBPUSD' },
  { s: 'BTC/USD', n: 'Bitcoin', c: 'crypto', d: 2, deriv: 'cryBTCUSD' }, { s: 'SPX500', n: 'S&P 500 CFD', c: 'indices', d: 2 }, { s: 'GBP/JPY', n: 'Pound / Yen', c: 'forex', d: 3, deriv: 'frxGBPJPY' }
];

/* Synthetic trending candles (TEST fixture): drift per bar, deterministic wiggle. */
function rows(g, n, drift, base = 2000, endMs = NOW) {
  const end = Math.floor(endMs / 1000 / g) * g; /* forming candle starts here */
  const out = [];
  let prev = base;
  for (let k = 0; k <= n; k++) {
    const t = end - (n - k) * g;
    const c = base * (1 + drift * 0.0006 * k + 0.012 * Math.sin(k / 4) + 0.004 * Math.sin(k / 1.7));
    const o = prev;
    out.push({ time: t, open: o, high: Math.max(o, c) + base * 0.0012, low: Math.min(o, c) - base * 0.0012, close: c });
    prev = c;
  }
  return out;
}
function memStorage() { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), m }; }
const json = (body, ok = true, status = 200) => Promise.resolve({ ok, status, json: () => Promise.resolve(body) });
function deps(over = {}) {
  const storage = over.storage ?? memStorage();
  return {
    catalogue: CATALOGUE,
    candles: (sym, g, n) => (over.candles ? over.candles(sym, g, n) : Promise.resolve({ source: 'Deriv public feed, read by this browser', candles: rows(g, Math.min(n, 400), sym === 'XAG/USD' ? -1 : 1) })),
    coreReading: (sym, tf) => Promise.resolve({ status: 'AVAILABLE', symbol: sym, timeframe: tf, direction: sym === 'EUR/USD' ? 'BEARISH' : 'BULLISH', analysedAt: NOW - 1000, volatility: { label: 'NORMAL', ratio: 1 } }),
    canAnalyze: sym => sym !== 'SPX500',
    quote: () => ({ price: 2100, at: NOW - 3000 }),
    feed: () => ({ status: 'live', lastTickAt: NOW - 2000 }),
    request: over.request ?? ((path) => {
      if (path.startsWith('/api/news/intel/calendar')) return json({ provider: { id: 'forexfactory', name: 'ForexFactory', capabilities: {} }, events: [
        { id: 'e1', provider: 'forexfactory', title: 'CPI y/y', country: 'USD', currency: 'USD', category: 'Inflation', impact: 'High', at: NOW + 3 * 3600_000, allDay: false, sourceOffset: '+00:00', previous: '3.1%', forecast: '3.0%', actual: null, revised: null, providerForecast: null, unit: null, reference: null, sourceName: 'ForexFactory', sourceUrl: 'https://www.forexfactory.com/calendar', updatedAt: null, retrievedAt: NOW - 60000, verification: 'official' },
        { id: 'e2', provider: 'forexfactory', title: 'BOJ Policy Rate', country: 'JPY', currency: 'JPY', category: 'Interest Rates', impact: 'High', at: NOW + 5 * 3600_000, allDay: false, sourceOffset: '+00:00', previous: '0.5%', forecast: '0.5%', actual: null, revised: null, providerForecast: null, unit: null, reference: null, sourceName: 'ForexFactory', sourceUrl: 'javascript:alert(1)', updatedAt: null, retrievedAt: NOW - 60000, verification: 'official' }
      ], fetched_at: NOW - 60000, served_at: NOW, stale: false, notes: [], providers: [], range: { from: '', to: '' }, coverage: null });
      if (path.startsWith('/api/news/intel/feed')) return json({ articles: [
        { id: 'a1', title: 'Fed officials signal patience on rates', summary: null, link: 'https://example.org/a1', publisher: 'Reuters', sourceId: 'r', sourceKind: 'publisher', bank: null, publishedAt: NOW - 3600_000, updatedAt: null, retrievedAt: NOW - 60000, categories: ['Central Banks'], verification: 'reporting', alsoReportedBy: [], duplicates: 0 },
        { id: 'a2', title: 'Gold could rally further, analysts say', summary: null, link: 'https://example.org/a2', publisher: 'Blog', sourceId: 'b', sourceKind: 'publisher', bank: null, publishedAt: NOW - 7200_000, updatedAt: null, retrievedAt: NOW - 60000, categories: ['Commodities'], verification: 'analysis', alsoReportedBy: [], duplicates: 0 }
      ], sources: [], providers: [], duplicates_merged: 0, fetched_at: NOW - 60000, served_at: NOW, stale: false });
      if (path === '/api/health') return json({ ok: true, engines: { claude: false, chatgpt: false } });
      return json({}, false, 404);
    }),
    pinned: () => over.pinned ?? ['XAU/USD', 'GBP/JPY'],
    togglePin: () => {},
    storage, hosted: () => true, now: () => over.now ?? NOW, hidden: () => false,
    setTimeout: () => 0, clearTimeout: () => {}, download: over.download ?? (() => {}), nav: () => {}
  };
}
const settle = async (store, pred, n = 200) => { for (let i = 0; i < n && !pred(store.getSnapshot()); i++) await new Promise(r => setTimeout(r, 5)); return store.getSnapshot(); };

test('universe: the brief instruments in order, missing providers stated, Watchlist pins appended, stocks stated', () => {
  const u = I.buildUniverse(CATALOGUE, ['XAU/USD', 'GBP/JPY']);
  assert.deepEqual(u.slice(0, 7).map(i => i.id), ['EURUSD', 'GBPUSD', 'USDJPY', 'USDCHF', 'AUDUSD', 'USDCAD', 'NZDUSD']);
  const oil = u.find(i => i.id === 'USOIL');
  assert.equal(oil.symbol, null);
  assert.match(oil.reason, /No price or candle provider/);
  assert.ok(u.find(i => i.id === 'XAUUSD').pinned);
  const extra = u.find(i => i.id === 'GBPJPY');
  assert.ok(extra && !extra.core && extra.pinned);
  assert.deepEqual(I.currenciesOf('GER40', 'Indices', 'GER40'), ['EUR']);
  assert.match(I.STOCKS_NOTE, /no individual-equity/);
});

test('full analysis: brief validated, numbers equal the engine, no probabilities, history recorded', async () => {
  const d = deps();
  const s = new I.IntelStore(d);
  s.start();
  const snap = await settle(s, x => !!x.current || !!x.run.error);
  assert.equal(snap.run.error, null, String(snap.run.error) + ' ' + snap.run.validation.join('; '));
  const w = snap.current;
  assert.equal(w.inst.id, 'XAUUSD');
  const v = I.validateBrief(JSON.parse(JSON.stringify(w.brief)));
  assert.ok(v.ok, v.ok ? '' : v.errors.join('; '));
  assert.deepEqual(I.crossCheck(w.brief, w.analysis), []);
  assert.ok(I.SUMMARY_CLASSES.includes(w.brief.classification));
  assert.equal(w.brief.questions.length, 12);
  assert.equal(w.brief.scenarios.length, 6);
  assert.equal(w.brief.engineVersion, I.INTEL_ENGINE_VERSION);
  /* H3 is built from closed H1 candles, never an H4 / H1 substitute */
  assert.match(w.sources.H3 ?? '', /aggregated from closed H1/);
  /* every FACT is traceable */
  for (const k of Object.keys(w.brief.sections)) for (const it of w.brief.sections[k]) if (it.kind === 'FACT') assert.ok(it.refs.length || /unavailable|no high-relevance/i.test(it.text), k + ': ' + it.text);
  /* no probability or target in scenarios */
  const sc = JSON.stringify(w.brief.scenarios);
  assert.doesNotMatch(sc.replace(/not a prediction, target or probability/g, ''), /probabilit|target price|take[- ]profit/i);
  /* fundamentals: USD CPI is relevant to gold, the BOJ decision is not; unsafe link dropped; opinion separated */
  assert.ok(w.fund.events.some(e => e.id === 'e1' && e.relevance === 'HIGH'));
  assert.ok(!w.fund.events.some(e => e.id === 'e2'));
  const a2 = w.fund.headlines.find(h => h.id === 'a2');
  assert.equal(a2.kind, 'OPINION / ANALYSIS');
  assert.equal(w.fund.headlines.find(h => h.id === 'a1').kind, 'CONFIRMED NEWS');
  /* technical rows carry value, TF, timestamp and closed-candle confirmation */
  const rsiRow = w.tech.H1.readings.find(r => r.label === 'RSI 14');
  assert.ok(rsiRow && rsiRow.tf === 'H1' && rsiRow.at > 0 && rsiRow.confirmation === 'CLOSED CANDLE');
  for (const n of ['EMA 9', 'EMA 100', 'SMA 200', 'Stochastic 14/3/3', 'Rate of change 10', 'Bollinger 20/2', 'Order block', 'Fair value gap', 'Equal highs / lows']) assert.ok(w.tech.H1.readings.some(r => r.label === n), n);
  /* history */
  assert.equal(snap.history.length, 1);
  assert.equal(snap.history[0].engineVersion, I.INTEL_ENGINE_VERSION);
  assert.ok(d.storage.getItem(I.HISTORY_KEY));
  s.dispose();
});

test('missing candles: INSUFFICIENT DATA with the reason, technical rows not interpreted', async () => {
  const s = new I.IntelStore(deps({ candles: () => Promise.reject(new Error('history unavailable')) }));
  s.start();
  const snap = await settle(s, x => !!x.current || !!x.run.error);
  assert.ok(snap.current, snap.run.error ?? '');
  assert.equal(snap.current.brief.classification, 'INSUFFICIENT DATA');
  assert.ok(Object.values(snap.current.tech).every(t => !t.usable && t.readings.length === 0));
  assert.ok(snap.current.brief.scenarios.every(sc => sc.fit === 'CANNOT ASSESS'));
  const h = snap.health.find(x => x.id === 'candles');
  assert.equal(h.state, 'DOWN');
  s.dispose();
});

test('stale candles are not interpreted', async () => {
  const old = NOW - 20 * 86400_000;
  const s = new I.IntelStore(deps({ candles: (sym, g, n) => Promise.resolve({ source: 'Deriv', candles: rows(g, Math.min(n, 400), 1, 2000, old) }) }));
  s.start();
  const snap = await settle(s, x => !!x.current || !!x.run.error);
  const t = snap.current.tech.M5;
  assert.equal(t.usable, false);
  assert.match(t.reason, /Stale|STALE|stale/);
  s.dispose();
});

test('schema validation rejects invented fields and probabilities', async () => {
  const s = new I.IntelStore(deps());
  s.start();
  const snap = await settle(s, x => !!x.current);
  const b = JSON.parse(JSON.stringify(snap.current.brief));
  assert.equal(I.validateBrief({ ...b, classification: 'BUY NOW' }).ok, false);
  assert.equal(I.validateBrief({ ...b, coverage: 140 }).ok, false);
  const bad = JSON.parse(JSON.stringify(b));
  bad.scenarios[0].confirmation.push('70% chance of reaching the target price');
  assert.equal(I.validateBrief(bad).ok, false);
  const noRef = JSON.parse(JSON.stringify(b));
  noRef.sections.observation.push({ kind: 'FACT', text: 'Price will rise', refs: [] });
  assert.equal(I.validateBrief(noRef).ok, false);
  assert.ok(I.crossCheck({ ...b, strength: (b.strength ?? 0) + 5 }, snap.current.analysis).length > 0, 'AI text cannot change a verified number');
  s.dispose();
});

test('history: append-only, integrity-checked, older engine versions kept, retention trims oldest', async () => {
  const st = memStorage();
  const s = new I.IntelStore(deps({ storage: st }));
  s.start();
  const snap = await settle(s, x => !!x.current);
  const rec = snap.history[0];
  const old = { ...rec, id: 'ih-old', at: rec.at - 3 * 86400_000, engineVersion: 'intel-reasoning-v0' };
  const { integrity, ...rest } = old;
  const oldRec = { ...rest, integrity: I.hashOf(rest) };
  st.setItem(I.HISTORY_KEY, JSON.stringify([oldRec, rec, { ...rec, id: 'ih-tampered', strength: 99 }]));
  const r = I.readHistory(st);
  assert.equal(r.records.length, 2);
  assert.equal(r.tampered, 1);
  assert.equal(r.records[0].engineVersion, 'intel-reasoning-v0');
  const trimmed = I.appendRecord(r.records, { ...rec, id: 'ih-new', at: NOW + 1 }, { days: 1, max: 500 }, NOW + 1);
  assert.ok(!trimmed.some(x => x.id === 'ih-old'));
  assert.equal(I.shouldRecord([rec], { ...snap.current.brief }, false), false, 'an identical automatic brief is not recorded twice');
  const ft = I.followThrough([{ ...rec, at: NOW - 5 * 3600_000, validated: true, price: 2000, dir: 'BULLISH' }], () => 2100, NOW);
  assert.equal(ft.consistent, 1);
  assert.equal(I.diffRecords(rec, { ...rec, classification: 'NEUTRAL MARKET' }).find(x => x.k === 'Assessment').changed, true);
  s.dispose();
});

test('settings: sanitised, logged with engine version; MTF weights stay with the Strategy Builder', () => {
  const r = I.changeSettings(I.DEFAULT_INTEL_SETTINGS, [], { refreshSec: 900, quoteLiveSec: 9999, tfs: ['H4', 'BOGUS'] }, NOW);
  assert.equal(r.settings.refreshSec, 900);
  assert.equal(r.settings.quoteLiveSec, I.DEFAULT_INTEL_SETTINGS.quoteLiveSec);
  assert.deepEqual(r.settings.tfs, ['H4']);
  assert.ok(r.log.every(e => e.engineVersion === I.INTEL_ENGINE_VERSION && e.at === NOW));
  assert.ok(!('tfWeights' in I.DEFAULT_INTEL_SETTINGS));
});

test('comparison warns when stale and fresh data are mixed or the analyses are apart', async () => {
  const s = new I.IntelStore(deps());
  s.start();
  const snap = await settle(s, x => !!x.current);
  const a = snap.current;
  const staleTfs = { ...a.analysis.tfs, M5: { ...a.analysis.tfs.M5, status: 'STALE' } };
  const b = { ...a, inst: { ...a.inst, id: 'XAGUSD' }, analysis: { ...a.analysis, tfs: staleTfs }, brief: { ...a.brief, at: a.brief.at - 10 * 60_000 } };
  const c = I.compare(a, b, snap.universe, snap.core, NOW);
  assert.ok(c.warnings.some(w => /Stale and fresh data are mixed on M5/.test(w)));
  assert.ok(c.warnings.some(w => /five minutes apart/.test(w)));
  assert.ok(c.rows.some(r => r.k === 'News exposure'));
  s.dispose();
});

test('assistant: answers from loaded data with sources, admits missing data, refuses trade instructions', async () => {
  const s = new I.IntelStore(deps());
  s.start();
  await settle(s, x => !!x.current);
  s.ask('What is the higher timeframe trend?');
  s.ask('Should I buy gold now?');
  s.ask('What is the weather in Paris?');
  s.ask('How does EURUSD look?');
  s.ask('What is the RSI?');
  s.ask('Give me the market condition summary');
  const a = s.getSnapshot().answers;
  assert.ok(a[0].refs.length > 0 && !a[0].missing, JSON.stringify(a[0]).slice(0, 600));
  assert.match(a[1].items[0].text, /no trade instructions/);
  assert.equal(a[2].missing, true);
  assert.equal(a[3].missing, true);
  assert.equal(a[3].load, 'EURUSD');
  assert.ok(a[4].items.some(i => /RSI 14/.test(i.text)));
  assert.ok(!a[5].missing && a[5].items.length > 1);
  s.dispose();
});

test('overview: shared readings queued two at a time; measured breadth and currency strength', async () => {
  let inFlight = 0, peak = 0;
  const d = deps();
  const base = d.coreReading;
  d.coreReading = (sym, tf) => { inFlight++; peak = Math.max(peak, inFlight); return new Promise(r => setTimeout(r, 2)).then(() => { inFlight--; return base(sym, tf); }); };
  const s = new I.IntelStore(d);
  s.start();
  s.setSection('overview');
  const snap = await settle(s, x => x.corePending === 0 && x.coreDone > 0, 400);
  assert.ok(peak <= 2, 'at most two shared reads in flight');
  assert.equal(snap.core['SPX500'], undefined, 'no reads for a market without a candle provider');
  const b = I.breadth(snap.universe, snap.core, 'H4', 'Forex');
  assert.equal(b.n, 3);
  assert.equal(b.bear, 33);
  const cs = I.currencyStrength(snap.universe, snap.core);
  assert.ok(cs.find(c => c.ccy === 'GBP').score > 0);
  assert.equal(I.quoteState(NOW - 20_000, NOW, 15, 120), 'DELAYED');
  assert.equal(I.quoteState(NOW - 200_000, NOW, 15, 120), 'STALE');
  s.dispose();
});

test('reports: 14 sections with timestamps and engine versions; exports', async () => {
  const files = [];
  const s = new I.IntelStore(deps({ download: (n, m, t) => files.push({ n, m, t }) }));
  s.start();
  await settle(s, x => !!x.current);
  assert.equal(s.generateReport('instrument', [], null), null);
  assert.equal(s.generateReport('mtf', ['D1', 'H4'], null), null);
  assert.equal(s.generateReport('class', [], 'Metals'), null);
  assert.equal(s.generateReport('all', [], null), null);
  const reps = s.getSnapshot().reports;
  assert.equal(reps.length, 4);
  for (const r of reps) { assert.equal(r.sections.length, 14); assert.equal(r.engineVersion, I.INTEL_ENGINE_VERSION); assert.ok(r.at > 0); }
  s.exportReport(reps[0].id, 'md');
  s.exportReport(reps[0].id, 'json');
  assert.match(files[0].t, /## 14\. Final conclusion/);
  assert.match(files[0].t, /Educational market intelligence only/);
  assert.equal(JSON.parse(files[1].t).id, reps[0].id);
  s.dispose();
});

test('health: nothing reads OK before it ran; DEMO news is not used', async () => {
  const s0 = new I.IntelStore(deps());
  const h0 = s0.getSnapshot().health;
  for (const id of ['candles', 'calendar', 'news', 'indicators', 'mtf', 'reasoning', 'api']) assert.notEqual(h0.find(x => x.id === id).state, 'OK', id);
  assert.equal(h0.find(x => x.id === 'database').state, 'LOCAL');
  const d = deps({ request: (path) => path.startsWith('/api/news/intel/feed') ? json({ articles: [], demo: true, sources: [], providers: [], fetched_at: NOW, served_at: NOW, stale: false }) : path === '/api/health' ? json({ ok: true, engines: {} }) : json({ error: 'down' }, false, 503) });
  const s = new I.IntelStore(d);
  s.start();
  const snap = await settle(s, x => !!x.current);
  assert.match(snap.current.fund.feedError, /DEMO/);
  assert.match(snap.current.fund.calendarError, /down|HTTP 503/);
  assert.equal(snap.health.find(x => x.id === 'calendar').state, 'DOWN');
  assert.equal(snap.health.find(x => x.id === 'news').state, 'DEGRADED');
  assert.equal(snap.health.find(x => x.id === 'reasoning').state, 'OK');
  s.dispose();
});

test('module boundaries: no order, bridge or broker path; no innerHTML / eval', () => {
  const files = readdirSync(join(root, 'src/intel'));
  for (const f of files) {
    const t = readFileSync(join(root, 'src/intel', f), 'utf8');
    assert.doesNotMatch(t, /from ['"][^'"]*(bridge|derivws|derivproxy|\/manual\/|sniper|paper\/automation)/, f);
    assert.doesNotMatch(t, /placeOrder|order_send|innerHTML|dangerouslySetInnerHTML|\beval\(|new Function/, f);
    assert.doesNotMatch(t, /method:\s*['"]POST/, f);
  }
});
