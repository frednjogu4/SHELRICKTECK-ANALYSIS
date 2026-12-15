/*
 * News & Economic Intelligence service (server/lib/newsintel.js) and its
 * routes on the PC server (server/newsintelapi.js) and the Cloudflare Worker.
 * Every provider is a fake fetch: no network. Covers normalisation, the
 * provider choice, timeouts / retries with backoff / 429, last-good copies,
 * stale flags, de-duplication, classification, range validation, health, and
 * that the keyed provider's key never appears in any answer or log line.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import {
  createNewsIntelService, parseFeed, parseRange, normaliseFf, normaliseTe, dedupeEvents, dedupeArticles, eventCategory,
  articleCategories, verificationOf, canonicalUrl, titleSimilarity, safeUrl, shortSummary, failureText, FEED_SOURCES,
  FF_CALENDAR_URL, TE_ORIGIN, LIMITS, KEEP, normaliseArticle
} from '../../server/lib/newsintel.js';
import { mountNewsIntelApi } from '../../server/newsintelapi.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (p) => readFileSync(join(root, p), 'utf8');

const NOW = Date.UTC(2026, 11, 15, 9, 30, 0); // Tuesday 15 Dec 2026, 09:30 UTC
const KEY = 'te-secret-key-1234567890';

/* ------------------------------------------------------------- fixtures */
const FF_ROWS = [
  { title: 'Core CPI m/m', country: 'USD', date: '2026-12-15T08:30:00-05:00', impact: 'High', forecast: '0.3%', previous: '0.2%' },
  { title: 'Core CPI m/m', country: 'USD', date: '2026-12-15T08:30:00-05:00', impact: 'High', forecast: '0.3%', previous: '0.2%' }, // duplicate row
  { title: 'German ZEW Economic Sentiment', country: 'EUR', date: '2026-12-15T05:00:00-05:00', impact: 'Medium', forecast: '7.1', previous: '6.9' },
  { title: 'Federal Funds Rate', country: 'USD', date: '2026-12-16T14:00:00-05:00', impact: 'High', forecast: '4.25%', previous: '4.50%' },
  { title: 'Bank Holiday', country: 'JPY', date: '2026-12-14T00:00:00-05:00', impact: 'Holiday', forecast: '', previous: '' },
  { title: 'Crude Oil Inventories', country: 'USD', date: '2026-12-16T10:30:00-05:00', impact: 'Low', forecast: '-1.2M', previous: '0.8M' },
  { title: '', country: 'USD', date: 'bad' }
];
const TE_ROWS = [
  { CalendarId: '123', Date: '2026-12-15T13:30:00', Country: 'United States', Category: 'Inflation Rate MoM', Event: 'Core Inflation Rate MoM', Reference: 'Nov', Source: 'U.S. Bureau of Labor Statistics', SourceURL: 'https://www.bls.gov', Actual: '0.4%', Previous: '0.2%', Forecast: '0.3%', TEForecast: '0.3%', URL: '/united-states/core-inflation-rate-mom', DateSpan: '0', Importance: 3, LastUpdate: '2026-12-15T13:31:00', Revised: '0.3%', Currency: '', Unit: '%' },
  { CalendarId: '124', Date: '2026-12-16T19:00:00', Country: 'United States', Category: 'Interest Rate', Event: 'Fed Interest Rate Decision', Reference: '', Source: 'Federal Reserve', SourceURL: 'javascript:alert(1)', Actual: '', Previous: '4.50%', Forecast: '4.25%', TEForecast: '4.25%', URL: '/united-states/interest-rate', DateSpan: '0', Importance: 3, LastUpdate: '2026-12-10T10:00:00', Revised: '', Currency: '', Unit: '%' },
  { CalendarId: '125', Date: '2026-12-15T00:00:00', Country: 'Kenya', Category: 'Holidays', Event: 'Jamhuri Day', DateSpan: '1', Importance: 1, Currency: '' }
];
const RSS = (items) => '<?xml version="1.0"?><rss version="2.0"><channel><title>x</title>' + items.map(i => `<item><title>${i.t}</title><link>${i.l}</link><description><![CDATA[${i.d || ''}]]></description><pubDate>${new Date(i.at).toUTCString()}</pubDate></item>`).join('') + '</channel></rss>';
const ATOM = '<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Monetary policy decisions</title><link rel="self" href="https://www.ecb.europa.eu/self.xml"/><link rel="alternate" href="https://www.ecb.europa.eu/press/pr/date/2026/html/ecb.mp261210.en.html"/><summary>The Governing Council decided to keep the three key interest rates unchanged.</summary><published>2026-12-10T13:15:00Z</published><updated>2026-12-10T13:20:00Z</updated></entry></feed>';

