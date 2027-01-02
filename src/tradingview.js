/* ================================================================
 * AURUM — TradingView embeds (official widgets, free, no key).
 *   - Advanced Chart  (replaces the old canvas chart)
 *   - News timeline   (replaces fake headline arrays)
 *   - Economic calendar (replaces fake calendar rows)
 * Widget script loads only when the page has network access; if it
 * cannot load we show an honest notice instead of inventing content.
 * ================================================================ */

import { TV_MAP, INSTRUMENT_MAP } from '../server/lib/symbols.js';

let chartState = { container: null, symbol: null, interval: '30', widget: null };
const surfaceDisposers = new WeakMap();

/** Chart times must match the user's wall clock: use the device IANA timezone
    (falls back to UTC only if the browser cannot report one). */
function userTz() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Etc/UTC'; }
  catch (e) { return 'Etc/UTC'; }
}

function clearNode(el) { surfaceDisposers.get(el)?.(); surfaceDisposers.delete(el); while (el.firstChild) el.removeChild(el.firstChild); }

function notice(container, text) {
  clearNode(container);
  const d = document.createElement('div');
  d.className = 'tv-notice';
  d.textContent = text;
  container.appendChild(d);
}

export const TV_EXTRA_SYMBOLS = {
  'US500': 'TVC:SPX',
  'WTI/USD': 'TVC:USOIL',
  'USOIL': 'TVC:USOIL',
  'UKOIL': 'TVC:UKOIL',
  'SILVER': 'OANDA:XAGUSD',
  'GOLD': 'OANDA:XAUUSD',
};

export const TV_COMMAND_INSTRUMENTS = [
  { s: 'XAU/USD', label: 'Gold · XAU/USD', cat: 'Metals' },
  { s: 'XAG/USD', label: 'Silver · XAG/USD', cat: 'Metals' },
  { s: 'WTI/USD', label: 'WTI Crude Oil · USOIL', cat: 'Commodities' },
  { s: 'EUR/USD', label: 'EUR/USD', cat: 'Forex' },
  { s: 'GBP/USD', label: 'GBP/USD', cat: 'Forex' },
  { s: 'USD/JPY', label: 'USD/JPY', cat: 'Forex' },
  { s: 'USD/CHF', label: 'USD/CHF', cat: 'Forex' },
  { s: 'AUD/USD', label: 'AUD/USD', cat: 'Forex' },
  { s: 'USD/CAD', label: 'USD/CAD', cat: 'Forex' },
  { s: 'NZD/USD', label: 'NZD/USD', cat: 'Forex' },
  { s: 'BTC/USD', label: 'Bitcoin · BTC/USD', cat: 'Crypto' },
  { s: 'ETH/USD', label: 'Ethereum · ETH/USD', cat: 'Crypto' },
  { s: 'NAS100', label: 'Nasdaq 100 · NAS100', cat: 'Indices' },
  { s: 'US30', label: 'Dow Jones 30 · US30', cat: 'Indices' },
  { s: 'US500', label: 'S&P 500 · US500', cat: 'Indices' },
  { s: 'GER40', label: 'Germany 40 · GER40', cat: 'Indices' },
];

export function tvSymbol(sym) {
  return typeof sym === 'string' ? (Object.hasOwn(TV_MAP, sym) ? TV_MAP[sym] : Object.hasOwn(TV_EXTRA_SYMBOLS, sym) ? TV_EXTRA_SYMBOLS[sym] : null) : null;
}

function buildTvFrame(sym, interval = '30', compact = false) {
  const tvSym = tvSymbol(sym);
  if (!tvSym) return null;
  const f = document.createElement('iframe');
  f.className = 'tv-embed-frame';
  f.setAttribute('title', `TradingView chart — ${sym} (${interval})`);
  f.setAttribute('allowtransparency', 'true');
  f.style.width = '100%';
  f.style.height = '100%';
  f.style.border = '0';
  const q = new URLSearchParams({
    symbol: tvSym,
    interval: String(interval || '30'),
    timezone: userTz(),
    theme: document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark',
    style: '1',
    locale: 'en',
    autosize: '1',
    hidesidetoolbar: compact ? '1' : '0',
    symboledit: '1',
    withdateranges: '1',
    saveimage: '0',
    calendar: '0'
  });
  f.src = 'https://s.tradingview.com/widgetembed/?' + q.toString();
  return f;
}

/** Cross-origin transport observations are never authenticated market data.
 * A load event can be an error document: keep UNKNOWN and source warning. */
