/*
 * News & Economic Intelligence front end (src/news/**, React + TypeScript):
 * time-zone conversion and ranges, release status and actual-vs-forecast,
 * filters, summary counts, timeline, volatility periods, archive / CSV
 * export, the store against fake app dependencies (request cancellation,
 * stale detection, clock check, demo isolation, informational alerts) and the
 * mounted UI. Bundled with esbuild (as Vite does), so the shipped code is tested.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (p) => readFileSync(join(root, p), 'utf8');

const dom = new JSDOM('<!doctype html><html><head></head><body><section id="view-news" class="view active"><div id="newsIntelRoot"></div><div id="newsLegacy"><div id="newsFeed"></div><div id="newsCal"></div></div><div id="tvNews"></div></section></body></html>', { url: 'http://127.0.0.1:8788/app', pretendToBeVisual: true });
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'Event', 'KeyboardEvent', 'MouseEvent', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame']) {
  if (!(key in globalThis) || key === 'window' || key === 'document') Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true, writable: true });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = false;

const dir = mkdtempSync(join(tmpdir(), 'news-test-'));
const entry = join(dir, 'entry.ts');
const src = (p) => JSON.stringify(join(root, 'src/news', p));
writeFileSync(entry, [
  `export * from ${src('model.ts')};`,
  `export * from ${src('time.ts')};`,
  `export * from ${src('reference.ts')};`,
  `export * from ${src('demo.ts')};`,
  `export * from ${src('types.ts')};`,
  `export { NewsStore, cleanSettings, asCalendar, asFeed, CALENDAR_STALE_MS, PAGE_SIZE } from ${src('store.ts')};`,
  `export { mountNewsIntel } from ${src('mount.tsx')};`,
  `export { bankFacts } from ${src('components/Banks.tsx')};`,
  `export { exposures } from ${src('components/Impact.tsx')};`,
  `export { mentions } from ${src('components/Feed.tsx')};`,
  `export { relatedArticles } from ${src('components/Detail.tsx')};`
].join('\n'));
const out = join(dir, 'news.mjs');
await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'browser', outfile: out, jsx: 'automatic', logLevel: 'silent',
  define: { 'process.env.NODE_ENV': '"production"' }, nodePaths: [join(root, 'node_modules')] });
const M = await import(pathToFileURL(out).href);
test.after(() => rmSync(dir, { recursive: true, force: true }));

/* ------------------------------------------------------------- fixtures */
const NOW = Date.UTC(2026, 11, 15, 9, 30, 0); // Tuesday 15 Dec 2026, 09:30 UTC = 12:30 EAT
const CAPS_FF = { actual: false, revision: false, history: false, sourceUrl: false, futureWeeks: false };
const CAPS_TE = { actual: true, revision: true, history: true, sourceUrl: true, futureWeeks: true };
let seq = 0;
function ev(p) {
  return { id: 'te:' + (++seq), provider: 'tradingeconomics', title: 'Event', country: 'United States', currency: 'USD', category: 'Other', impact: 'Medium', at: NOW, allDay: false, sourceOffset: '+00:00',
    previous: null, forecast: null, actual: null, revised: null, providerForecast: null, unit: null, reference: null, sourceName: 'Test', sourceUrl: null, updatedAt: null, retrievedAt: NOW, verification: 'provider_reported', ...p };
}
function art(p) {
  return { id: 'n:' + (++seq), title: 'Headline', summary: null, link: 'https://ex.com/' + seq, publisher: 'Pub', sourceId: 'pub', sourceKind: 'publisher', bank: null, publishedAt: NOW - 600e3, updatedAt: null, retrievedAt: NOW,
    categories: ['Global Economy'], verification: 'reporting', alsoReportedBy: [], duplicates: 0, ...p };
}
const H = 3600e3, MIN = 60e3;

/* ------------------------------------------------------------- time */

test('time: Nairobi conversion, provider time, ranges in the selected zone, DST', () => {
  assert.equal(M.clock(NOW, 'Africa/Nairobi'), '12:30');
  assert.equal(M.clock(NOW, 'Africa/Nairobi', true), '12:30 pm');
  assert.equal(M.clock(NOW, 'America/New_York'), '04:30');
  assert.equal(M.providerTime(Date.UTC(2026, 11, 15, 13, 30), '-05:00'), '08:30 (UTC−05:00)');
  assert.equal(M.zoneLabel('Africa/Nairobi', NOW), 'EAT · UTC+03:00');
  const today = M.presetRange('today', NOW, 'Africa/Nairobi');
  assert.equal(today.from, Date.UTC(2026, 11, 14, 21, 0));
  assert.equal(today.to, Date.UTC(2026, 11, 15, 21, 0));
  const week = M.presetRange('thisWeek', NOW, 'Africa/Nairobi');
  assert.equal(week.fromDay, '2026-12-14'); assert.equal(week.toDay, '2026-12-20');
  const next = M.presetRange('nextWeek', NOW, 'UTC');
  assert.equal(next.fromDay, '2026-12-21'); assert.equal(next.toDay, '2026-12-27');
  const tomorrow = M.presetRange('tomorrow', Date.UTC(2026, 11, 15, 22, 0), 'Africa/Nairobi');
  assert.equal(tomorrow.fromDay, '2026-12-17', 'late UTC evening is already the next day in Nairobi');
  const custom = M.presetRange('custom', NOW, 'UTC', { from: '2026-12-20', to: '2026-12-18' });
  assert.equal(custom.fromDay, '2026-12-18', 'a reversed custom range is put in order');
  assert.deepEqual(M.utcDays(today), { from: '2026-12-14', to: '2026-12-15' });
  /* London summer time: 13:30 UTC is 14:30 in London in July. */
  assert.equal(M.clock(Date.UTC(2026, 6, 1, 13, 30), 'Europe/London'), '14:30');
  assert.equal(M.validZone('Mars/Base'), false);
});

