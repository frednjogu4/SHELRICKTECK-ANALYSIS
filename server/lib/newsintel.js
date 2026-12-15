/* ================================================================
 * Shelricktech News & Economic Intelligence — the central service.
 *
 * One provider layer for the economic calendar and the news feed, used by
 * the PC / Render server (server/newsintelapi.js) and the read-only Worker
 * (cloudflare/worker.js). Platform-neutral: only fetch, timers and plain
 * objects, so the same code runs in Node and in a Worker isolate.
 *
 * Providers (adapters):
 *   forexfactory     public weekly calendar (keyless): schedule, impact,
 *                    forecast, previous. It publishes no results (actual),
 *                    no revisions and no history; the service says so in
 *                    `capabilities` instead of inventing them.
 *   tradingeconomics entitled calendar API (TRADING_ECONOMICS_API_KEY, server
 *                    side only, never sent to a browser): adds actual,
 *                    revised previous, the official source and its link,
 *                    last-update time, history by date range, and the
 *                    central-bank rate decisions.
 *   rss              named publishers and official central-bank feeds:
 *                    headline, the publisher's own short description (cut),
 *                    link, publication time. Never the article body.
 *
 * Every record carries its provider, source, timestamps and a verification
 * class. A provider that fails is reported as failed (health), with the
 * last good copy passed on only for a bounded time and flagged `stale`.
 * Nothing here derives a market direction from a headline or a release.
 * ================================================================ */
import { RSS_SOURCES } from './news.js';

/* HTML entity decoder (same rules as src/newsimpact.js). Kept local: the Node
   server is deployed with server/ only, so it must not import from src/. */
const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function decodeEntities(text) {
  return String(text == null ? '' : text).replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z]{2,6});/gi, (whole, body) => {
    const key = body.toLowerCase();
    if (key[0] !== '#') return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, key) ? NAMED_ENTITIES[key] : whole;
    const code = key[1] === 'x' ? parseInt(key.slice(2), 16) : parseInt(key.slice(1), 10);
    return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

export const INTEL_VERSION = 1;
export const FF_CALENDAR_URL = 'https://nfs.faireconomy.media/ff_calendar_thisweek.json';
export const FF_PROVIDER_PAGE = 'https://www.forexfactory.com/calendar';
export const TE_ORIGIN = 'https://api.tradingeconomics.com';

/** Headline sources: the three publishers the app already reads, and the official feeds of three central banks. */
export const FEED_SOURCES = Object.freeze([
  ...RSS_SOURCES.map((s) => Object.freeze({ id: s.name.toLowerCase().replace(/[^a-z0-9]+/g, ''), name: s.name, url: s.url, kind: 'publisher', bank: null })),
  Object.freeze({ id: 'fed', name: 'Federal Reserve', url: 'https://www.federalreserve.gov/feeds/press_all.xml', kind: 'official', bank: 'FED' }),
  Object.freeze({ id: 'ecb', name: 'European Central Bank', url: 'https://www.ecb.europa.eu/rss/press.html', kind: 'official', bank: 'ECB' }),
  Object.freeze({ id: 'boe', name: 'Bank of England', url: 'https://www.bankofengland.co.uk/rss/news', kind: 'official', bank: 'BOE' })
]);

/** Limits. */
export const LIMITS = Object.freeze({
  maxRangeDays: 45,
  maxPastDays: 400,
  maxFutureDays: 120,
  maxEvents: 1500,
  maxArticles: 80,
  perSourceArticles: 20,
  maxFeedBytes: 1_000_000,
  maxCalendarBytes: 2_500_000,
  summaryChars: 280,
  timeoutMs: 8000
});
export const KEEP = Object.freeze({
  ffMs: 15 * 60_000,
  teCurrentMs: 5 * 60_000,
  tePastMs: 6 * 3600_000,
  feedMs: 5 * 60_000,
  banksMs: 6 * 3600_000,
  failureMs: 60_000,
  lastGoodCalendarMs: 6 * 3600_000,
  lastGoodFeedMs: 2 * 3600_000
});

/* ------------------------------------------------------------ regions */

/** ForexFactory names a currency where other calendars name a country. */
export const CURRENCY_REGION = Object.freeze({
  USD: 'United States', EUR: 'Euro Area', GBP: 'United Kingdom', JPY: 'Japan', AUD: 'Australia', CAD: 'Canada',
  CHF: 'Switzerland', NZD: 'New Zealand', CNY: 'China', KES: 'Kenya', ALL: 'Global'
});
const COUNTRY_CURRENCY = Object.freeze({
  'united states': 'USD', 'euro area': 'EUR', germany: 'EUR', france: 'EUR', italy: 'EUR', spain: 'EUR', netherlands: 'EUR',
  belgium: 'EUR', austria: 'EUR', finland: 'EUR', greece: 'EUR', portugal: 'EUR', ireland: 'EUR', 'united kingdom': 'GBP',
  japan: 'JPY', canada: 'CAD', switzerland: 'CHF', australia: 'AUD', 'new zealand': 'NZD', china: 'CNY', kenya: 'KES'
});
/** The countries of the central banks the app follows, as the keyed calendar names them. */
export const BANK_COUNTRIES = Object.freeze(['united states', 'euro area', 'united kingdom', 'japan', 'switzerland', 'canada', 'australia', 'new zealand', 'kenya']);

/* ------------------------------------------------------------ small helpers */

