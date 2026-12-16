/*
 * SETTINGS & CONTROL CENTRE — the settings this centre owns itself.
 *
 * Everything else shown in the centre is edited in the module that already owns
 * it (paper scanner / signal / strategy configuration, AI Market Intelligence
 * settings, the Chart Desk workspace, the System Updates settings, the legacy
 * cards). Nothing is copied here, so there is one source of truth per setting.
 *
 * Every field below has a real consumer (see the comment on each). Values are
 * validated strictly before saving and leniently when loading (an invalid
 * stored value falls back to its default and is reported).
 */

export const CONTROL_SCHEMA = 'shelricktech-control-centre/1' as const;
export const CONTROL_KEY = 'shelricktech-control-centre-v1';
export const CONTROL_HISTORY_KEY = 'shelricktech-control-centre-restore-points-v1';
export const CONTROL_AUDIT_KEY = 'shelricktech-control-centre-audit-v1';
export const CONTROL_RUNTIME_KEY = 'shelricktech-control-centre-runtime-v1';

export const LANDING_VIEWS = [
  ['overview', 'Market Command Centre'], ['markets', 'Market Scanner'], ['tv', 'Chart Command Centre'], ['watch', 'Watchlist'],
  ['trade', 'Manual Trading Centre (paper)'], ['intelligence', 'AI Market Intelligence'], ['signals', 'Signal Analyzer'],
  ['sniper', 'Sniper Alerts'], ['news', 'News & Economic Calendar'], ['settings', 'Settings & Control Centre']
] as const;
export type LandingView = typeof LANDING_VIEWS[number][0];

export const LOCALES = [['en-GB', 'English (United Kingdom)'], ['en-US', 'English (United States)'], ['en-KE', 'English (Kenya)']] as const;
export type Locale = typeof LOCALES[number][0];
export const DATE_FORMATS = [['dmy', 'DD/MM/YYYY'], ['mdy', 'MM/DD/YYYY'], ['iso', 'YYYY-MM-DD']] as const;
export type DateFormat = typeof DATE_FORMATS[number][0];
export const TIME_FORMATS = [['24h', '24-hour (14:05)'], ['12h', '12-hour (2:05 PM)']] as const;
export type TimeFormat = typeof TIME_FORMATS[number][0];
export const TIME_ZONES = ['Africa/Nairobi', 'UTC', 'Europe/London', 'Europe/Berlin', 'Asia/Dubai', 'Asia/Kolkata', 'Asia/Singapore', 'Asia/Tokyo', 'Australia/Sydney', 'America/New_York', 'America/Chicago', 'America/Los_Angeles', 'Africa/Lagos', 'Africa/Johannesburg', 'Africa/Cairo'] as const;
export const REFRESH_SEC = [15, 30, 60, 120, 300] as const;
export const FREQUENCIES = [['instant', 'Every event'], ['1m', 'At most one pop-up per category per minute'], ['5m', 'At most one pop-up per category per 5 minutes']] as const;
export type Frequency = typeof FREQUENCIES[number][0];
export const NOTIFY_CATEGORIES = [
  ['signal', 'Signals', 'Scanner / Sniper / paper signal events'],
  ['market', 'Market moves', 'Price alerts and market-move notices'],
  ['system', 'System', 'General system notices'],
  ['update', 'Updates', 'System update notices'],
  ['backup', 'Backups', 'Backup and restore notices'],
  ['error', 'Errors', 'Failures reported by any module']
] as const;
export type NotifyCategory = typeof NOTIFY_CATEGORIES[number][0];
export const IDLE_MINUTES = [0, 15, 30, 60, 120, 240] as const;
export const HEALTH_MINUTES = [5, 15, 30, 60] as const;
export const BACKUP_HOURS = [6, 12, 24, 72] as const;
export const KEEP_POINTS = [5, 10, 20] as const;
export const LOG_MAX = [200, 500, 1000] as const;

