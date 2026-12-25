/*
 * AI Market Intelligence — shared contracts.
 *
 * The Intelligence Centre is an analysis and presentation layer over the app's
 * existing engines: the Strategy Builder's seven-timeframe structure /
 * liquidity / strength engine (src/strategy), the Chart Desk indicator
 * functions (src/chartdesk/indicators.ts), the shared timeframe analyses the
 * Command Centre reads (sharedAnalysis), the News & Economic Intelligence
 * service (/api/news/intel/*, src/news contracts) and the page's price stream.
 *
 * "AI" here is a deterministic, rules-based reasoning engine: every sentence it
 * writes is built from a measured input and carries a reference to that input
 * (timeframe, component, source, timestamp). No language model writes or
 * changes a number. Nothing in this module can place, modify or close an order.
 */
import type { Tf } from '../strategy/types.ts';

export type { Tf };
export const INTEL_ENGINE_VERSION = 'intel-reasoning-v1';
export const INTEL_NOTICE = 'Educational market intelligence only — not a trade instruction, a signal to buy or sell, or a probability of profit. No order can be placed from this page.';
export const STRENGTH_NOTE = 'Strength measures how much of the weighted analytical evidence points one way. It is not a probability of profit.';

export type AssetClass = 'Forex' | 'Metals' | 'Indices' | 'Commodities' | 'Crypto';
export const ASSET_CLASSES: readonly AssetClass[] = ['Forex', 'Metals', 'Indices', 'Commodities', 'Crypto'];

/** One instrument of the intelligence universe. `symbol` is the app symbol, or null when the app has no provider for it. */
export interface IntelInstrument {
  readonly id: string;          /* display id: XAUUSD, US500 */
  readonly symbol: string | null;
  readonly name: string;
  readonly cls: AssetClass;
  readonly digits: number;
  readonly currencies: readonly string[];
  readonly pinned: boolean;     /* in the user's Watchlist */
  readonly core: boolean;       /* one of the brief's initial instruments */
  readonly reason: string;      /* why there is no data, when symbol is null */
}

/** Where a statement comes from. Every reasoning item carries at least one. */
export interface EvidenceRef {
  readonly kind: 'candles' | 'indicator' | 'structure' | 'liquidity' | 'news' | 'calendar' | 'quote' | 'breadth' | 'config';
  readonly label: string;
  readonly tf?: Tf | undefined;
  /** Epoch ms of the underlying data point (last closed candle, publication time, tick time). */
  readonly at: number | null;
  readonly source: string;
}

export type ItemKind = 'FACT' | 'INTERPRETATION' | 'HYPOTHESIS' | 'LIMITATION';
export interface ReasonItem { readonly kind: ItemKind; readonly text: string; readonly refs: readonly EvidenceRef[]; readonly tone?: 'bull' | 'bear' | 'neutral' | 'warn' | undefined }

export type SummaryClass =
  | 'STRONG BULLISH STRUCTURE' | 'BULLISH STRUCTURE' | 'NEUTRAL MARKET' | 'BEARISH STRUCTURE' | 'STRONG BEARISH STRUCTURE'
  | 'HIGH VOLATILITY' | 'CONSOLIDATION' | 'CONFLICTING CONDITIONS' | 'INSUFFICIENT DATA';
export const SUMMARY_CLASSES: readonly SummaryClass[] = ['STRONG BULLISH STRUCTURE', 'BULLISH STRUCTURE', 'NEUTRAL MARKET', 'BEARISH STRUCTURE', 'STRONG BEARISH STRUCTURE', 'HIGH VOLATILITY', 'CONSOLIDATION', 'CONFLICTING CONDITIONS', 'INSUFFICIENT DATA'];

export type ScenarioId = 'bull-continuation' | 'bear-continuation' | 'bull-reversal' | 'bear-reversal' | 'consolidation' | 'high-volatility';
export const SCENARIO_LABEL: Readonly<Record<ScenarioId, string>> = {
  'bull-continuation': 'Bullish continuation', 'bear-continuation': 'Bearish continuation', 'bull-reversal': 'Bullish reversal',
  'bear-reversal': 'Bearish reversal', consolidation: 'Consolidation', 'high-volatility': 'High volatility'
};
export interface Scenario {
  readonly id: ScenarioId;
  readonly label: string;
  /** How much of the current evidence fits this scenario, in words (never a probability). */
  readonly fit: 'SUPPORTED' | 'PARTLY SUPPORTED' | 'NOT SUPPORTED' | 'CANNOT ASSESS';
  readonly supporting: readonly ReasonItem[];
  readonly conflicting: readonly ReasonItem[];
  readonly technical: readonly ReasonItem[];
  readonly economic: readonly ReasonItem[];
  readonly confirmation: readonly string[];
  readonly invalidation: readonly string[];
  readonly limitations: readonly string[];
}