function res(status, body, headers = {}) {
  return { status, ok: status >= 200 && status < 300, headers: { get: (k) => headers[k.toLowerCase()] ?? null }, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) };
}
/** A fake fetch routing by URL; records every URL asked for. */
function fakeFetch(routes) {
  const calls = [];
  const fn = async (url) => {
    calls.push(String(url));
    for (const [match, handler] of routes) if (String(url).includes(match)) return typeof handler === 'function' ? handler(String(url), calls) : handler;
    throw new TypeError('fetch failed for ' + url);
  };
  fn.calls = calls;
  return fn;
}
const feedRoutes = (overrides = {}) => [
  ...Object.entries(overrides),
  ['fxstreet', res(200, RSS([{ t: 'Gold steadies as Fed decision nears', l: 'https://www.fxstreet.com/news/gold-1?utm_source=rss', d: '<p>Gold holds its range ahead of the FOMC.</p>', at: NOW - 600e3 }, { t: 'EUR/USD could rally if CPI misses, analysts say', l: 'https://www.fxstreet.com/news/eur-2', d: 'A preview.', at: NOW - 1200e3 }]))],
  ['investing.com', res(200, RSS([{ t: 'Gold steadies as Fed decision nears', l: 'https://www.investing.com/news/gold-x', d: 'Same story, other publisher.', at: NOW - 900e3 }, { t: 'China reportedly weighs new stimulus, sources say', l: 'https://www.investing.com/news/china', at: NOW - 3000e3 }]))],
  ['cnbc.com', res(200, RSS([{ t: 'Nvidia shares climb on AI chip demand', l: 'https://www.cnbc.com/ai', at: NOW - 5000e3 }]))],
  ['federalreserve.gov', res(200, RSS([{ t: 'Federal Reserve issues FOMC statement', l: 'https://www.federalreserve.gov/newsevents/pressreleases/monetary20261216a.htm', at: NOW - 86400e3 }]))],
  ['ecb.europa.eu', res(200, ATOM)],
  ['bankofengland', res(200, RSS([{ t: 'Bank Rate maintained at 4%', l: 'https://www.bankofengland.co.uk/monetary-policy-summary/2026/december-2026', at: NOW - 2 * 86400e3 }]))]
];
function service(fetchImpl, { env = {}, clock } = {}) {
  const logs = [];
  const t = clock ?? { now: NOW };
  const sleeps = [];
  const svc = createNewsIntelService({ fetchImpl, env, now: () => t.now, log: (level, event, fields) => logs.push({ level, event, fields }), sleep: async (ms) => { sleeps.push(ms); }, retries: 2, baseDelayMs: 100 });
  return { svc, logs, sleeps, clock: t };
}

/* ------------------------------------------------------------- pure functions */

test('parseRange: default week, validation and limits', () => {
  assert.deepEqual(parseRange({}, NOW), { ok: true, from: '2026-12-14', to: '2026-12-20' });
  assert.equal(parseRange({ from: '2026-12-15', to: '2026-12-14' }, NOW).error, 'range_invalid');
  assert.equal(parseRange({ from: '2026-12-15' }, NOW).error, 'range_invalid');
  assert.equal(parseRange({ from: '15/12/2026', to: '2026-12-16' }, NOW).error, 'range_invalid');
  assert.equal(parseRange({ from: '2026-12-01', to: '2027-01-30' }, NOW).error, 'range_too_long');
  assert.equal(parseRange({ from: '2025-01-01', to: '2025-01-02' }, NOW).error, 'range_too_old');
  assert.equal(parseRange({ from: '2027-06-01', to: '2027-06-02' }, NOW).error, 'range_too_far');
  assert.equal(LIMITS.maxRangeDays, 45);
});

