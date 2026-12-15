/*
 * DEMO / SAMPLE data of the News module — used only when the user switches
 * demo mode on in Settings. Every record is fictional, carries demo: true and
 * provider 'demo', and is shown with a DEMO label. Demo records are never
 * written to the archive, never sent to other modules and never mixed with a
 * live read (the store keeps them in a separate slot).
 *
 * Scenarios: an upcoming high-impact release, a released one, a delayed one, a
 * revised one, one with no forecast, a provider outage, a stale feed and a
 * duplicate article.
 */
import type { Article, BanksPayload, CalendarPayload, FeedPayload, NewsEvent, ProviderHealth } from './types.ts';

export const DEMO_NOTE = 'DEMO MODE — every figure, headline and status on this page is fictional sample data for testing the layout. It is not market data.';
const MIN = 60_000, H = 3_600_000;

function ev(now: number, id: string, p: Partial<NewsEvent> & Pick<NewsEvent, 'title' | 'currency' | 'country' | 'category' | 'impact'>, offsetMs: number): NewsEvent {
  return {
    id: 'demo:' + id, provider: 'demo', allDay: false, sourceOffset: '+00:00', previous: null, forecast: null, actual: null, revised: null,
    providerForecast: null, unit: null, reference: null, sourceName: 'Demo data (fictional)', sourceUrl: null, updatedAt: now - 5 * MIN,
    retrievedAt: now, verification: 'demo_sample', demo: true, ...p, at: Math.round((now + offsetMs) / MIN) * MIN
  };
}

export function demoEvents(now: number): NewsEvent[] {
  return [
    ev(now, 'cpi', { title: 'DEMO Core CPI m/m', currency: 'USD', country: 'United States', category: 'Inflation', impact: 'High', previous: '0.3%', forecast: '0.3%' }, 42 * MIN),
    ev(now, 'rate', { title: 'DEMO Federal Funds Rate', currency: 'USD', country: 'United States', category: 'Interest Rates', impact: 'High', previous: '4.50%', forecast: '4.50%' }, 4 * H + 20 * MIN),
    ev(now, 'nfp', { title: 'DEMO Non-Farm Employment Change', currency: 'USD', country: 'United States', category: 'Employment', impact: 'High', previous: '150K', forecast: '175K', actual: '212K' }, -95 * MIN),
    ev(now, 'gdp', { title: 'DEMO GDP q/q (delayed release)', currency: 'EUR', country: 'Euro Area', category: 'Growth', impact: 'Medium', previous: '0.2%', forecast: '0.1%' }, -55 * MIN),
    ev(now, 'retail', { title: 'DEMO Retail Sales m/m', currency: 'GBP', country: 'United Kingdom', category: 'Consumer', impact: 'Medium', previous: '0.4%', forecast: '0.2%', actual: '-0.1%', revised: '0.6%' }, -3 * H),
    ev(now, 'speech', { title: 'DEMO BoJ Governor Speaks (no forecast)', currency: 'JPY', country: 'Japan', category: 'Central Banks', impact: 'Medium' }, 2 * H + 5 * MIN),
    ev(now, 'pmi', { title: 'DEMO Services PMI', currency: 'EUR', country: 'Euro Area', category: 'Business Surveys', impact: 'Low', previous: '50.6', forecast: '50.9' }, 7 * H),
    ev(now, 'oil', { title: 'DEMO Crude Oil Inventories', currency: 'USD', country: 'United States', category: 'Energy', impact: 'Low', previous: '-1.2M', forecast: '0.8M' }, 9 * H),
    ev(now, 'cbk', { title: 'DEMO Central Bank Rate', currency: 'KES', country: 'Kenya', category: 'Interest Rates', impact: 'High', previous: '9.25%', forecast: null }, 26 * H),
    { ...ev(now, 'holiday', { title: 'DEMO Bank Holiday', currency: 'JPY', country: 'Japan', category: 'Holiday', impact: 'Holiday' }, 30 * H), allDay: true }
  ];
}