export interface ControlConfig {
  readonly schema: typeof CONTROL_SCHEMA;
  readonly updatedAt: number;
  readonly general: {
    /** Number / date locale of the centre, its logs and exports (UI text is English only). */
    readonly locale: Locale;
    /** IANA time zone of the centre, its logs, quiet hours and the session clock. Default Nairobi (EAT, UTC+3). */
    readonly timeZone: string;
    readonly dateFormat: DateFormat;
    readonly timeFormat: TimeFormat;
    /** The view opened after sign-in (boot). */
    readonly landingPage: LandingView;
    /** Auto-refresh of the centre's status and diagnostics while it is open. */
    readonly refreshSec: number;
    /** Section the centre opens on. */
    readonly startupSection: string;
    /** Show the market-session clock (Sydney / Tokyo / London / New York) in the overview. */
    readonly sessionDisplay: boolean;
  };
  readonly appearance: {
    /** Adds a class on <html> that disables animations and transitions. */
    readonly reducedMotion: boolean;
    /** Base text size of the whole app. */
    readonly textSize: 'normal' | 'large';
  };
  readonly notifications: {
    /** Category OFF = no pop-up, browser notification or sound; the event is still kept in the notification centre history. */
    readonly categories: Readonly<Record<NotifyCategory, boolean>>;
    readonly frequency: Frequency;
    /** Quiet hours in the configured time zone: pop-ups, browser notifications and sounds are held back (history still records). */
    readonly quiet: { readonly enabled: boolean; readonly start: string; readonly end: string };
  };
  readonly security: {
    /** Sign out after this many idle minutes (0 = never). Uses the app's existing sign-out. */
    readonly idleMinutes: number;
  };
  readonly automation: {
    /** Periodic read-only system health check (GET probes only). */
    readonly healthCheck: { readonly enabled: boolean; readonly everyMin: number };
    /** Periodic local restore point of the configuration (this browser). */
    readonly backup: { readonly enabled: boolean; readonly everyHours: number; readonly keep: number };
  };
  readonly signals: {
    /** Signal list of this centre: minimum confidence shown and the timeframe filter. Display only. */
    readonly listMinConfidence: number;
    readonly listTfs: readonly string[];
  };
  readonly risk: {
    /** Inputs of the SIMULATION calculators (illustration only; nothing is sent anywhere). */
    readonly accountSize: number;
    readonly riskPct: number;
    readonly rewardRisk: number;
    readonly winRatePct: number;
    readonly trades: number;
  };
  readonly logs: { readonly max: number };
}

export const SIGNAL_LIST_TFS = ['D1', 'H4', 'H2', 'M15', 'M5', 'M1'] as const;

export function defaultControl(now = 0): ControlConfig {
  return {
    schema: CONTROL_SCHEMA, updatedAt: now,
    general: { locale: 'en-GB', timeZone: 'Africa/Nairobi', dateFormat: 'dmy', timeFormat: '24h', landingPage: 'overview', refreshSec: 60, startupSection: 'overview', sessionDisplay: true },
    appearance: { reducedMotion: false, textSize: 'normal' },
    notifications: { categories: { signal: true, market: true, system: true, update: true, backup: true, error: true }, frequency: 'instant', quiet: { enabled: false, start: '22:00', end: '07:00' } },
    security: { idleMinutes: 0 },
    automation: { healthCheck: { enabled: true, everyMin: 15 }, backup: { enabled: true, everyHours: 24, keep: 10 } },
    signals: { listMinConfidence: 0, listTfs: [...SIGNAL_LIST_TFS] },
    risk: { accountSize: 10_000, riskPct: 1, rewardRisk: 2, winRatePct: 45, trades: 100 },
    logs: { max: 500 }
  };
}