test('normaliseFf: UTC instant, source offset, currency → region, no invented actual or revision', () => {
  const e = normaliseFf(FF_ROWS[0], NOW);
  assert.equal(e.at, Date.UTC(2026, 11, 15, 13, 30));
  assert.equal(e.sourceOffset, '-05:00');
  assert.equal(e.currency, 'USD');
  assert.equal(e.country, 'United States');
  assert.equal(e.category, 'Inflation');
  assert.equal(e.impact, 'High');
  assert.equal(e.actual, null);
  assert.equal(e.revised, null);
  assert.equal(e.provider, 'forexfactory');
  assert.equal(e.verification, 'provider_schedule');
  assert.match(e.id, /^ff:/);
  const h = normaliseFf(FF_ROWS[4], NOW);
  assert.equal(h.allDay, true);
  assert.equal(h.impact, 'Holiday');
  assert.equal(normaliseFf(FF_ROWS[6], NOW), null);
  assert.equal(normaliseFf(null, NOW), null);
  const empty = normaliseFf(FF_ROWS[4], NOW);
  assert.equal(empty.forecast, null, 'an empty provider value is null, not ""');
});

test('normaliseTe: results, revisions, official link only when safe, all-day', () => {
  const [a, b, c] = TE_ROWS.map(r => normaliseTe(r, NOW));
  assert.equal(a.id, 'te:123');
  assert.equal(a.at, Date.UTC(2026, 11, 15, 13, 30));
  assert.equal(a.actual, '0.4%');
  assert.equal(a.revised, '0.3%');
  assert.equal(a.currency, 'USD');
  assert.equal(a.sourceUrl, 'https://www.bls.gov/');
  assert.equal(a.verification, 'official_source_linked');
  assert.equal(a.updatedAt, Date.UTC(2026, 11, 15, 13, 31));
  assert.equal(b.actual, null);
  assert.equal(b.category, 'Interest Rates');
  assert.equal(b.sourceUrl, 'https://tradingeconomics.com/united-states/interest-rate', 'a javascript: link is never used');
  assert.equal(b.verification, 'provider_reported');
  assert.equal(c.allDay, true);
  assert.equal(c.currency, 'KES');
  assert.equal(c.category, 'Holiday');
});

test('eventCategory covers the common releases', () => {
  const cases = { 'Core CPI m/m': 'Inflation', 'Federal Funds Rate': 'Interest Rates', 'FOMC Press Conference': 'Central Banks', 'Non-Farm Employment Change': 'Employment',
    'Unemployment Claims': 'Employment', 'Crude Oil Inventories': 'Energy', 'ISM Services PMI': 'Business Surveys', 'Retail Sales m/m': 'Consumer', 'Building Permits': 'Housing',
    'Prelim GDP q/q': 'Growth', 'Trade Balance': 'Trade', '10-y Bond Auction': 'Government', 'Fed Chair Powell Speaks': 'Central Banks', 'Something New': 'Other' };
  for (const [t, c] of Object.entries(cases)) assert.equal(eventCategory(t), c, t);
  assert.equal(eventCategory('Bank Holiday', '', 'Holiday'), 'Holiday');
});

test('dedupeEvents keeps one per id, ordered by time', () => {
  const list = dedupeEvents(FF_ROWS.map(r => normaliseFf(r, NOW)));
  assert.equal(list.filter(e => e.title === 'Core CPI m/m').length, 1);
  assert.ok(list.every((e, i) => i === 0 || list[i - 1].at <= e.at));
  assert.ok(!list.includes(null));
});