export interface SummaryRow { readonly k: string; readonly v: string; readonly tone?: 'bull' | 'bear' | 'neutral' | 'warn' | undefined; readonly refs?: readonly EvidenceRef[] | undefined }

/** The structured output of the reasoning engine. Validated by `validateBrief` before anything renders it. */
export interface Brief {
  readonly schema: 'intel-brief-v1';
  readonly engineVersion: string;
  readonly strategyEngineVersion: string;
  readonly strategyConfigVersion: string;
  readonly instrument: string;
  readonly symbol: string;
  readonly at: number;
  readonly session: string;
  readonly classification: SummaryClass;
  readonly classificationWhy: readonly ReasonItem[];
  readonly summary: readonly SummaryRow[];
  readonly sections: {
    readonly observation: readonly ReasonItem[];
    readonly technical: readonly ReasonItem[];
    readonly fundamental: readonly ReasonItem[];
    readonly agreement: readonly ReasonItem[];
    readonly conflicting: readonly ReasonItem[];
    readonly uncertainty: readonly ReasonItem[];
    readonly final: readonly ReasonItem[];
  };
  readonly questions: readonly { readonly q: string; readonly a: readonly ReasonItem[] }[];
  readonly invalidation: readonly string[];
  readonly scenarios: readonly Scenario[];
  readonly dataSources: readonly EvidenceRef[];
  readonly coverage: number;
  readonly strength: number | null;
  readonly dir: string;
  readonly hash: string;
}

export interface HealthItem {
  readonly id: string;
  readonly label: string;
  readonly state: 'OK' | 'DEGRADED' | 'DOWN' | 'IDLE' | 'NOT CONFIGURED' | 'UNKNOWN' | 'LOCAL';
  readonly lastOkAt: number | null;
  readonly lastError: string;
  readonly freshness: string;
  readonly ms: number | null;
  readonly missing: string;
  readonly limits: string;
}

export const SECTIONS = ['overview', 'intelligence', 'mtf', 'technical', 'liquidity', 'fundamentals', 'sentiment', 'scenarios', 'compare', 'reports', 'history', 'registry', 'research', 'assistant', 'health', 'settings'] as const;
export type Section = typeof SECTIONS[number];
export const SECTION_LABEL: Readonly<Record<Section, string>> = {
  overview: 'Global overview', intelligence: 'Intelligence & reasoning', mtf: 'Multi-timeframe', technical: 'Technical', liquidity: 'Liquidity & structure',
  fundamentals: 'Fundamentals', sentiment: 'Sentiment', scenarios: 'Scenarios', compare: 'Compare', reports: 'Reports', history: 'History',
  registry: 'Market registry', research: 'Historical research', assistant: 'Assistant', health: 'System health', settings: 'Settings'
};

export const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
export const isoUtc = (ms: number | null): string => (ms && ms > 0 ? new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : 'N/A');
export function fmtNum(v: number | null | undefined, digits = 2): string { return fin(v) ? v.toFixed(digits) : 'N/A'; }
export function fmtPx(v: number | null | undefined, digits?: number): string {
  if (!fin(v)) return 'N/A';
  const d = digits ?? (Math.abs(v) >= 100 ? 2 : Math.abs(v) >= 1 ? 4 : 5);
  return v.toFixed(d);
}
export function ago(ms: number | null, now: number): string {
  if (!ms || ms <= 0) return 'never';
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return s + ' s ago';
  if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + ' h ago';
  return Math.round(s / 86400) + ' d ago';
}
/** FNV-1a 32-bit over a canonical JSON (stable key order). */
export function hashOf(v: unknown): string {
  const canon = (x: unknown): string => Array.isArray(x) ? '[' + x.map(canon).join(',') + ']' : x && typeof x === 'object' ? '{' + Object.keys(x as object).sort().map(k => JSON.stringify(k) + ':' + canon((x as Record<string, unknown>)[k])).join(',') + '}' : JSON.stringify(x ?? null);
  let h = 0x811c9dc5; const s = canon(v);
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}