/* ---------------- validation ---------------- */
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const pick = <T extends string | number>(v: unknown, opts: readonly T[], d: T): T => (opts.includes(v as T) ? (v as T) : d);
const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d);
const num = (v: unknown, lo: number, hi: number, d: number): number => (fin(v) && v >= lo && v <= hi ? v : d);
const ids = <T extends readonly (readonly [string, ...unknown[]])[]>(t: T): T[number][0][] => t.map(x => x[0]);

export function validTimeZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || !/^[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+){0,2}$/.test(tz) || tz.length > 40) return false;
  try { new Intl.DateTimeFormat('en-GB', { timeZone: tz }).format(0); return true; } catch { return false; }
}
export const validClock = (v: unknown): v is string => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);

/** Lenient load: each invalid field falls back to its default; `repaired` names them. */
export function sanitizeControl(raw: unknown, sections: readonly string[], now = 0): { config: ControlConfig; repaired: string[] } {
  const d = defaultControl(now);
  const repaired: string[] = [];
  const r = isObj(raw) ? raw : {};
  const sub = (k: string): Record<string, unknown> => (isObj(r[k]) ? r[k] as Record<string, unknown> : {});
  const g = sub('general'), a = sub('appearance'), n = sub('notifications'), s = sub('security'), au = sub('automation'), si = sub('signals'), ri = sub('risk'), lg = sub('logs');
  const nc = isObj(n.categories) ? n.categories : {}, nq = isObj(n.quiet) ? n.quiet : {};
  const hc = isObj(au.healthCheck) ? au.healthCheck : {}, bk = isObj(au.backup) ? au.backup : {};
  const cats = Object.fromEntries(ids(NOTIFY_CATEGORIES).map(k => [k, bool(nc[k], d.notifications.categories[k])])) as Record<NotifyCategory, boolean>;
  const config: ControlConfig = {
    schema: CONTROL_SCHEMA,
    updatedAt: fin(r.updatedAt) ? r.updatedAt : now,
    general: {
      locale: pick(g.locale, ids(LOCALES), d.general.locale),
      timeZone: validTimeZone(g.timeZone) ? g.timeZone : d.general.timeZone,
      dateFormat: pick(g.dateFormat, ids(DATE_FORMATS), d.general.dateFormat),
      timeFormat: pick(g.timeFormat, ids(TIME_FORMATS), d.general.timeFormat),
      landingPage: pick(g.landingPage, ids(LANDING_VIEWS), d.general.landingPage),
      refreshSec: pick(g.refreshSec, REFRESH_SEC as readonly number[], d.general.refreshSec),
      startupSection: pick(g.startupSection, sections, d.general.startupSection),
      sessionDisplay: bool(g.sessionDisplay, d.general.sessionDisplay)
    },
    appearance: { reducedMotion: bool(a.reducedMotion, d.appearance.reducedMotion), textSize: pick(a.textSize, ['normal', 'large'] as const, d.appearance.textSize) },
    notifications: {
      categories: cats,
      frequency: pick(n.frequency, ids(FREQUENCIES), d.notifications.frequency),
      quiet: { enabled: bool(nq.enabled, d.notifications.quiet.enabled), start: validClock(nq.start) ? nq.start : d.notifications.quiet.start, end: validClock(nq.end) ? nq.end : d.notifications.quiet.end }
    },
    security: { idleMinutes: pick(s.idleMinutes, IDLE_MINUTES as readonly number[], d.security.idleMinutes) },
    automation: {
      healthCheck: { enabled: bool(hc.enabled, d.automation.healthCheck.enabled), everyMin: pick(hc.everyMin, HEALTH_MINUTES as readonly number[], d.automation.healthCheck.everyMin) },
      backup: { enabled: bool(bk.enabled, d.automation.backup.enabled), everyHours: pick(bk.everyHours, BACKUP_HOURS as readonly number[], d.automation.backup.everyHours), keep: pick(bk.keep, KEEP_POINTS as readonly number[], d.automation.backup.keep) }
    },
    signals: {
      listMinConfidence: num(si.listMinConfidence, 0, 100, d.signals.listMinConfidence),
      listTfs: Array.isArray(si.listTfs) ? SIGNAL_LIST_TFS.filter(t => (si.listTfs as unknown[]).includes(t)) : d.signals.listTfs
    },
    risk: {
      accountSize: num(ri.accountSize, 100, 100_000_000, d.risk.accountSize),
      riskPct: num(ri.riskPct, 0.1, 10, d.risk.riskPct),
      rewardRisk: num(ri.rewardRisk, 0.25, 10, d.risk.rewardRisk),
      winRatePct: num(ri.winRatePct, 1, 99, d.risk.winRatePct),
      trades: num(ri.trades, 10, 1000, d.risk.trades)
    },
    logs: { max: pick(lg.max, LOG_MAX as readonly number[], d.logs.max) }
  };
  if (isObj(raw)) for (const [k, before] of flatten(raw)) { const after = new Map(flatten(config)).get(k); if (k !== 'updatedAt' && k !== 'schema' && after !== undefined && after !== before) repaired.push(k); }
  return { config, repaired };
}