const str = (v, max = 200) => (v == null ? '' : String(v)).replace(/\s+/g, ' ').trim().slice(0, max);
const orNull = (v, max = 40) => { const s = str(v, max); return s ? s : null; };

/** FNV-1a, 32 bit, as 8 hex characters: a stable short id for records without one. */
export function hashId(text) {
  let h = 0x811c9dc5;
  const s = String(text);
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}

/** An http(s) address, or '' for anything else (javascript:, data:, relative). */
export function safeUrl(value) {
  try {
    const u = new URL(String(value == null ? '' : value).trim());
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : '';
  } catch { return ''; }
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const dayMs = (day) => Date.parse(day + 'T00:00:00Z');
const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);

/** A requested date range, checked: { from, to } as YYYY-MM-DD (inclusive), or an error code. */
export function parseRange(query, nowMs) {
  const today = isoDay(nowMs);
  const from = typeof query?.from === 'string' && query.from ? query.from : null;
  const to = typeof query?.to === 'string' && query.to ? query.to : null;
  if (!from && !to) {
    /* Default: the current UTC week, Monday to Sunday. */
    const d = new Date(dayMs(today));
    const monday = dayMs(today) - ((d.getUTCDay() + 6) % 7) * 86400000;
    return { ok: true, from: isoDay(monday), to: isoDay(monday + 6 * 86400000) };
  }
  if (!from || !to || !DAY_RE.test(from) || !DAY_RE.test(to) || !Number.isFinite(dayMs(from)) || !Number.isFinite(dayMs(to))) return { ok: false, error: 'range_invalid', detail: 'from and to must both be dates as YYYY-MM-DD.' };
  if (dayMs(to) < dayMs(from)) return { ok: false, error: 'range_invalid', detail: 'to is before from.' };
  if ((dayMs(to) - dayMs(from)) / 86400000 + 1 > LIMITS.maxRangeDays) return { ok: false, error: 'range_too_long', detail: 'At most ' + LIMITS.maxRangeDays + ' days per request.' };
  if ((dayMs(today) - dayMs(from)) / 86400000 > LIMITS.maxPastDays) return { ok: false, error: 'range_too_old', detail: 'At most ' + LIMITS.maxPastDays + ' days back.' };
  if ((dayMs(to) - dayMs(today)) / 86400000 > LIMITS.maxFutureDays) return { ok: false, error: 'range_too_far', detail: 'At most ' + LIMITS.maxFutureDays + ' days ahead.' };
  return { ok: true, from, to };
}

/* ------------------------------------------------------------ calendar: categories */

export const EVENT_CATEGORIES = Object.freeze(['Interest Rates', 'Central Banks', 'Inflation', 'Employment', 'Growth', 'Business Surveys', 'Consumer', 'Housing', 'Trade', 'Energy', 'Government', 'Holiday', 'Other']);
const CATEGORY_RULES = [
  ['Holiday', /\b(bank holidays?|holidays?)\b/i],
  ['Interest Rates', /\b((interest|cash|policy|bank|overnight|official|funds|benchmark|refinancing|deposit facility|main refinancing|lending|repo)\s+rate|rate (decision|statement)|monetary policy (statement|summary|decision|report|assessment)|fomc statement|fed(eral)? funds)\b/i],
  ['Central Banks', /\b(speaks|speech|testif|minutes|press conference|fomc|ecb|boe|boj|snb|rba|rbnz|boc|cbk|governor|chair|president|mpc|monetary policy|financial stability|economic projections|beige book)\b/i],
  ['Inflation', /\b(cpi|ppi|pce|hicp|rpi|inflation|price index|deflator|prices)\b/i],
  ['Employment', /\b(employment|payrolls?|unemployment|jobless|claimant|jobs|earnings|wages?|labou?r|jolts|adp)\b/i],
  ['Energy', /\b(crude|oil|natural gas|gasoline|distillate|inventories|eia|rig count)\b/i],
  ['Housing', /\b(housing|home|homes|building|construction|mortgage|starts|permits|house price)\b/i],
  ['Consumer', /\b(retail sales|consumer|spending|household|personal income)\b/i],
  ['Business Surveys', /\b(pmi|ism|zew|ifo|tankan|sentiment|confidence|business|nfib|empire state|philly|philadelphia|richmond|kc fed|chicago)\b/i],
  ['Growth', /\b(gdp|growth|industrial production|manufacturing production|factory orders|durable goods|capacity utili[sz]ation|output)\b/i],
  ['Trade', /\b(trade balance|current account|exports|imports|tic )\b/i],
  ['Government', /\b(budget|treasury|auction|bond|election|government|fiscal|debt|parliament|congress|tariff)\b/i]
];
/** The category of a release, from its title (and the keyed provider's own category when there is one). */
export function eventCategory(title, providerCategory = '', impact = '') {
  if (/holiday/i.test(String(impact))) return 'Holiday';
  const text = String(providerCategory || '') + ' ' + String(title || '');
  for (const [cat, re] of CATEGORY_RULES) if (re.test(text)) return cat;
  return 'Other';
}

/* ------------------------------------------------------------ calendar: adapters */

const ffImpact = (v) => { const s = String(v || '').toLowerCase(); return s.includes('high') ? 'High' : s.includes('med') ? 'Medium' : s === 'holiday' ? 'Holiday' : 'Low'; };

