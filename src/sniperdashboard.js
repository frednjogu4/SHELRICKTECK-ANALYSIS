/**
 * Sniper Entry dashboard (canonical Sniper Entry screen) — READ-ONLY.
 *
 * Reads verified candles, the existing multi-timeframe scan, the durable
 * signal history and the read-only Exness session status. It has no broker
 * command, order, close, modify or automation path: none of its inputs can
 * submit a transaction. All dynamic text is written with textContent.
 */
import { scannerScoreText } from './scannerscore.js';
import { mountTerminalView } from './sniperterminalview.js';
import { mountSniperLiveCentre } from './sniperdesk/livecentre.ts';
import { mountSniperSignalPanel } from './snipersignalpanel.js';
import { outcomeSummary } from './sniperterminalmodel.js';
import {
  SD_TIMEFRAMES, SD_DEFAULT_TIMEFRAME, SD_CANDLE_COUNT, SD_REFRESH_MS, SD_HISTORY_REFRESH_MS, SD_MAX_ERRORS, SD_LEVEL_NOTICE,
  marketAnalysis, signalAnalysis, historyView, accountView, healthView, validSymbol,
  formatPrice, formatUtc, formatAge, priceDigits, rsiZone
} from './sniperdashboardmodel.js';

const STORE_KEY = 'shelricktech-sniper-dashboard-v1';
const SVG_NS = 'http://www.w3.org/2000/svg';