test('time: clock check from the Date header', () => {
  const header = new Date(NOW).toUTCString();
  assert.equal(M.clockSkew(header, NOW, NOW + 400), 0);
  assert.equal(M.clockSkew(header, NOW + 60_000, NOW + 60_200), 59_600);
  assert.equal(M.clockSynced(0), true);
  assert.equal(M.clockSynced(59_600), false);
  assert.equal(M.clockSynced(null), false);
  assert.equal(M.clockSkew(null, NOW, NOW), null);
  assert.equal(M.clockSkew('garbage', NOW, NOW), null);
  assert.equal(M.relative(NOW + 3 * H + 12 * MIN, NOW), 'in 3 h 12 min');
  assert.equal(M.relative(NOW - 5 * MIN, NOW), '5 min 00 s ago');
});

/* ------------------------------------------------------------- model */

test('status: upcoming, released, revised, delayed, awaiting, passed (no results source), rescheduled, all day', () => {
  assert.equal(M.eventStatus(ev({ at: NOW + MIN }), NOW, CAPS_TE), 'UPCOMING');
  assert.equal(M.eventStatus(ev({ at: NOW - MIN, actual: '1%' }), NOW, CAPS_TE), 'RELEASED');
  assert.equal(M.eventStatus(ev({ at: NOW - MIN, actual: '1%', revised: '2%' }), NOW, CAPS_TE), 'REVISED');
  assert.equal(M.eventStatus(ev({ at: NOW - 10 * MIN }), NOW, CAPS_TE), 'AWAITING');
  assert.equal(M.eventStatus(ev({ at: NOW - 31 * MIN }), NOW, CAPS_TE), 'DELAYED');
  assert.equal(M.eventStatus(ev({ at: NOW - 31 * MIN }), NOW, CAPS_FF), 'PASSED', 'a source without results never shows "delayed"');
  assert.equal(M.eventStatus(ev({ at: NOW + H }), NOW, CAPS_TE, NOW + 2 * H), 'RESCHEDULED');
  assert.equal(M.eventStatus(ev({ allDay: true }), NOW, CAPS_TE), 'ALL_DAY');
});

test('numbers and actual vs forecast: units must match, nothing guessed', () => {
  assert.deepEqual(M.numeric('0.3%'), { value: 0.3, unit: '%' });
  assert.deepEqual(M.numeric('-1.2K'), { value: -1200, unit: 'abs' });
  assert.deepEqual(M.numeric('1,250'), { value: 1250, unit: '' });
  assert.equal(M.numeric('<0.1%'), null);
  assert.equal(M.numeric('n/a'), null);
  assert.equal(M.numeric(null), null);
  const s = M.surprise('0.4%', '0.3%');
  assert.equal(s.direction, 'above'); assert.match(s.text, /^\+0\.1 pp above the forecast$/);
  assert.equal(M.surprise('212K', '175K').text, '+37.0K above the forecast');
  assert.equal(M.surprise('0.3%', '0.3%').direction, 'inline');
  assert.equal(M.surprise('0.3%', '250K'), null, 'different units are not compared');
  assert.equal(M.surprise(null, '0.3%'), null);
  assert.equal(M.surprise('0.3%', null), null);
});

test('calendar filters: range, currency, impact, category, status, search', () => {
  const list = [
    ev({ title: 'Core CPI m/m', currency: 'USD', impact: 'High', category: 'Inflation', at: NOW + H }),
    ev({ title: 'ZEW Sentiment', currency: 'EUR', country: 'Euro Area', impact: 'Medium', category: 'Business Surveys', at: NOW - H, actual: '7' }),
    ev({ title: 'Retail Sales', currency: 'GBP', country: 'United Kingdom', impact: 'Low', category: 'Consumer', at: NOW + 30 * H })
  ];
  const range = M.presetRange('today', NOW, 'UTC');
  const f = { ...M.DEFAULT_CAL_FILTERS };
  assert.equal(M.filterEvents(list, f, range, NOW, CAPS_TE).length, 2);
  assert.deepEqual(M.filterEvents(list, { ...f, currencies: ['EUR'] }, range, NOW, CAPS_TE).map(e => e.currency), ['EUR']);
  assert.deepEqual(M.filterEvents(list, { ...f, impacts: ['High'] }, range, NOW, CAPS_TE).map(e => e.impact), ['High']);
  assert.equal(M.filterEvents(list, { ...f, categories: ['Inflation'] }, range, NOW, CAPS_TE).length, 1);
  assert.deepEqual(M.filterEvents(list, { ...f, status: 'upcoming' }, range, NOW, CAPS_TE).map(e => e.title), ['Core CPI m/m']);
  assert.deepEqual(M.filterEvents(list, { ...f, status: 'released' }, range, NOW, CAPS_TE).map(e => e.title), ['ZEW Sentiment']);
  assert.deepEqual(M.filterEvents(list, { ...f, query: 'cpi' }, range, NOW, CAPS_TE).map(e => e.title), ['Core CPI m/m']);
  assert.deepEqual(M.filterEvents(list, { ...f, query: 'euro' }, range, NOW, CAPS_TE).map(e => e.currency), ['EUR']);
  assert.equal(M.filterEvents(list, { ...f, preset: 'thisWeek' }, M.presetRange('thisWeek', NOW, 'UTC'), NOW, CAPS_TE).length, 3);
});