/** One ForexFactory row → a normalised event, or null when it has no date or title. */
export function normaliseFf(row, readAtMs) {
  if (!row || typeof row !== 'object' || !row.title || !row.date) return null;
  const at = Date.parse(String(row.date));
  if (!Number.isFinite(at)) return null;
  const impact = ffImpact(row.impact);
  const ccy = str(row.country, 8).toUpperCase() || 'ALL';
  const title = str(decodeEntities(row.title), 140);
  const offset = (String(row.date).match(/([+-]\d\d:\d\d|Z)$/) || [])[1] || 'Z';
  const allDay = impact === 'Holiday';
  return {
    id: 'ff:' + hashId([ccy, title, isoDay(at)].join('|')),
    provider: 'forexfactory',
    title,
    country: CURRENCY_REGION[ccy] || ccy,
    currency: ccy === 'ALL' ? null : ccy,
    category: eventCategory(title, '', impact),
    impact,
    at: allDay ? dayMs(isoDay(at)) : at,
    allDay,
    sourceOffset: offset === 'Z' ? '+00:00' : offset,
    previous: orNull(row.previous),
    forecast: orNull(row.forecast),
    actual: orNull(row.actual),
    revised: null,
    providerForecast: null,
    unit: null,
    reference: null,
    sourceName: 'ForexFactory public weekly calendar',
    sourceUrl: FF_PROVIDER_PAGE,
    updatedAt: null,
    retrievedAt: readAtMs,
    verification: 'provider_schedule'
  };
}

const teImpact = (n) => (Number(n) === 3 ? 'High' : Number(n) === 2 ? 'Medium' : 'Low');
const teStamp = (v) => { if (typeof v !== 'string' || !/^\d{4}-\d\d-\d\dT/.test(v)) return NaN; return Date.parse(/[zZ]|[+-]\d\d:\d\d$/.test(v) ? v : v + 'Z'); };

/** One TradingEconomics calendar row → a normalised event, or null. */
export function normaliseTe(row, readAtMs) {
  if (!row || typeof row !== 'object' || !row.Event || !row.Date) return null;
  const at = teStamp(row.Date);
  if (!Number.isFinite(at)) return null;
  const country = str(row.Country, 40);
  const ccy = str(row.Currency, 8).toUpperCase() || COUNTRY_CURRENCY[country.toLowerCase()] || null;
  const title = str(decodeEntities(row.Event), 140);
  const updated = teStamp(row.LastUpdate);
  const allDay = String(row.DateSpan ?? '0') !== '0';
  const impact = teImpact(row.Importance);
  return {
    id: 'te:' + (row.CalendarId != null ? str(row.CalendarId, 32) : hashId([country, title, row.Date].join('|'))),
    provider: 'tradingeconomics',
    title,
    country: country || (ccy && CURRENCY_REGION[ccy]) || 'Global',
    currency: ccy,
    category: eventCategory(title, str(row.Category, 60), impact),
    impact,
    at,
    allDay,
    sourceOffset: '+00:00',
    previous: orNull(row.Previous),
    forecast: orNull(row.Forecast),
    actual: orNull(row.Actual),
    revised: orNull(row.Revised),
    providerForecast: orNull(row.TEForecast),
    unit: orNull(row.Unit, 16),
    reference: orNull(row.Reference, 24),
    sourceName: str(row.Source, 80) || 'Trading Economics',
    sourceUrl: safeUrl(row.SourceURL) || (row.URL ? safeUrl('https://tradingeconomics.com' + String(row.URL)) : '') || null,
    updatedAt: Number.isFinite(updated) ? updated : null,
    retrievedAt: readAtMs,
    verification: safeUrl(row.SourceURL) ? 'official_source_linked' : 'provider_reported'
  };
}

/** Events, one per id (the later read wins), sorted by time then impact. */
export function dedupeEvents(events) {
  const byId = new Map();
  for (const e of events) if (e) byId.set(e.id, e);
  const rank = { High: 0, Medium: 1, Low: 2, Holiday: 3 };
  return [...byId.values()].sort((a, b) => a.at - b.at || (rank[a.impact] ?? 9) - (rank[b.impact] ?? 9) || a.title.localeCompare(b.title));
}

/* ------------------------------------------------------------ news: feed parsing */

const CDATA = /^<!\[CDATA\[([\s\S]*?)\]\]>$/;
const textOf = (raw) => {
  let s = String(raw || '').trim();
  const m = s.match(CDATA); if (m) s = m[1];
  s = decodeEntities(s.replace(/<!\[CDATA\[|\]\]>/g, ''));
  s = s.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]*>/g, ' ');
  return decodeEntities(s).replace(/\s+/g, ' ').trim();
};
const tag = (block, name) => { const m = block.match(new RegExp('<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)<\\/' + name + '>', 'i')); return m ? m[1] : ''; };

/** A publisher's short description, cut at a word boundary. Never the article. */
export function shortSummary(text, title = '') {
  const s = String(text || '').trim();
  if (!s || s.toLowerCase() === String(title || '').trim().toLowerCase()) return null;
  if (s.length <= LIMITS.summaryChars) return s;
  const cut = s.slice(0, LIMITS.summaryChars);
  return cut.slice(0, Math.max(cut.lastIndexOf(' '), 120)).replace(/[\s,;:.-]+$/, '') + '…';
}

