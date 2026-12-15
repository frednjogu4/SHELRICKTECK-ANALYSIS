/*
 * Watchlist document — pure functions for lists, settings, alerts and
 * import / export. No DOM, no storage, no clock (callers pass `now`).
 *
 * Every function returns a new document or a plain-language error; the
 * document is always re-validated (sanitiseDoc) before it is stored, synced
 * or imported, so a damaged local copy, an old version or an edited export
 * file can never put an unknown symbol, a duplicate, an unbounded list or a
 * malformed alert into the app.
 */
import type { AlertKind, AlertRule, AlertTrigger, AssetTab, ColKey, EngineTf, Instrument, SortKey, WatchDoc, WatchlistDef, WatchSettings } from './types.ts';
import {
  ALERT_KINDS, ALERT_TFS, ASSET_TABS, CORE_LIST_ID, DEFAULT_SETTINGS, FAVOURITES_LIST_ID, MAX_ALERTS, MAX_LIST_NAME, MAX_LIST_SYMBOLS, MAX_LISTS,
  MAX_TRIGGERS_PER_ALERT, OPTIONAL_COLS
} from './types.ts';
import { resolveId } from './universe.ts';

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };
const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const fail = <T>(error: string): Result<T> => ({ ok: false, error });
const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {});
const pick = <T extends string>(v: unknown, allowed: readonly T[], d: T): T => (typeof v === 'string' && (allowed as readonly string[]).includes(v) ? v as T : d);

export function cleanName(raw: unknown): string {
  return String(raw ?? '').replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, MAX_LIST_NAME);
}

/** Unique, known symbols, in order, capped. Unknown entries are reported, never kept. */
export function cleanSymbols(universe: readonly Instrument[], raw: unknown): { symbols: string[]; dropped: string[] } {
  const out: string[] = [], dropped: string[] = [];
  for (const v of Array.isArray(raw) ? raw : []) {
    const id = resolveId(universe, v);
    if (!id) { dropped.push(String(v).slice(0, 24)); continue; }
    if (!out.includes(id) && out.length < MAX_LIST_SYMBOLS) out.push(id);
  }
  return { symbols: out, dropped };
}

export function coreList(universe: readonly Instrument[], now: number): WatchlistDef {
  return { id: CORE_LIST_ID, name: 'Core markets', symbols: universe.filter(i => i.core).map(i => i.display), createdAt: now, updatedAt: now, builtIn: true };
}

/**
 * First document. The Core list is the 19 markets of the brief; Favourites
 * starts from the existing pins of the old Watchlist (aurum_watchlist), so
 * nothing the user pinned is lost. Pins the new universe cannot map
 * (TradingView-only codes) are returned as `legacyOnly`, so the page can keep
 * showing them in the TradingView panel.
 */
export function initialDoc(universe: readonly Instrument[], legacy: unknown, now: number): { doc: WatchDoc; legacyOnly: string[] } {
  const legacyIds = (Array.isArray(legacy) ? legacy : []).map(e => (typeof e === 'string' ? e : String(obj(e).id ?? '')));
  const { symbols, dropped } = cleanSymbols(universe, legacyIds);
  const fav: WatchlistDef = { id: FAVOURITES_LIST_ID, name: 'Favourites', symbols, createdAt: now, updatedAt: now, builtIn: true };
  return {
    doc: { v: 2, lists: [coreList(universe, now), fav], defaultListId: CORE_LIST_ID, settings: DEFAULT_SETTINGS, alerts: [], updatedAt: now },
    legacyOnly: dropped.filter(Boolean)
  };
}