test('volatility periods join touching windows; summary counts are null (unknown) until loaded', () => {
  const a = ev({ impact: 'High', at: NOW + 2 * H, currency: 'USD' });
  const b = ev({ impact: 'High', at: NOW + 2 * H + 45 * MIN, currency: 'EUR' });
  const c = ev({ impact: 'High', at: NOW + 6 * H });
  const d = ev({ impact: 'Medium', at: NOW + 3 * H });
  const w = M.volatilityWindows([a, b, c, d], 30, 30, NOW, NOW + 24 * H);
  assert.equal(w.length, 2);
  assert.equal(w[0].from, a.at - 30 * MIN); assert.equal(w[0].until, b.at + 30 * MIN);
  assert.deepEqual(w[0].currencies, ['USD', 'EUR']);
  const today = M.presetRange('today', NOW, 'UTC');
  const none = M.summary(null, null, NOW, null, 30, 30, today);
  assert.deepEqual([none.today, none.highToday, none.upcoming24h, none.released6h, none.headlines, none.volWindows], [null, null, null, null, null, null]);
  const released = ev({ at: NOW - H, actual: '1%' });
  const passedNoResult = ev({ at: NOW - H });
  const s = M.summary([a, b, c, d, released, passedNoResult], [art({ verification: 'official' }), art({ verification: 'reporting', categories: ['Inflation'] }), art({ verification: 'analysis', categories: ['Inflation'] })], NOW, CAPS_TE, 30, 30, today);
  assert.equal(s.today, 6); assert.equal(s.highToday, 3); assert.equal(s.upcoming24h, 4); assert.equal(s.released6h, 1); assert.equal(s.headlines, 2); assert.equal(s.volWindows, 2);
  const ff = M.summary([released, passedNoResult], [], NOW, CAPS_FF, 30, 30, today);
  assert.equal(ff.released6h, 2); assert.match(ff.releasedNote, /publishes no results/);
});

test('timeline buckets are exclusive and ordered', () => {
  const list = [ev({ at: NOW + 30 * MIN }), ev({ at: NOW + 2 * H }), ev({ at: NOW + 5 * H }), ev({ at: NOW + 20 * H }), ev({ at: NOW + 30 * H }), ev({ at: NOW - MIN }), ev({ at: NOW + H, allDay: true })];
  const t = M.timeline(list, NOW);
  assert.deepEqual(t.map(b => b.events.length), [1, 1, 1, 1]);
  assert.deepEqual(t.map(b => b.label), ['Next 60 minutes', 'Next 3 hours', 'Next 6 hours', 'Next 24 hours']);
});

test('news filters, safe links, duplicate guard', () => {
  const list = [art({ title: 'Fed holds', verification: 'official', categories: ['Central Banks'], sourceId: 'fed' }), art({ title: 'Gold rally ahead?', verification: 'analysis', categories: ['Commodities'] }), art({ title: 'Bitcoin', categories: ['Cryptocurrency'] })];
  const f = M.DEFAULT_FEED_FILTERS;
  assert.equal(M.filterArticles(list, f, new Set()).length, 3);
  assert.equal(M.filterArticles(list, { ...f, verification: ['official'] }, new Set()).length, 1);
  assert.equal(M.filterArticles(list, { ...f, categories: ['Commodities', 'Cryptocurrency'] }, new Set()).length, 2);
  assert.equal(M.filterArticles(list, { ...f, source: 'fed' }, new Set()).length, 1);
  assert.equal(M.filterArticles(list, { ...f, query: 'gold' }, new Set()).length, 1);
  assert.equal(M.filterArticles(list, { ...f, bookmarkedOnly: true }, new Set([list[2].id])).length, 1);
  assert.equal(M.uniqueArticles([list[0], list[0], list[1]]).length, 2);
  assert.equal(M.safeLink('javascript:alert(1)'), null);
  assert.equal(M.safeLink('https://ex.com/a'), 'https://ex.com/a');
  assert.equal(M.safeLink(undefined), null);
});