/** RSS 2.0 and Atom entries → { title, link, summary, published, updated }. Never throws. */
export function parseFeed(xml, max = LIMITS.perSourceArticles) {
  const text = String(xml || '');
  const out = [];
  const isAtom = /<feed[\s>]/i.test(text) && !/<rss[\s>]/i.test(text);
  const blocks = text.split(isAtom ? /<entry[\s>]/i : /<item[\s>]/i).slice(1);
  for (const raw of blocks) {
    const block = raw.split(isAtom ? /<\/entry>/i : /<\/item>/i)[0];
    const title = textOf(tag(block, 'title')).slice(0, 220);
    let link = '';
    if (isAtom) {
      const links = [...block.matchAll(/<link\b([^>]*)\/?>/gi)].map((m) => m[1]);
      const pick = links.find((a) => /rel="alternate"/i.test(a)) || links.find((a) => !/rel=/i.test(a)) || links[0] || '';
      const m = pick.match(/href="([^"]+)"/i); link = m ? decodeEntities(m[1]) : '';
    }
    else link = textOf(tag(block, 'link')) || ((block.match(/<guid[^>]*isPermaLink="true"[^>]*>([\s\S]*?)<\/guid>/i) || [])[1] || '');
    const url = safeUrl(textOf(link) || link);
    const summary = shortSummary(textOf(tag(block, isAtom ? 'summary' : 'description') || tag(block, 'content')), title);
    const pub = Date.parse(textOf(tag(block, isAtom ? 'published' : 'pubDate')) || textOf(tag(block, 'dc:date')) || textOf(tag(block, 'updated')));
    const upd = Date.parse(textOf(tag(block, 'updated')) || textOf(tag(block, 'atom:updated')));
    if (!title || !url) continue;
    out.push({ title, link: url, summary, published: Number.isFinite(pub) ? pub : null, updated: Number.isFinite(upd) && Number.isFinite(pub) && upd - pub > 60_000 ? upd : null });
    if (out.length >= max) break;
  }
  return out;
}

/* ------------------------------------------------------------ news: classification */

export const NEWS_CATEGORIES = Object.freeze(['Global Economy', 'Central Banks', 'Inflation', 'Interest Rates', 'Employment', 'Government Policy', 'Geopolitics', 'Commodities', 'Foreign Exchange', 'Stock Markets', 'Cryptocurrency', 'Technology & AI']);
const NEWS_RULES = [
  ['Central Banks', /\b(central bank|fed|federal reserve|fomc|ecb|bank of england|boe|boj|bank of japan|snb|swiss national bank|rba|reserve bank|rbnz|bank of canada|boc|pboc|cbk|powell|lagarde|bailey|ueda|policymakers?|monetary policy|rate[- ]setters?)\b/i],
  ['Inflation', /\b(inflation|cpi|ppi|pce|deflation|price pressures?|consumer prices|producer prices|disinflation)\b/i],
  ['Interest Rates', /\b(rate cuts?|rate hikes?|rate decision|rates? (rise|rises|hike|hold|unchanged)|interest rates?|yields?|bonds?|treasur(y|ies)|gilts?|bunds?|basis points?|bps)\b/i],
  ['Employment', /\b(jobs?|payrolls?|unemployment|jobless|labou?r market|employment|wages?|hiring|layoffs?)\b/i],
  ['Government Policy', /\b(tariffs?|government|budget|fiscal|tax(es)?|congress|parliament|white house|treasury secretary|sanctions?|regulat\w*|election|stimulus|shutdown|lawmakers?|ministry|minister)\b/i],
  ['Geopolitics', /\b(war|conflict|military|missiles?|troops|ukraine|russia|taiwan|israel|iran|gaza|middle east|geopolitic\w*|attacks?|ceasefire|nato|strikes? on)\b/i],
  ['Commodities', /\b(oil|crude|brent|wti|gold|silver|copper|opec\+?|natural gas|commodit\w+|wheat|metals?)\b/i],
  ['Foreign Exchange', /\b(dollar|euro|yen|sterling|pound|forex|fx|currenc\w+|eur\/usd|usd\/jpy|gbp\/usd|aud\/usd|usd\/cad|usd\/chf|franc|loonie|aussie|kiwi|dxy|greenback|shilling)\b/i],
  ['Stock Markets', /\b(stocks?|equit\w+|shares|s&p|s&amp;p|nasdaq|dow|dax|ftse|nikkei|wall street|earnings|indices|index futures)\b/i],
  ['Cryptocurrency', /\b(bitcoin|crypto\w*|ether(eum)?|btc|stablecoins?|blockchain|token)\b/i],
  ['Technology & AI', /\b(ai|artificial intelligence|chips?|semiconductors?|nvidia|tech|software|apple|microsoft|alphabet|google|meta|openai|data cent(er|re)s?)\b/i],
  ['Global Economy', /\b(global|world economy|imf|world bank|g7|g20|oecd|recession|economy|economic growth|gdp|outlook)\b/i]
];
/** The categories of a headline (title + summary), most specific first; at least one. */
export function articleCategories(title, summary, source) {
  const text = String(title || '') + ' ' + String(summary || '');
  const out = [];
  if (source && source.kind === 'official' && source.bank) out.push('Central Banks');
  for (const [cat, re] of NEWS_RULES) if (re.test(text) && !out.includes(cat)) out.push(cat);
  return out.length ? out.slice(0, 4) : ['Global Economy'];
}

