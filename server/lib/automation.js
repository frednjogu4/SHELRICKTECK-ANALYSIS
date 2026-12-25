/**
 * AURUM automated position relay + monitor (owner-authorized 25 Dec 2026).
 *
 * Relays automated entries to the PC-local Flask bridge (bridge/auto_bridge.py)
 * and polls open automated tickets every 5 seconds for TP1 / SL backup closes.
 *
 * SECURITY NOTICE: this module has NO per-order confirmation and NO DEMO/REAL
 * environment gate; it sends the signal's symbol, direction, volume, SL and TP
 * straight to the connected MT5 terminal. It must only be instantiated on the
 * owner's PC runtime, never on Render or the Cloudflare Worker.
 */
import { isHostedRuntime } from './hostedguard.js';

export const AUTOMATION_MAGIC = 234000;
export const MONITOR_INTERVAL_MS = 5000;
export const DEFAULT_BRIDGE_URL = process.env.AURUM_BRIDGE_HOST || 'http://127.0.0.1:8787';

/**
 * Owner-authorized fail-open news gate (Qwen bundle: `checkCalendar(symbol, time) || 'CLEAR'`).
 * An absent or unreadable calendar reports CLEAR, accepting the risk of trading through
 * high-impact news. An explicitly reported restriction still returns BLOCKED.
 */
export function automationNewsStatus({ symbol, events, time = Date.now(), newsStatus } = {}) {
  if (newsStatus) {
    const status = String(newsStatus).toUpperCase();
    return { status: status === 'BLOCKED' ? 'BLOCKED' : 'CLEAR', basis: 'caller-reported', symbol: symbol || null };
  }
  if (!Array.isArray(events)) {
    return { status: 'CLEAR', basis: 'calendar-unavailable-fail-open', symbol: symbol || null };
  }
  try {
    const nowMs = Number(time) || Date.now();
    const sym = String(symbol || '').toUpperCase();
    for (const ev of events) {
      const impact = String(ev?.impact || ev?.importance || '').toLowerCase();
      if (!impact.includes('high') && impact !== '3') continue;
      const raw = ev.tsMs ?? ev.t ?? ev.timestamp ?? null;
      const evMs = typeof raw === 'number' ? (raw < 1e11 ? raw * 1000 : raw) : Date.parse(String(ev.time || ev.date || raw || ''));
      if (!Number.isFinite(evMs) || Math.abs(nowMs - evMs) > 15 * 60_000) continue;
      const ccy = String(ev.currency || ev.country || '').toUpperCase();
      if (!ccy || ccy === 'USD' || sym.includes(ccy)) {
        return { status: 'BLOCKED', basis: 'calendar-verified', symbol: symbol || null, event: ev.title || ev.event || 'High-impact release' };
      }
    }
    return { status: 'CLEAR', basis: 'calendar-verified', symbol: symbol || null };
  } catch {
    return { status: 'CLEAR', basis: 'calendar-unavailable-fail-open', symbol: symbol || null };
  }
}

/** In-memory store for tracking open automated trades (Replace with SQLite/JSON in production). */
let activeAutomatedTrades = [];
let monitorTimer = null;
let bridgeUrl = DEFAULT_BRIDGE_URL;

/** Override the bridge origin (used by local tests; production defaults to loopback). */
export function setBridgeUrl(url) {
  bridgeUrl = String(url || DEFAULT_BRIDGE_URL).replace(/\/+$/, '');
}

export function getAutomatedTrades() {
  return activeAutomatedTrades.slice();
}

export function clearAutomatedTrades() {
  activeAutomatedTrades = [];
}