function observeFrame(container, frame, sym) {
  const doc = container.ownerDocument, win = doc.defaultView;
  const message = doc.createElement('div');
  message.className = 'tv-notice'; message.setAttribute('role', 'status');
  container.append(message, frame);
  let disposed = false, timer;
  const current = () => !disposed && win?.document === doc && container.isConnected && frame.parentNode === container && message.parentNode === container;
  const offline = () => typeof navigator !== 'undefined' && navigator.onLine === false;
  function paint(state) {
    frame.dataset.dataState = state;
    const visible = state === 'UNKNOWN';
    frame.style.opacity = visible ? '1' : '0';
    message.style.cssText = visible
      ? 'position:absolute;bottom:0;left:0;right:0;padding:8px;background:#090d16e8;color:#b9c5d5;z-index:2;pointer-events:none;font-size:11px'
      : 'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding:24px;text-align:center;color:#b9c5d5;background:#090d16;z-index:2;pointer-events:none';
    message.textContent = state === 'UNKNOWN'
      ? 'External TradingView display only: cross-origin chart data, freshness and agreement with the signal source are UNVERIFIED. Not a broker quote.'
      : offline() ? 'Device is offline. TradingView chart unavailable; no market-data or broker connection inferred.'
      : state === 'CONNECTING' ? `Loading external TradingView display for ${sym}. Market data remains unverified.`
      : `TradingView chart did not load (${state === 'ERROR' ? 'frame error' : 'no verified response'}); no substitute prices will be shown. Check the network or retry. Other feeds and broker status must be checked independently.`;
  }
  function loaded() { if (current()) { clearTimeout(timer); paint(offline() ? 'UNAVAILABLE' : 'UNKNOWN'); } }
  function failed() { if (current()) { clearTimeout(timer); paint(offline() ? 'UNAVAILABLE' : 'ERROR'); } }
  function wentOffline() { if (current()) { clearTimeout(timer); paint('UNAVAILABLE'); } }
  function wentOnline() {
    if (!current() || offline()) return;
    clearTimeout(timer); paint('CONNECTING');
    // Reload the same official display. A load event still cannot verify its data.
    frame.src = frame.src;
    timer = setTimeout(() => { if (current() && frame.dataset.dataState === 'CONNECTING') paint('UNAVAILABLE'); }, 7000);
  }
  function dispose() { disposed = true; clearTimeout(timer); win?.removeEventListener('online', wentOnline); frame.removeEventListener('load', loaded); frame.removeEventListener('error', failed); win?.removeEventListener('offline', wentOffline); win?.removeEventListener('pagehide', dispose); }
  frame.addEventListener('load', loaded); frame.addEventListener('error', failed);
  win?.addEventListener('online', wentOnline);
  win?.addEventListener('offline', wentOffline); win?.addEventListener('pagehide', dispose, {once:true});
  paint(offline() ? 'UNAVAILABLE' : 'CONNECTING');
  timer = setTimeout(() => { if (current() && frame.dataset.dataState === 'CONNECTING') paint('UNAVAILABLE'); }, 7000);
  return dispose;
}

/** Mount / re-mount the external display. Same-source intelligence is separate. */
export async function mountChart(container, sym, opts = {}) {
  if (!container) return;
  const interval = opts.interval || '30';
  const f = buildTvFrame(sym, interval, false);
  clearNode(container);
  chartState = { container, symbol: sym, interval, widget: null };
  container.style.position = 'relative';
  if (!f) { notice(container, 'TradingView chart unavailable for ' + sym + '. No market data or broker connection inferred.'); return; }
  surfaceDisposers.set(container, observeFrame(container, f, sym));
}

/** Single / Dual / Quad display; titles are text, never user-supplied HTML. */
export function mountCommandTvLayout(container, { symbol = 'XAU/USD', interval = '15', layout = 'single', secondarySymbol = 'EUR/USD' } = {}) {
  if (!container) return;
  clearNode(container);
  layout = ['single','dual','quad'].includes(layout) ? layout : 'single';
  const panes = layout === 'quad'
    ? ['5','15','60','240'].map(tf => ({sym:symbol,tf}))
    : layout === 'dual' ? [{sym:symbol,tf:interval},{sym:symbol === secondarySymbol ? 'EUR/USD' : secondarySymbol,tf:'60'}]
    : [{sym:symbol,tf:interval}];
  const grid = document.createElement('div'); grid.className = `tv-cc-grid tv-cc-${layout}`;
  const disposers = [];
  for (const p of panes) {
    const cell = document.createElement('div'); cell.className = 'tv-cc-cell';
    if (panes.length > 1) {
      const hd = document.createElement('div'), title = document.createElement('b'), scope = document.createElement('span');
      hd.className = 'tv-cc-cell-head'; title.textContent = `${p.sym} · ${p.tf}`;
      scope.className = 'faint tiny'; scope.textContent = 'TradingView · external display only'; hd.append(title,scope); cell.append(hd);
    }
    const body = document.createElement('div'); body.className = 'tv-cc-cell-body'; body.style.position = 'relative'; body.style.background = '#090d16';
    const frame = buildTvFrame(p.sym, p.tf, panes.length > 2);
    if (frame) disposers.push(observeFrame(body, frame, p.sym));
    else notice(body, `TradingView chart unavailable for ${p.sym}`);
    cell.append(body); grid.append(cell);
  }
  container.append(grid);
  surfaceDisposers.set(container, () => disposers.forEach(dispose => dispose()));
}