export const VERIFICATION = Object.freeze({
  official: 'Official announcement — published by the institution itself.',
  reporting: 'Reporting — a news report by the named publisher. The app does not confirm it independently.',
  analysis: 'Analysis or opinion — an interpretation, preview or forecast by the publisher, not a reported fact.',
  unverified: 'Unverified claim — attributed to unnamed sources or reported as unconfirmed.'
});
const UNVERIFIED_RE = /\b(reportedly|sources? (say|said|tell|told)|people familiar|according to (a )?sources?|rumou?r\w*|unconfirmed|unverified|speculat\w+|allegedly|claims? that)\b/i;
const ANALYSIS_RE = /\b(analysis|outlook|forecast|preview|technical|what to (expect|watch)|explainer|opinion|column|chart of the day|could|may|might|eyes|week ahead|price prediction|scenarios?|strategist|analysts? (say|see|expect))\b/i;
/** The verification class of a headline: official, reporting, analysis or unverified. */
export function verificationOf(title, summary, source) {
  if (source && source.kind === 'official') return 'official';
  const text = String(title || '') + ' ' + String(summary || '');
  if (UNVERIFIED_RE.test(text)) return 'unverified';
  if (ANALYSIS_RE.test(text)) return 'analysis';
  return 'reporting';
}

/* ------------------------------------------------------------ news: duplicates */

/** The address of an article without tracking parameters, fragment or trailing slash. */
export function canonicalUrl(url) {
  try {
    const u = new URL(url);
    u.hash = '';
    for (const k of [...u.searchParams.keys()]) if (/^(utm_|mc_|cmp|ref$|src$|fbclid|gclid|ocid)/i.test(k)) u.searchParams.delete(k);
    return (u.protocol + '//' + u.host.toLowerCase().replace(/^www\./, '') + u.pathname.replace(/\/+$/, '') + (u.search || '')).toLowerCase();
  } catch { return String(url || '').toLowerCase(); }
}
const STOP = new Set(['the', 'a', 'an', 'to', 'of', 'in', 'on', 'for', 'and', 'as', 'at', 'by', 'with', 'is', 'are', 'its', 'after', 'from', 'over', 'amid']);
const tokens = (title) => new Set(String(title || '').toLowerCase().replace(/&amp;/g, '&').replace(/[^a-z0-9%$.&/ ]+/g, ' ').split(/\s+/).filter((w) => w && !STOP.has(w)));
/** Jaccard similarity of two headlines' significant words. */
export function titleSimilarity(a, b) {
  const x = tokens(a), y = tokens(b);
  if (!x.size || !y.size) return 0;
  let inter = 0; for (const w of x) if (y.has(w)) inter++;
  return inter / (x.size + y.size - inter);
}
export const DUPLICATE_SIMILARITY = 0.8;
export const DUPLICATE_WINDOW_MS = 12 * 3600_000;
/**
 * One article per story: the same address (after cleaning) or a near-identical headline within twelve hours
 * is a duplicate. The earliest copy is kept; the publishers of the others are listed under `alsoReportedBy`.
 */
export function dedupeArticles(articles) {
  const sorted = [...articles].sort((a, b) => (a.publishedAt ?? Infinity) - (b.publishedAt ?? Infinity));
  const kept = [];
  const byUrl = new Map();
  let merged = 0;
  for (const a of sorted) {
    const key = canonicalUrl(a.link);
    let dup = byUrl.get(key) || null;
    if (!dup) dup = kept.find((k) => titleSimilarity(k.title, a.title) >= DUPLICATE_SIMILARITY && (k.publishedAt == null || a.publishedAt == null || Math.abs(k.publishedAt - a.publishedAt) <= DUPLICATE_WINDOW_MS)) || null;
    if (dup) {
      merged++;
      if (a.publisher !== dup.publisher && !dup.alsoReportedBy.includes(a.publisher)) dup.alsoReportedBy.push(a.publisher);
      dup.duplicates++;
      if (!dup.summary && a.summary) dup.summary = a.summary;
      if (!byUrl.has(key)) byUrl.set(key, dup);
      continue;
    }
    const copy = { ...a, alsoReportedBy: [], duplicates: 0 };
    kept.push(copy); byUrl.set(key, copy);
  }
  kept.sort((a, b) => (b.publishedAt ?? -Infinity) - (a.publishedAt ?? -Infinity));
  return { articles: kept, merged };
}

/** One feed item of a source → a normalised article. */
export function normaliseArticle(item, source, readAtMs) {
  const categories = articleCategories(item.title, item.summary, source);
  return {
    id: 'n:' + hashId(canonicalUrl(item.link)),
    title: item.title,
    summary: item.summary,
    link: item.link,
    publisher: source.name,
    sourceId: source.id,
    sourceKind: source.kind,
    bank: source.bank || null,
    publishedAt: item.published,
    updatedAt: item.updated,
    retrievedAt: readAtMs,
    categories,
    verification: verificationOf(item.title, item.summary, source)
  };
}

/* ------------------------------------------------------------ provider health */

/** Why a request failed, in words that are safe to show. Never an internal error text or an address with a key. */
export function failureText(error) {
  const m = String((error && error.message) || '');
  if (/^HTTP \d{3}$/.test(m)) return m;
  if (error && error.kind === 'rate_limited') return 'rate limited by the provider';
  if (error && (error.name === 'TimeoutError' || error.name === 'AbortError')) return 'timed out';
  if (error && error.kind === 'shape') return 'unusable answer';
  if (error && error.kind === 'size') return 'answer too large';
  if (error && error.kind === 'auth') return 'key rejected by the provider';
  return 'unreachable';
}
const feedError = (kind, message) => Object.assign(new Error(message), { kind });