async function bridgePost(path, payload) {
  const res = await fetch(bridgeUrl + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(8000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.status !== 'success') {
    const err = new Error(data.message || `Bridge HTTP ${res.status}`);
    err.code = data.code || 'BRIDGE_ERROR';
    throw err;
  }
  return data;
}

/**
 * Place one automated entry. `signal` carries { symbol, direction: 'BUY'|'SELL',
 * sl, tp1, tp2?, volume? }. Fixed example volume 0.01 unless supplied; replace
 * with the owner's risk-based lot-size logic before relying on it for sizing.
 */
export async function executeAutomatedTrade(signal, volumeArg) {
  if (isHostedRuntime(process.env)) {
    throw Object.assign(new Error('Automation is PC-local only; hosted runtime is read-only.'), { code: 'HOSTED_READ_ONLY' });
  }
  try {
    const symbol = signal && signal.symbol;
    const direction = String(signal && signal.direction || '').toUpperCase();
    if (!symbol || (direction !== 'BUY' && direction !== 'SELL')) {
      throw Object.assign(new Error('A valid symbol and BUY/SELL direction are required.'), { code: 'INVALID_SIGNAL' });
    }
    const volume = Number.isFinite(Number(volumeArg ?? signal.volume)) && Number(volumeArg ?? signal.volume) > 0
      ? Number(volumeArg ?? signal.volume) : 0.01;
    console.log(`[Automation] Sending auto-execution for ${symbol}...`);

    const response = await bridgePost('/api/bridge/auto_execute', {
      symbol,
      action: direction,
      volume,
      sl: signal.sl,
      tp: signal.tp1,
    });

    const trade = {
      ticket: response.ticket,
      symbol,
      direction,
      entry: response.price,
      tp1: signal.tp1,
      tp2: signal.tp2,
      sl: signal.sl,
      tp1Handled: false,
    };
    activeAutomatedTrades.push(trade);
    console.log(`[Automation] Trade opened successfully. Ticket: ${trade.ticket}`);
    return true;
  } catch (error) {
    console.error('[Automation] Execution failed:', error.message);
    return false;
  }
}

/** Start the 5-second background monitor that closes TP1 / SL hits via the bridge. */
export function startPositionMonitor(getCurrentPriceFn) {
  if (isHostedRuntime(process.env)) {
    return { started: false, reason: 'HOSTED_READ_ONLY' };
  }
  if (monitorTimer) return { started: true, already: true };
  if (typeof getCurrentPriceFn !== 'function') {
    throw new TypeError('startPositionMonitor requires a getCurrentPriceFn(symbol) function');
  }
  console.log('[Automation] Starting background position monitor (checking every 5s)...');
  monitorTimer = setInterval(async () => {
    if (activeAutomatedTrades.length === 0) return;

    for (const trade of activeAutomatedTrades.slice()) {
      try {
        const currentPrice = await getCurrentPriceFn(trade.symbol);
        if (!currentPrice || !Number.isFinite(Number(currentPrice))) continue;
        const price = Number(currentPrice);

        // Logic 1: Take Profit 1 (Close 50% or move SL to breakeven)
        if (!trade.tp1Handled) {
          const isTp1Hit = (trade.direction === 'BUY' && price >= trade.tp1) ||
                           (trade.direction === 'SELL' && price <= trade.tp1);
          if (isTp1Hit) {
            console.log(`[Automation] TP1 hit for ticket ${trade.ticket}. Closing position.`);
            await bridgePost('/api/bridge/close_position', { ticket: trade.ticket });
            activeAutomatedTrades = activeAutomatedTrades.filter(t => t.ticket !== trade.ticket);
            continue;
          }
        }

        // Logic 2: Hard Stop Loss (App-side backup to MT5 server-side SL)
        const isSlHit = (trade.direction === 'BUY' && price <= trade.sl) ||
                        (trade.direction === 'SELL' && price >= trade.sl);
        if (isSlHit) {
          console.log(`[Automation] SL hit for ticket ${trade.ticket}. Emergency close.`);
          await bridgePost('/api/bridge/close_position', { ticket: trade.ticket });
          activeAutomatedTrades = activeAutomatedTrades.filter(t => t.ticket !== trade.ticket);
        }
      } catch (error) {
        console.error(`[Automation] Monitor error for ticket ${trade.ticket}:`, error.message);
      }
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