function sanitiseSettings(raw: unknown): WatchSettings {
  const s = obj(raw), d = DEFAULT_SETTINGS;
  const cols = obj(s.columns), widths = obj(s.widths), sort = obj(s.sort);
  const columns = Object.fromEntries(OPTIONAL_COLS.map(k => [k, typeof cols[k] === 'boolean' ? cols[k] : d.columns[k]])) as Record<ColKey, boolean>;
  const w: Partial<Record<ColKey | 'symbol', number>> = {};
  for (const k of [...OPTIONAL_COLS, 'symbol'] as const) { const v = widths[k]; if (fin(v) && v >= 40 && v <= 400) w[k] = Math.round(v); }
  const sortKeys: readonly SortKey[] = ['list', 'symbol', ...OPTIONAL_COLS];
  return {
    defaultTab: pick(s.defaultTab, ASSET_TABS, d.defaultTab),
    sort: { key: pick(sort.key, sortKeys, d.sort.key), dir: pick(sort.dir, ['asc', 'desc'] as const, d.sort.dir) },
    columns, widths: w,
    sparklines: typeof s.sparklines === 'boolean' ? s.sparklines : d.sparklines,
    precision: pick(s.precision, ['instrument', 'reduced'] as const, d.precision),
    refreshMs: ([1000, 2000, 5000] as const).find(v => v === s.refreshMs) ?? d.refreshMs,
    alertSound: typeof s.alertSound === 'boolean' ? s.alertSound : d.alertSound,
    browserNotify: typeof s.browserNotify === 'boolean' ? s.browserNotify : d.browserNotify,
    externalNotify: typeof s.externalNotify === 'boolean' ? s.externalNotify : d.externalNotify,
    defaultTf: pick(s.defaultTf, ['M5', 'M15', 'M30', 'H1', 'H4', 'D1'] as const, d.defaultTf),
    density: pick(s.density, ['compact', 'comfortable'] as const, d.density),
    colours: pick(s.colours, ['standard', 'colourblind'] as const, d.colours)
  };
}

function sanitiseTrigger(raw: unknown): AlertTrigger | null {
  const t = obj(raw);
  if (!fin(t.at) || !fin(t.value) || typeof t.key !== 'string') return null;
  return { at: t.at, value: t.value, key: t.key.slice(0, 120), detail: String(t.detail ?? '').slice(0, 240) };
}

export function sanitiseAlert(universe: readonly Instrument[], raw: unknown): AlertRule | null {
  const a = obj(raw);
  const display = resolveId(universe, a.display);
  const kind = pick(a.kind, ALERT_KINDS, 'PRICE_ABOVE');
  if (!display || typeof a.id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(a.id) || a.kind !== kind) return null;
  const tf = a.tf === null || a.tf === undefined ? null : pick<EngineTf>(a.tf, ALERT_TFS, 'H1');
  return {
    id: a.id, display, kind,
    threshold: fin(a.threshold) ? a.threshold : null,
    tf, repeat: a.repeat === 'ONCE' ? 'ONCE' : 'REARM',
    createdAt: fin(a.createdAt) ? a.createdAt : 0,
    active: a.active !== false,
    note: cleanName(a.note),
    history: (Array.isArray(a.history) ? a.history : []).map(sanitiseTrigger).filter((t): t is AlertTrigger => !!t).slice(-MAX_TRIGGERS_PER_ALERT)
  };
}

/** Validate any stored, synced or imported document. Unknown or damaged parts are dropped; the built-in lists always exist. */
export function sanitiseDoc(universe: readonly Instrument[], raw: unknown, now: number): WatchDoc {
  const d = obj(raw);
  const lists: WatchlistDef[] = [];
  const ids = new Set<string>();
  for (const l of Array.isArray(d.lists) ? d.lists : []) {
    const o = obj(l);
    const id = typeof o.id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(o.id) ? o.id : null;
    const name = cleanName(o.name);
    if (!id || !name || ids.has(id) || lists.length >= MAX_LISTS) continue;
    ids.add(id);
    lists.push({
      id, name, symbols: cleanSymbols(universe, o.symbols).symbols,
      createdAt: fin(o.createdAt) ? o.createdAt : now, updatedAt: fin(o.updatedAt) ? o.updatedAt : now,
      builtIn: id === CORE_LIST_ID || id === FAVOURITES_LIST_ID
    });
  }
  if (!ids.has(CORE_LIST_ID)) lists.unshift(coreList(universe, now));
  if (!ids.has(FAVOURITES_LIST_ID)) lists.splice(1, 0, { id: FAVOURITES_LIST_ID, name: 'Favourites', symbols: [], createdAt: now, updatedAt: now, builtIn: true });
  const alertIds = new Set<string>();
  const alerts = (Array.isArray(d.alerts) ? d.alerts : []).map(a => sanitiseAlert(universe, a))
    .filter((a): a is AlertRule => !!a && !alertIds.has(a.id) && !!alertIds.add(a.id)).slice(0, MAX_ALERTS);
  const defaultListId = typeof d.defaultListId === 'string' && lists.some(l => l.id === d.defaultListId) ? d.defaultListId : CORE_LIST_ID;
  return { v: 2, lists, defaultListId, settings: sanitiseSettings(d.settings), alerts, updatedAt: fin(d.updatedAt) ? d.updatedAt : now };
}