test('parseFeed: RSS (CDATA, entities, HTML stripped) and Atom (alternate link, not self)', () => {
  const rss = parseFeed(RSS([{ t: 'Fed holds rates &amp; signals patience', l: 'https://ex.com/a', d: '<p>The Federal Reserve <b>kept</b> its rate.</p><script>x()</script>', at: NOW }]));
  assert.equal(rss[0].title, 'Fed holds rates & signals patience');
  assert.equal(rss[0].summary.includes('<'), false);
  assert.equal(rss[0].summary.includes('x()'), false, 'script content is dropped');
  assert.equal(rss[0].published, Math.floor(NOW / 1000) * 1000);
  const atom = parseFeed(ATOM);
  assert.equal(atom[0].link, 'https://www.ecb.europa.eu/press/pr/date/2026/html/ecb.mp261210.en.html');
  assert.equal(atom[0].published, Date.UTC(2026, 11, 10, 13, 15));
  assert.equal(atom[0].updated, Date.UTC(2026, 11, 10, 13, 20));
  assert.deepEqual(parseFeed('not xml at all'), []);
});

test('shortSummary is the publisher description, capped — never the article', () => {
  const long = 'word '.repeat(400);
  const s = shortSummary(long, 'Title');
  assert.ok(s.length <= LIMITS.summaryChars + 1);
  assert.equal(shortSummary('Title', 'Title'), null, 'a description that repeats the title is dropped');
});

test('classification: categories (max 4) and verification classes', () => {
  assert.deepEqual(articleCategories('Fed raises interest rates as inflation persists', '', null).slice(0, 3).sort(), ['Central Banks', 'Inflation', 'Interest Rates']);
  assert.ok(articleCategories('Bitcoin jumps', '', null).includes('Cryptocurrency'));
  assert.ok(articleCategories('Nvidia AI chips', '', null).includes('Technology & AI'));
  assert.ok(articleCategories('Oil prices rise as OPEC cuts', '', null).includes('Commodities'));
  assert.ok(articleCategories('x', '', { kind: 'official', bank: 'FED' }).includes('Central Banks'));
  assert.ok(articleCategories('Fed ECB BoE inflation rates gold oil dollar stocks bitcoin AI tariffs war', '', null).length <= 4);
  assert.equal(verificationOf('Anything', '', { kind: 'official' }), 'official');
  assert.equal(verificationOf('China reportedly weighs stimulus, sources say', '', null), 'unverified');
  assert.equal(verificationOf('Gold could rally as Fed eyes cuts', '', null), 'analysis');
  assert.equal(verificationOf('US CPI rises 0.3% in November', '', null), 'reporting');
});

test('article de-duplication: canonical URL, similar titles within 12 h, also-reported-by', () => {
  assert.equal(canonicalUrl('https://Ex.com/a/?utm_source=x&id=2#frag'), 'https://ex.com/a?id=2');
  assert.ok(titleSimilarity('Gold steadies as Fed decision nears', 'Gold steadies as the Fed decision nears') >= 0.8);
  assert.ok(titleSimilarity('Gold steadies', 'Oil drops on supply') < 0.3);
  const src = (id, name) => ({ id, name, kind: 'publisher', bank: null });
  const items = [
    normaliseArticle({ title: 'Gold steadies as Fed decision nears', link: 'https://a.com/1', summary: null, published: NOW - 1000, updated: null }, src('a', 'A'), NOW),
    normaliseArticle({ title: 'Gold steadies as Fed decision nears', link: 'https://b.com/1', summary: null, published: NOW - 2000, updated: null }, src('b', 'B'), NOW),
    normaliseArticle({ title: 'Gold steadies as Fed decision nears', link: 'https://c.com/1', summary: null, published: NOW - 20 * 3600e3, updated: null }, src('c', 'C'), NOW),
    normaliseArticle({ title: 'Gold steadies as Fed decision nears', link: 'https://a.com/1?utm_medium=x', summary: null, published: NOW, updated: null }, src('a', 'A'), NOW)
  ];
  const { articles, merged } = dedupeArticles(items);
  assert.equal(articles.length, 2, 'the 20-hour-old copy is a separate story');
  assert.equal(merged, 2);
  assert.equal(articles[0].publisher, 'B', 'the earliest copy of the story is kept');
  assert.deepEqual(articles[0].alsoReportedBy, ['A']);
  assert.equal(articles[0].duplicates, 2);
});

