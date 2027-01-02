/**
 * AURUM automated position relay + monitor (owner-authorized 25 Dec 2026).
 *
 * Relays automated entries to the PC-local Flask bridge (bridge/auto_bridge.py)
 * and polls open automated tickets every 5 seconds for TP1 / SL backup closes.
 *
 * PC-local only. The relay independently verifies broker identity, mode, account
 * key, fresh quote and durable STOP before entry or closure. Generic release stays
 * closed; REAL is a separate owner-authorized path requiring its exact phrase.
 */
import { isHostedRuntime } from './hostedguard.js';
import { isTradingKilled } from './killswitch.js';
import { readBridgeTokenFile } from './localsecurity.js';
import { brokerGatewayUrl, createOperatingBroker } from './operatingbroker.js';
import importedAutoPolicy from './autotrade_policy.json' with { type: 'json' };
import { RELEASE_POLICY } from './releasepolicy.js';

export const AUTOMATION_MAGIC = 234000;
export const MONITOR_INTERVAL_MS = 5000;
export const DEFAULT_BRIDGE_URL = 'http://127.0.0.1:' + (process.env.AURUM_AUTO_BRIDGE_PORT || '8789');
export const REAL_AUTOMATION_PHRASE = 'ENABLE REAL AUTO TRADING';

/** Currencies whose high-impact releases affect a symbol. null = unknown -> every high-impact release counts. */
const NEWS_INSTRUMENTS = { XAUUSD: ['USD'], XAGUSD: ['USD'], US30: ['USD'], US30CASH: ['USD'], NAS100: ['USD'], USTEC: ['USD'], US100: ['USD'],
  SPX500: ['USD'], US500: ['USD'], GER40: ['EUR'], DE40: ['EUR'], UK100: ['GBP'], JP225: ['JPY'], BTCUSD: ['USD'], ETHUSD: ['USD'] };
