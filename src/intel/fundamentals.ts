/*
 * Fundamental analysis: the News & Economic Intelligence service's calendar
 * and headline feed (/api/news/intel/*, normalised by server/lib/newsintel.js),
 * filtered to the instrument. Nothing is fetched from anywhere else and nothing
 * is written here that a provider did not publish.
 *
 * Relevance (documented rule):
 *   calendar — HIGH when the event currency is one of the instrument's
 *              currencies and the impact is High; MEDIUM for Medium impact or an
 *              indirect link (src/news/reference.ts marketLinks); LOW otherwise.
 *   headlines — matched by the instrument's currencies / names / categories;
 *              relevance HIGH when the headline names the instrument directly.
 * Verification comes from the feed: official and reporting items are reported
 * facts; analysis items are opinion / forecasts; unverified is unverified.
 * Market relationships are general tendencies, never stated as guaranteed.
 */
import type { Article, NewsEvent, Verification } from '../news/types.ts';
import { VERIFICATION_LABEL } from '../news/types.ts';
import { marketLinks, indicatorFor } from '../news/reference.ts';
import { safeLink } from '../news/model.ts';
import type { IntelInstrument } from './types.ts';

export type Relevance = 'HIGH' | 'MEDIUM' | 'LOW';
export type FundTopic = 'Central banks' | 'Interest rates' | 'Inflation' | 'Employment' | 'Growth' | 'Geopolitics' | 'Commodities' | 'Government policy' | 'Other';
export const FUND_TOPICS: readonly FundTopic[] = ['Central banks', 'Interest rates', 'Inflation', 'Employment', 'Growth', 'Geopolitics', 'Commodities', 'Government policy', 'Other'];

export interface FundEvent {
  readonly id: string; readonly title: string; readonly at: number; readonly allDay: boolean; readonly country: string; readonly currency: string | null;
  readonly impact: string; readonly topic: FundTopic; readonly forecast: string | null; readonly previous: string | null; readonly actual: string | null;
  readonly source: string; readonly link: string | null; readonly relevance: Relevance; readonly relationship: string; readonly retrievedAt: number; readonly demo: boolean;
}
export interface FundHeadline {
  readonly id: string; readonly title: string; readonly publisher: string; readonly at: number | null; readonly link: string | null; readonly topic: FundTopic;
  readonly verification: Verification; readonly kind: 'CONFIRMED NEWS' | 'OPINION / ANALYSIS' | 'UNVERIFIED'; readonly countries: readonly string[];
  readonly instruments: readonly string[]; readonly relevance: Relevance; readonly retrievedAt: number; readonly demo: boolean;
}
export interface Fundamentals {
  readonly events: readonly FundEvent[];      /* upcoming and recent, sorted by time */
  readonly headlines: readonly FundHeadline[];
  readonly calendarAt: number | null;
  readonly feedAt: number | null;
  readonly calendarError: string | null;
  readonly feedError: string | null;
  readonly notes: readonly string[];
}

const TOPIC_OF_CAT: Readonly<Record<string, FundTopic>> = {
  'Interest Rates': 'Interest rates', 'Central Banks': 'Central banks', Inflation: 'Inflation', Employment: 'Employment', Growth: 'Growth', 'Business Surveys': 'Growth',
  Consumer: 'Growth', Housing: 'Growth', Trade: 'Growth', Energy: 'Commodities', Government: 'Government policy', 'Global Economy': 'Growth', 'Government Policy': 'Government policy',
  Geopolitics: 'Geopolitics', Commodities: 'Commodities'
};
export const topicOf = (cats: readonly string[]): FundTopic => { for (const c of cats) { const t = TOPIC_OF_CAT[c]; if (t) return t; } return 'Other'; };

const CCY_COUNTRY: Readonly<Record<string, string>> = { USD: 'United States', EUR: 'Euro area', GBP: 'United Kingdom', JPY: 'Japan', AUD: 'Australia', NZD: 'New Zealand', CAD: 'Canada', CHF: 'Switzerland', CNY: 'China' };
const CCY_WORDS: Readonly<Record<string, RegExp>> = {
  USD: /\b(fed|federal reserve|powell|fomc|u\.?s\.?|united states|dollar|treasur(y|ies)|nonfarm|payrolls)\b/i,
  EUR: /\b(ecb|lagarde|euro(zone| area)?|germany|german|france|eurozone)\b/i,
  GBP: /\b(boe|bank of england|bailey|sterling|pound|u\.?k\.?|britain|british)\b/i,
  JPY: /\b(boj|bank of japan|ueda|yen|japan|japanese)\b/i,
  AUD: /\b(rba|reserve bank of australia|aussie|australia)\b/i,
  NZD: /\b(rbnz|kiwi|new zealand)\b/i,
  CAD: /\b(boc|bank of canada|loonie|canada|canadian)\b/i,
  CHF: /\b(snb|swiss national bank|franc|switzerland|swiss)\b/i,
  CNY: /\b(pboc|china|chinese|yuan)\b/i
};
const INSTR_WORDS: Readonly<Record<string, RegExp>> = {
  XAUUSD: /\b(gold|bullion|xau)\b/i, XAGUSD: /\b(silver|xag)\b/i, USOIL: /\b(oil|crude|wti|opec)\b/i, UKOIL: /\b(oil|crude|brent|opec)\b/i,
  BTCUSD: /\b(bitcoin|btc|crypto)\b/i, ETHUSD: /\b(ethereum|ether|eth|crypto)\b/i, US500: /\b(s&p|s&p 500|wall street|stocks?)\b/i,
  NAS100: /\b(nasdaq|tech stocks|wall street)\b/i, US30: /\b(dow|dow jones|wall street)\b/i, GER40: /\b(dax|german stocks|germany)\b/i
};