test('archive keeps live past releases only, history series and chart points, CSV with formula guard', () => {
  const past = ev({ title: 'Core CPI m/m', at: NOW - 30 * 86400e3, actual: '0.2%', forecast: '0.3%' });
  const past2 = ev({ title: 'Core CPI m/m', at: NOW - 60 * 86400e3, actual: '0.4%', forecast: '0.3%' });
  const past3 = ev({ title: 'Core CPI m/m', at: NOW - 90 * 86400e3, actual: '0.3%', forecast: '0.3%' });
  const future = ev({ title: 'Core CPI m/m', at: NOW + H });
  const demo = ev({ title: 'Core CPI m/m', at: NOW - H, demo: true, provider: 'demo', id: 'demo:x' });
  const old = ev({ at: NOW - 400 * 86400e3 });
  const a = M.mergeArchive({}, [past, past2, past3, future, demo, old], NOW);
  assert.deepEqual(Object.keys(a).sort(), [past.id, past2.id, past3.id].sort());
  const s = M.series(Object.values(a), M.seriesKey(past));
  assert.equal(s.length, 3); assert.equal(s[0].id, past.id);
  const pts = M.chartPoints(s);
  assert.equal(pts.length, 3); assert.ok(pts[0].at < pts[2].at);
  const csv = M.toCsv([ev({ title: '=HYPERLINK("x")', actual: '1', at: NOW })]);
  assert.match(csv, /^time_utc,currency,country,event,impact,actual,forecast,previous,revised,provider,source,source_url,retrieved_utc\n/);
  assert.match(csv, /"'=HYPERLINK\(""x""\)"/);
  const kept = M.mergeArchive(a, [{ ...past, actual: null }], NOW + 1000);
  assert.equal(kept[past.id].actual, '0.2%', 'a later read without a result does not erase a recorded one');
});

test('reference: indicators, central banks, market relationships (no direction)', () => {
  assert.equal(M.indicatorFor({ title: 'Core CPI m/m', category: 'Inflation', impact: 'High' }).id, 'cpi');
  assert.equal(M.indicatorFor({ title: 'Non-Farm Employment Change', category: 'Employment', impact: 'High' }).id, 'nfp');
  assert.equal(M.indicatorFor({ title: 'Bank Holiday', category: 'Holiday', impact: 'Holiday' }).id, 'holiday');
  assert.equal(M.indicatorFor({ title: 'Something odd', category: 'Other', impact: 'Low' }), null);
  assert.deepEqual(M.BANKS.map(b => b.id), ['FED', 'ECB', 'BOE', 'BOJ', 'SNB', 'BOC', 'RBA', 'RBNZ', 'CBK']);
  assert.deepEqual(M.MARKETS.map(m => m.id), ['USD', 'EURUSD', 'GBPUSD', 'USDJPY', 'XAU', 'XAG', 'OIL', 'US500', 'NAS100', 'US30', 'GER40', 'BTC']);
  const usCpi = M.marketLinks({ currency: 'USD', category: 'Inflation', title: 'CPI', impact: 'High' });
  assert.ok(usCpi.find(l => l.market.id === 'XAU' && l.sensitivity === 'Direct'));
  assert.ok(usCpi.find(l => l.market.id === 'NAS100' && l.sensitivity === 'Indirect'));
  assert.equal(M.marketLinks({ currency: 'JPY', category: 'Holiday', title: 'Holiday', impact: 'Holiday' }).length, 0);
  assert.ok(M.marketLinks({ currency: 'USD', category: 'Energy', title: 'Crude Oil Inventories', impact: 'Low' }).find(l => l.market.id === 'OIL'));
  const text = JSON.stringify([M.INDICATORS, usCpi]);
  assert.equal(/\b(will (rise|fall|rally|drop)|guarantee|buy signal|sell signal|go long|go short)\b/i.test(text), false, 'reference text never states a certain direction');
});

test('central-bank facts come from records only', () => {
  const fed = M.BANKS[0];
  const last = ev({ title: 'Fed Interest Rate Decision', category: 'Interest Rates', at: NOW - 30 * 86400e3, actual: '4.25%', previous: '4.50%' });
  const next = ev({ title: 'Fed Interest Rate Decision', category: 'Interest Rates', at: NOW + 20 * 86400e3, forecast: '4.25%' });
  const f = M.bankFacts(fed, [last, next], [art({ sourceId: 'fed', verification: 'official' })], NOW);
  assert.equal(f.last.id, last.id); assert.equal(f.next.id, next.id); assert.equal(f.decision, 'Cut'); assert.equal(f.headlines.length, 1);
  const none = M.bankFacts(M.BANKS[8], [last], [], NOW);
  assert.equal(none.last, null); assert.equal(none.next, null); assert.equal(none.decision, null);
  const held = M.bankFacts(fed, [ev({ title: 'Federal Funds Rate', category: 'Interest Rates', at: NOW - H, actual: '4.25%', previous: '4.25%' })], [], NOW);
  assert.equal(held.decision, 'Held');
});

test('market exposures, mentions and related news', () => {
  const ex = M.exposures([ev({ title: 'Core CPI m/m', impact: 'High', category: 'Inflation', at: NOW + H }), ev({ impact: 'Low', at: NOW + H })], NOW);
  assert.equal(ex.find(x => x.market.id === 'XAU').items.length, 1);
  assert.equal(ex.find(x => x.market.id === 'GER40').items.length, 0);
  assert.deepEqual(M.mentions(art({ title: 'Gold rises as the dollar slips; Fed in focus' })), { countries: ['United States'], assets: ['Gold', 'USD'] });
  const rel = M.relatedArticles(ev({ title: 'Fed Interest Rate Decision', category: 'Interest Rates' }), [art({ title: 'Powell signals patience' }), art({ title: 'Bitcoin jumps' })]);
  assert.equal(rel.length, 1);
});