function demoProviders(now: number): ProviderHealth[] {
  return [
    { id: 'demo-calendar', name: 'DEMO calendar source', kind: 'calendar', state: 'ok', configured: true, lastOkAt: now - 2 * MIN, lastErrorAt: null, lastError: null, latencyMs: 180, failures: 0 },
    { id: 'demo-outage', name: 'DEMO provider outage', kind: 'calendar', state: 'down', configured: true, lastOkAt: now - 3 * H, lastErrorAt: now - 1 * MIN, lastError: 'DEMO: the provider did not answer (simulated outage)', latencyMs: null, failures: 6 },
    { id: 'demo-stale', name: 'DEMO stale feed', kind: 'news', state: 'degraded', configured: true, lastOkAt: now - 75 * MIN, lastErrorAt: now - 4 * MIN, lastError: 'DEMO: serving the last good copy (simulated stale feed)', latencyMs: null, failures: 3 }
  ];
}

export function demoCalendar(now: number): CalendarPayload {
  return {
    provider: { id: 'demo', name: 'DEMO sample calendar', capabilities: { actual: true, revision: true, history: false, sourceUrl: false, futureWeeks: true } },
    range: { from: '', to: '' }, coverage: null, events: demoEvents(now), fetched_at: now - 2 * MIN, served_at: now, stale: false,
    notes: [DEMO_NOTE], providers: demoProviders(now), demo: true
  };
}

function art(now: number, id: string, p: Partial<Article> & Pick<Article, 'title' | 'publisher' | 'categories' | 'verification'>, ageMin: number): Article {
  return {
    id: 'demo:' + id, summary: null, link: 'https://example.com/demo/' + id, sourceId: 'demo', sourceKind: 'demo', bank: null,
    publishedAt: now - ageMin * MIN, updatedAt: null, retrievedAt: now, alsoReportedBy: [], duplicates: 0, demo: true, ...p
  };
}
export function demoFeed(now: number): FeedPayload {
  return {
    articles: [
      art(now, 'a1', { title: 'DEMO: Central bank announces scheduled policy decision', publisher: 'DEMO Official Source', categories: ['Central Banks', 'Interest Rates'], verification: 'official', sourceKind: 'demo', summary: 'Fictional sample of an official announcement, shown to test the layout.' }, 12),
      art(now, 'a2', { title: 'DEMO: Inflation data released in line with expectations', publisher: 'DEMO Wire', categories: ['Inflation', 'Global Economy'], verification: 'reporting', summary: 'Fictional sample of a news report. The same story from a second publisher was merged into this card (duplicate scenario).', alsoReportedBy: ['DEMO Second Wire'], duplicates: 1 }, 35),
      art(now, 'a3', { title: 'DEMO: Analysts preview the week ahead for gold and the dollar', publisher: 'DEMO Markets Desk', categories: ['Commodities', 'Foreign Exchange'], verification: 'analysis', summary: 'Fictional sample of analysis or opinion — not a reported fact.' }, 80),
      art(now, 'a4', { title: 'DEMO: Officials reportedly weigh new trade measures, sources say', publisher: 'DEMO Wire', categories: ['Geopolitics', 'Government Policy'], verification: 'unverified', summary: 'Fictional sample of an unconfirmed claim attributed to unnamed sources.' }, 140),
      art(now, 'a5', { title: 'DEMO: Technology shares in focus as AI spending plans grow', publisher: 'DEMO Markets Desk', categories: ['Technology & AI', 'Stock Markets'], verification: 'reporting' }, 200),
      art(now, 'a6', { title: 'DEMO: Bitcoin trading volume rises over the weekend', publisher: 'DEMO Crypto Desk', categories: ['Cryptocurrency'], verification: 'reporting' }, 400)
    ],
    duplicates_merged: 1,
    sources: [
      { id: 'demo', name: 'DEMO Wire', kind: 'publisher', ok: true, count: 5, error: null },
      { id: 'demo-stale', name: 'DEMO stale feed', kind: 'publisher', ok: false, count: 0, error: 'DEMO: simulated stale feed' }
    ],
    fetched_at: now - 4 * MIN, served_at: now, stale: true, providers: demoProviders(now), demo: true
  };
}
export function demoBanks(now: number): BanksPayload {
  return { available: true, decisions: demoEvents(now).filter(e => e.category === 'Interest Rates'), fetched_at: now, demo: true };
}
