/*
 * Intelligence Centre settings. Stored in this browser with a change log; every
 * change records the time and the engine version it was made under.
 *
 * Strength scoring, component weights and timeframe (MTF) weights are NOT kept
 * here: they belong to the Strategy Builder (shelricktech-strategy-config-v1)
 * whose engine this centre uses, so there is one source of truth. The centre
 * shows them read-only and links to the Strategy Builder.
 */
import type { Tf } from '../strategy/types.ts';
import { TFS } from '../strategy/types.ts';
import type { FundTopic } from './fundamentals.ts';
import { FUND_TOPICS } from './fundamentals.ts';
import type { TechGroup } from './technical.ts';
import { TECH_GROUPS } from './technical.ts';
import type { AssetClass } from './types.ts';
import { ASSET_CLASSES, INTEL_ENGINE_VERSION } from './types.ts';

export const SETTINGS_KEY = 'shelricktech-intel-settings-v1';
export const REFRESH_CHOICES: readonly number[] = [0, 60, 300, 900];
export const RETENTION_DAYS: readonly number[] = [30, 90, 180, 365];
export const RETENTION_MAX: readonly number[] = [200, 500, 1000];
export const LOOKAHEAD_H: readonly number[] = [24, 48, 168];

export interface IntelSettings {
  readonly defaultInstrument: string;
  readonly defaultClass: AssetClass | 'ALL';
  readonly tfs: readonly Tf[];
  readonly groups: readonly TechGroup[];
  readonly quoteLiveSec: number;
  readonly quoteDelayedSec: number;
  readonly impacts: readonly string[];
  readonly lookaheadH: number;
  readonly topics: readonly FundTopic[];
  readonly sentBreadth: boolean;
  readonly sentCurrency: boolean;
  readonly sentVolatility: boolean;
  readonly reportFormat: 'md' | 'json';
  readonly reportDetail: boolean;
  readonly refreshSec: number;
  readonly notifyClassChange: boolean;
  readonly retentionDays: number;
  readonly retentionMax: number;
}

export const DEFAULT_INTEL_SETTINGS: IntelSettings = Object.freeze({
  defaultInstrument: 'XAUUSD', defaultClass: 'ALL', tfs: TFS, groups: TECH_GROUPS, quoteLiveSec: 15, quoteDelayedSec: 120,
  impacts: ['High', 'Medium'], lookaheadH: 48, topics: [], sentBreadth: true, sentCurrency: true, sentVolatility: true,
  reportFormat: 'md', reportDetail: true, refreshSec: 300, notifyClassChange: false, retentionDays: 180, retentionMax: 500
}) as IntelSettings;

export interface ChangeEntry { readonly at: number; readonly key: string; readonly from: string; readonly to: string; readonly engineVersion: string }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const pick = <T,>(v: unknown, allowed: readonly T[], def: T): T => (allowed.includes(v as T) ? v as T : def);
const list = <T,>(v: unknown, allowed: readonly T[], def: readonly T[], allowEmpty = false): readonly T[] => {
  if (!Array.isArray(v)) return def;
  const out = allowed.filter(a => v.includes(a));
  return out.length || allowEmpty ? out : def;
};
const int = (v: unknown, min: number, max: number, def: number) => (typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : def);

export function sanitizeSettings(v: unknown): IntelSettings {
  const d = DEFAULT_INTEL_SETTINGS;
  if (!isObj(v)) return d;
  const live = int(v.quoteLiveSec, 5, 120, d.quoteLiveSec);
  return {
    defaultInstrument: typeof v.defaultInstrument === 'string' && /^[A-Z0-9]{2,12}$/.test(v.defaultInstrument) ? v.defaultInstrument : d.defaultInstrument,
    defaultClass: pick(v.defaultClass, ['ALL', ...ASSET_CLASSES] as const, d.defaultClass),
    tfs: list(v.tfs, TFS, d.tfs), groups: list(v.groups, TECH_GROUPS, d.groups),
    quoteLiveSec: live, quoteDelayedSec: Math.max(live, int(v.quoteDelayedSec, 10, 900, d.quoteDelayedSec)),
    impacts: list(v.impacts, ['High', 'Medium', 'Low'], d.impacts), lookaheadH: pick(v.lookaheadH, LOOKAHEAD_H, d.lookaheadH),
    topics: list(v.topics, FUND_TOPICS, [], true),
    sentBreadth: typeof v.sentBreadth === 'boolean' ? v.sentBreadth : d.sentBreadth,
    sentCurrency: typeof v.sentCurrency === 'boolean' ? v.sentCurrency : d.sentCurrency,
    sentVolatility: typeof v.sentVolatility === 'boolean' ? v.sentVolatility : d.sentVolatility,
    reportFormat: pick(v.reportFormat, ['md', 'json'] as const, d.reportFormat), reportDetail: typeof v.reportDetail === 'boolean' ? v.reportDetail : d.reportDetail,
    refreshSec: pick(v.refreshSec, REFRESH_CHOICES, d.refreshSec), notifyClassChange: typeof v.notifyClassChange === 'boolean' ? v.notifyClassChange : d.notifyClassChange,
    retentionDays: pick(v.retentionDays, RETENTION_DAYS, d.retentionDays), retentionMax: pick(v.retentionMax, RETENTION_MAX, d.retentionMax)
  };
}

export function readSettings(storage: Pick<Storage, 'getItem'> | null): { settings: IntelSettings; log: ChangeEntry[] } {
  try {
    const raw = JSON.parse(storage?.getItem(SETTINGS_KEY) || 'null') as unknown;
    if (!isObj(raw)) return { settings: DEFAULT_INTEL_SETTINGS, log: [] };
    const log = Array.isArray(raw.log) ? (raw.log as unknown[]).filter((e): e is ChangeEntry => isObj(e) && typeof e.at === 'number' && typeof e.key === 'string').slice(-50) : [];
    return { settings: sanitizeSettings(raw.settings), log };
  } catch { return { settings: DEFAULT_INTEL_SETTINGS, log: [] }; }
}

const show = (v: unknown) => (Array.isArray(v) ? v.join(', ') || '(none)' : String(v));
export function changeSettings(cur: IntelSettings, log: readonly ChangeEntry[], patch: Partial<IntelSettings>, now: number): { settings: IntelSettings; log: ChangeEntry[] } {
  const next = sanitizeSettings({ ...cur, ...patch });
  const entries: ChangeEntry[] = [];
  for (const k of Object.keys(patch) as (keyof IntelSettings)[]) {
    if (show(cur[k]) !== show(next[k])) entries.push({ at: now, key: k, from: show(cur[k]).slice(0, 120), to: show(next[k]).slice(0, 120), engineVersion: INTEL_ENGINE_VERSION });
  }
  return { settings: next, log: [...log, ...entries].slice(-50) };
}