/** A provider's health record. */
function healthRecord(id, name, kind) {
  return { id, name, kind, state: 'unknown', configured: true, lastOkAt: null, lastErrorAt: null, lastError: null, latencyMs: null, failures: 0, retryAfter: null };
}

/* ------------------------------------------------------------ the service */

/**
 * The central News & Economic Intelligence service.
 *   calendar({from,to})  normalised events for a date range (keyed provider when configured, else the weekly calendar)
 *   feed()               normalised, classified, de-duplicated articles from every headline source
 *   centralBanks()       rate decisions of the followed central banks (keyed provider only)
 *   health()             one record per provider: state, last success, last failure, latency
 */
export function createNewsIntelService({ fetchImpl = (...a) => fetch(...a), env = {}, now = () => Date.now(), log = () => {}, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), retries = 2, baseDelayMs = 400 } = {}) {
  const teKey = (() => { const k = String(env.TRADING_ECONOMICS_API_KEY || '').trim(); return k && !/guest/i.test(k) && k.length >= 8 ? k : ''; })();
  const health = new Map();
  const H = (id, name, kind) => { if (!health.has(id)) health.set(id, healthRecord(id, name, kind)); return health.get(id); };
  H('forexfactory', 'ForexFactory public weekly calendar', 'calendar');
  const te = H('tradingeconomics', 'Trading Economics calendar API', 'calendar');
  if (!teKey) { te.configured = false; te.state = 'not_configured'; }
  for (const s of FEED_SOURCES) H(s.id, s.name, s.kind === 'official' ? 'official_feed' : 'news_feed');

  const cache = new Map();
  const inflight = new Map();
  const lastGood = new Map();

  function ok(rec, startedAt) { rec.state = 'ok'; rec.lastOkAt = now(); rec.latencyMs = Math.max(0, now() - startedAt); rec.failures = 0; rec.lastError = null; rec.retryAfter = null; }
  function fail(rec, error, startedAt) {
    rec.failures++; rec.lastErrorAt = now(); rec.lastError = failureText(error); rec.latencyMs = Math.max(0, now() - startedAt);
    rec.state = error && error.kind === 'rate_limited' ? 'rate_limited' : rec.lastOkAt && now() - rec.lastOkAt < 3600_000 ? 'degraded' : 'down';
    log('warn', 'news_provider_failed', { provider: rec.id, reason: rec.lastError, failures: rec.failures, duration_ms: rec.latencyMs });
  }

  async function readText(res, maxBytes) {
    if (!res.body || typeof res.body.getReader !== 'function') { const t = String(await res.text()); if (t.length > maxBytes) throw feedError('size', 'oversize'); return t; }
    const reader = res.body.getReader(); const chunks = []; let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) { await reader.cancel().catch(() => undefined); throw feedError('size', 'oversize'); }
      chunks.push(value);
    }
    const bytes = new Uint8Array(total); let o = 0; for (const c of chunks) { bytes.set(c, o); o += c.byteLength; }
    return new TextDecoder('utf-8').decode(bytes);
  }

  /** One provider request: timeout, retry with exponential backoff on network errors and 5xx, rate-limit aware. */
  async function request(rec, url, { accept, maxBytes }) {
    if (rec.retryAfter && now() < rec.retryAfter) throw feedError('rate_limited', 'rate limited');
    let lastErr = null;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const res = await fetchImpl(url, { headers: { accept, 'user-agent': 'Mozilla/5.0 (compatible; shelricktech-news)' }, redirect: 'follow', signal: AbortSignal.timeout(LIMITS.timeoutMs) });
        if (res.status === 429) {
          const ra = Number(res.headers?.get?.('retry-after'));
          rec.retryAfter = now() + (Number.isFinite(ra) && ra > 0 ? Math.min(ra, 900) * 1000 : 60_000);
          throw feedError('rate_limited', 'rate limited');
        }
        if (res.status === 401 || res.status === 403) throw Object.assign(feedError(rec.id === 'tradingeconomics' ? 'auth' : 'http', 'HTTP ' + res.status), { final: true });
        if (!res.ok) throw Object.assign(feedError('http', 'HTTP ' + res.status), { final: res.status < 500 });
        return await readText(res, maxBytes);
      } catch (e) {
        lastErr = e;
        if (e && (e.final || e.kind === 'rate_limited' || e.kind === 'size')) break;
        if (attempt < retries) await sleep(baseDelayMs * 2 ** attempt + Math.floor(Math.random() * 100));
      }
    }
    throw lastErr;
  }

  /** A cached value, the shared in-flight promise, or a fresh load. */
  async function cached(key, ttl, load) {
    const c = cache.get(key);
    if (c && now() - c.at < (c.ok ? ttl : KEEP.failureMs)) { if (c.ok) return c.value; throw c.error; }
    if (inflight.has(key)) return inflight.get(key);
    const p = (async () => {
      try { const value = await load(); cache.set(key, { at: now(), ok: true, value }); return value; }
      catch (error) { cache.set(key, { at: now(), ok: false, error }); throw error; }
      finally { inflight.delete(key); }
    })();
    inflight.set(key, p);
    return p;
  }

  /* ---- adapters ---- */

  async function ffWeek() {
    const rec = health.get('forexfactory');
    return cached('ff:week', KEEP.ffMs, async () => {
      const startedAt = now();
      try {
        const text = await request(rec, FF_CALENDAR_URL, { accept: 'application/json', maxBytes: LIMITS.maxCalendarBytes });
        let rows; try { rows = JSON.parse(text); } catch { throw feedError('shape', 'not JSON'); }
        if (!Array.isArray(rows)) throw feedError('shape', 'not a list');
        const readAt = now();
        const events = dedupeEvents(rows.slice(0, LIMITS.maxEvents).map((r) => normaliseFf(r, readAt)));
        ok(rec, startedAt);
        /* The feed is one ForexFactory week, Sunday to Saturday: coverage is that whole week, so a quiet day in it is a day without events, not a gap. */
        const days = events.filter((e) => !e.allDay).map((e) => e.at).sort((a, b) => a - b);
        const sunday = days.length ? dayMs(isoDay(days[Math.floor(days.length / 2)])) - new Date(days[Math.floor(days.length / 2)]).getUTCDay() * 86400000 : null;
        const value = { events, readAt, coverage: sunday === null ? null : { from: isoDay(sunday), to: isoDay(sunday + 6 * 86400000) } };
        lastGood.set('ff:week', value);
        return value;
      } catch (e) { fail(rec, e, startedAt); throw e; }
    });
  }

  async function teRange(from, to, countries = 'All') {
    const rec = health.get('tradingeconomics');
    const past = dayMs(to) < dayMs(isoDay(now()));
    return cached('te:' + countries + ':' + from + ':' + to, past ? KEEP.tePastMs : KEEP.teCurrentMs, async () => {
      const startedAt = now();
      try {
        const url = new URL(TE_ORIGIN + '/calendar/country/' + encodeURIComponent(countries).replace(/%2C/gi, ',') + '/' + from + '/' + to);
        url.searchParams.set('c', teKey); url.searchParams.set('f', 'json');
        const text = await request(rec, url.href, { accept: 'application/json', maxBytes: LIMITS.maxCalendarBytes });
        let rows; try { rows = JSON.parse(text); } catch { throw feedError('shape', 'not JSON'); }
        if (!Array.isArray(rows)) throw feedError('shape', 'not a list');
        const readAt = now();
        const events = dedupeEvents(rows.slice(0, LIMITS.maxEvents).map((r) => normaliseTe(r, readAt)));
        ok(rec, startedAt);
        const value = { events, readAt, coverage: { from, to } };
        lastGood.set('te:' + countries + ':' + from + ':' + to, value);
        return value;
      } catch (e) { fail(rec, e, startedAt); throw e; }
    });
  }

  const inRange = (e, from, to) => { const d = isoDay(e.at); return d >= from && d <= to; };
  const providerInfo = (id) => id === 'tradingeconomics'
    ? { id, name: 'Trading Economics calendar API', capabilities: { actual: true, revision: true, history: true, sourceUrl: true, futureWeeks: true } }
    : { id: 'forexfactory', name: 'ForexFactory public weekly calendar', capabilities: { actual: false, revision: false, history: false, sourceUrl: false, futureWeeks: false } };
  const healthList = () => [...health.values()].map((r) => ({ ...r }));

  async function calendar(query = {}) {
    const range = parseRange(query, now());
    if (!range.ok) return { status: 400, body: { error: range.error, detail: range.detail } };
    const { from, to } = range;
    const notes = [];
    if (teKey) {
      try {
        const v = await teRange(from, to);
        return { status: 200, body: { version: INTEL_VERSION, provider: providerInfo('tradingeconomics'), range: { from, to }, coverage: v.coverage, events: v.events, fetched_at: v.readAt, served_at: now(), stale: false, notes, providers: healthList() } };
      } catch (e) {
        const lg = lastGood.get('te:All:' + from + ':' + to);
        if (lg && now() - lg.readAt < KEEP.lastGoodCalendarMs) {
          return { status: 200, body: { version: INTEL_VERSION, provider: providerInfo('tradingeconomics'), range: { from, to }, coverage: lg.coverage, events: lg.events, fetched_at: lg.readAt, served_at: now(), stale: true, notes: ['Trading Economics could not be read (' + failureText(e) + '). This is the copy read at the time shown.'], providers: healthList() } };
        }
        notes.push('Trading Economics could not be read (' + failureText(e) + '); the public weekly calendar is shown instead, without results or revisions.');
      }
    }
    try {
      const v = await ffWeek();
      if (!v.coverage || to < v.coverage.from || from > v.coverage.to) notes.push('The public weekly calendar covers ' + (v.coverage ? v.coverage.from + ' to ' + v.coverage.to : 'no dates') + ' (UTC) only, so the requested dates show no events: the source has none for them, which does not mean nothing is scheduled. Other weeks need the keyed calendar provider.');
      else if (from < v.coverage.from || to > v.coverage.to) notes.push('The public weekly calendar covers ' + v.coverage.from + ' to ' + v.coverage.to + ' (UTC). Requested days outside that week show no events because the source has none for them, not because nothing is scheduled.');
      return { status: 200, body: { version: INTEL_VERSION, provider: providerInfo('forexfactory'), range: { from, to }, coverage: v.coverage, events: v.events.filter((e) => inRange(e, from, to)), fetched_at: v.readAt, served_at: now(), stale: false, notes, providers: healthList() } };
    } catch (e) {
      const lg = lastGood.get('ff:week');
      if (lg && now() - lg.readAt < KEEP.lastGoodCalendarMs) {
        notes.push('The weekly calendar could not be read (' + failureText(e) + '). This is the copy read at the time shown.');
        return { status: 200, body: { version: INTEL_VERSION, provider: providerInfo('forexfactory'), range: { from, to }, coverage: lg.coverage, events: lg.events.filter((x) => inRange(x, from, to)), fetched_at: lg.readAt, served_at: now(), stale: true, notes, providers: healthList() } };
      }
      return { status: 502, body: { error: 'calendar_unavailable', detail: 'No calendar provider could be read (' + failureText(e) + '). No events are assumed.', notes, providers: healthList() } };
    }
  }

  async function feed() {
    try {
      const value = await cached('feed', KEEP.feedMs, async () => {
        const startedAt = now();
        const settled = await Promise.allSettled(FEED_SOURCES.map(async (s) => {
          const rec = health.get(s.id); const t0 = now();
          try {
            const text = await request(rec, s.url, { accept: 'application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.8, */*;q=0.5', maxBytes: LIMITS.maxFeedBytes });
            const items = parseFeed(text);
            if (!items.length) throw feedError('shape', 'no items');
            ok(rec, t0);
            return items;
          } catch (e) { fail(rec, e, t0); throw e; }
        }));
        const readAt = now();
        const sources = []; const all = [];
        settled.forEach((r, i) => {
          const s = FEED_SOURCES[i];
          if (r.status === 'fulfilled') { for (const it of r.value) all.push(normaliseArticle(it, s, readAt)); sources.push({ id: s.id, name: s.name, kind: s.kind, ok: true, count: r.value.length, error: null }); }
          else sources.push({ id: s.id, name: s.name, kind: s.kind, ok: false, count: 0, error: failureText(r.reason) });
        });
        if (!all.length) throw Object.assign(feedError('none', 'no source'), { sources });
        const { articles, merged } = dedupeArticles(all);
        log('info', 'news_feed_read', { sources: sources.filter((s) => s.ok).length, failed: sources.filter((s) => !s.ok).length, articles: articles.length, duplicates: merged, duration_ms: Math.max(0, now() - startedAt) });
        const v = { articles: articles.slice(0, LIMITS.maxArticles), duplicatesMerged: merged, sources, readAt };
        lastGood.set('feed', v);
        return v;
      });
      return { status: 200, body: { version: INTEL_VERSION, articles: value.articles, duplicates_merged: value.duplicatesMerged, sources: value.sources, fetched_at: value.readAt, served_at: now(), stale: false, providers: healthList() } };
    } catch (e) {
      const lg = lastGood.get('feed');
      const sources = e && e.sources ? e.sources : FEED_SOURCES.map((s) => ({ id: s.id, name: s.name, kind: s.kind, ok: false, count: 0, error: health.get(s.id).lastError || 'unreachable' }));
      if (lg && now() - lg.readAt < KEEP.lastGoodFeedMs) return { status: 200, body: { version: INTEL_VERSION, articles: lg.articles, duplicates_merged: lg.duplicatesMerged, sources, fetched_at: lg.readAt, served_at: now(), stale: true, providers: healthList() } };
      return { status: 502, body: { error: 'news_unavailable', detail: 'No headline source could be read right now. No substitute headlines are shown.', sources, providers: healthList() } };
    }
  }

  async function centralBanks() {
    if (!teKey) return { status: 200, body: { version: INTEL_VERSION, available: false, reason: 'not_configured', detail: 'Policy rates and meeting dates come from the keyed calendar provider (TRADING_ECONOMICS_API_KEY on the server), which is not configured. Rate decisions in the loaded calendar week are still shown.', decisions: [], providers: healthList() } };
    const today = now();
    const from = isoDay(today - 200 * 86400000), to = isoDay(today + LIMITS.maxFutureDays * 86400000);
    try {
      const v = await cached('banks', KEEP.banksMs, async () => {
        /* Two requests, each within the provider's usual range size: the past 200 days and the next 120. */
        const mid = isoDay(today);
        const [past, next] = await Promise.all([teRange(from, mid, BANK_COUNTRIES.join(',')), teRange(mid, to, BANK_COUNTRIES.join(','))]);
        const decisions = dedupeEvents([...past.events, ...next.events]).filter((e) => e.category === 'Interest Rates');
        return { decisions, readAt: Math.min(past.readAt, next.readAt) };
      });
      return { status: 200, body: { version: INTEL_VERSION, available: true, range: { from, to }, decisions: v.decisions, fetched_at: v.readAt, served_at: now(), providers: healthList() } };
    } catch (e) {
      return { status: 502, body: { error: 'central_banks_unavailable', detail: 'The keyed calendar provider could not be read (' + failureText(e) + '). No rates or meeting dates are assumed.', providers: healthList() } };
    }
  }

  return {
    calendar,
    feed,
    centralBanks,
    health: () => ({ status: 200, body: { version: INTEL_VERSION, served_at: now(), keyedCalendar: !!teKey, providers: healthList() } }),
    /** For tests: whether the keyed provider is configured. */
    keyed: () => !!teKey
  };
}
