/* ================================================================
 * SHELRICKTECH — Real-Time Signal Notification Centre, Web Audio
 * Chime, In-App Toast & Browser/PWA Notification Dispatcher (Section 9)
 * ================================================================ */

const STORAGE_KEY = 'aurum_notifications_v2';
const DEDUPE_TTL_MS = 180_000;

let toastFn = null;
let _items = null;
const _dedupeMap = new Map();
const _listeners = new Set();

export function initNotifications(toastImpl) { toastFn = toastImpl; }

/* Settings & Control Centre notification policy (categories, frequency, quiet hours).
   It may hold back the pop-up, browser notification and sound; the event is always
   recorded in the notification centre history. A failing policy never blocks delivery. */
let policyFn = null;
export function setNotificationPolicy(fn) { policyFn = typeof fn === 'function' ? fn : null; }
function policyFor(meta) {
  if (!policyFn) return null;
  try { const p = policyFn(meta); return p && typeof p === 'object' ? p : null; } catch { return null; }
}

export function notifState() {
  if (typeof Notification === 'undefined') return 'unsupported';
  return Notification.permission;
}

export async function enableNotifications() {
  if (typeof Notification === 'undefined') return 'unsupported';
  if (Notification.permission === 'granted') return 'granted';
  if (Notification.permission === 'denied') return 'denied';
  try {
    return await Notification.requestPermission();
  } catch {
    return 'denied';
  }
}

function loadStore() {
  if (_items !== null) return _items;
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
    const parsed = raw ? JSON.parse(raw) : [];
    _items = Array.isArray(parsed) ? parsed : [];
  } catch {
    _items = [];
  }
  return _items;
}

function saveStore() {
  try {
    if (typeof localStorage !== 'undefined' && _items) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(_items));
    }
  } catch {}
  for (const fn of _listeners) {
    try { fn(getNotificationSnapshot()); } catch {}
  }
}

let audioCtx = null;
/* Notification drawer quick toggle ("Chime"): persisted preference, default on.
   When off, no chime plays on any path; events are still recorded in history. */
export const CHIME_QUICK_KEY = 'aurum_notif_chime_quick';
export function chimeQuickEnabled() {
  try { return localStorage.getItem(CHIME_QUICK_KEY) !== '0'; } catch { return true; }
}
export function playSignalChime(kind = 'buy') {
  if (!chimeQuickEnabled()) return;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    audioCtx = audioCtx || new Ctx();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const t0 = audioCtx.currentTime;
    const notes = kind === 'sell' ? [660, 495] : kind === 'warn' ? [440, 370] : [528, 704];
    notes.forEach((hz, idx) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.value = hz;
      gain.gain.setValueAtTime(0.0001, t0 + idx * 0.12);
      gain.gain.exponentialRampToValueAtTime(0.09, t0 + idx * 0.12 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + idx * 0.12 + 0.24);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(t0 + idx * 0.12);
      osc.stop(t0 + idx * 0.12 + 0.26);
    });
  } catch {}
}

/**
 * Notify the user: always an in-app toast + Signal Notification Centre record;
 * additionally a system notification when permission is granted.
 */
export function notify(title, body, opts = {}) {
  opts = typeof opts === 'string' ? {kind:opts} : opts && typeof opts === 'object' ? opts : {};
  const { tag = 'shelricktech', kind = '' } = opts;
  const pol = policyFor({ kind, tag, source: opts.source || '', title: String(title || '') });
  if (toastFn && (!pol || pol.popup !== false)) toastFn(title, body, kind);
  pushNotificationItem({
    dedupeKey: (opts.dedupeKey || `${tag}:${title}:${body || ''}`) + (opts.generatedAtMs ? `:${opts.generatedAtMs}:${opts.signalId ?? ''}:${opts.revision ?? ''}` : ''),
    title,
    body: body || '',
    signalType: opts.signalType || 'INFO',
    source: opts.source || '',
    entry: opts.entry ?? null, stopLoss: opts.stopLoss ?? null, takeProfit: opts.takeProfit ?? null,
    expiresAtMs: opts.expiresAtMs || null,
    symbol: opts.symbol || '',
    direction: opts.direction || (kind === 'err' ? 'WARN' : 'INFO'),
    newsEvent: opts.newsEvent,
    generatedAtMs: opts.generatedAtMs, signalId: opts.signalId, revision: opts.revision, confidence: opts.confidence,
    strength: opts.strength ?? null,
    timeframe: opts.timeframe || '',
    broker: opts.broker || 'ALL',
    accountMode: opts.accountMode || '',
    status: opts.status || 'ACTIVE',
  }, { dedupeMs: opts.dedupeMs ?? 25_000, sound: pol && pol.sound === false ? false : opts.sound });

  /* opts.browser === false: in-app only (callers with their own browser-notification setting). */
  if (opts.browser !== false && (!pol || pol.browser !== false) && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    try {
      const n = new Notification('SHELRICKTECH · ' + title, { body: body || '', tag });
      n.onclick = () => { try { window.focus(); } catch {} n.close(); };
    } catch {}
  }
}