/* ------------------------------------------------------------ list operations */

const touch = (doc: WatchDoc, lists: WatchlistDef[], now: number, extra: Partial<WatchDoc> = {}): WatchDoc => ({ ...doc, ...extra, lists, updatedAt: now });
const findList = (doc: WatchDoc, id: string) => doc.lists.find(l => l.id === id) ?? null;

export function newListId(now: number, rand: () => number): string { return 'wl_' + now.toString(36) + '_' + Math.floor(rand() * 1e9).toString(36); }

export function createList(doc: WatchDoc, name: string, symbols: readonly string[], id: string, now: number): Result<WatchDoc> {
  const n = cleanName(name);
  if (!n) return fail('Give the list a name.');
  if (doc.lists.length >= MAX_LISTS) return fail('You already have ' + MAX_LISTS + ' lists. Delete one first.');
  if (doc.lists.some(l => l.name.toLowerCase() === n.toLowerCase())) return fail('A list called "' + n + '" already exists.');
  const uniq = [...new Set(symbols)].slice(0, MAX_LIST_SYMBOLS);
  return ok(touch(doc, [...doc.lists, { id, name: n, symbols: uniq, createdAt: now, updatedAt: now, builtIn: false }], now));
}

export function renameList(doc: WatchDoc, id: string, name: string, now: number): Result<WatchDoc> {
  const l = findList(doc, id);
  if (!l) return fail('That list no longer exists.');
  if (l.builtIn) return fail('Built-in lists cannot be renamed.');
  const n = cleanName(name);
  if (!n) return fail('Give the list a name.');
  if (doc.lists.some(x => x.id !== id && x.name.toLowerCase() === n.toLowerCase())) return fail('A list called "' + n + '" already exists.');
  return ok(touch(doc, doc.lists.map(x => (x.id === id ? { ...x, name: n, updatedAt: now } : x)), now));
}

export function deleteList(doc: WatchDoc, id: string, now: number): Result<WatchDoc> {
  const l = findList(doc, id);
  if (!l) return fail('That list no longer exists.');
  if (l.builtIn) return fail('Built-in lists cannot be deleted.');
  return ok(touch(doc, doc.lists.filter(x => x.id !== id), now, { defaultListId: doc.defaultListId === id ? CORE_LIST_ID : doc.defaultListId }));
}

export function duplicateList(doc: WatchDoc, id: string, newId: string, now: number): Result<WatchDoc> {
  const l = findList(doc, id);
  if (!l) return fail('That list no longer exists.');
  let name = cleanName(l.name + ' copy'), i = 2;
  while (doc.lists.some(x => x.name.toLowerCase() === name.toLowerCase())) name = cleanName(l.name + ' copy ' + i++);
  return createList(doc, name, l.symbols, newId, now);
}

export function setDefaultList(doc: WatchDoc, id: string, now: number): Result<WatchDoc> {
  if (!findList(doc, id)) return fail('That list no longer exists.');
  return ok({ ...doc, defaultListId: id, updatedAt: now });
}