test('demo data: every record flagged, all scenarios present, never "live"', () => {
  const cal = M.demoCalendar(NOW);
  assert.equal(cal.demo, true);
  assert.ok(cal.events.every(e => e.demo === true && e.provider === 'demo' && /^DEMO/.test(e.title) && e.id.startsWith('demo:')));
  const st = cal.events.map(e => M.eventStatus(e, NOW, cal.provider.capabilities));
  for (const s of ['UPCOMING', 'RELEASED', 'REVISED', 'DELAYED', 'ALL_DAY']) assert.ok(st.includes(s), s);
  assert.ok(cal.events.some(e => e.forecast === null && e.impact !== 'Holiday'), 'missing forecast');
  assert.ok(cal.providers.some(p => p.state === 'down'), 'provider outage');
  const feed = M.demoFeed(NOW);
  assert.equal(feed.stale, true, 'stale feed');
  assert.ok(feed.articles.every(a => a.demo && /^DEMO/.test(a.title)));
  assert.ok(feed.articles.some(a => a.duplicates > 0 && a.alsoReportedBy.length), 'duplicate article');
  assert.deepEqual([...new Set(feed.articles.map(a => a.verification))].sort(), ['analysis', 'official', 'reporting', 'unverified']);
});

/* ------------------------------------------------------------- store */

function makeDeps({ responses = {}, now = { t: NOW }, storage = new Map() } = {}) {
  const calls = [], notes = [], navs = [], timers = [];
  const store = { getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v)), removeItem: k => storage.delete(k) };
  const deps = {
    request: async (path, signal) => {
      calls.push({ path, signal });
      const key = Object.keys(responses).find(k => path.startsWith(k));
      const r = key ? responses[key] : { status: 404, body: { error: 'not_found' } };
      const v = typeof r === 'function' ? await r(path, signal) : r;
      if (signal.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
      return { ok: v.status >= 200 && v.status < 300, status: v.status, headers: { get: (k) => (k === 'date' ? (v.date ?? new Date(now.t).toUTCString()) : null) }, json: async () => v.body };
    },
    notify: (title, body, o) => notes.push({ title, body, o }),
    browserPermission: () => 'default', requestBrowserPermission: async () => 'granted',
    nav: (t, s) => { navs.push([t, s]); return s !== null; }, standAside: (s) => (s === 'XAU/USD' ? 'High-impact release USD Core CPI at 16:30 EAT' : null),
    refreshShared: () => navs.push(['shared']), hosted: () => false, storage: store, now: () => now.t,
    setInterval: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearInterval: () => {}, setTimeout: () => 0
  };
  return { deps, calls, notes, navs, timers, storage, now };
}
const settle = () => new Promise(r => setTimeout(r, 0));
const calBody = (events, extra = {}) => ({ provider: { id: 'tradingeconomics', name: 'Trading Economics calendar API', capabilities: CAPS_TE }, range: { from: '', to: '' }, coverage: null, events, fetched_at: NOW, served_at: NOW, stale: false, notes: [], providers: [], ...extra });
const feedBody = (articles, extra = {}) => ({ articles, duplicates_merged: 0, sources: [{ id: 'pub', name: 'Pub', kind: 'publisher', ok: true, count: articles.length, error: null }], fetched_at: NOW, served_at: NOW, stale: false, providers: [], ...extra });

test('store: loads base calendar and feed, computes summary; failures stay visible and nothing is invented', async () => {
  const cpi = ev({ title: 'Core CPI m/m', impact: 'High', category: 'Inflation', at: NOW + 2 * H, forecast: '0.3%' });
  const { deps, calls } = makeDeps({ responses: { '/api/news/intel/calendar': { status: 200, body: calBody([cpi]) }, '/api/news/intel/feed': { status: 502, body: { error: 'news_unavailable', detail: 'No headline source could be read right now.' } } } });
  const s = new M.NewsStore(deps);
  s.start(); await settle();
  const snap = s.getSnapshot();
  assert.match(calls[0].path, /^\/api\/news\/intel\/calendar\?from=2026-12-14&to=2026-12-21$/);
  assert.equal(snap.events.length, 1);
  assert.equal(snap.summary.highToday, 1);
  assert.equal(snap.summary.headlines, null, 'feed failed: unknown, not zero');
  assert.equal(snap.feed.error, 'No headline source could be read right now.');
  assert.equal(snap.synced, true);
  assert.equal(snap.settings.timezone, 'Africa/Nairobi');
  s.dispose();
});

test('store: a view outside the base range is read separately; superseded requests are cancelled', async () => {
  const pending = [];
  const { deps, calls } = makeDeps({ responses: {
    '/api/news/intel/calendar?from=2026-12-14': { status: 200, body: calBody([]) },
    '/api/news/intel/calendar': (path, signal) => new Promise(r => pending.push({ r, signal, path })),
    '/api/news/intel/feed': { status: 200, body: feedBody([]) }
  } });
  const s = new M.NewsStore(deps);
  s.start(); await settle();
  s.setCalFilters({ preset: 'custom', from: '2027-01-04', to: '2027-01-08' });
  s.setCalFilters({ preset: 'custom', from: '2027-01-11', to: '2027-01-15' });
  await settle();
  assert.equal(pending.length, 2);
  assert.equal(pending[0].signal.aborted, true, 'the first range read is cancelled');
  assert.equal(pending[1].signal.aborted, false);
  pending[1].r({ status: 200, body: calBody([ev({ at: Date.UTC(2027, 0, 12, 13, 30), title: 'Later' })]) });
  await settle();
  assert.deepEqual(s.getSnapshot().calendarRows.map(e => e.title), ['Later']);
  assert.ok(calls.some(c => c.path.includes('from=2027-01-10&to=2027-01-15'), 'Nairobi days start at 21:00 UTC the day before'));
  s.dispose();
  assert.ok(pending.every(p => p.signal.aborted || p === pending[1]));
});