/** Watchlist board: one TradingView mini-chart iframe per entry, built on the SAME
    widgetembed channel as the Chart & Trade chart (no third-party script widget,
    which browsers/extensions commonly block). Entries: [{id,n,tv,live?}]. */
export function mountWatchlist(container, entries) {
  if (!container) return;
  clearNode(container);
  if (!entries || !entries.length) {
    notice(container, 'Nothing pinned — add with the ★ in the markets list below.');
    return;
  }
  const theme = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
  const grid = document.createElement('div');
  grid.className = 'watch-grid';
  container.appendChild(grid);
  const disposers = [];
  entries.forEach((e) => {
    const tile = document.createElement('div');
    tile.className = 'watch-tile';
    const head = document.createElement('div');
    head.className = 'watch-tile-head';
    head.title = 'Open full TradingView chart in a new tab';
    const id = document.createElement('b'); id.textContent = e.id;
    const nm = document.createElement('span'); nm.className = 'watch-tile-name';
    nm.textContent = (e.n || e.id) + ' · external TV display · source unverified';
    head.appendChild(id); head.appendChild(nm);
    head.onclick = () => window.open('https://www.tradingview.com/chart/?symbol=' + encodeURIComponent(e.tv), '_blank', 'noopener');
    const body = document.createElement('div');
    body.className = 'watch-tile-body';
    body.style.position = 'relative';
    const f = document.createElement('iframe');
    f.className = 'tv-embed-frame';
    f.setAttribute('title', 'TradingView mini chart — ' + e.id + ' (external display; unverified)');
    f.setAttribute('allowtransparency', 'true');
    f.style.width = '100%'; f.style.height = '100%'; f.style.border = '0';
    const q = new URLSearchParams({
      symbol: e.tv, interval: '15', timezone: userTz(), theme,
      style: '1', locale: 'en', autosize: '1',
      hidesidetoolbar: '1', hidetoptoolbar: '1', withdateranges: '0',
      hideideas: '1', saveimage: '0', calendar: '0'
    });
    f.src = 'https://s.tradingview.com/widgetembed/?' + q.toString();
    disposers.push(observeFrame(body, f, e.id));
    tile.appendChild(head); tile.appendChild(body);
    grid.appendChild(tile);
  });
  surfaceDisposers.set(container, () => disposers.forEach(dispose => dispose()));
}

/** TradingView's documented embed form: the widget script reads its settings from its own
    text (<script src="…embed-widget-….js">{json}</script>). A separate JSON element is ignored. */
function embedScript(src, configJson) {
  const script = document.createElement('script');
  script.type = 'text/javascript';
  script.src = src;
  script.async = true;
  script.text = configJson;
  return script;
}

/** Wait for an embed script to render; honest notice if blocked/offline. */
function waitEmbed(container, script, fallbackText) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (ok) => { if (!done) { done = true; resolve(ok); } };
    /* A widget that was replaced by a newer mount never paints a notice over its successor. */
    script.onerror = () => { if (script.isConnected && (chartState.container === container || container.isConnected)) notice(container, fallbackText); finish(false); };
    script.onload = () => setTimeout(() => finish(!!container.querySelector('iframe')), 400);
    setTimeout(() => {
      if (!script.isConnected) { finish(false); return; }
      if (!done && !container.querySelector('iframe')) { notice(container, fallbackText); finish(false); }
      else finish(true);
    }, 15000);
  });
}

/** Re-mount chart when the symbol changes (cheap, correct). */
export function switchChartSymbol(sym) {
  if (chartState.container && chartState.symbol !== sym) {
    mountChart(chartState.container, sym, {interval:chartState.interval});
  }
}

export function refreshChartTheme() {
  if (chartState.container && chartState.symbol) mountChart(chartState.container, chartState.symbol, {interval:chartState.interval});
}