export function flatten(o: unknown, p = ''): [string, string][] {
  return isObj(o) ? Object.entries(o).flatMap(([k, v]) => flatten(v, p ? `${p}.${k}` : k)) : [[p, JSON.stringify(o)]];
}

const LABEL: Readonly<Record<string, string>> = {
  'general.locale': 'Number & date locale', 'general.timeZone': 'Time zone', 'general.dateFormat': 'Date format', 'general.timeFormat': 'Time format',
  'general.landingPage': 'Landing page', 'general.refreshSec': 'Status refresh', 'general.startupSection': 'Opening section', 'general.sessionDisplay': 'Market-session clock',
  'appearance.reducedMotion': 'Reduce motion', 'appearance.textSize': 'Text size', 'notifications.frequency': 'Notification frequency',
  'notifications.quiet.enabled': 'Quiet hours', 'notifications.quiet.start': 'Quiet hours start', 'notifications.quiet.end': 'Quiet hours end',
  'security.idleMinutes': 'Idle sign-out', 'automation.healthCheck.enabled': 'Scheduled health checks', 'automation.healthCheck.everyMin': 'Health-check interval',
  'automation.backup.enabled': 'Scheduled restore points', 'automation.backup.everyHours': 'Restore-point interval', 'automation.backup.keep': 'Restore points kept',
  'signals.listMinConfidence': 'Signal list minimum confidence', 'signals.listTfs': 'Signal list timeframes', 'risk.accountSize': 'Simulation account size',
  'risk.riskPct': 'Simulation risk per idea', 'risk.rewardRisk': 'Simulation reward : risk', 'risk.winRatePct': 'Simulation win rate', 'risk.trades': 'Simulation sample size', 'logs.max': 'Log entries kept'
};
export function labelOf(path: string): string {
  if (LABEL[path]) return LABEL[path] as string;
  const m = /^notifications\.categories\.(\w+)$/.exec(path);
  if (m) return `Notify: ${NOTIFY_CATEGORIES.find(c => c[0] === m[1])?.[1] ?? m[1]}`;
  return path.replace(/\./g, ' › ');
}

/** Strict check of a proposed configuration (plain sentences; empty = valid). */
export function controlErrors(c: ControlConfig, sections: readonly string[]): string[] {
  const e: string[] = [];
  const s = sanitizeControl(c, sections, c.updatedAt).config;
  const a = new Map(flatten(c)), b = new Map(flatten(s));
  for (const [k, v] of a) if (k !== 'updatedAt' && k !== 'schema' && b.get(k) !== v) e.push(`${labelOf(k)}: ${v.slice(0, 40)} is not an allowed value.`);
  for (const k of b.keys()) if (!a.has(k)) e.push(`${labelOf(k)} is missing.`);
  if (c.notifications.quiet.enabled && c.notifications.quiet.start === c.notifications.quiet.end) e.push('Quiet hours need different start and end times.');
  if (!c.signals.listTfs.length) e.push('Choose at least one timeframe for the signal list.');
  return [...new Set(e)];
}