test('store: stale detection, unsynced clock hides countdowns and approaching alerts', async () => {
  const now = { t: NOW };
  const soon = ev({ title: 'Core CPI m/m', impact: 'High', category: 'Inflation', at: NOW + 10 * MIN });
  const { deps, notes } = makeDeps({ now, responses: { '/api/news/intel/calendar': { status: 200, body: calBody([soon], { fetched_at: NOW - 50 * MIN }), date: new Date(NOW - 120_000).toUTCString() }, '/api/news/intel/feed': { status: 200, body: feedBody([]), date: new Date(NOW - 120_000).toUTCString() } } });
  const s = new M.NewsStore(deps);
  s.updateAlerts({ enabled: true, approaching: true, approachingMin: 15 });
  s.start(); await settle();
  const snap = s.getSnapshot();
  assert.equal(snap.calendarStale, true, 'provider copy older than 45 min');
  assert.equal(snap.synced, false);
  s.checkAlerts();
  assert.equal(notes.length, 0, 'no approaching alert on an unverified clock');
  s.dispose();
});

test('store: informational alerts — approaching, released, differs from forecast, revised, delayed; de-duplicated', async () => {
  const now = { t: NOW };
  let events = [ev({ id: 'te:cpi', title: 'Core CPI m/m', impact: 'High', category: 'Inflation', at: NOW + 10 * MIN, forecast: '0.3%', previous: '0.2%' }),
    ev({ id: 'te:low', title: 'Minor', impact: 'Low', at: NOW + 5 * MIN }), ev({ id: 'te:gdp', title: 'GDP', impact: 'High', category: 'Growth', at: NOW - 40 * MIN })];
  const { deps, notes, storage } = makeDeps({ now, responses: { '/api/news/intel/calendar': () => ({ status: 200, body: calBody(events) }), '/api/news/intel/feed': { status: 200, body: feedBody([]) } } });
  const s = new M.NewsStore(deps);
  s.updateAlerts({ enabled: true, approaching: true, approachingMin: 15 });
  s.start(); await settle();
  const titles = () => notes.map(n => n.title);
  assert.deepEqual(titles().sort(), ['No result yet: USD GDP', 'Upcoming: USD Core CPI m/m'], 'Low impact is filtered out');
  assert.ok(notes.every(n => /Informational only|Not a trading signal/.test(n.body)));
  s.checkAlerts();
  assert.equal(notes.length, 2, 'each alert fires once');
  events = events.map(e => (e.id === 'te:cpi' ? { ...e, actual: '0.5%', at: NOW - MIN } : e.id === 'te:gdp' ? { ...e, actual: '0.1%', revised: '0.4%' } : e));
  now.t += 11 * MIN;
  s.refresh(false); await settle();
  assert.ok(titles().includes('Released: USD Core CPI m/m'));
  assert.ok(titles().includes('Differs from forecast: USD Core CPI m/m'));
  assert.ok(titles().includes('Revised: USD GDP'));
  assert.match(notes.find(n => n.title.startsWith('Differs')).body, /\+0\.2 pp above the forecast/);
  assert.ok(JSON.parse(storage.get('shelricktech-news-v1')).alerts.enabled);
  assert.ok(JSON.parse(storage.get('shelricktech-news-alerts-fired-v1')).length >= 5);
  /* A new store (page reload) does not repeat alerts that already fired. */
  const n0 = notes.length;
  const s2 = new M.NewsStore(deps);
  s2.start(); await settle();
  assert.equal(notes.length, n0);
  s.dispose(); s2.dispose();
});

test('store: demo mode is isolated — labelled records, no requests, no alerts, no archive, no bookmarks', async () => {
  const { deps, calls, notes, storage } = makeDeps({ responses: { '/api/news/intel/calendar': { status: 200, body: calBody([ev({ at: NOW - H, actual: '1' })]) }, '/api/news/intel/feed': { status: 200, body: feedBody([art({})]) } } });
  const s = new M.NewsStore(deps);
  s.start(); await settle();
  const liveCalls = calls.length;
  s.updateAlerts({ enabled: true, released: true });
  s.updateSettings({ demo: true });
  await settle();
  const snap = s.getSnapshot();
  assert.equal(calls.length, liveCalls, 'demo mode makes no request');
  assert.equal(snap.demo, true);
  assert.ok(snap.events.length > 0 && snap.events.every(e => e.demo));
  assert.ok(snap.articles.every(a => a.demo));
  assert.equal(s.liveEvents(), null, 'other modules never receive demo data');
  s.toggleBookmark(snap.articles[0]);
  assert.equal(s.getSnapshot().bookmarks.length, 0);
  s.checkAlerts();
  assert.equal(notes.length, 0);
  assert.ok(Object.values(JSON.parse(storage.get('shelricktech-news-archive-v1') || '{}')).every(r => r.provider !== 'demo'));
  s.updateSettings({ demo: false }); await settle();
  assert.ok(s.getSnapshot().events.every(e => !e.demo));
  assert.ok(s.liveEvents());
  s.dispose();
});