/** Level-guidance phrasing used by the SL/TP watcher. */
export const LEVEL_GUIDE = {
  sl: (sym, side, px) => `${sym}: stop-loss level ${px} crossed (${side}) — broker position status is unverified. Check account records; no closure is inferred.`,
  tp1: (sym, side, px) => `${sym}: TP1 ${px} reached. Guidance: move stop-loss to entry, bank part if you scale out.`,
  tp2: (sym, side, px) => `${sym}: TP2 ${px} reached. Guidance: trail the remainder or close — target achieved.`,
  partial: (sym, side, px) => `${sym}: price ${px} — approaching a level. Watch ${side === 'BUY' ? 'support' : 'resistance'}.`
};

/** Add a structured notification to the Signal Notification Centre with deduplication. */
export function pushNotificationItem(item = {}, opts = {}) {
  const store = loadStore();
  const now = Date.now();
  const dedupeKey = item.dedupeKey || `${item.symbol || 'SYS'}:${item.direction || 'INFO'}:${item.timeframe || ''}:${item.status || 'NEW'}:${item.generatedAtMs ?? ''}:${item.signalId ?? ''}:${item.revision ?? ''}`;
  const prevTs = _dedupeMap.get(dedupeKey);
  if (prevTs && now - prevTs < (opts.dedupeMs ?? DEDUPE_TTL_MS)) {
    return null;
  }
  _dedupeMap.set(dedupeKey, now);

  const record = {
    id: item.id || `ntf-${now}-${Math.random().toString(36).slice(2, 7)}`,
    dedupeKey,
    title: String(item.title || 'Market Signal'),
    body: String(item.body || ''),
    signalType: String(item.signalType || 'INFO'),
    source: String(item.source || ''),
    newsEvent: item.signalType === 'NEWS_ALERT' && item.newsEvent && typeof item.newsEvent.id === 'string' && typeof item.newsEvent.revision === 'string'
      ? {id:item.newsEvent.id.slice(0,1000),revision:item.newsEvent.revision.slice(0,4000),releaseAtMs:Number.isFinite(item.newsEvent.releaseAtMs)?item.newsEvent.releaseAtMs:null,sourceFetchedAtMs:Number.isFinite(item.newsEvent.sourceFetchedAtMs)?item.newsEvent.sourceFetchedAtMs:null} : null,
    symbol: String(item.symbol || ''),
    direction: String(item.direction || 'INFO').toUpperCase(),
    strength: typeof item.strength === 'number' && Number.isFinite(item.strength) ? Math.round(item.strength) : null,
    timeframe: String(item.timeframe || ''),
    broker: String(item.broker || 'ALL').toUpperCase(),
    accountMode: String(item.accountMode || '').toUpperCase(),
    generatedAtMs: typeof item.generatedAtMs === 'number' && Number.isFinite(item.generatedAtMs) ? item.generatedAtMs : null,
    signalId: item.signalId == null ? null : String(item.signalId), revision: item.revision == null ? null : String(item.revision),
    confidence: typeof item.confidence === 'number' && Number.isFinite(item.confidence) && item.confidence >= 0 && item.confidence <= 100 ? item.confidence : null,
    events: [{type:'NEW', atMs:now}],
    updatedAtMs: now, archivedAtMs: null,
    entry: item.entry ?? null,
    stopLoss: item.stopLoss ?? null,
    takeProfit: item.takeProfit ?? null,
    status: String(item.status || 'ACTIVE').toUpperCase(),
    read: Boolean(item.read),
    createdAtMs: item.createdAtMs || now,
    expiresAtMs: item.expiresAtMs || null,
  };
  if (record.signalType === 'NEWS_ALERT' && record.newsEvent) {
    for (const previous of store) {
      if (previous.signalType === 'NEWS_ALERT' && previous.newsEvent?.id === record.newsEvent.id
          && previous.newsEvent.revision !== record.newsEvent.revision && previous.status === 'ACTIVE'
          && previous.broker === record.broker && previous.accountMode === record.accountMode) previous.status = 'SUPERSEDED';
    }
  }
  if (record.signalType === 'ENTRY_SIGNAL' || (record.signalType === 'CONTEXT' && ['WAIT', 'NO TRADE'].includes(record.direction))) {
    for (const previous of store) {
      if (previous.signalType !== 'ENTRY_SIGNAL' || previous.symbol !== record.symbol
          || previous.broker !== record.broker || previous.accountMode !== record.accountMode
          || previous.timeframe !== record.timeframe || previous.status !== 'ACTIVE') continue;
      // Delivery order is not generation order. Late old evidence cannot revoke a newer reading.
      if (record.generatedAtMs && previous.generatedAtMs && record.generatedAtMs < previous.generatedAtMs) {
        record.status = 'INVALIDATED';
        record.events.push({type:'INVALIDATED',atMs:now,reason:'Older than the active signal version'});
        continue;
      }
      const reason = previous.direction !== record.direction ? `Direction changed to ${record.direction}` : 'Superseded by a newer signal version';
      previous.status = 'INVALIDATED'; previous.updatedAtMs = now;
      (previous.events ||= []).push({type:'INVALIDATED',atMs:now,reason,replacementId:record.id});
    }
  }
  store.unshift(record);
  saveStore();

  if (opts.sound) {
    playSignalChime(record.direction === 'SELL' ? 'sell' : record.status === 'INVALIDATED' ? 'warn' : 'buy');
  }
  return record;
}