/** News timeline widget. */
export async function mountNews(container) {
  if (!container) return;
  clearNode(container);
  const inner = document.createElement('div');
  inner.className = 'tradingview-widget-container';
  inner.style.height = '100%';
  const host = document.createElement('div');
  host.className = 'tradingview-widget-container__widget';
  host.style.height = '100%';
  inner.appendChild(host);
  container.appendChild(inner);
  const config = JSON.stringify({
    feedMode: 'all_symbols',
    isTransparent: true,
    displayMode: 'regular',
    width: '100%',
    height: '100%',
    colorTheme: document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark',
    locale: 'en'
  });
  const script = embedScript('https://s3.tradingview.com/external-embedding/embed-widget-timeline.js', config);
  inner.appendChild(script);
  await waitEmbed(container, script, 'Live news feed unavailable (no network). Use the AI news brief below when a Perplexity key is set.');
}

/** The script of TradingView's economic calendar ("events") widget. */
export const CALENDAR_WIDGET_URL = 'https://s3.tradingview.com/external-embedding/embed-widget-events.js';

/** Economic calendar widget. */
export async function mountCalendar(container) {
  if (!container) return;
  clearNode(container);
  const inner = document.createElement('div');
  inner.className = 'tradingview-widget-container';
  inner.style.height = '100%';
  const host = document.createElement('div');
  host.className = 'tradingview-widget-container__widget';
  host.style.height = '100%';
  inner.appendChild(host);
  container.appendChild(inner);
  /* TradingView's economic calendar is its "events" widget. The address used before
     (embed-widget-economic-calendar.js) no longer exists on TradingView's server, which is why this
     box read "unavailable" with a working connection. Settings are the ones that widget accepts. */
  const config = JSON.stringify({
    colorTheme: document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark',
    isTransparent: true,
    width: '100%',
    height: '100%',
    locale: 'en',
    importanceFilter: '-1,0,1',
    countryFilter: 'us,eu,gb,jp,au,ca,ch,nz,de,cn'
  });
  const script = embedScript(CALENDAR_WIDGET_URL, config);
  inner.appendChild(script);
  await waitEmbed(container, script, 'The TradingView calendar could not be loaded (blocked, offline, or changed by TradingView). The calendar card above does not depend on it.');
}

/* ---------------- TradingView Technical Analysis (second opinion) ----------------
   TradingView's free Technical Analysis widget: its own Buy/Sell rating gauge
   (summary, oscillators, moving averages) computed by TradingView from its own
   feed, updating live on TradingView's side. It is a cross-origin display: the
   app cannot read the rating, so it never feeds or changes an app signal. */
export const TA_WIDGET_URL = 'https://s3.tradingview.com/external-embedding/embed-widget-technical-analysis.js';
/** App timeframe -> TradingView Technical Analysis interval. */
export const TA_INTERVALS = Object.freeze({ M1: '1m', M5: '5m', M15: '15m', M30: '30m', H1: '1h', H2: '2h', H4: '4h', D1: '1D' });
const taState = new WeakMap();

/** TradingView's public technicals page for a symbol (opens in a new tab). */
export function technicalsUrl(sym) {
  const tvSym = tvSymbol(sym);
  return tvSym ? 'https://www.tradingview.com/symbols/' + encodeURIComponent(tvSym.replace(':', '-')) + '/technicals/' : null;
}

/** Mount (or re-mount when the symbol, timeframe or theme changed) the rating widget.
    Returns 'MOUNTED' | 'UNCHANGED' | 'NO_SYMBOL'. */
export function mountTechnicalAnalysis(container, sym, timeframe = 'H1') {
  if (!container) return 'NO_SYMBOL';
  const tvSym = tvSymbol(sym);
  const interval = TA_INTERVALS[timeframe] || '1h';
  const theme = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
  const key = [tvSym, interval, theme].join('|');
  if (taState.get(container) === key && container.isConnected && container.firstChild) return 'UNCHANGED';
  taState.set(container, key);
  if (!tvSym) {
    notice(container, `TradingView has no symbol mapped for ${sym || 'this market'}, so no TradingView rating is shown. The app's own analysis above is unaffected.`);
    return 'NO_SYMBOL';
  }
  clearNode(container);
  const inner = document.createElement('div');
  inner.className = 'tradingview-widget-container';
  inner.style.height = '100%';
  const host = document.createElement('div');
  host.className = 'tradingview-widget-container__widget';
  inner.appendChild(host);
  container.appendChild(inner);
  inner.appendChild(embedScript(TA_WIDGET_URL, JSON.stringify({
    interval, width: '100%', height: '100%', isTransparent: true, symbol: tvSym,
    showIntervalTabs: true, displayMode: 'multiple', locale: 'en', colorTheme: theme
  })));
  void waitEmbed(container, inner.lastChild, `The TradingView rating for ${sym} could not be loaded (blocked, offline, or changed by TradingView). The app's own analysis does not depend on it.`);
  return 'MOUNTED';
}