test('store: settings are validated; summary cards open filtered views; bookmarks persist', async () => {
  const bad = M.cleanSettings({ timezone: 'Mars/Base', refreshMin: 1, currencies: ['USD', 'XXX', 7], impacts: ['High', 'Huge'], defaultView: 'custom', alerts: { approachingMin: 999, enabled: 'yes' } });
  assert.equal(bad.timezone, 'Africa/Nairobi'); assert.equal(bad.refreshMin, 5); assert.deepEqual(bad.currencies, ['USD']); assert.deepEqual(bad.impacts, ['High']);
  assert.equal(bad.defaultView, 'today'); assert.equal(bad.alerts.approachingMin, 15); assert.equal(bad.alerts.enabled, false);
  const a = art({ title: 'Keep me' });
  const { deps, storage } = makeDeps({ responses: { '/api/news/intel/calendar': { status: 200, body: calBody([]) }, '/api/news/intel/feed': { status: 200, body: feedBody([a]) } } });
  const s = new M.NewsStore(deps);
  s.start(); await settle();
  s.openSummary('high');
  assert.deepEqual([s.getSnapshot().tab, s.getSnapshot().calFilters.impacts], ['calendar', ['High']]);
  s.openSummary('released');
  assert.equal(s.getSnapshot().calFilters.status, 'released');
  s.openSummary('headlines');
  assert.equal(s.getSnapshot().tab, 'news');
  s.openSummary('volatility');
  assert.equal(s.getSnapshot().tab, 'timeline');
  s.toggleBookmark(a);
  assert.equal(JSON.parse(storage.get('shelricktech-news-bookmarks-v1'))[0].title, 'Keep me');
  s.updateSettings({ timezone: 'America/New_York' });
  assert.equal(JSON.parse(storage.get('shelricktech-news-v1')).timezone, 'America/New_York');
  s.dispose();
});

test('store: untrusted payloads are checked', () => {
  assert.equal(M.asCalendar({ events: 'x' }), null);
  assert.equal(M.asCalendar(null), null);
  const c = M.asCalendar(calBody([ev({}), { id: 1 }, null, { id: 'x', title: 't', at: 'soon', impact: 'High' }]));
  assert.equal(c.events.length, 1);
  const f = M.asFeed(feedBody([art({ verification: 'trust-me' }), { id: 'x' }]));
  assert.equal(f.articles.length, 1); assert.equal(f.articles[0].verification, 'unverified');
});

/* ------------------------------------------------------------- mounted UI */

test('mounted UI: header, summary, calendar table with text impact labels, detail panel, feed, tabs, legacy hidden', async () => {
  const cpi = ev({ id: 'te:cpi', title: 'Core CPI m/m', impact: 'High', category: 'Inflation', at: NOW + 2 * H, forecast: '0.3%', previous: '0.2%', sourceOffset: '-05:00' });
  const nfp = ev({ id: 'te:nfp', title: 'Non-Farm Employment Change', impact: 'High', category: 'Employment', at: NOW - 2 * H, forecast: '175K', previous: '150K', actual: '212K', revised: '160K' });
  const { deps, navs } = makeDeps({ responses: {
    '/api/news/intel/calendar': { status: 200, body: calBody([cpi, nfp]) },
    '/api/news/intel/feed': { status: 200, body: feedBody([art({ title: 'Powell <b>signals</b> patience', summary: '<img src=x onerror=alert(1)>', link: 'javascript:alert(1)', verification: 'official', categories: ['Central Banks'] })]) },
    '/api/news/intel/central-banks': { status: 200, body: { available: false, reason: 'not_configured', detail: 'Policy rates need the keyed provider.', decisions: [] } }
  } });
  const root = document.getElementById('newsIntelRoot');
  const ctl = M.mountNewsIntel(root, { ...deps, measured: () => 'Measured on gold (2020–2023).' });
  assert.equal(document.getElementById('newsLegacy').hidden, true);
  assert.ok(document.getElementById('view-news').classList.contains('nix-host'));
  assert.ok(document.getElementById('nix-style'));
  ctl.start(); await settle(); await settle();
  const text = root.textContent;
  assert.match(text, /NEWS & ECONOMIC CALENDAR/);
  assert.match(text, /EAT · UTC\+03:00/);
  assert.match(text, /Connected/);
  const rows = [...root.querySelectorAll('#nixCalTable tbody tr:not(.day)')];
  assert.equal(rows.length, 2);
  assert.match(rows[1].textContent, /Core CPI m\/m/);
  assert.match(rows[1].textContent, /14:30 EAT/);
  assert.match(rows[1].textContent, /Source 06:30 \(UTC−05:00\)/);
  assert.equal(rows[1].querySelector('.nix-imp').textContent, 'High', 'impact has a text label, not colour only');
  assert.match(rows[0].textContent, /212K/);
  assert.match(rows[0].textContent, /160K/);
  assert.match(rows[0].textContent, /Revised/);
  assert.ok(rows[0].querySelector('.nix-val.above'));
  /* Detail panel */
  rows[1].dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await settle();
  const dlg = document.querySelector('[role=dialog]');
  assert.ok(dlg);
  assert.match(dlg.textContent, /What it measures/);
  assert.match(dlg.textContent, /General background, not a forecast/);
  assert.equal(/\b(bullish|bearish)\b/i.test(dlg.textContent), false, 'no automatic bullish / bearish label');
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' }));
  await settle();
  assert.equal(document.querySelector('[role=dialog]'), null);
  /* News tab: sanitised text, unsafe link refused */
  document.getElementById('nix-tab-news').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await settle();
  const card = root.querySelector('.nix-art');
  assert.ok(card);
  assert.equal(card.querySelector('img'), null);
  assert.equal(card.querySelector('h3 b'), null, 'markup in titles is rendered as text');
  assert.match(card.querySelector('h3').textContent, /Powell <b>signals<\/b> patience/);
  assert.equal([...card.querySelectorAll('a')].some(a => a.href.startsWith('javascript')), false);
  assert.match(card.textContent, /Official/);
  /* Central banks without a key: no invented rates */
  document.getElementById('nix-tab-banks').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await settle(); await settle();
  assert.match(root.textContent, /Policy rates need the keyed provider/);
  assert.match(root.textContent, /Central Bank of Kenya/);
  assert.equal(/\d+\.\d+%/.test(root.querySelector('.nix-grid').textContent), false, 'no rate is shown without a provider record');
  /* Market impact: stand-aside warning from the shared service; nav */
  document.getElementById('nix-tab-impact').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await settle();
  assert.match(root.textContent, /Stand-aside warning/);
  assert.match(root.textContent, /Measured on gold/);
  assert.match(root.textContent, /not a prediction/);
  const chartBtn = [...root.querySelectorAll('button')].find(b => b.textContent === 'Scanner');
  chartBtn.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  assert.deepEqual(navs.at(-1), ['scanner', 'EUR/USD']);
  /* Settings → demo mode: banner and labels */
  document.getElementById('nix-tab-settings').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await settle();
  assert.match(root.textContent, /Provider status/);
  ctl.store().updateSettings({ demo: true }); await settle();
  assert.match(root.textContent, /DEMO MODE — every figure/);
  ctl.store().setTab('calendar'); await settle();
  const demoRows = [...root.querySelectorAll('#nixCalTable tbody tr:not(.day)')];
  assert.ok(demoRows.length > 0 && demoRows.every(r => r.querySelector('.nix-tag-demo')), 'every demo row carries a DEMO label');
  ctl.store().updateSettings({ demo: false }); await settle();
  ctl.dispose();
  assert.equal(document.getElementById('newsLegacy').hidden, false);
});