export function refreshExpiredNotifications(nowMs = Date.now()) {
  const store = loadStore();
  let changed = false;
  for (const item of store) {
    if (item.status === 'ACTIVE' && item.expiresAtMs && nowMs >= item.expiresAtMs) {
      item.status = 'EXPIRED'; item.updatedAtMs = nowMs;
      (item.events ||= []).push({type:'EXPIRED',atMs:nowMs,effectiveAtMs:item.expiresAtMs});
      changed = true;
    }
  }
  if (changed) saveStore();
  return changed;
}

export function listNotifications(filters = {}) {
  refreshExpiredNotifications();
  const store = loadStore();
  return store.filter((item) => {
    if (filters.includeArchived === false && item.archivedAtMs) return false;
    const query = String(filters.query || '').trim().toLowerCase();
    if (query && ![item.title,item.body,item.symbol,item.direction,item.status,item.timeframe,item.source,item.signalId,item.revision].join(' ').toLowerCase().includes(query)) return false;
    if (filters.unreadOnly && item.read) return false;
    if (filters.broker && filters.broker !== 'ALL' && item.broker !== 'ALL' && item.broker !== String(filters.broker).toUpperCase()) return false;
    if (filters.accountMode && filters.accountMode !== 'ALL' && item.accountMode && item.accountMode !== String(filters.accountMode).toUpperCase()) return false;
    if (filters.symbol && filters.symbol !== 'ALL' && item.symbol !== filters.symbol) return false;
    if (filters.timeframe && filters.timeframe !== 'ALL' && item.timeframe.toLowerCase() !== String(filters.timeframe).toLowerCase()) return false;
    if (filters.status && filters.status !== 'ALL' && item.status !== String(filters.status).toUpperCase()) return false;
    return true;
  });
}

export function unreadNotificationCount() {
  return loadStore().reduce((acc, item) => acc + (item.read ? 0 : 1), 0);
}

export function markNotificationRead(id) {
  const store = loadStore();
  const hit = store.find((i) => i.id === id);
  if (hit && !hit.read) {
    hit.read = true;
    saveStore();
  }
}

export function markAllNotificationsRead() {
  const store = loadStore();
  let changed = false;
  for (const item of store) {
    if (!item.read) { item.read = true; changed = true; }
  }
  if (changed) saveStore();
}

export function updateNotificationStatusBySignal(symbol, oldDirection, nextStatus, note = '') {
  const store = loadStore();
  let changed = false;
  for (const item of store) {
    if (item.symbol === symbol && (!oldDirection || item.direction === oldDirection) && item.status === 'ACTIVE') {
      item.status = nextStatus; item.updatedAtMs = Date.now();
      (item.events ||= []).push({type:nextStatus,atMs:item.updatedAtMs,reason:String(note)});
      if (note) item.body = `${item.body} · ${note}`;
      changed = true;
    }
  }
  if (changed) saveStore();
}

export function clearResolvedNotifications() {
  let changed = false;
  for (const item of loadStore()) {
    if (item.status !== 'ACTIVE' && item.read && !item.archivedAtMs) {
      item.archivedAtMs = Date.now(); changed = true;
      (item.events ||= []).push({type:'ARCHIVED',atMs:item.archivedAtMs});
    }
  }
  if (changed) saveStore();
}

export function getNotificationSnapshot() {
  const items = loadStore();
  return {
    unread: items.reduce((a, i) => a + (i.read ? 0 : 1), 0),
    total: items.length,
    items: items.slice(),
  };
}

export function subscribeNotifications(fn) {
  if (typeof fn !== 'function') return () => {};
  _listeners.add(fn);
  return () => _listeners.delete(fn);
}