export function diffControl(a: ControlConfig, b: ControlConfig): { path: string; before: string; after: string }[] {
  const A = new Map(flatten(a)), B = new Map(flatten(b));
  const out: { path: string; before: string; after: string }[] = [];
  for (const [k, v] of B) if (k !== 'updatedAt' && A.get(k) !== v) out.push({ path: k, before: A.get(k) ?? '—', after: v });
  return out;
}

/* ---------------- time helpers (configured zone / format) ---------------- */
export function zoneOffsetLabel(tz: string, at: number): string {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: tz, timeZoneName: 'shortOffset' }).formatToParts(at);
    const z = parts.find(p => p.type === 'timeZoneName')?.value ?? '';
    return z.replace('GMT', 'UTC') || 'UTC';
  } catch { return 'UTC'; }
}
function partsIn(tz: string, at: number): Record<string, string> {
  const out: Record<string, string> = {};
  try {
    for (const p of new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(at)) out[p.type] = p.value;
  } catch { /* invalid zone: caller validated */ }
  return out;
}
/** Minutes since midnight in the zone. */
export function minutesIn(tz: string, at: number): number { const p = partsIn(tz, at); return Number(p.hour ?? 0) * 60 + Number(p.minute ?? 0); }
export function formatDateTime(ms: number | null | undefined, c: ControlConfig, opts: { date?: boolean; seconds?: boolean } = {}): string {
  if (!fin(ms) || ms <= 0) return 'N/A';
  const p = partsIn(c.general.timeZone, ms);
  if (!p.year) return 'N/A';
  const date = c.general.dateFormat === 'iso' ? `${p.year}-${p.month}-${p.day}` : c.general.dateFormat === 'mdy' ? `${p.month}/${p.day}/${p.year}` : `${p.day}/${p.month}/${p.year}`;
  let h = Number(p.hour), suffix = '';
  if (c.general.timeFormat === '12h') { suffix = h >= 12 ? ' PM' : ' AM'; h = h % 12 || 12; }
  const time = `${c.general.timeFormat === '12h' ? String(h) : String(h).padStart(2, '0')}:${p.minute}${opts.seconds ? `:${p.second}` : ''}${suffix}`;
  return opts.date === false ? time : `${date} ${time}`;
}
export function inQuietHours(c: ControlConfig, at: number): boolean {
  const q = c.notifications.quiet;
  if (!q.enabled) return false;
  const m = minutesIn(c.general.timeZone, at);
  const [sh, sm] = q.start.split(':').map(Number) as [number, number];
  const [eh, em] = q.end.split(':').map(Number) as [number, number];
  const s = sh * 60 + sm, e = eh * 60 + em;
  return s < e ? m >= s && m < e : m >= s || m < e;
}

/**
 * Forex market sessions computed from the clock only (no market data): the
 * conventional local opening hours, Monday–Friday. Shown as a schedule, not as a
 * statement that a given market is trading or liquid.
 */
export const SESSIONS = [
  ['Sydney', 'Australia/Sydney', 7 * 60, 16 * 60], ['Tokyo', 'Asia/Tokyo', 9 * 60, 18 * 60],
  ['London', 'Europe/London', 8 * 60, 17 * 60], ['New York', 'America/New_York', 8 * 60, 17 * 60]
] as const;
export function sessionStates(at: number): { name: string; open: boolean }[] {
  return SESSIONS.map(([name, tz, s, e]) => {
    let wd = 'Mon';
    try { wd = new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short' }).format(at); } catch { /* keep */ }
    const m = minutesIn(tz, at);
    return { name, open: wd !== 'Sat' && wd !== 'Sun' && m >= s && m < e };
  });
}