test('safeUrl allows http(s) only', () => {
  assert.equal(safeUrl('https://x.com/a'), 'https://x.com/a');
  assert.equal(safeUrl('javascript:alert(1)'), '');
  assert.equal(safeUrl('data:text/html,hi'), '');
  assert.equal(safeUrl('//x.com'), '');
});

test('failureText never echoes a URL or key', () => {
  const e = new TypeError('fetch failed https://api.tradingeconomics.com/calendar?c=' + KEY);
  assert.equal(failureText(e), 'unreachable');
  assert.equal(failureText(Object.assign(new Error('x'), { name: 'TimeoutError' })), 'timed out');
  assert.equal(failureText(new Error('HTTP 503')), 'HTTP 503');
});

/* ------------------------------------------------------------- the service */

test('calendar without a key: the weekly calendar, filtered to the range, capabilities stated', async () => {
  const f = fakeFetch([[FF_CALENDAR_URL, res(200, FF_ROWS)]]);
  const { svc } = service(f);
  assert.equal(svc.keyed(), false);
  const r = await svc.calendar({ from: '2026-12-15', to: '2026-12-15' });
  assert.equal(r.status, 200);
  assert.equal(r.body.provider.id, 'forexfactory');
  assert.equal(r.body.provider.capabilities.actual, false);
  assert.deepEqual(r.body.coverage, { from: '2026-12-13', to: '2026-12-19' }, 'coverage is the Sunday–Saturday provider week');
  assert.deepEqual(r.body.events.map(e => e.title).sort(), ['Core CPI m/m', 'German ZEW Economic Sentiment']);
  assert.equal(r.body.stale, false);
  assert.equal(r.body.fetched_at, NOW);
  assert.ok(f.calls.every(u => !u.includes('tradingeconomics')));
  const wide = await svc.calendar({ from: '2026-12-10', to: '2026-12-25' });
  assert.match(wide.body.notes.join(' '), /covers 2026-12-13 to 2026-12-19/);
  const r2 = await svc.calendar({ from: '2026-12-16', to: '2026-12-16' });
  assert.equal(f.calls.length, 1, 'one provider read serves every range (cache)');
  assert.equal(r2.body.events.length, 2);
});

test('calendar: invalid ranges are 400 and read nothing', async () => {
  const f = fakeFetch([]);
  const { svc } = service(f);
  assert.equal((await svc.calendar({ from: 'x', to: 'y' })).status, 400);
  assert.equal((await svc.calendar({ from: '2026-01-01', to: '2026-12-31' })).body.error, 'range_too_long');
  assert.equal(f.calls.length, 0);
});

test('calendar with a key: keyed provider, results and revisions; the key never leaves the server', async () => {
  const f = fakeFetch([[TE_ORIGIN, res(200, TE_ROWS)]]);
  const { svc, logs } = service(f, { env: { TRADING_ECONOMICS_API_KEY: KEY } });
  const r = await svc.calendar({ from: '2026-12-15', to: '2026-12-16' });
  assert.equal(r.status, 200);
  assert.equal(r.body.provider.id, 'tradingeconomics');
  assert.equal(r.body.provider.capabilities.actual, true);
  assert.equal(r.body.events.find(e => e.id === 'te:123').actual, '0.4%');
  const u = new URL(f.calls[0]);
  assert.equal(u.pathname, '/calendar/country/All/2026-12-15/2026-12-16');
  assert.equal(u.searchParams.get('c'), KEY);
  const h = svc.health();
  for (const out of [r.body, h.body, logs]) assert.equal(JSON.stringify(out).includes(KEY), false);
});

test('a guest or too-short key is ignored', () => {
  assert.equal(service(fakeFetch([]), { env: { TRADING_ECONOMICS_API_KEY: 'guest:guest' } }).svc.keyed(), false);
  assert.equal(service(fakeFetch([]), { env: { TRADING_ECONOMICS_API_KEY: 'abc' } }).svc.keyed(), false);
});