export function instrumentsIn(title: string, universe: readonly IntelInstrument[]): string[] {
  const out: string[] = [];
  for (const i of universe) {
    const w = INSTR_WORDS[i.id];
    if ((w && w.test(title)) || new RegExp('\\b' + i.id + '\\b', 'i').test(title)) out.push(i.id);
  }
  return out;
}
export function currenciesIn(title: string): string[] { return Object.entries(CCY_WORDS).filter(([, re]) => re.test(title)).map(([c]) => c); }

export interface FundSettings { readonly impacts: readonly string[]; readonly lookaheadH: number; readonly topics: readonly FundTopic[] }

export function eventRelevance(e: Pick<NewsEvent, 'currency' | 'impact' | 'category' | 'title'>, inst: IntelInstrument): { relevance: Relevance; relationship: string } | null {
  const links = marketLinks(e);
  const direct = !!e.currency && inst.currencies.includes(e.currency);
  const linked = links.find(l => l.market.symbol === inst.symbol || l.market.id === inst.id || (inst.id.startsWith(l.market.id) && l.market.kind !== 'currency'));
  if (!direct && !linked) return null;
  const relationship = linked ? linked.relationship : 'The release currency (' + e.currency + ') is part of ' + inst.id + '.';
  const relevance: Relevance = direct && e.impact === 'High' ? 'HIGH' : direct && e.impact === 'Medium' ? 'MEDIUM' : linked && linked.sensitivity === 'Direct' && e.impact === 'High' ? 'HIGH' : e.impact === 'Low' ? 'LOW' : 'MEDIUM';
  return { relevance, relationship: relationship + ' This is a general relationship, not a forecast; reactions vary and can run either way.' };
}

export function buildFundamentals(inst: IntelInstrument | null, universe: readonly IntelInstrument[], events: readonly NewsEvent[] | null, articles: readonly Article[] | null,
  meta: { calendarAt: number | null; feedAt: number | null; calendarError: string | null; feedError: string | null; notes: readonly string[] }, now: number, s: FundSettings): Fundamentals {
  const evOut: FundEvent[] = [];
  if (inst && events) {
    for (const e of events) {
      if (e.impact === 'Holiday') continue;
      if (!s.impacts.includes(e.impact)) continue;
      if (e.at < now - 12 * 3600_000 || e.at > now + s.lookaheadH * 3600_000) continue;
      const rel = eventRelevance(e, inst);
      if (!rel) continue;
      const topic = TOPIC_OF_CAT[e.category] ?? (indicatorFor(e)?.id === 'rate' ? 'Interest rates' : 'Other');
      if (s.topics.length && !s.topics.includes(topic)) continue;
      evOut.push({ id: e.id, title: e.title, at: e.at, allDay: e.allDay, country: CCY_COUNTRY[e.currency ?? ''] ?? e.country, currency: e.currency, impact: e.impact, topic,
        forecast: e.forecast, previous: e.previous, actual: e.actual, source: e.sourceName, link: safeLink(e.sourceUrl), relevance: rel.relevance, relationship: rel.relationship, retrievedAt: e.retrievedAt, demo: !!e.demo });
    }
    evOut.sort((a, b) => a.at - b.at);
  }
  const hOut: FundHeadline[] = [];
  if (inst && articles) {
    for (const a of articles) {
      const text = a.title + ' ' + (a.summary ?? '');
      const instruments = instrumentsIn(text, universe);
      const ccys = currenciesIn(text);
      const direct = instruments.includes(inst.id);
      const viaCcy = ccys.some(c => inst.currencies.includes(c));
      if (!direct && !viaCcy) continue;
      const topic = topicOf(a.categories);
      if (s.topics.length && !s.topics.includes(topic)) continue;
      hOut.push({ id: a.id, title: a.title, publisher: a.publisher, at: a.publishedAt, link: safeLink(a.link), topic, verification: a.verification,
        kind: a.verification === 'official' || a.verification === 'reporting' ? 'CONFIRMED NEWS' : a.verification === 'analysis' ? 'OPINION / ANALYSIS' : 'UNVERIFIED',
        countries: ccys.map(c => CCY_COUNTRY[c] ?? c), instruments, relevance: direct ? 'HIGH' : 'MEDIUM', retrievedAt: a.retrievedAt, demo: !!a.demo });
    }
    hOut.sort((x, y) => (y.at ?? 0) - (x.at ?? 0));
  }
  return { events: evOut, headlines: hOut.slice(0, 40), ...meta };
}

export const verificationText = (v: Verification): string => VERIFICATION_LABEL[v];

/** Facts the reasoning engine uses (counts only — no sentiment is derived from headlines). */
export function fundamentalFacts(f: Fundamentals, now: number): { nextHigh: FundEvent | null; high24: number; released: number; confirmed: number; opinion: number; unverified: number } {
  const up = f.events.filter(e => e.at >= now);
  return {
    nextHigh: up.find(e => e.relevance === 'HIGH') ?? null,
    high24: up.filter(e => e.relevance === 'HIGH' && e.at <= now + 24 * 3600_000).length,
    released: f.events.filter(e => e.actual !== null && e.at <= now).length,
    confirmed: f.headlines.filter(h => h.kind === 'CONFIRMED NEWS').length,
    opinion: f.headlines.filter(h => h.kind === 'OPINION / ANALYSIS').length,
    unverified: f.headlines.filter(h => h.kind === 'UNVERIFIED').length
  };
}