export function addSymbol(doc: WatchDoc, id: string, display: string, now: number): Result<WatchDoc> {
  const l = findList(doc, id);
  if (!l) return fail('That list no longer exists.');
  if (l.symbols.includes(display)) return fail(display + ' is already in ' + l.name + '.');
  if (l.symbols.length >= MAX_LIST_SYMBOLS) return fail(l.name + ' already holds ' + MAX_LIST_SYMBOLS + ' instruments.');
  return ok(touch(doc, doc.lists.map(x => (x.id === id ? { ...x, symbols: [...x.symbols, display], updatedAt: now } : x)), now));
}

export function removeSymbol(doc: WatchDoc, id: string, display: string, now: number): Result<WatchDoc> {
  const l = findList(doc, id);
  if (!l) return fail('That list no longer exists.');
  if (!l.symbols.includes(display)) return fail(display + ' is not in ' + l.name + '.');
  return ok(touch(doc, doc.lists.map(x => (x.id === id ? { ...x, symbols: x.symbols.filter(s => s !== display), updatedAt: now } : x)), now));
}

/** Move a symbol one place up (-1) or down (+1), or to an index. */
export function moveSymbol(doc: WatchDoc, id: string, display: string, to: number, now: number): Result<WatchDoc> {
  const l = findList(doc, id);
  if (!l) return fail('That list no longer exists.');
  const from = l.symbols.indexOf(display);
  if (from < 0) return fail(display + ' is not in ' + l.name + '.');
  const target = Math.max(0, Math.min(l.symbols.length - 1, to));
  if (target === from) return ok(doc);
  const syms = l.symbols.slice();
  syms.splice(from, 1);
  syms.splice(target, 0, display);
  return ok(touch(doc, doc.lists.map(x => (x.id === id ? { ...x, symbols: syms, updatedAt: now } : x)), now));
}

export function toggleFavourite(doc: WatchDoc, display: string, now: number): WatchDoc {
  const fav = findList(doc, FAVOURITES_LIST_ID);
  const has = !!fav?.symbols.includes(display);
  const r = has ? removeSymbol(doc, FAVOURITES_LIST_ID, display, now) : addSymbol(doc, FAVOURITES_LIST_ID, display, now);
  return r.ok ? r.value : doc;
}

/* ------------------------------------------------------------ settings & alerts */

export function updateSettings(doc: WatchDoc, patch: Partial<WatchSettings>, now: number): WatchDoc {
  return { ...doc, settings: sanitiseSettings({ ...doc.settings, ...patch }), updatedAt: now };
}

export function upsertAlert(doc: WatchDoc, rule: AlertRule, now: number): Result<WatchDoc> {
  const exists = doc.alerts.some(a => a.id === rule.id);
  if (!exists && doc.alerts.length >= MAX_ALERTS) return fail('You already have ' + MAX_ALERTS + ' alerts. Delete one first.');
  /* No two identical active rules: they would notify twice for the same move. */
  const twin = doc.alerts.find(a => a.id !== rule.id && a.active && rule.active && a.display === rule.display && a.kind === rule.kind && a.threshold === rule.threshold && a.tf === rule.tf);
  if (twin) return fail('An identical active alert already exists for ' + rule.display + '.');
  return ok({ ...doc, alerts: exists ? doc.alerts.map(a => (a.id === rule.id ? rule : a)) : [...doc.alerts, rule], updatedAt: now });
}

export function deleteAlert(doc: WatchDoc, id: string, now: number): WatchDoc {
  return { ...doc, alerts: doc.alerts.filter(a => a.id !== id), updatedAt: now };
}

export function recordTrigger(doc: WatchDoc, id: string, t: AlertTrigger, now: number): WatchDoc {
  return {
    ...doc, updatedAt: now,
    alerts: doc.alerts.map(a => {
      if (a.id !== id || a.history.some(h => h.key === t.key)) return a;
      return { ...a, active: a.repeat === 'ONCE' ? false : a.active, history: [...a.history, t].slice(-MAX_TRIGGERS_PER_ALERT) };
    })
  };
}

/* ------------------------------------------------------------ import / export */

export const EXPORT_FORMAT = 'shelricktech-watchlists';