test('mounted UI: calendar outage shows the reason and no rows', async () => {
  const { deps } = makeDeps({ responses: { '/api/news/intel/calendar': { status: 502, body: { error: 'calendar_unavailable', detail: 'No calendar provider could be read (timed out). No events are assumed.' } }, '/api/news/intel/feed': { status: 502, body: { error: 'news_unavailable' } } } });
  const root = document.getElementById('newsIntelRoot');
  const ctl = M.mountNewsIntel(root, { ...deps, measured: () => '' });
  ctl.start(); await settle(); await settle();
  assert.match(root.textContent, /Calendar unavailable/);
  assert.match(root.textContent, /timed out/);
  assert.match(root.textContent, /Unavailable/);
  assert.equal(root.querySelectorAll('#nixCalTable').length, 0);
  assert.ok([...root.querySelectorAll('.nix-card .v')].every(v => v.textContent === '—'), 'summary counts are unknown, not zero');
  ctl.dispose();
});

/* ------------------------------------------------------------- integration */

test('app integration: mounted from the News view, legacy ids kept, no trading path in the module', () => {
  const html = read('index.html');
  for (const id of ['newsIntelRoot', 'newsLegacy', 'newsFeed', 'newsCal', 'newsCalShare', 'tvNews', 'tvCalendar', 'newsBriefBtn', 'newsAiBody']) assert.ok(html.includes(`id="${id}"`), id);
  const main = read('src/main.js');
  assert.match(main, /import \{mountNewsIntel\} from '\.\/news\/mount\.tsx';/);
  assert.match(main, /if\(newsIntel&&view!=='news'\)newsIntel\.stop\(\);/);
  assert.match(main, /if\(view==='news'\)refreshNewsIntel\(\);/);
  assert.match(main, /request:\(path,signal\)=>api\(path,\{signal\}\)/);
  assert.match(main, /standAside:sym=>\{ const c=scannerCalendar\(sym,Date\.now\(\)\);/);
  const tsconfig = read('tsconfig.json');
  assert.ok(tsconfig.includes('"src/news/**/*.ts"') && tsconfig.includes('"src/news/**/*.tsx"'));
  const files = ['store.ts', 'model.ts', 'NewsApp.tsx', 'mount.tsx', 'components/Impact.tsx', 'components/Detail.tsx', 'components/Calendar.tsx', 'components/Feed.tsx', 'components/Banks.tsx'];
  const code = files.map(f => read('src/news/' + f)).join('\n');
  assert.equal(/\b(executeNewsSignal|placeOrder|buy_contract|\/api\/deriv|\/api\/mt5|\/api\/trade)\b/.test(code), false, 'the module has no order path');
  assert.equal(/TRADING_ECONOMICS|api_?key/i.test(code), false, 'no provider key in the front end');
  assert.equal(/dangerouslySetInnerHTML|innerHTML/.test(code), false, 'no raw HTML');
});