const NEWS_CCYS = new Set(['USD', 'EUR', 'GBP', 'JPY', 'CAD', 'CHF', 'AUD', 'NZD', 'CNY']);
export function newsCurrencies(symbol) {
  const raw = String(symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (NEWS_INSTRUMENTS[raw]) return NEWS_INSTRUMENTS[raw];
  const base = raw.replace(/(CASH|M|C)$/, '');   // broker suffixes: XAUUSDm, US30Cash
  if (NEWS_INSTRUMENTS[base]) return NEWS_INSTRUMENTS[base];
  const pair = raw.slice(0, 6);
  if (pair.length === 6 && NEWS_CCYS.has(pair.slice(0, 3)) && NEWS_CCYS.has(pair.slice(3))) return [pair.slice(0, 3), pair.slice(3)];
  return null;
}

export const NEWS_WINDOW_MS = 15 * 60_000;
export const NEWS_CALENDAR_MAX_AGE_MS = 12 * 3600_000;

/**
 * Automation news gate — FAIL-CLOSED (owner decision 26 Dec 2026, MEGA PRO phase 2; replaces the
 * fail-open gate of 25 Dec). A high-impact release for one of the symbol's currencies within 15 minutes
 * either side BLOCKS. So does a calendar that is missing, unreadable or older than 12 hours, and a
 * relevant high-impact event whose time cannot be read. A caller can report BLOCKED but can never
 * clear the check: `events` must be the SERVER's calendar (server/app.js automationCalendar()).
 */
export function automationNewsStatus({ symbol, events, time = Date.now(), newsStatus, calendarAt = null } = {}) {
  const sym = symbol || null;
  const blocked = (basis, extra = {}) => ({ status: 'BLOCKED', basis, symbol: sym, failClosed: true, ...extra });
  if (newsStatus && String(newsStatus).toUpperCase() === 'BLOCKED') return blocked('caller-reported');
  if (!Array.isArray(events)) return blocked('calendar-unavailable-fail-closed', { code: 'NEWS_CALENDAR_UNAVAILABLE' });
  try {
    const nowMs = Number(time) || Date.now();
    if (calendarAt !== null && !(Number.isFinite(Number(calendarAt)) && nowMs - Number(calendarAt) <= NEWS_CALENDAR_MAX_AGE_MS))
      return blocked('calendar-stale-fail-closed', { code: 'NEWS_CALENDAR_STALE' });
    const ccys = newsCurrencies(symbol);
    for (const ev of events) {
      const impact = String(ev?.impact || ev?.importance || '').toLowerCase();
      if (!impact.includes('high') && impact !== '3') continue;
      const ccy = String(ev.currency || ev.country || '').toUpperCase();
      const relevant = ccys === null || !ccy || ccys.includes(ccy);
      if (!relevant) continue;
      const raw = ev.tsMs ?? ev.t ?? ev.timestamp ?? null;
      const evMs = typeof raw === 'number' ? (raw < 1e11 ? raw * 1000 : raw) : Date.parse(String(ev.time || ev.date || raw || ''));
      if (!Number.isFinite(evMs)) return blocked('event-time-unverified-fail-closed', { code: 'NEWS_EVENT_TIME_UNVERIFIED', event: ev.title || ev.event || 'High-impact release' });
      if (Math.abs(nowMs - evMs) <= NEWS_WINDOW_MS)
        return blocked('calendar-verified', { code: 'NEWS_BLOCKED', event: ev.title || ev.event || 'High-impact release', currency: ccy || null, at: evMs });
    }
    return { status: 'CLEAR', basis: 'calendar-verified', symbol: sym, failClosed: true, currencies: ccys };
  } catch {
    return blocked('calendar-unreadable-fail-closed', { code: 'NEWS_CALENDAR_UNAVAILABLE' });
  }
}

let activeAutomatedTrades = [];
let monitorTimer = null;
let bridgeUrl = process.env.AURUM_AUTO_BRIDGE_URL ? brokerGatewayUrl(process.env.AURUM_AUTO_BRIDGE_URL) : DEFAULT_BRIDGE_URL;
let bridgeToken = null;
const closing = new Set();
const token = () => String(bridgeToken || process.env.AURUM_BRIDGE_TOKEN || readBridgeTokenFile(process.env.AURUM_BRIDGE_TOKEN_FILE) || '').trim();
const broker = () => createOperatingBroker({ env: process.env });
const fresh = value => { const at = typeof value === 'number' && Number.isFinite(value) ? (value < 1e11 ? value * 1000 : value) : null; return at !== null && at > 0 && at <= Date.now() + 1000 && Date.now() - at <= 45000; };
const code = (value, message) => Object.assign(new Error(message || value), { code: value });

/** Override a loopback relay origin (used by local tests; production never redirects). */
export function setBridgeUrl(url, suppliedToken = null) {
  const parsed = brokerGatewayUrl(url || DEFAULT_BRIDGE_URL);
  if (!parsed) throw code('AUTOMATION_BRIDGE_URL_INVALID');
  bridgeUrl = parsed; bridgeToken = suppliedToken;
}

export function getAutomatedTrades() {
  return activeAutomatedTrades.map(({ confirmationPhrase: _phrase, ...trade }) => ({ ...trade }));
}

export function clearAutomatedTrades() { activeAutomatedTrades = []; closing.clear(); }

async function bridgePost(path, payload) {
  if (!bridgeUrl) throw code('AUTOMATION_BRIDGE_URL_INVALID');
  const secret = token();
  if (!secret) throw code('BRIDGE_AUTH_REQUIRED');
  const res = await fetch(bridgeUrl + path, {
    method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json', 'x-aurum-local-api-token': secret },
    body: JSON.stringify(payload), signal: AbortSignal.timeout(8000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.status !== 'success') throw code(data.code || 'BRIDGE_ERROR', data.message || `Bridge HTTP ${res.status}`);
  return data;
}

async function verifiedAccount(options = {}, expectedKey = null, requestedMode = null, entry = false) {
  const stopped = options.killSwitch || isTradingKilled;
  if (stopped() !== false) throw code(stopped() === true ? 'EMERGENCY_STOP' : 'KILL_SWITCH_UNVERIFIED');
  const provider = options.accountProvider || (async () => (await broker().account())?.account || null);
  const a = await provider();
  if (!a || a.trusted !== true || typeof a.accountKey !== 'string' || !/^[a-f0-9]{32}$/.test(a.accountKey) || !['demo', 'real'].includes(a.environment) || a.currency !== 'USD' || !fresh(a.timestamp ?? a.at) || a.emergencyStopped === true) throw code('MT5_ACCOUNT_UNVERIFIED');
  if (expectedKey && expectedKey !== a.accountKey) throw code('MT5_ACCOUNT_CHANGED');
  if (requestedMode && requestedMode !== a.environment) throw code('MT5_MODE_MISMATCH');
  if (entry && a.executionAvailable !== true && a.environment === 'demo') throw code('BROKER_EXECUTION_UNAVAILABLE');
  if (entry && a.feeConfigured !== true && a.environment === 'demo') throw code('FEE_UNCONFIGURED');
  if (stopped() !== false) throw code(stopped() === true ? 'EMERGENCY_STOP' : 'KILL_SWITCH_UNVERIFIED');
  return a;
}

function quotePrice(value) {
  if (typeof value === 'number') return null;
  const q = value?.quote || value;
  if (!q || q.verified !== true || !fresh(q.timestamp ?? q.at) || typeof q.price !== 'number' || !Number.isFinite(q.price) || q.price <= 0) return null;
  if (q.bid != null && q.ask != null && (!Number.isFinite(q.bid) || !Number.isFinite(q.ask) || q.bid <= 0 || q.ask < q.bid)) return null;
  return q.price;
}

/**
 * Place one automated entry. `signal` carries { symbol, direction: 'BUY'|'SELL',
 * sl, tp1, tp2?, volume? }. The default volume is 0.01; the Python relay
 * independently verifies broker risk, cost, margin and exposure before sending.
 */
export async function executeAutomatedTrade(signal, volumeArg, options = {}) {
  if (isHostedRuntime(process.env) || options.hosted) throw code('HOSTED_READ_ONLY');
  try {
    /* Mandatory release gate (defense in depth at the engine, not only the route):
       under ANALYSIS_ONLY no environment may reach a bridge call, whatever the
       auto-trade policy or confirmation phrase say. `options.releasePolicy` /
       `options.autoPolicy` exist for tests and authorized deployments; the
       defaults are the committed canonical policies (fail-closed). */
    const releasePolicy = options.releasePolicy || RELEASE_POLICY;
    if (releasePolicy.executionAvailable !== true) throw code(typeof releasePolicy.code === 'string' && releasePolicy.code ? releasePolicy.code : 'RELEASE_EXECUTION_UNAVAILABLE');
    const autoPolicy = options.autoPolicy || importedAutoPolicy;
    const symbol = typeof signal?.symbol === 'string' ? signal.symbol.trim().toUpperCase() : '';
    const direction = String(signal?.direction || '').toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9/._-]{0,31}$/.test(symbol) || !['BUY', 'SELL'].includes(direction)) throw code('INVALID_SIGNAL');
    const volume = Number(volumeArg ?? signal.volume ?? 0.01);
    const sl = Number(signal.sl), tp = Number(signal.tp1);
    if (!Number.isFinite(volume) || volume <= 0 || !Number.isFinite(sl) || sl <= 0 || !Number.isFinite(tp) || tp <= 0 || (direction === 'BUY' && !(sl < tp)) || (direction === 'SELL' && !(tp < sl))) throw code('INVALID_SIGNAL');
    const requested = signal.environment ? String(signal.environment).toLowerCase() : 'demo';
    if (!['demo', 'real'].includes(requested)) throw code('INVALID_OPERATING_MODE');
    if (requested === 'real' && (autoPolicy.enabled !== true || !autoPolicy.environments.includes('real') || autoPolicy.confirmPhrases?.real !== REAL_AUTOMATION_PHRASE || signal.confirmationPhrase !== REAL_AUTOMATION_PHRASE)) throw code('LIVE_EXECUTION_LOCKED');
    const a = await verifiedAccount(options, signal.accountKey || null, requested, true);
    if (options.operatingGuard) { const reason = options.operatingGuard(requested.toUpperCase()); if (reason) throw code(reason); } /* fail-closed for BOTH environments (Issue 1c) */
    if (requested === 'real' && signal.confirmationPhrase !== REAL_AUTOMATION_PHRASE) throw code('LIVE_EXECUTION_LOCKED');
    await verifiedAccount(options, a.accountKey, requested, true);
    const response = await bridgePost('/api/bridge/auto_execute', { symbol, action: direction, volume, sl, tp,
      accountKey: a.accountKey, environment: a.environment, ...(requested === 'real' ? { confirmationPhrase: signal.confirmationPhrase } : {}) });
    if (!Number.isInteger(response.ticket) || response.ticket <= 0 || !Number.isFinite(response.price) || response.price <= 0) throw code('BROKER_ACK_UNVERIFIED');
    if (activeAutomatedTrades.some(t => t.ticket === response.ticket)) throw code('DUPLICATE_ORDER');
    activeAutomatedTrades.push({ ticket: response.ticket, symbol, direction, entry: response.price, tp1: tp, tp2: signal.tp2, sl, tp1Handled: false,
      accountKey: a.accountKey, environment: a.environment, ...(requested === 'real' ? { confirmationPhrase: signal.confirmationPhrase } : {}) });
    return true;
  } catch (error) {
    if (options.throwOnError) throw error;
    console.error('[Automation] Execution refused:', typeof error?.code==='string'&&/^[A-Z][A-Z0-9_]{2,47}$/.test(error.code)&&!/(TOKEN|SECRET|PASSWORD|KEY)/.test(error.code)?error.code:'AUTOMATION_UNAVAILABLE');
    return false;
  }
}

/** Start the 5-second background monitor that closes TP1 / SL hits via the bridge. */
export function startPositionMonitor(getCurrentPriceFn, options = {}) {
  if (isHostedRuntime(process.env) || options.hosted) return { started: false, reason: 'HOSTED_READ_ONLY' };
  if ((options.killSwitch || isTradingKilled)() !== false) return { started: false, reason: 'EMERGENCY_STOP' };
  if (monitorTimer) return { started: true, already: true };
  if (typeof getCurrentPriceFn !== 'function') throw new TypeError('startPositionMonitor requires a verified broker quote function');
  monitorTimer = setInterval(async () => {
    if (activeAutomatedTrades.length === 0) return;
    for (const trade of activeAutomatedTrades.slice()) {
      if (closing.has(trade.ticket)) continue;
      try {
        const stopped = options.killSwitch || isTradingKilled;
        if (stopped() !== false) { if (stopped() === true) stopPositionMonitor(); continue; }
        const a = await verifiedAccount(options, trade.accountKey, trade.environment);
        const raw = await getCurrentPriceFn(trade.symbol);
        const price = quotePrice(raw);
        if (price === null || (raw?.accountKey || raw?.quote?.accountKey) !== a.accountKey) continue;
        const hitTp = !trade.tp1Handled && ((trade.direction === 'BUY' && price >= trade.tp1) || (trade.direction === 'SELL' && price <= trade.tp1));
        const hitSl = (trade.direction === 'BUY' && price <= trade.sl) || (trade.direction === 'SELL' && price >= trade.sl);
        if (!hitTp && !hitSl) continue;
        closing.add(trade.ticket);
        await verifiedAccount(options, trade.accountKey, trade.environment);
        await bridgePost('/api/bridge/close_position', { ticket: trade.ticket, symbol: trade.symbol, accountKey: a.accountKey, environment: trade.environment,
          ...(trade.environment === 'real' ? { confirmationPhrase: trade.confirmationPhrase } : {}) });
        activeAutomatedTrades = activeAutomatedTrades.filter(t => t.ticket !== trade.ticket);
      } catch (error) {
        console.error(`[Automation] Monitor refused ticket ${trade.ticket}:`, typeof error?.code==='string'&&/^[A-Z][A-Z0-9_]{2,47}$/.test(error.code)&&!/(TOKEN|SECRET|PASSWORD|KEY)/.test(error.code)?error.code:'AUTOMATION_UNAVAILABLE');
      } finally { closing.delete(trade.ticket); }
    }
  }, MONITOR_INTERVAL_MS);
  if (monitorTimer && typeof monitorTimer.unref === 'function') monitorTimer.unref();
  return { started: true };
}

export function stopPositionMonitor() {
  if (monitorTimer) {
    clearInterval(monitorTimer);
    monitorTimer = null;
  }
  return { stopped: true };
}
