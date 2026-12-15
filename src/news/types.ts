/*
 * News & Economic Intelligence — shared types.
 * The records are the normalised shapes of server/lib/newsintel.js (one
 * contract for the PC server, Render and the Worker). Nothing here holds a
 * value that did not come from a provider, except clearly flagged DEMO data.
 */

export type Impact = 'High' | 'Medium' | 'Low' | 'Holiday';
export const IMPACTS: readonly Impact[] = ['High', 'Medium', 'Low', 'Holiday'];

export type ProviderId = 'forexfactory' | 'tradingeconomics' | 'demo';

export interface NewsEvent {
  readonly id: string;
  readonly provider: ProviderId;
  readonly title: string;
  readonly country: string;
  readonly currency: string | null;
  readonly category: string;
  readonly impact: Impact;
  /** Epoch ms (UTC). For an all-day entry: 00:00 UTC of its day. */
  readonly at: number;
  readonly allDay: boolean;
  /** The offset the provider published the time in ('+00:00', '-05:00'). */
  readonly sourceOffset: string;
  readonly previous: string | null;
  readonly forecast: string | null;
  readonly actual: string | null;
  readonly revised: string | null;
  readonly providerForecast: string | null;
  readonly unit: string | null;
  readonly reference: string | null;
  readonly sourceName: string;
  readonly sourceUrl: string | null;
  readonly updatedAt: number | null;
  readonly retrievedAt: number;
  readonly verification: string;
  readonly demo?: boolean | undefined;
}

export interface Capabilities { readonly actual: boolean; readonly revision: boolean; readonly history: boolean; readonly sourceUrl: boolean; readonly futureWeeks: boolean }
export interface ProviderInfo { readonly id: ProviderId; readonly name: string; readonly capabilities: Capabilities }

export type HealthState = 'ok' | 'degraded' | 'down' | 'rate_limited' | 'not_configured' | 'unknown';
export interface ProviderHealth {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly state: HealthState;
  readonly configured: boolean;
  readonly lastOkAt: number | null;
  readonly lastErrorAt: number | null;
  readonly lastError: string | null;
  readonly latencyMs: number | null;
  readonly failures: number;
}

export interface CalendarPayload {
  readonly provider: ProviderInfo;
  readonly range: { readonly from: string; readonly to: string };
  readonly coverage: { readonly from: string; readonly to: string } | null;
  readonly events: readonly NewsEvent[];
  readonly fetched_at: number;
  readonly served_at: number;
  readonly stale: boolean;
  readonly notes: readonly string[];
  readonly providers: readonly ProviderHealth[];
  readonly demo?: boolean | undefined;
}

export type Verification = 'official' | 'reporting' | 'analysis' | 'unverified';
export const VERIFICATIONS: readonly Verification[] = ['official', 'reporting', 'analysis', 'unverified'];
export const VERIFICATION_LABEL: Readonly<Record<Verification, string>> = { official: 'Official', reporting: 'Reporting', analysis: 'Analysis', unverified: 'Unverified' };
export const VERIFICATION_HELP: Readonly<Record<Verification, string>> = {
  official: 'Official announcement — published by the institution itself.',
  reporting: 'Reporting — a news report by the named publisher. The app does not confirm it independently.',
  analysis: 'Analysis or opinion — an interpretation, preview or forecast by the publisher, not a reported fact.',
  unverified: 'Unverified claim — attributed to unnamed sources or reported as unconfirmed.'
};

export const NEWS_CATEGORIES = ['Global Economy', 'Central Banks', 'Inflation', 'Interest Rates', 'Employment', 'Government Policy', 'Geopolitics', 'Commodities', 'Foreign Exchange', 'Stock Markets', 'Cryptocurrency', 'Technology & AI'] as const;
export type NewsCategory = typeof NEWS_CATEGORIES[number];
export const EVENT_CATEGORIES = ['Interest Rates', 'Central Banks', 'Inflation', 'Employment', 'Growth', 'Business Surveys', 'Consumer', 'Housing', 'Trade', 'Energy', 'Government', 'Holiday', 'Other'] as const;

export interface Article {
  readonly id: string;
  readonly title: string;
  readonly summary: string | null;
  readonly link: string;
  readonly publisher: string;
  readonly sourceId: string;
  readonly sourceKind: 'official' | 'publisher' | 'demo';
  readonly bank: string | null;
  readonly publishedAt: number | null;
  readonly updatedAt: number | null;
  readonly retrievedAt: number;
  readonly categories: readonly string[];
  readonly verification: Verification;
  readonly alsoReportedBy: readonly string[];
  readonly duplicates: number;
  readonly demo?: boolean | undefined;
}

export interface FeedSource { readonly id: string; readonly name: string; readonly kind: string; readonly ok: boolean; readonly count: number; readonly error: string | null }
export interface FeedPayload {
  readonly articles: readonly Article[];
  readonly duplicates_merged: number;
  readonly sources: readonly FeedSource[];
  readonly fetched_at: number;
  readonly served_at: number;
  readonly stale: boolean;
  readonly providers: readonly ProviderHealth[];
  readonly demo?: boolean | undefined;
}

export interface BanksPayload {
  readonly available: boolean;
  readonly reason?: string | undefined;
  readonly detail?: string | undefined;
  readonly decisions: readonly NewsEvent[];
  readonly fetched_at?: number | undefined;
  readonly demo?: boolean | undefined;
}