export function mountSniperDashboard({
  root, instruments = [], scan, candles, analyze, request, account = () => ({ presentation: null, bridgeState: 'disconnected' }), scannerScore = () => null,
  isHosted = async () => false, now = Date.now, storage = globalThis.localStorage,
  timers = { setInterval: globalThis.setInterval.bind(globalThis), clearInterval: globalThis.clearInterval.bind(globalThis) },
  mountShell = null, shellDeps = {}, openWorkstation = () => {}
} = {}) {
  const inert = { start() {}, stop() {}, refresh: async () => {}, dispose() {}, snapshot: () => null };
  if (!root) return inert;
  const doc = root.ownerDocument;
  const q = key => root.querySelector(`[data-sd="${key}"]`);
  const text = (key, value) => { const n = q(key); if (n) n.textContent = String(value); };
  const tone = (key, value) => { const n = q(key); if (n) n.dataset.tone = value; };

  const markets = instruments.filter(i => validSymbol(i?.s));
  const st = {
    symbol: markets.some(i => i.s === 'XAU/USD') ? 'XAU/USD' : markets[0]?.s || '',
    timeframe: SD_DEFAULT_TIMEFRAME, running: false, disposed: false, busy: false, generation: 0, ticks: 0,
    hosted: false, lastRefresh: null, nextRefreshAt: 0, nextHistoryAt: 0,
    market: null, signal: null, historyRows: [], nextBefore: null, historyState: 'IDLE', historyDetail: '',
    health: { app: { state: 'OK', detail: 'Dashboard loaded' }, api: { state: 'UNKNOWN', detail: 'Not checked yet' }, database: { state: 'UNKNOWN', detail: 'Not checked yet' }, market: { state: 'UNKNOWN', detail: 'Not checked yet' } },
    errors: []
  };
  try {
    const saved = JSON.parse(storage?.getItem(STORE_KEY) || 'null');
    if (saved && markets.some(i => i.s === saved.symbol)) st.symbol = saved.symbol;
    if (saved && SD_TIMEFRAMES[saved.timeframe]) st.timeframe = saved.timeframe;
  } catch { /* ignore unreadable preference */ }
  const persist = () => { try { storage?.setItem(STORE_KEY, JSON.stringify({ symbol: st.symbol, timeframe: st.timeframe })); } catch { /* private mode */ } };

  function recordError(scope, message) {
    const msg = `${scope}: ${String(message || 'Unavailable').slice(0, 160)}`;
    if (st.errors[0]?.msg === msg) { st.errors[0].at = now(); return; }
    st.errors.unshift({ at: now(), msg });
    st.errors.length = Math.min(st.errors.length, SD_MAX_ERRORS);
  }

  /* ---------- controls ---------- */
  const symbolSelect = q('symbol'), tfSelect = q('timeframe');
  if (symbolSelect) {
    symbolSelect.replaceChildren(...markets.map(i => { const o = doc.createElement('option'); o.value = i.s; o.textContent = i.s + (i.n ? ' · ' + i.n : ''); return o; }));
    symbolSelect.value = st.symbol;
  }
  if (tfSelect) {
    tfSelect.replaceChildren(...Object.keys(SD_TIMEFRAMES).map(tf => { const o = doc.createElement('option'); o.value = tf; o.textContent = tf; return o; }));
    tfSelect.value = st.timeframe;
  }
  const onSymbol = () => { if (!markets.some(i => i.s === symbolSelect.value)) return; st.symbol = symbolSelect.value; persist(); st.market = null; st.signal = null; paint(); if (st.running) void refreshAnalysis(); };
  const onTimeframe = () => { if (!SD_TIMEFRAMES[tfSelect.value]) return; st.timeframe = tfSelect.value; persist(); st.market = null; paint(); if (st.running) void refreshAnalysis(); };
  const onRefresh = () => { void refreshAnalysis(); void refreshHealth(); };
  const onHistoryRefresh = () => { void refreshHistory(false); };
  const onHistoryOlder = () => { void refreshHistory(true); };
  const onFilter = () => paintHistory();
  const profileBtn = q('profileBtn'), profileMenu = q('profileMenu');
  const closeMenu = () => { if (profileMenu && !profileMenu.hidden) { profileMenu.hidden = true; profileBtn?.setAttribute('aria-expanded', 'false'); } };
  const onProfile = event => { event.stopPropagation(); if (!profileMenu) return; profileMenu.hidden = !profileMenu.hidden; profileBtn.setAttribute('aria-expanded', String(!profileMenu.hidden)); if (!profileMenu.hidden) profileMenu.querySelector('button')?.focus(); };
  const onDocClick = event => { if (!profileMenu?.contains(event.target)) closeMenu(); };
  const onKey = event => { if (event.key === 'Escape' && profileMenu && !profileMenu.hidden) { closeMenu(); profileBtn?.focus(); } };
  const onJump = event => {
    const button = event.target.closest('[data-sd-jump]'); if (!button) return;
    const target = doc.getElementById(button.dataset.sdJump), fold = target?.closest('details'); if (fold) fold.open = true;
    if (target && root.contains(target)) target.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  };
  symbolSelect?.addEventListener('change', onSymbol);
  tfSelect?.addEventListener('change', onTimeframe);
  q('refresh')?.addEventListener('click', onRefresh);
  q('historyRefresh')?.addEventListener('click', onHistoryRefresh);
  q('historyOlder')?.addEventListener('click', onHistoryOlder);
  for (const key of ['filterSymbol', 'filterTimeframe', 'filterDate']) q(key)?.addEventListener('change', onFilter);
  profileBtn?.addEventListener('click', onProfile);
  profileMenu?.addEventListener('click', closeMenu);
  doc.addEventListener('click', onDocClick);
  doc.addEventListener('keydown', onKey);
  q('sections')?.addEventListener('click', onJump);

  /* ---------- data ---------- */
  async function refreshAnalysis() {
    if (st.disposed || st.busy || !st.symbol) return;
    st.busy = true; const generation = ++st.generation;
    const symbol = st.symbol, timeframe = st.timeframe;
    st.nextRefreshAt = now() + SD_REFRESH_MS;
    paintBusy();
    const [history, readings] = await Promise.allSettled([
      Promise.resolve().then(() => candles(symbol, SD_TIMEFRAMES[timeframe], SD_CANDLE_COUNT)),
      Promise.resolve().then(() => scan([symbol]))
    ]);
    if (st.disposed || generation !== st.generation) return;
    st.busy = false;
    const at = now();
    st.market = history.status === 'fulfilled'
      ? marketAnalysis({ symbol, timeframe, history: history.value, analyze, nowMs: at })
      : { status: 'UNAVAILABLE', reason: 'FEED_ERROR', detail: 'Candle history could not be read. No values inferred.', symbol, timeframe };
    const reading = readings.status === 'fulfilled' && Array.isArray(readings.value) ? readings.value.find(r => r?.symbol === symbol) : null;
    st.signal = signalAnalysis(reading || { symbol, error: 'FEED_ERROR', detail: readings.status === 'rejected' ? 'The analysis service did not respond. Retry shortly.' : 'No analysis was returned for this market.' }, at);
    if (st.market.status === 'UNAVAILABLE') recordError('Market data', st.market.detail);
    if (st.signal.status === 'DATA UNAVAILABLE') recordError('Signal analysis', st.signal.detail);
    const marketOk = st.market.status !== 'UNAVAILABLE';
    st.health.market = marketOk
      ? { state: 'OK', detail: (st.market.stale ? 'Last candle is stale (market closed or feed paused) · ' : 'Fresh closed candles · ') + st.market.source, at }
      : { state: 'DOWN', detail: st.market.detail, at };
    if (marketOk || st.signal.status !== 'DATA UNAVAILABLE') st.lastRefresh = at;
    paint();
  }

  async function readJson(path) {
    const response = await request(path, { timeoutMs: 12000 });
    let body = null; try { body = await response.json(); } catch { body = null; }
    return { ok: response.ok, status: response.status, body };
  }

  async function refreshHealth() {
    if (st.disposed) return;
    const at = now();
    try {
      const r = await readJson('/api/health');
      const release = r.body?.release && typeof r.body.release === 'object' ? (r.body.release.sha || r.body.release.version || r.body.release.build_id || '') : '';
      st.health.api = r.ok && r.body?.ok !== false
        ? { state: 'OK', detail: 'API reachable' + (release ? ' · release ' + String(release).slice(0, 12) : '') + (r.body?.runtime ? ' · ' + String(r.body.runtime).slice(0, 20) : ''), at }
        : { state: 'DOWN', detail: 'API answered HTTP ' + r.status, at };
      if (st.health.api.state === 'DOWN') recordError('API', st.health.api.detail);
    } catch { st.health.api = { state: 'DOWN', detail: 'API did not respond', at }; recordError('API', 'did not respond'); }
    try {
      const r = await readJson('/api/sniper/signals/status');
      if (r.ok) st.health.database = { state: 'OK', detail: 'Durable signal store reachable', at };
      else if (st.hosted || r.status === 404 || r.status === 405) st.health.database = { state: 'N/A', detail: 'The signal database runs only in the PC app', at };
      else { st.health.database = { state: 'DOWN', detail: 'Signal store unavailable (HTTP ' + r.status + ')', at }; recordError('Database', st.health.database.detail); }
    } catch { st.health.database = st.hosted ? { state: 'N/A', detail: 'The signal database runs only in the PC app', at } : { state: 'DOWN', detail: 'Signal store did not respond', at }; }
    paint();
  }

  async function refreshHistory(older) {
    if (st.disposed || st.historyState === 'LOADING') return;
    if (older && !st.nextBefore) return;
    st.historyState = 'LOADING'; st.nextHistoryAt = now() + SD_HISTORY_REFRESH_MS; paintHistory();
    try {
      const r = await readJson('/api/sniper/signals/history?limit=100' + (older ? '&before=' + encodeURIComponent(String(st.nextBefore)) : ''));
      if (!r.ok || !Array.isArray(r.body?.signals)) {
        st.historyState = 'UNAVAILABLE';
        st.historyDetail = st.hosted || r.status === 404 ? 'Signal history is recorded by the continuous signal service in the PC app (127.0.0.1:8788). It is not available on this web surface.'
          : 'Signal history is unavailable right now (HTTP ' + r.status + '). Existing records are not affected.';
        if (!st.hosted && r.status !== 404) recordError('History', 'HTTP ' + r.status);
      } else {
        st.historyRows = older ? [...st.historyRows, ...r.body.signals] : r.body.signals;
        st.nextBefore = Number.isSafeInteger(r.body.nextBefore) ? r.body.nextBefore : null;
        st.historyState = 'READY'; st.historyDetail = '';
      }
    } catch {
      st.historyState = 'UNAVAILABLE'; st.historyDetail = 'Signal history did not respond. Existing records are not affected.';
      recordError('History', 'did not respond');
    }
    paintHistory(); paintHealth();
  }

  /* ---------- painting ---------- */
  function paintBusy() {
    root.setAttribute('aria-busy', String(st.busy));
    const b = q('refresh'); if (b) { b.disabled = st.busy; b.textContent = st.busy ? 'Refreshing…' : 'Refresh analysis'; }
    text('refreshState', st.busy ? 'Reading verified candles and the latest analysis…' : refreshLine());
  }
  function refreshLine() {
    if (!st.running) return 'Paused — open Sniper Entry to resume.';
    if (doc.hidden) return 'Paused while this tab is hidden.';
    const left = Math.max(0, Math.ceil((st.nextRefreshAt - now()) / 1000));
    return (st.lastRefresh ? 'Last refreshed ' + formatUtc(st.lastRefresh) + ' · ' : '') + 'next analysis refresh in ' + left + 's';
  }
  const fmtNum = (v, d = 2) => (typeof v === 'number' && Number.isFinite(v) ? v.toFixed(d) : 'Unavailable');

  function paintMarket() {
    const m = st.market, card = q('marketCard');
    text('marketSymbol', st.symbol || '—'); text('marketTimeframe', st.timeframe);
    if (!m) { if (card) card.dataset.state = 'LOADING'; text('marketState', st.running ? 'LOADING' : 'READY'); tone('marketState', 'muted'); text('marketDetail', 'Loading verified closed candles…'); clearChart(); return; }
    if (card) card.dataset.state = m.status;
    const unavailable = m.status === 'UNAVAILABLE';
    text('marketState', unavailable ? 'DATA UNAVAILABLE' : m.stale ? 'STALE DATA' : 'FRESH DATA'); tone('marketState', unavailable ? 'bad' : m.stale ? 'warn' : 'good');
    if (unavailable) {
      text('marketDetail', m.detail || 'Market data is unavailable.');
      for (const key of ['price', 'priceMeta', 'trend', 'direction', 'ema20', 'ema50', 'ema200', 'rsi', 'rsiZone', 'macdLine', 'macdSignal', 'macdHist', 'atr', 'atrPct', 'volatility', 'volatilityDetail', 'support', 'resistance', 'analysedAt', 'marketSource']) text(key, key === 'price' ? 'DATA UNAVAILABLE' : '—');
      tone('direction', 'muted'); tone('trend', 'muted'); clearChart(); return;
    }
    const d = priceDigits(m.price);
    text('marketDetail', m.stale ? 'The newest closed candle is old — the market may be closed or the feed paused. Values below describe that last closed candle; they are not live.' : `${m.candleCount} validated closed candles · indicators from the app's existing analyzer.`);
    text('price', formatPrice(m.price, d));
    text('priceMeta', (m.stale ? 'Last close (stale) · ' : 'Last closed-candle reference · ') + formatUtc(m.priceTime));
    text('trend', m.trend); tone('trend', m.trend === 'UPTREND' ? 'good' : m.trend === 'DOWNTREND' ? 'bad' : 'muted');
    text('direction', m.direction + ' · ' + m.timeframe + (m.biasScore !== null ? ' score ' + (m.biasScore > 0 ? '+' : '') + m.biasScore : '')); tone('direction', m.direction === 'BULLISH' ? 'good' : m.direction === 'BEARISH' ? 'bad' : 'muted');
    text('ema20', formatPrice(m.ema20, d)); text('ema50', formatPrice(m.ema50, d));
    text('ema200', m.ema200 === null ? 'Unavailable — fewer than 200 closed candles' : formatPrice(m.ema200, d));
    text('rsi', fmtNum(m.rsi, 1)); text('rsiZone', rsiZone(m.rsi));
    text('macdLine', fmtNum(m.macd.line, d)); text('macdSignal', fmtNum(m.macd.signal, d)); text('macdHist', fmtNum(m.macd.histogram, d));
    tone('macdHist', m.macd.histogram > 0 ? 'good' : m.macd.histogram < 0 ? 'bad' : 'muted');
    text('atr', formatPrice(m.atr, d)); text('atrPct', m.atrPct === null ? '—' : m.atrPct.toFixed(3) + '% of price');
    text('volatility', m.volatility.label); text('volatilityDetail', m.volatility.detail);
    tone('volatility', m.volatility.label === 'ELEVATED' ? 'warn' : m.volatility.label === 'SUBDUED' ? 'muted' : 'good');
    text('support', m.support.length ? m.support.map(v => formatPrice(v, d)).join(' · ') : 'None detected in the last 50 candles');
    text('resistance', m.resistance.length ? m.resistance.map(v => formatPrice(v, d)).join(' · ') : 'None detected in the last 50 candles');
    text('analysedAt', formatUtc(m.analysedAt)); text('marketSource', m.source);
    paintChart(m, d);
  }

  function clearChart() { q('chart')?.replaceChildren(); text('chartCaption', 'Chart appears when verified closed candles are available.'); }
  function paintChart(m, digits) {
    const svg = q('chart'); if (!svg) return;
    svg.replaceChildren();
    const pts = m.series || [];
    if (pts.length < 2) { clearChart(); return; }
    const W = 640, H = 220, padL = 8, padR = 64, padT = 10, padB = 18;
    const values = pts.flatMap(p => [p.c, p.ema20].filter(Number.isFinite));
    const extra = [...m.support, ...m.resistance].filter(v => v >= Math.min(...values) * 0.995 && v <= Math.max(...values) * 1.005);
    let lo = Math.min(...values, ...extra), hi = Math.max(...values, ...extra);
    if (hi === lo) { hi += hi * 0.001; lo -= lo * 0.001; }
    const x = i => padL + (i / (pts.length - 1)) * (W - padL - padR);
    const y = v => padT + (1 - (v - lo) / (hi - lo)) * (H - padT - padB);
    const el = (name, attrs) => { const n = doc.createElementNS(SVG_NS, name); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v)); return n; };
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    for (let g = 0; g <= 3; g++) {
      const v = lo + ((hi - lo) * g) / 3, yy = y(v);
      svg.append(el('line', { x1: padL, x2: W - padR, y1: yy, y2: yy, class: 'sd-gridline' }));
      const label = el('text', { x: W - padR + 6, y: yy + 4, class: 'sd-axis' }); label.textContent = v.toFixed(digits); svg.append(label);
    }
    for (const [list, cls] of [[m.support, 'sd-sup'], [m.resistance, 'sd-res']])
      for (const v of list) if (v >= lo && v <= hi) svg.append(el('line', { x1: padL, x2: W - padR, y1: y(v), y2: y(v), class: cls }));
    const path = list => list.map((p, i) => (i ? 'L' : 'M') + x(p.i).toFixed(1) + ' ' + y(p.v).toFixed(1)).join(' ');
    const closes = pts.map((p, i) => ({ i, v: p.c }));
    const area = path(closes) + ` L${x(pts.length - 1).toFixed(1)} ${H - padB} L${x(0).toFixed(1)} ${H - padB} Z`;
    svg.append(el('path', { d: area, class: 'sd-area' }));
    svg.append(el('path', { d: path(closes), class: 'sd-line' }));
    const ema = pts.map((p, i) => ({ i, v: p.ema20 })).filter(p => Number.isFinite(p.v));
    if (ema.length > 1) svg.append(el('path', { d: path(ema), class: 'sd-ema' }));
    const last = closes[closes.length - 1];
    svg.append(el('circle', { cx: x(last.i), cy: y(last.v), r: 3.5, class: 'sd-dot' }));
    const first = el('text', { x: padL, y: H - 4, class: 'sd-axis' }); first.textContent = formatUtc(pts[0].t).slice(11, 16);
    const end = el('text', { x: W - padR, y: H - 4, class: 'sd-axis', 'text-anchor': 'end' }); end.textContent = formatUtc(pts[pts.length - 1].t).slice(11, 16) + ' UTC';
    svg.append(first, end);
    svg.setAttribute('aria-label', `${m.symbol} ${m.timeframe} closed-candle chart, last ${pts.length} closes with EMA 20, support and resistance lines.`);
    text('chartCaption', `Last ${pts.length} closed ${m.timeframe} candles · close (gold) · EMA 20 (blue) · support (green) / resistance (red) dashed. Display only.`);
  }

  function paintSignal() {
    const s = st.signal, card = q('signalCard');
    paintScannerScore();
    if (!s) { if (card) card.dataset.state = 'LOADING'; text('signalStatus', st.running ? 'LOADING' : 'READY'); tone('signalStatus', 'muted'); text('signalStatusDetail', 'Waiting for the latest analysis…'); q('rationale')?.replaceChildren(); return; }
    if (card) card.dataset.state = s.status;
    text('signalStatus', s.status); tone('signalStatus', s.status === 'ANALYSIS COMPLETE' ? 'good' : s.status === 'WATCH' ? 'warn' : s.status === 'WAIT' ? 'muted' : 'bad');
    text('signalStatusDetail', s.statusDetail || s.detail || '');
    text('signalSymbol', s.symbol || st.symbol);
    text('signalDirection', s.direction === 'NONE' ? 'No direction' : s.direction + ' (' + s.side + ' bias)'); tone('signalDirection', s.direction === 'BULLISH' ? 'good' : s.direction === 'BEARISH' ? 'bad' : 'muted');
    text('signalTime', formatUtc(s.analysedAt)); text('signalAge', s.ageMs === null || s.ageMs === undefined ? 'Unknown' : formatAge(s.ageMs));
    text('signalSource', (s.source || 'Unavailable') + ' · ' + (s.timeframe || ''));
    text('confidence', s.confidence === null || s.confidence === undefined ? 'Unavailable' : s.confidence + ' / 100');
    const bar = q('confidenceBar'); if (bar) bar.style.width = (s.confidence ?? 0) + '%';
    const lv = s.levels;
    const d = priceDigits(lv?.entry ?? st.market?.price ?? 1);
    if (lv?.ok) {
      text('refEntry', formatPrice(lv.entry, d)); text('refSl', formatPrice(lv.sl, d)); text('refTp1', formatPrice(lv.tp1, d)); text('refTp2', lv.tp2 === null ? '—' : formatPrice(lv.tp2, d));
      text('refRr', lv.rr1 === null ? '—' : lv.rr1.toFixed(2) + ' : 1'); text('levelsDetail', SD_LEVEL_NOTICE);
    } else {
      for (const key of ['refEntry', 'refSl', 'refTp1', 'refTp2', 'refRr']) text(key, '—');
      text('levelsDetail', (lv?.detail || 'No reference levels.') + ' ' + SD_LEVEL_NOTICE);
    }
    const m = st.market && st.market.status !== 'UNAVAILABLE' ? st.market : null;
    text('signalSupport', m?.support.length ? m.support.map(v => formatPrice(v, d)).join(' · ') : '—');
    text('signalResistance', m?.resistance.length ? m.resistance.map(v => formatPrice(v, d)).join(' · ') : '—');
    text('signalIndicators', m ? `RSI ${fmtNum(m.rsi, 1)} · MACD hist ${fmtNum(m.macd.histogram, d)} · EMA20 ${formatPrice(m.ema20, d)} · ATR ${formatPrice(m.atr, d)} (${m.timeframe})` : 'Unavailable');
    const list = q('rationale');
    if (list) list.replaceChildren(...(s.rationale || [s.detail || 'No rationale available.']).map(line => { const li = doc.createElement('li'); li.textContent = line; return li; }));
  }

  /* The Market Scanner's shared setup score, for comparison only: this dashboard's status above comes from its own verification. */
  function paintScannerScore() {
    let published = null;
    try { published = scannerScore(st.symbol); } catch { published = null; }
    const view = scannerScoreText(published, st.symbol, now());
    text('signalScanner', view.text + ' (for comparison — Sniper verifies independently)'); tone('signalScanner', view.tone);
  }

  function paintAccount() {
    let snapshot = { presentation: null, bridgeState: 'disconnected' };
    try { snapshot = account() || snapshot; } catch { /* treat as not connected */ }
    const v = accountView(snapshot.presentation, { hosted: st.hosted, bridgeState: snapshot.bridgeState });
    text('acctIdent', v.identification); text('acctMode', v.mode); tone('acctMode', v.mode === 'REAL' ? 'bad' : v.mode === 'DEMO' ? 'good' : 'muted');
    text('acctConn', v.connection); tone('acctConn', v.verified ? 'good' : 'muted');
    text('acctVerified', v.verifiedAt); text('acctSource', v.source);
  }

  const lastOk = {};
  const healthTone = s => (s === 'OK' ? 'good' : s === 'DOWN' ? 'bad' : s === 'N/A' ? 'muted' : 'warn');
  /** Detail line plus when the check last succeeded. */
  function checked(key, detail, at, never = false) {
    const n = q(key); if (!n) return;
    const when = at ? 'Last success ' + formatUtc(at).slice(11) : never && detail && !/^Not checked/.test(detail) && !/runs only/.test(detail) ? 'No success in this session' : '';
    if (n.dataset.key === detail + when) return;
    n.dataset.key = detail + when; n.textContent = detail;
    if (when) { const t = doc.createElement('time'); t.textContent = when; n.append(t); }
  }
  function paintHealth() {
    for (const key of ['api', 'database', 'market']) { const p = st.health[key]; if (p.state === 'OK' && p.at) lastOk[key] = p.at; p.okAt = lastOk[key] ?? null; }
    const h = healthView({ ...st.health, lastRefresh: st.lastRefresh, errors: st.errors });
    text('systemStatus', h.overall); tone('systemStatus', h.overall === 'OPERATIONAL' ? 'good' : h.overall === 'CHECKING' ? 'warn' : 'bad');
    for (const [key, part] of [['App', st.health.app], ['Api', st.health.api], ['Db', st.health.database], ['Market', st.health.market]]) {
      text('health' + key, part.state === 'N/A' ? 'N/A' : part.state); tone('health' + key, healthTone(part.state)); checked('health' + key + 'Detail', part.detail || '', key === 'App' || part.state === 'N/A' ? null : part.okAt ?? null, part.state !== 'OK');
    }
    text('healthRefresh', h.lastRefresh ? formatUtc(h.lastRefresh) : 'No successful refresh yet');
    const scanHealth = terminal.health(); let status = 'disconnected';
    try { status = account()?.bridgeState || status; } catch { /* not connected */ }
    text('healthScan', scanHealth.state); tone('healthScan', scanHealth.state === 'PARTIAL' ? 'warn' : healthTone(scanHealth.state)); checked('healthScanDetail', scanHealth.detail, scanHealth.at);
    const up = /^connected$/i.test(String(status));
    text('healthBridge', st.hosted ? 'N/A' : up ? 'OK' : status === 'connecting' ? 'CONNECTING' : 'OFF'); tone('healthBridge', st.hosted ? 'muted' : up ? 'good' : 'muted');
    checked('healthBridgeDetail', st.hosted ? 'The bridge runs only in the PC app' : up ? 'Connected to MetaTrader 5 on this PC' : 'Not connected. Analysis works without it.', null);
    const list = q('errors');
    if (list) {
      if (!h.errors.length) { const li = doc.createElement('li'); li.className = 'sd-muted'; li.textContent = 'No errors recorded in this session.'; list.replaceChildren(li); }
      else list.replaceChildren(...h.errors.map(e => { const li = doc.createElement('li'); li.textContent = formatUtc(e.at).slice(11) + ' · ' + e.msg; return li; }));
    }
  }

  function paintHistory() {
    const fs = q('filterSymbol'), ft = q('filterTimeframe'), fd = q('filterDate');
    const filters = { symbol: fs?.value || '', timeframe: ft?.value || '', date: /^\d{4}-\d{2}-\d{2}$/.test(fd?.value || '') ? fd.value : '' };
    const view = historyView(st.historyRows, filters);
    const fill = (select, values, label) => {
      if (!select) return; const current = select.value;
      const all = doc.createElement('option'); all.value = ''; all.textContent = label;
      select.replaceChildren(all, ...values.map(v => { const o = doc.createElement('option'); o.value = v; o.textContent = v; return o; }));
      select.value = values.includes(current) ? current : '';
    };
    fill(fs, view.symbols, 'All instruments'); fill(ft, view.timeframes, 'All timeframes');
    const body = q('historyRows');
    if (body) {
      body.replaceChildren(...view.rows.slice(0, 200).map(r => {
        const tr = doc.createElement('tr'); const d = priceDigits(r.entry ?? 1);
        for (const [value, cls] of [[formatUtc(r.at), ''], [r.symbol, 'sd-strong'], [r.timeframe, ''], [r.side, r.side === 'BUY' ? 'sd-good' : 'sd-bad'],
          [formatPrice(r.entry, d), 'sd-mono'], [formatPrice(r.sl, d), 'sd-mono'], [formatPrice(r.tp1, d), 'sd-mono'], [r.outcome[0], 'sd-outcome-' + r.outcome[1]]]) {
          const td = doc.createElement('td'); td.textContent = value; if (cls) td.className = cls; tr.append(td);
        }
        return tr;
      }));
    }
    const empty = q('historyEmpty');
    let message = '';
    if (st.historyState === 'LOADING') message = 'Loading signal history…';
    else if (st.historyState === 'UNAVAILABLE') message = st.historyDetail;
    else if (st.historyState === 'IDLE') message = 'History loads when Sniper Entry is open.';
    else if (!view.total) message = 'No signals recorded yet. The continuous signal service adds rows as candles close.';
    else if (!view.rows.length) message = 'No records match these filters.';
    if (empty) { empty.textContent = message; empty.hidden = !message; }
    const o = outcomeSummary(view.rows);
    text('historySummary', st.historyState === 'READY' && o.total ? `${o.target} reached the target · ${o.stop} reached the stop · ${o.active} still active · ${o.other} without a clear result` + (o.targetPct !== null ? ` · target first in ${o.targetPct}% of ${o.resolved} resolved` + (o.small ? ' (small sample)' : '') : '') + '. Price observations, not fills.' : 'Recorded by the PC app’s signal service. Price observations, not fills.');
    text('historyCount', st.historyState === 'READY' ? `${view.rows.length} of ${view.total} loaded record(s)` + (view.rejected ? ` · ${view.rejected} invalid record(s) not shown` : '') : '');
    const older = q('historyOlder'); if (older) older.disabled = !st.nextBefore || st.historyState === 'LOADING';
  }

  function paintClock() {
    const t = now();
    const c = q('clock'); if (c) { c.textContent = formatUtc(t); c.setAttribute('datetime', new Date(t).toISOString()); }
    if (st.signal?.analysedAt) text('signalAge', formatAge(Math.max(0, t - st.signal.analysedAt)));
    if (!st.busy) text('refreshState', refreshLine());
  }
  function paint() { paintBusy(); paintMarket(); paintSignal(); paintAccount(); paintHealth(); paintHistory(); paintClock(); }

  /* ---------- lifecycle ---------- */
  /* The controller is the single owner of the Sniper Entry tab shell (src/sniperdesk/shell.ts is a tab engine
   * only). It mounts the shell once, on first start, and shows, hides and disposes it with its own lifecycle. */
  let shell = null, liveCentre = null;
  function ensureShell() {
    if (shell || !mountShell || !root.hasAttribute('data-se-root')) return shell;
    try {
      shell = mountShell(root, { ...shellDeps, onTab: tab => { shellDeps.onTab?.(tab); if (st.running && ['overview', 'orders'].includes(tab)) terminal.paint(); liveCentre?.paint(); } });
      // The compact live terminal reads the same scanner; it owns no timer and adds no order path.
      liveCentre = mountSniperLiveCentre(root.querySelector('[data-lc-root]'), {
        scanner: () => shellDeps.scanner?.() ?? null,
        now,
        storage: shellDeps.storage ?? null,
        onTab: tab => shell?.activate?.(tab),
        stopAll: shellDeps.stopAll,
        notify: shellDeps.notify,
        enableDesktopAlerts: shellDeps.enableDesktopAlerts,
        desktopPermission: shellDeps.desktopPermission
      });
    }
    catch (e) { console.error('Sniper Entry workspace tabs failed to start; every section stays visible [EXCEPTION_SUPPRESSED]'); shell = null; }
    return shell;
  }
  const terminal = mountTerminalView({ root, scanner: () => shellDeps.scanner?.() ?? null, now, openTab: tab => shell?.activate?.(tab), openWorkstation });
  const tabNow = () => shell?.tab?.() ?? 'overview';
  let timer = null;
  function tick() {
    if (st.disposed || !st.running) return;
    st.ticks++;
    paintClock();
    if (st.ticks % 5 === 0) paintAccount();
    if (doc.hidden) return; // no polling while the tab is hidden
    if (tabNow() === 'overview' || tabNow() === 'orders') terminal.paint();
    if (tabNow() === 'overview') liveCentre?.paint();
    if (st.ticks % 5 === 0 && tabNow() === 'system') paintHealth();
    if (st.ticks % 5 === 1 && tabNow() !== 'desk') { try { shellDeps.scanner?.()?.scanIfDue?.(); } catch { /* the scanner reports its own errors */ } }
    const t = now();
    if (!st.busy && t >= st.nextRefreshAt) { void refreshAnalysis(); void refreshHealth(); }
    if (st.historyState !== 'LOADING' && t >= st.nextHistoryAt) void refreshHistory(false);
  }
  const onVisibility = () => { if (!doc.hidden && st.running) tick(); else paintClock(); };
  /* Continuous (durable) signal service controls — PC app only. Mounted once into the
   * System health card; the panel reads backend truth over REST/SSE and never
   * depends on a bridge session. Hosted surfaces skip it (the service is PC-local). */
  let signalPanel = null;
  function ensureSignalPanel() {
    if (signalPanel || st.hosted || st.disposed) return;
    const host = root.querySelector('#sniperSignalPanelRoot');
    if (!host) return;
    try { signalPanel = mountSniperSignalPanel({ root: host, request, now }); } catch { signalPanel = null; }
  }
  async function start() {
    if (st.disposed || st.running) return;
    st.running = true;
    ensureShell()?.show();
    try { st.hosted = Boolean(await isHosted()); } catch { st.hosted = false; }
    if (!st.running || st.disposed) return;
    ensureSignalPanel();
    st.nextRefreshAt = 0; st.nextHistoryAt = 0;
    paint();
    timer = timers.setInterval(tick, 1000);
    doc.addEventListener('visibilitychange', onVisibility);
    tick();
  }
  function stop() {
    if (!st.running) return;
    st.running = false; st.generation++; st.busy = false;
    shell?.hide();
    if (timer !== null) { timers.clearInterval(timer); timer = null; }
    doc.removeEventListener('visibilitychange', onVisibility);
    closeMenu(); paintBusy();
  }
  function dispose() {
    stop(); st.disposed = true;
    shell?.dispose(); shell = null; liveCentre?.dispose(); liveCentre = null; signalPanel?.dispose(); signalPanel = null; terminal.dispose();
    symbolSelect?.removeEventListener('change', onSymbol);
    tfSelect?.removeEventListener('change', onTimeframe);
    q('refresh')?.removeEventListener('click', onRefresh);
    q('historyRefresh')?.removeEventListener('click', onHistoryRefresh);
    q('historyOlder')?.removeEventListener('click', onHistoryOlder);
    for (const key of ['filterSymbol', 'filterTimeframe', 'filterDate']) q(key)?.removeEventListener('change', onFilter);
    profileBtn?.removeEventListener('click', onProfile);
    profileMenu?.removeEventListener('click', closeMenu);
    doc.removeEventListener('click', onDocClick);
    doc.removeEventListener('keydown', onKey);
    q('sections')?.removeEventListener('click', onJump);
  }
  paint();
  return {
    start, stop, dispose,
    /** Shows one market on the Orders & risk tab (the "Estimate volume" button of a signal card). */
    size: display => { terminal.size(display); shell?.activate?.('orders', true); },
    refresh: async () => { await Promise.all([refreshAnalysis(), refreshHealth(), refreshHistory(false)]); },
    snapshot: () => ({ running: st.running, symbol: st.symbol, timeframe: st.timeframe, market: st.market, signal: st.signal, errors: [...st.errors], historyState: st.historyState })
  };
}