export function exportDoc(doc: WatchDoc, now: number, listIds?: readonly string[]): string {
  const lists = doc.lists.filter(l => !listIds || listIds.includes(l.id)).map(l => ({ id: l.id, name: l.name, symbols: l.symbols }));
  return JSON.stringify({ format: EXPORT_FORMAT, version: 2, exportedAt: new Date(now).toISOString(), lists, alerts: listIds ? [] : doc.alerts.map(a => ({ ...a, history: [] })) }, null, 2);
}

export interface ImportReport { readonly doc: WatchDoc; readonly addedLists: number; readonly mergedLists: number; readonly addedSymbols: number; readonly dropped: string[]; readonly addedAlerts: number }

/**
 * Merge an export file into the document. Lists are matched by name
 * (case-insensitive): existing lists gain the new symbols (no duplicates),
 * new names become new lists. Built-in ids are never overwritten. Alerts are
 * added when no identical rule exists. Accepts this format, a plain array of
 * symbols, or a comma / newline separated text list.
 */
export function importText(universe: readonly Instrument[], doc: WatchDoc, text: string, now: number, newId: (i: number) => string): Result<ImportReport> {
  if (typeof text !== 'string' || !text.trim()) return fail('The file is empty.');
  if (text.length > 500_000) return fail('The file is too large (over 500 KB).');
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { parsed = text.split(/[\s,;]+/).filter(Boolean); }
  let lists: { name: string; symbols: unknown }[] = [];
  let alerts: unknown[] = [];
  if (Array.isArray(parsed)) lists = [{ name: 'Imported', symbols: parsed }];
  else {
    const p = obj(parsed);
    if (p.format !== EXPORT_FORMAT || !Array.isArray(p.lists)) return fail('This is not a SHELRICKTECH watchlist export.');
    lists = p.lists.map(l => ({ name: cleanName(obj(l).name) || 'Imported', symbols: obj(l).symbols }));
    alerts = Array.isArray(p.alerts) ? p.alerts : [];
  }
  let next = doc, addedLists = 0, mergedLists = 0, addedSymbols = 0, addedAlerts = 0, n = 0;
  const dropped: string[] = [];
  for (const l of lists.slice(0, MAX_LISTS)) {
    const c = cleanSymbols(universe, l.symbols);
    dropped.push(...c.dropped);
    const existing = next.lists.find(x => x.name.toLowerCase() === l.name.toLowerCase());
    if (existing) {
      const add = c.symbols.filter(s => !existing.symbols.includes(s)).slice(0, Math.max(0, MAX_LIST_SYMBOLS - existing.symbols.length));
      if (add.length) next = touch(next, next.lists.map(x => (x.id === existing.id ? { ...x, symbols: [...x.symbols, ...add], updatedAt: now } : x)), now);
      addedSymbols += add.length; mergedLists++;
    } else {
      const r = createList(next, l.name, c.symbols, newId(n++), now);
      if (!r.ok) return fail(r.error);
      next = r.value; addedLists++; addedSymbols += c.symbols.length;
    }
  }
  for (const raw of alerts.slice(0, MAX_ALERTS)) {
    const a = sanitiseAlert(universe, { ...obj(raw), id: newId(n++) });
    if (!a) continue;
    const r = upsertAlert(next, { ...a, createdAt: now, history: [] }, now);
    if (r.ok) { next = r.value; addedAlerts++; }
  }
  return ok({ doc: next, addedLists, mergedLists, addedSymbols, dropped: [...new Set(dropped)].slice(0, 30), addedAlerts });
}

/** Cloud vs local: the newer document wins as a whole (documents are small and edited by one person). */
export function newerDoc(local: WatchDoc, remote: WatchDoc | null): 'local' | 'remote' {
  if (!remote) return 'local';
  return remote.updatedAt > local.updatedAt ? 'remote' : 'local';
}

export function alertKindNeedsBars(kind: AlertKind): boolean { return kind === 'RSI_ABOVE' || kind === 'RSI_BELOW' || kind === 'EMA_CROSS_UP' || kind === 'EMA_CROSS_DOWN' || kind === 'ATR_ABOVE'; }
export type { AssetTab };