/** What a load produced: the payload (or null), the failure text, and when it was attempted / succeeded. */
export interface Loadable<T> {
  readonly data: T | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly attemptAt: number | null;
  readonly okAt: number | null;
}
export const EMPTY_LOAD: Loadable<never> = { data: null, loading: false, error: null, attemptAt: null, okAt: null };

export type EventStatus = 'UPCOMING' | 'AWAITING' | 'RELEASED' | 'REVISED' | 'DELAYED' | 'RESCHEDULED' | 'PASSED' | 'ALL_DAY';
export const STATUS_LABEL: Readonly<Record<EventStatus, string>> = {
  UPCOMING: 'Upcoming', AWAITING: 'Awaiting result', RELEASED: 'Released', REVISED: 'Revised', DELAYED: 'Delayed', RESCHEDULED: 'Rescheduled', PASSED: 'Time passed', ALL_DAY: 'All day'
};

export type DatePreset = 'today' | 'tomorrow' | 'thisWeek' | 'nextWeek' | 'custom';
export const PRESET_LABEL: Readonly<Record<DatePreset, string>> = { today: 'Today', tomorrow: 'Tomorrow', thisWeek: 'This week', nextWeek: 'Next week', custom: 'Custom range' };
export type StatusFilter = 'all' | 'upcoming' | 'released';

export interface CalFilters {
  readonly preset: DatePreset;
  /** Custom range, as YYYY-MM-DD days of the selected time zone (inclusive). */
  readonly from: string;
  readonly to: string;
  readonly currencies: readonly string[];
  readonly impacts: readonly Impact[];
  readonly categories: readonly string[];
  readonly status: StatusFilter;
  readonly query: string;
}

export interface FeedFilters {
  readonly categories: readonly string[];
  readonly verification: readonly Verification[];
  readonly source: string;
  readonly query: string;
  readonly bookmarkedOnly: boolean;
}

export interface AlertPrefs {
  readonly enabled: boolean;
  readonly browser: boolean;
  readonly approaching: boolean;
  readonly approachingMin: number;
  readonly released: boolean;
  readonly surprise: boolean;
  readonly delayed: boolean;
  readonly revised: boolean;
  readonly inflation: boolean;
  readonly employment: boolean;
  readonly centralBank: boolean;
  readonly importantNews: boolean;
  readonly impacts: readonly Impact[];
  readonly currencies: readonly string[];
}

export type Tab = 'calendar' | 'news' | 'banks' | 'impact' | 'timeline' | 'history' | 'alerts' | 'settings';
export const TABS: readonly { readonly id: Tab; readonly label: string }[] = [
  { id: 'calendar', label: 'Economic calendar' }, { id: 'news', label: 'News feed' }, { id: 'banks', label: 'Central banks' },
  { id: 'impact', label: 'Market impact' }, { id: 'timeline', label: 'Timeline' }, { id: 'history', label: 'History' },
  { id: 'alerts', label: 'Alerts' }, { id: 'settings', label: 'Settings' }
];

export interface NewsSettings {
  readonly timezone: string;
  readonly hour12: boolean;
  readonly currencies: readonly string[];
  readonly impacts: readonly Impact[];
  readonly newsCategories: readonly string[];
  readonly defaultView: DatePreset;
  readonly refreshMin: number;
  readonly alerts: AlertPrefs;
  readonly demo: boolean;
}

export const DEFAULT_ALERTS: AlertPrefs = {
  enabled: false, browser: false, approaching: false, approachingMin: 15, released: true, surprise: true, delayed: true, revised: true,
  inflation: true, employment: true, centralBank: true, importantNews: false, impacts: ['High'], currencies: []
};
export const DEFAULT_SETTINGS: NewsSettings = {
  timezone: 'Africa/Nairobi', hour12: false, currencies: [], impacts: ['High', 'Medium', 'Low', 'Holiday'], newsCategories: [],
  defaultView: 'today', refreshMin: 5, alerts: DEFAULT_ALERTS, demo: false
};
export const REFRESH_CHOICES = [5, 10, 15, 30] as const;

/** The currencies (and regions) the calendar providers cover. */
export const CURRENCIES: readonly { readonly code: string; readonly region: string }[] = [
  { code: 'USD', region: 'United States' }, { code: 'EUR', region: 'Euro Area' }, { code: 'GBP', region: 'United Kingdom' }, { code: 'JPY', region: 'Japan' },
  { code: 'CHF', region: 'Switzerland' }, { code: 'CAD', region: 'Canada' }, { code: 'AUD', region: 'Australia' }, { code: 'NZD', region: 'New Zealand' },
  { code: 'CNY', region: 'China' }, { code: 'KES', region: 'Kenya' }
];

export interface AlertLogEntry { readonly at: number; readonly key: string; readonly title: string; readonly body: string; readonly kind: string }

export interface Bookmark { readonly id: string; readonly title: string; readonly link: string; readonly publisher: string; readonly publishedAt: number | null; readonly savedAt: number }

export interface ArchiveRecord extends NewsEvent { readonly firstSeen: number; readonly lastSeen: number }

export const STORAGE_KEYS = Object.freeze({
  settings: 'shelricktech-news-v1',
  bookmarks: 'shelricktech-news-bookmarks-v1',
  archive: 'shelricktech-news-archive-v1',
  fired: 'shelricktech-news-alerts-fired-v1',
  log: 'shelricktech-news-alert-log-v1'
});