test('keyed provider failing: falls back to the weekly calendar with a note; a rejected key is not echoed', async () => {
  const f = fakeFetch([[TE_ORIGIN, res(401, 'bad key ' + KEY)], [FF_CALENDAR_URL, res(200, FF_ROWS)]]);
  const { svc, logs } = service(f, { env: { TRADING_ECONOMICS_API_KEY: KEY } });
  const r = await svc.calendar({ from: '2026-12-15', to: '2026-12-15' });
  assert.equal(r.status, 200);
  assert.equal(r.body.provider.id, 'forexfactory');
  assert.match(r.body.notes[0], /Trading Economics could not be read \(HTTP 401\)/);
  assert.equal(f.calls.filter(u => u.includes(TE_ORIGIN)).length, 1, '401 is final: no retry');
  const te = r.body.providers.find(p => p.id === 'tradingeconomics');
  assert.equal(te.state, 'down');
  assert.equal(JSON.stringify([r.body, logs]).includes(KEY), false);
});

test('retries with exponential backoff on network errors and 5xx, then succeeds', async () => {
  let n = 0;
  const f = fakeFetch([[FF_CALENDAR_URL, () => (++n < 3 ? res(503, 'busy') : res(200, FF_ROWS))]]);
  const { svc, sleeps } = service(f);
  const r = await svc.calendar({});
  assert.equal(r.status, 200);
  assert.equal(n, 3);
  assert.equal(sleeps.length, 2);
  assert.ok(sleeps[0] >= 100 && sleeps[0] < 200 && sleeps[1] >= 200 && sleeps[1] < 300, 'backoff doubles: ' + sleeps);
});

test('429: no retry, provider marked rate limited and left alone until Retry-After', async () => {
  const f = fakeFetch([[FF_CALENDAR_URL, res(429, 'slow down', { 'retry-after': '120' })]]);
  const { svc, clock } = service(f);
  const r = await svc.calendar({});
  assert.equal(r.status, 502);
  assert.equal(r.body.error, 'calendar_unavailable');
  assert.match(r.body.detail, /rate limited/);
  assert.equal(f.calls.length, 1);
  assert.equal(r.body.providers.find(p => p.id === 'forexfactory').state, 'rate_limited');
  clock.now += KEEP.failureMs + 1000; // failure cache expired, Retry-After (120 s) not yet
  await svc.calendar({});
  assert.equal(f.calls.length, 1, 'still inside Retry-After: the provider is not asked');
  clock.now += 120_000;
  await svc.calendar({});
  assert.equal(f.calls.length, 2);
});

test('outage after a good read: the last good copy, flagged stale, until it is too old', async () => {
  let up = true;
  const f = fakeFetch([[FF_CALENDAR_URL, () => (up ? res(200, FF_ROWS) : res(500, 'down'))]]);
  const { svc, clock } = service(f);
  assert.equal((await svc.calendar({})).body.stale, false);
  up = false;
  clock.now += KEEP.ffMs + 1;
  const r = await svc.calendar({});
  assert.equal(r.status, 200);
  assert.equal(r.body.stale, true);
  assert.equal(r.body.fetched_at, NOW, 'the time of the copy, not now');
  assert.match(r.body.notes.join(' '), /could not be read \(HTTP 500\)/);
  assert.equal(r.body.providers.find(p => p.id === 'forexfactory').state, 'degraded');
  clock.now = NOW + KEEP.lastGoodCalendarMs + 1;
  const old = await svc.calendar({});
  assert.equal(old.status, 502, 'a copy older than the limit is not served');
});

test('unusable answers are failures, never empty calendars', async () => {
  for (const body of ['<html>blocked</html>', { not: 'a list' }]) {
    const { svc } = service(fakeFetch([[FF_CALENDAR_URL, res(200, body)]]));
    const r = await svc.calendar({});
    assert.equal(r.status, 502);
    assert.match(r.body.detail, /unusable answer/);
  }
});

test('oversized answers are refused', async () => {
  const big = '[' + ' '.repeat(LIMITS.maxCalendarBytes + 10) + ']';
  const { svc } = service(fakeFetch([[FF_CALENDAR_URL, res(200, big)]]));
  const r = await svc.calendar({});
  assert.equal(r.status, 502);
  assert.match(r.body.detail, /too large/);
});

test('concurrent requests share one provider read', async () => {
  let release;
  const gate = new Promise(r => { release = r; });
  const f = fakeFetch([[FF_CALENDAR_URL, async () => { await gate; return res(200, FF_ROWS); }]]);
  const { svc } = service(f);
  const p = Promise.all([svc.calendar({}), svc.calendar({ from: '2026-12-15', to: '2026-12-15' }), svc.calendar({})]);
  release();
  const out = await p;
  assert.ok(out.every(r => r.status === 200));
  assert.equal(f.calls.length, 1);
});

test('feed: all sources, classified, de-duplicated, official feeds marked; one failing source is reported, not hidden', async () => {
  const f = fakeFetch(feedRoutes({ cnbc: res(500, 'x') }));
  const { svc, logs } = service(f);
  const r = await svc.feed();
  assert.equal(r.status, 200);
  const b = r.body;
  assert.equal(b.sources.length, FEED_SOURCES.length);
  assert.equal(b.sources.find(s => s.id === 'cnbc').ok, false);
  assert.equal(b.sources.find(s => s.id === 'cnbc').error, 'HTTP 500');
  assert.equal(b.duplicates_merged, 1);
  const gold = b.articles.find(a => a.title.startsWith('Gold steadies'));
  assert.equal(gold.alsoReportedBy.length, 1);
  assert.equal(gold.publisher, 'Investing.com', 'the earliest copy is kept');
  assert.deepEqual(gold.alsoReportedBy, ['FXStreet']);
  assert.equal(gold.link, 'https://www.investing.com/news/gold-x', 'the publisher link is kept as published');
  assert.equal(b.articles.find(a => a.sourceId === 'fed').verification, 'official');
  assert.equal(b.articles.find(a => a.sourceId === 'ecb').bank, 'ECB');
  assert.equal(b.articles.find(a => /reportedly/.test(a.title)).verification, 'unverified');
  assert.equal(b.articles.find(a => /could rally/.test(a.title)).verification, 'analysis');
  assert.ok(b.articles.every(a => a.categories.length <= 4 && (a.summary === null || a.summary.length <= 281)));
  assert.ok(b.articles.every((a, i) => i === 0 || (b.articles[i - 1].publishedAt ?? 0) >= (a.publishedAt ?? 0)), 'newest first');
  assert.ok(logs.some(l => l.event === 'news_feed_read'));
});

test('feed: every source down → 502 with each source\'s reason; no substitute headlines', async () => {
  const { svc } = service(fakeFetch([]));
  const r = await svc.feed();
  assert.equal(r.status, 502);
  assert.equal(r.body.error, 'news_unavailable');
  assert.equal(r.body.sources.length, FEED_SOURCES.length);
  assert.ok(r.body.sources.every(s => !s.ok && s.error === 'unreachable'));
  assert.equal(r.body.articles, undefined);
});

test('feed: outage after a good read serves the stale copy', async () => {
  let up = true;
  const routes = feedRoutes().map(([m, h]) => [m, () => (up ? h : res(503, 'x'))]);
  const { svc, clock } = service(fakeFetch(routes));
  assert.equal((await svc.feed()).body.stale, false);
  up = false;
  clock.now += KEEP.feedMs + 1;
  const r = await svc.feed();
  assert.equal(r.status, 200);
  assert.equal(r.body.stale, true);
  assert.ok(r.body.sources.every(s => !s.ok));
});

test('central banks: not configured without a key (no invented rates); decisions with one', async () => {
  const none = await service(fakeFetch([])).svc.centralBanks();
  assert.equal(none.status, 200);
  assert.equal(none.body.available, false);
  assert.equal(none.body.reason, 'not_configured');
  assert.deepEqual(none.body.decisions, []);
  const f = fakeFetch([[TE_ORIGIN, res(200, TE_ROWS)]]);
  const { svc } = service(f, { env: { TRADING_ECONOMICS_API_KEY: KEY } });
  const r = await svc.centralBanks();
  assert.equal(r.body.available, true);
  assert.deepEqual(r.body.decisions.map(d => d.id), ['te:124']);
  assert.equal(f.calls.length, 2);
  assert.ok(f.calls.every(u => u.includes('/calendar/country/united%20states,euro%20area')));
  assert.equal(JSON.stringify(r.body).includes(KEY), false);
});

test('health lists every provider with its state', async () => {
  const { svc } = service(fakeFetch([[FF_CALENDAR_URL, res(200, FF_ROWS)]]));
  await svc.calendar({});
  const h = svc.health().body;
  assert.equal(h.keyedCalendar, false);
  const ids = h.providers.map(p => p.id);
  for (const id of ['forexfactory', 'tradingeconomics', ...FEED_SOURCES.map(s => s.id)]) assert.ok(ids.includes(id), id);
  assert.equal(h.providers.find(p => p.id === 'forexfactory').state, 'ok');
  assert.equal(h.providers.find(p => p.id === 'tradingeconomics').state, 'not_configured');
});

/* ------------------------------------------------------------- routes */

test('PC server routes: GET only, no-store, query passed through, errors contained', async () => {
  const routes = new Map();
  const app = { get: (path, ...handlers) => routes.set(path, handlers) };
  const calls = [];
  const fake = {
    calendar: async (q) => { calls.push(q); return { status: 200, body: { events: [] } }; },
    feed: async () => { throw new Error('boom'); },
    centralBanks: async () => ({ status: 200, body: { available: false } }),
    health: () => ({ status: 200, body: { providers: [] } })
  };
  let limited = 0;
  mountNewsIntelApi(app, { service: fake, rateLimit: () => (_q, _r, next) => { limited++; next(); } });
  assert.deepEqual([...routes.keys()].sort(), ['/api/news/intel/calendar', '/api/news/intel/central-banks', '/api/news/intel/feed', '/api/news/intel/health']);
  const run = async (path, query = {}) => {
    const [limit, handler] = routes.get(path);
    const out = { headers: {}, code: 0, body: null };
    const resObj = { set: (k, v) => { out.headers[k] = v; return resObj; }, status: (c) => { out.code = c; return resObj; }, json: (b) => { out.body = b; return resObj; } };
    await new Promise(r => limit({ query }, resObj, r));
    await handler({ query }, resObj);
    return out;
  };
  const a = await run('/api/news/intel/calendar', { from: '2026-12-15', to: ['x'] });
  assert.equal(a.code, 200);
  assert.equal(a.headers['cache-control'], 'no-store');
  assert.deepEqual(calls[0], { from: '2026-12-15', to: '' }, 'non-string query values are dropped');
  const b = await run('/api/news/intel/feed');
  assert.equal(b.code, 500);
  assert.equal(b.body.error, 'news_intel_failed');
  assert.equal(JSON.stringify(b.body).includes('boom'), false);
  assert.equal(limited, 2);
});

test('PC server and Worker wiring', () => {
  const app = read('server/app.js');
  assert.match(app, /import \{mountNewsIntelApi\} from '\.\/newsintelapi\.js';/);
  assert.match(app, /mountNewsIntelApi\(app, \{ service: newsIntelService, env: process\.env, log, rateLimit \}\);/);
  const w = read('cloudflare/worker.js');
  for (const p of ['/api/news/intel/calendar', '/api/news/intel/feed', '/api/news/intel/central-banks', '/api/news/intel/health']) assert.ok(w.includes(`['${p}', ['GET']]`), p);
  assert.match(w, /createNewsIntelService\(\{ fetchImpl, now, env: \{\}, /, 'the hosted Worker passes no secret binding to the news service');
  assert.doesNotMatch(w, /TRADING_ECONOMICS_API_KEY/);
  assert.match(w, /enforceRateLimit\(env, request, 'AURUM_MARKET_LIMITER', 'news-intel'\)/);
  const svc = read('server/lib/newsintel.js');
  assert.equal(/\b(execute|placeTrade|placeOrder|mt5|deriv|buy_contract)\b/i.test(svc), false, 'the news service has no trading path');
});

test('server news modules import nothing outside server/ (Render deploys server/ only)', async () => {
  const { readFile } = await import('node:fs/promises');
  for (const f of ['server/lib/newsintel.js', 'server/newsintelapi.js']) {
    const src = await readFile(new URL('../../' + f, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /from\s+['"]\.\.\/\.\.\/src\//, f + ' must not import src/');
  }
});
