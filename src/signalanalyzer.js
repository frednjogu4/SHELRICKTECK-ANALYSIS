/**
 * Signal Analyzer (canonical Signal Analyzer screen) — READ-ONLY.
 *
 * Reads verified closed candles, runs the app's existing analyzer, reads the
 * existing validated multi-timeframe scan, the durable signal history and the
 * health endpoints. It has no broker command, order, close, modify, TP/SL or
 * automation path and no link to the order ticket. Every request it makes is a
 * GET (plus the existing candle-history read). All dynamic text is written with
 * textContent; the chart is built with SVG DOM calls only.
 */
import { scannerScoreText } from './scannerscore.js';
import {
  SA_TIMEFRAMES, SA_DEFAULT_TIMEFRAME, SA_CANDLE_COUNT, SA_REFRESH_MS, SA_DEADLINES, usableAnalysis, analyticalDecision, signalValidity, atrRiskPlan, SA_ATR_MULTIPLIERS, SA_ATR_DEFAULT_MULTIPLIER, SA_ATR_TARGET_R, SA_ATR_NOTICE, SA_HISTORY_REFRESH_MS, SA_HISTORY_PAGE, SA_DEVICE_HISTORY_MAX, SA_LEVEL_NOTICE,
  buildAnalysis, buildSignal, evidenceRecord, summaryCards, indicatorRows, confirmationCount, assessment, deviceRecord, historyRows,
  healthSummary, healthTone, healthLabel, formatEat, formatAgeShort, formatPrice, validSymbol
} from './signalanalyzermodel.js';
import {
  SA_MTF_KEYS, SA_MTF_CANDLE_COUNT, loadMultiTimeframeAnalysis, emptyMultiTimeframe,
  mtfDetailRows, formatMtfCountdown
} from './signalanalyzermtfmodel.js';
import { actionabilityLabel } from './signalgates.js';
import { maStrategyText, staleMaStrategy } from '../server/lib/mastrategy.js';
import { evaluateSetup } from '../server/lib/setupengine.js';
import { mountSignalReviewPanel } from './signalreviewpanel.js';
import { withDeadline, retryDelayMs, isDeadlineError } from './asyncguard.js';

const STORE_KEY = 'shelricktech-signal-analyzer-v1';
const HISTORY_KEY = 'shelricktech-signal-analyzer-history-v1';
const ATR_KEY = 'shelricktech-signal-analyzer-atr-v1';
const SVG_NS = 'http://www.w3.org/2000/svg';
const COLORS = { atr: '#F39A3D', stop: '#F0616D', target: '#2ECC8F', up: '#2ECC8F', down: '#F0616D', ema9: '#F6C85F', ema20: '#4F8FF7', ema50: '#F39A3D', ema200: '#A06BF2', sma50: '#5EEAD4', sma200: '#F472B6', bb: '#8AA0B8', gold: '#E0B45C', grid: 'rgba(255,255,255,.06)', text: '#7A8496' };

export function mountSignalAnalyzer({
  root, instruments = [], scan, candles, mtfCandles = null, analyze, request, isHosted = async () => false, user = () => '', scannerScore = () => null, quoteState = () => null,
  defaultSymbol = 'EUR/USD', now = Date.now, storage = globalThis.localStorage, tradeContext = null, onSelection = null,
  timers = { setInterval: globalThis.setInterval.bind(globalThis), clearInterval: globalThis.clearInterval.bind(globalThis) },
  deadlines = {}
} = {}) {
  const inert = { start() {}, stop() {}, refresh: async () => {}, dispose() {}, select() { return false; }, snapshot: () => null };
  if (!root) return inert;
  const doc = root.ownerDocument;
  const win = doc.defaultView;
  const q = key => root.querySelector(`[data-sa="${key}"]`);
  const text = (key, value) => { const n = q(key); if (n) n.textContent = String(value); };
  const tone = (key, value) => { const n = q(key); if (n) n.dataset.tone = value; };
  const el = (tag, cls, content) => { const n = doc.createElement(tag); if (cls) n.className = cls; if (content !== undefined) n.textContent = String(content); return n; };

  const markets = instruments.filter(i => validSymbol(i?.s));
  /* Every read is bounded: candles, the validated scan, each of the seven timeframe series and the
   * health/history GETs end by their deadline as an explicit failure (see SA_DEADLINES). */
  const limits = { ...SA_DEADLINES, ...(deadlines && typeof deadlines === 'object' ? deadlines : {}) };
  const deadlineTimers = {
    setTimeout: timers.setTimeout || globalThis.setTimeout.bind(globalThis),
    clearTimeout: timers.clearTimeout || globalThis.clearTimeout.bind(globalThis)
  };
  const bounded = (task, ms, label) => withDeadline(task, ms, label, deadlineTimers);
  const reasonText = error => String(error?.message || error || 'request failed').replace(/[\u0000-\u001f]/g, ' ').slice(0, 160);
  const st = {
    symbol: markets.some(i => i.s === defaultSymbol) ? defaultSymbol : markets[0]?.s || '',
    timeframe: SA_DEFAULT_TIMEFRAME, running: false, disposed: false, busy: false, busyKey: '', generation: 0, failures: 0, keptPrevious: false,
    hosted: false, lastRefresh: null, nextRefreshAt: 0, nextHistoryAt: 0, refreshError: '', healthBusy: false, ioGeneration: 0,
    analysis: null, signal: null, rows: [],
    mtf: null, mtfBusy: false, mtfGeneration: 0, mtfNextRefreshAt: 0, mtfSelected: '1h', mtfGridKey: '',
    serviceRows: [], deviceRows: [], historyState: 'IDLE', historyDetail: '', showAll: false,
    health: { engine: { state: 'CHECKING', detail: 'Not run yet' }, market: { state: 'CHECKING', detail: 'Not checked yet' }, database: { state: 'CHECKING', detail: 'Not checked yet' }, app: { state: 'CHECKING', detail: 'Not checked yet' } }
  };
  try {
    const saved = JSON.parse(storage?.getItem(STORE_KEY) || 'null');
    if (saved && markets.some(i => i.s === saved.symbol)) st.symbol = saved.symbol;
    if (saved && SA_TIMEFRAMES[saved.timeframe]) st.timeframe = saved.timeframe;
  } catch { /* unreadable preference */ }
  try {
    const rows = JSON.parse(storage?.getItem(HISTORY_KEY) || '[]');
    if (Array.isArray(rows)) st.deviceRows = rows.slice(0, SA_DEVICE_HISTORY_MAX);
  } catch { /* unreadable history */ }
  const persist = () => { try { storage?.setItem(STORE_KEY, JSON.stringify({ symbol: st.symbol, timeframe: st.timeframe })); } catch { /* private mode */ } };
  let atrMult = SA_ATR_DEFAULT_MULTIPLIER;
  try { const saved = Number(JSON.parse(storage?.getItem(ATR_KEY) || 'null')?.multiplier); if (SA_ATR_MULTIPLIERS.includes(saved)) atrMult = saved; } catch { /* unreadable preference */ }
  const persistAtr = () => { try { storage?.setItem(ATR_KEY, JSON.stringify({ multiplier: atrMult })); } catch { /* private mode */ } };
  const persistHistory = () => { try { storage?.setItem(HISTORY_KEY, JSON.stringify(st.deviceRows.slice(0, SA_DEVICE_HISTORY_MAX))); } catch { /* private mode */ } };

  /* Signal gates & manual review (informational ticket, checklist, breaker, trade log). Read-only:
   * tradeContext is a caller-supplied read of open positions and closed deals, never an order path. */
  /* The review panel is an enhancement of this page, never a single point of failure: if it cannot
     mount (for example storage access is denied), the analyzer still runs with an inert panel. */
  let review;
  try { review = mountSignalReviewPanel({ root, storage, now, tradeContext }); }
  catch { review = { update() {}, dispose() {} }; }

  /* ---------- controls ---------- */
  const symbolSelect = q('symbol'), tfGroup = q('timeframes');
  if (symbolSelect) {
    symbolSelect.replaceChildren(...markets.map(i => { const o = doc.createElement('option'); o.value = i.s; o.textContent = i.s + (i.n ? ' · ' + i.n : ''); return o; }));
    symbolSelect.value = st.symbol;
  }
  if (tfGroup) {
    tfGroup.replaceChildren(...Object.keys(SA_TIMEFRAMES).map(tf => {
      const b = el('button', '', tf); b.type = 'button'; b.dataset.tf = tf; b.setAttribute('aria-pressed', String(tf === st.timeframe)); return b;
    }));
  }
  /* Tells the page which market and timeframe are shown (for the TradingView second opinion). */
  const announce = () => { try { onSelection?.(st.symbol, st.timeframe); } catch { /* a listener never breaks the analyzer */ } };
  const changed = (refreshMtf = false) => {
    persist(); announce(); st.generation++; st.busy = false; st.busyKey = ''; st.failures = 0; st.keptPrevious = false; st.analysis = null; st.signal = null; st.rows = []; st.refreshError = '';
    if (refreshMtf) { st.mtfGeneration++; st.mtfBusy = false; st.mtf = null; st.mtfNextRefreshAt = 0; }
    paint();
    if (st.running) { void refreshAnalysis(); if (refreshMtf) void refreshMultiTimeframe(); }
  };
  const onSymbol = () => { if (!markets.some(i => i.s === symbolSelect.value) || symbolSelect.value === st.symbol) return; st.symbol = symbolSelect.value; changed(true); };
  const onTimeframe = event => {
    const b = event.target.closest('button[data-tf]'); if (!b || !SA_TIMEFRAMES[b.dataset.tf] || b.dataset.tf === st.timeframe) return;
    st.timeframe = b.dataset.tf;
    const mtfKey = Object.keys(SA_MTF_KEYS).find(key => SA_MTF_KEYS[key] === st.timeframe);
    if (mtfKey) st.mtfSelected = mtfKey;
    for (const x of tfGroup.querySelectorAll('button[data-tf]')) x.setAttribute('aria-pressed', String(x.dataset.tf === st.timeframe));
    changed();
  };
  const onAnalyze = () => { void refreshAnalysis(); void refreshMultiTimeframe(); void refreshHealth(); void refreshHistory(); };
  const onMtfEvaluate = () => { void refreshMultiTimeframe(); };
  const onMtfGrid = event => {
    const b = event.target.closest('button[data-mtf-tf]');
    if (!b || !SA_MTF_KEYS[b.dataset.mtfTf]) return;
    st.mtfSelected = b.dataset.mtfTf; paintMtf();
  };
  const onFilter = () => paintHistory();
  const onAll = () => { st.showAll = !st.showAll; paintHistory(); };
  const profileBtn = q('profileBtn'), profileMenu = q('profileMenu');
  const closeMenu = () => { if (profileMenu && !profileMenu.hidden) { profileMenu.hidden = true; profileBtn?.setAttribute('aria-expanded', 'false'); } };
  const onProfile = event => { event.stopPropagation(); if (!profileMenu) return; profileMenu.hidden = !profileMenu.hidden; profileBtn.setAttribute('aria-expanded', String(!profileMenu.hidden)); if (!profileMenu.hidden) profileMenu.querySelector('button')?.focus(); };
  const onDocClick = event => { if (!profileMenu?.contains(event.target)) closeMenu(); };
  const onKey = event => { if (event.key === 'Escape' && profileMenu && !profileMenu.hidden) { closeMenu(); profileBtn?.focus(); } };
  let resizeTimer = null;
  const onResize = () => { if (resizeTimer) win?.clearTimeout(resizeTimer); resizeTimer = win?.setTimeout(() => { resizeTimer = null; if (st.running) paintChart(); }, 120); };
  symbolSelect?.addEventListener('change', onSymbol);
  tfGroup?.addEventListener('click', onTimeframe);
  q('analyze')?.addEventListener('click', onAnalyze);
  q('mtfEvaluate')?.addEventListener('click', onMtfEvaluate);
  q('mtfGrid')?.addEventListener('click', onMtfGrid);
  for (const key of ['filterSymbol', 'filterTimeframe', 'filterDirection']) q(key)?.addEventListener('change', onFilter);
  q('historyAll')?.addEventListener('click', onAll);
  /* ATR risk plan: the stop multiple is chosen here; balance, risk % and contract size are the review panel's inputs. */
  const atrSelect = q('atrMult');
  if (atrSelect) atrSelect.value = String(atrMult);
  const onAtrMult = () => { const v = Number(atrSelect.value); if (!SA_ATR_MULTIPLIERS.includes(v)) return; atrMult = v; persistAtr(); paintChart(); paintAtrPlan(); };
  const onPlanInput = () => paintAtrPlan();
  const planInputs = ['rvBalance', 'rvRisk', 'rvContract'];
  atrSelect?.addEventListener('change', onAtrMult);
  for (const key of planInputs) q(key)?.addEventListener('input', onPlanInput);
  profileBtn?.addEventListener('click', onProfile);
  profileMenu?.addEventListener('click', closeMenu);
  doc.addEventListener('click', onDocClick);
  doc.addEventListener('keydown', onKey);
  win?.addEventListener('resize', onResize);

  /* ---------- data ---------- */
  /* One bounded refresh of the selected market and timeframe. Guarantees, whatever the providers do:
   * - candles and the validated scan each end by their deadline (no indefinite Promise.allSettled wait);
   * - busy / aria-busy and the Analyze Market button are always reset in `finally`;
   * - a response for an older selection (generation) never overwrites a newer one;
   * - one request per symbol+timeframe at a time (a duplicate call returns immediately);
   * - after a failure the next automatic attempt backs off exponentially (5 s, 10 s, 20 s, 40 s, then the
   *   normal 60 s cadence) and the failure is shown explicitly; nothing is inferred. */
  async function refreshAnalysis() {
    if (st.disposed || !st.symbol) return;
    const symbol = st.symbol, timeframe = st.timeframe, key = symbol + '|' + timeframe;
    if (st.busy && st.busyKey === key) return;
    st.busy = true; st.busyKey = key; const generation = ++st.generation;
    const current = () => !st.disposed && generation === st.generation;
    st.nextRefreshAt = now() + SA_REFRESH_MS;
    paintBusy();
    const failed = (detail) => {
      st.failures += 1;
      const wait = retryDelayMs(st.failures, limits.retryBase, SA_REFRESH_MS);
      st.nextRefreshAt = now() + wait;
      return detail + (wait < SA_REFRESH_MS ? ` Automatic retry ${st.failures} in ${Math.round(wait / 1000)} s.` : '');
    };
    const keepPrevious = () => usableAnalysis(st.analysis) && st.analysis.symbol === symbol && st.analysis.timeframe === timeframe;
    try {
      const [history, readings] = await Promise.allSettled([
        bounded(() => candles(symbol, SA_TIMEFRAMES[timeframe], SA_CANDLE_COUNT), limits.candles, `Candle history for ${symbol} ${timeframe}`),
        bounded(() => scan([symbol]), limits.scan, `The validated scan for ${symbol}`)
      ]);
      if (!current()) return;
      const at = now();
      const analysis = history.status === 'fulfilled'
        ? buildAnalysis({ symbol, timeframe, history: history.value, analyze, nowMs: at })
        : { status: 'UNAVAILABLE', reason: isDeadlineError(history.reason) ? 'DATA_TIMEOUT' : 'FEED_ERROR', engine: 'NOT_RUN', symbol, timeframe, evidenceCategory: 'UNAVAILABLE', detail: 'Candle history could not be read' + (history.reason?.message ? ' (' + reasonText(history.reason) + ')' : '') + '. No values inferred.' };
      const reading = readings.status === 'fulfilled' && Array.isArray(readings.value) ? readings.value.find(r => r?.symbol === symbol) : null;
      const scanMissing = readings.status === 'rejected'
        ? 'The validated scan did not respond' + (readings.reason ? ' (' + reasonText(readings.reason) + ')' : '') + '.'
        : 'The validated scan returned nothing for this instrument.';
      const signal = buildSignal(analysis, reading || { symbol, error: 'FEED_ERROR', detail: scanMissing }, at);
      st.health.engine = analysis.engine === 'OK' ? { state: 'OPERATIONAL', detail: `Analyzed ${analysis.candleCount} closed ${timeframe} candles` }
        : analysis.engine === 'ERROR' ? { state: 'ERROR', detail: analysis.detail }
        : { state: 'WARNING', detail: 'Not run: no valid candles to analyze' };
      st.health.market = analysis.status === 'INVALID_DATA' ? { state: 'ERROR', detail: analysis.detail }
        : analysis.status === 'UNAVAILABLE' ? { state: 'UNAVAILABLE', detail: analysis.detail }
        : analysis.stale ? { state: 'WARNING', detail: 'Connected, but the last closed candle is stale (market closed or feed paused) · ' + analysis.source }
        : { state: 'CONNECTED', detail: 'Fresh closed candles · ' + analysis.source };
      if (analysis.status === 'UNAVAILABLE' && keepPrevious()) {
        /* Only valid data replaces what is shown; the previous analysis stays, its age keeps counting. */
        st.keptPrevious = true;
        st.refreshError = failed('Latest refresh failed: ' + analysis.detail + ' Showing the previous analysis.');
      } else {
        st.analysis = analysis; st.signal = signal; st.rows = indicatorRows(analysis); st.keptPrevious = false;
        if (usableAnalysis(analysis)) {
          st.failures = 0; st.refreshError = '';
          st.lastRefresh = at;
          const rec = deviceRecord(analysis, signal);
          if (rec) { st.deviceRows = [rec, ...st.deviceRows.filter(r => r?.id !== rec.id)].slice(0, SA_DEVICE_HISTORY_MAX); persistHistory(); }
        } else {
          st.refreshError = failed(analysis.detail);
        }
      }
    } catch (error) {
      /* A rendering or model exception: reported as ERROR, never a silent stuck page. */
      if (!current()) return;
      const detail = 'The analysis could not be completed (' + reasonText(error) + '). No values inferred.';
      st.health.engine = { state: 'ERROR', detail };
      if (keepPrevious()) { st.keptPrevious = true; st.refreshError = failed('Latest refresh failed: ' + detail + ' Showing the previous analysis.'); }
      else {
        st.analysis = { status: 'UNAVAILABLE', reason: 'ANALYSIS_ERROR', engine: 'ERROR', symbol, timeframe, evidenceCategory: 'UNAVAILABLE', detail };
        st.rows = []; st.keptPrevious = false;
        try { st.signal = buildSignal(st.analysis, null, now()); } catch { st.signal = null; }
        st.refreshError = failed(detail);
      }
    } finally {
      if (generation === st.generation) { st.busy = false; st.busyKey = ''; }
      if (current()) {
        try { paint(); } catch { paintBusy(); }
      }
    }
  }

  async function refreshMultiTimeframe() {
    if (st.disposed || st.mtfBusy || !st.symbol) return;
    if (typeof mtfCandles !== 'function') {
      st.mtf = emptyMultiTimeframe(st.symbol, 'The seven-timeframe candle provider is not configured.', now());
      st.mtfNextRefreshAt = now() + SA_REFRESH_MS;
      paintBusy(); paintMtf();
      return;
    }
    st.mtfBusy = true;
    const generation = ++st.mtfGeneration;
    const symbol = st.symbol;
    st.mtfNextRefreshAt = now() + SA_REFRESH_MS;
    paintBusy(); paintMtf();
    try {
      const result = await loadMultiTimeframeAnalysis({
        symbol,
        count: SA_MTF_CANDLE_COUNT,
        nowMs: now,
        frameDeadlineMs: limits.mtfFrame,
        timers: deadlineTimers,
        fetchHistory: ({ timeframe, granularity, count }) => mtfCandles(symbol, timeframe, granularity, count),
      });
      if (st.disposed || generation !== st.mtfGeneration) return;
      st.mtf = result;
    } catch (error) {
      if (st.disposed || generation !== st.mtfGeneration) return;
      st.mtf = emptyMultiTimeframe(symbol, error?.message || 'Seven-timeframe analysis failed.', now());
    } finally {
      if (!st.disposed && generation === st.mtfGeneration) {
        st.mtfBusy = false;
        try { paintBusy(); paintMtf(); } catch { paintBusy(); }
      }
    }
  }

  /* The deadline covers the whole read, both the headers and the payload — a response that starts and never finishes is a failure too. */
  function readJson(path) {
    return bounded(async () => {
      const response = await request(path, { timeoutMs: limits.health });
      let body = null; try { body = await response.json(); } catch { body = null; }
      return { ok: response.ok, status: response.status, body };
    }, limits.health, 'GET ' + path.split('?')[0]);
  }
  /* Diagnostics name the origin this page actually uses, never a hard-coded port. */
  const origin = () => { try { return String(win?.location?.origin || '').slice(0, 80); } catch { return ''; } };
  const pcOnlyDatabase = 'The signal database runs only in the PC app on your computer; this hosted copy has no database.';

  /* One health read at a time, and a read started before stop/dispose never paints afterwards:
     a late answer must not overwrite a fresh mount's health panel on the same page. */
  async function refreshHealth() {
    if (st.disposed || st.healthBusy) return;
    st.healthBusy = true;
    const generation = st.ioGeneration;
    const current = () => !st.disposed && generation === st.ioGeneration;
    try {
      try {
        const r = await readJson('/api/health');
        if (!current()) return;
        st.health.app = r.ok && r.body?.ok !== false ? { state: 'OPERATIONAL', detail: 'API reachable' + (origin() ? ' at ' + origin() : '') + (r.body?.runtime ? ' · ' + String(r.body.runtime).slice(0, 24) : '') }
          : { state: 'ERROR', detail: 'API at ' + (origin() || 'this origin') + ' answered HTTP ' + r.status };
      } catch (error) {
        if (!current()) return;
        st.health.app = { state: 'ERROR', detail: 'API at ' + (origin() || 'this origin') + ' did not respond (' + reasonText(error) + ')' };
      }
      try {
        const r = await readJson('/api/sniper/signals/status');
        if (!current()) return;
        st.health.database = r.ok ? { state: 'CONNECTED', detail: 'Durable signal store reachable' }
          : st.hosted ? { state: 'UNAVAILABLE', detail: pcOnlyDatabase }
          : r.status === 404 || r.status === 405 ? { state: 'UNAVAILABLE', detail: `This server (${origin() || 'this origin'}) has no signal database route (HTTP ${r.status}); the database runs only in the PC app.` }
          : { state: 'ERROR', detail: 'Signal store answered HTTP ' + r.status };
      } catch (error) {
        if (!current()) return;
        st.health.database = st.hosted ? { state: 'UNAVAILABLE', detail: pcOnlyDatabase } : { state: 'ERROR', detail: 'Signal store did not respond (' + reasonText(error) + ')' };
      }
      if (current()) paintHealth();
    } finally {
      if (generation === st.ioGeneration) st.healthBusy = false;
    }
  }

  /* Same rule as the health read: a history answer that lands after stop/dispose is dropped, not
     painted over whatever a fresh mount shows now. The finally still unblocks a later restart. */
  async function refreshHistory() {
    if (st.disposed || st.historyState === 'LOADING') return;
    const generation = st.ioGeneration;
    const current = () => !st.disposed && generation === st.ioGeneration;
    st.historyState = 'LOADING'; st.nextHistoryAt = now() + SA_HISTORY_REFRESH_MS; paintHistory();
    try {
      const r = await readJson('/api/sniper/signals/history?limit=100');
      if (!current()) return;
      if (r.ok && Array.isArray(r.body?.signals)) { st.serviceRows = r.body.signals; st.historyState = 'READY'; st.historyDetail = ''; }
      else {
        st.historyState = 'PARTIAL';
        st.historyDetail = st.hosted || r.status === 404 ? 'Signal-service history is recorded in the PC app only; this list shows analyses run on this device.'
          : 'Signal-service history is unavailable right now (HTTP ' + r.status + '); this list shows analyses run on this device.';
      }
    } catch (error) {
      if (!current()) return;
      st.historyState = 'PARTIAL'; st.historyDetail = 'Signal-service history did not respond (' + reasonText(error) + '); this list shows analyses run on this device.';
    }
    finally { if (st.historyState === 'LOADING') st.historyState = 'PARTIAL'; }
    paintHistory();
  }

  /* ---------- painting ---------- */
  function refreshLine() {
    if (!st.running) return 'Paused — open the Signal Analyzer to resume.';
    if (doc.hidden) return 'Paused while this tab is hidden.';
    const left = Math.max(0, Math.ceil((st.nextRefreshAt - now()) / 1000));
    return (st.refreshError ? st.refreshError + ' · ' : '') + (st.lastRefresh ? 'Last successful refresh ' + formatEat(st.lastRefresh) + ' · ' : '') + 'next refresh in ' + left + 's';
  }
  function paintBusy() {
    root.setAttribute('aria-busy', String(st.busy || st.mtfBusy));
    const b = q('analyze'); if (b) { b.disabled = st.busy; b.setAttribute('aria-busy', String(st.busy)); }
    text('analyzeLabel', st.busy ? 'Analyzing…' : 'Analyze Market');
    text('refreshState', st.busy ? `Reading verified ${st.timeframe} candles for ${st.symbol} and the validated scan…` : st.mtfBusy ? `Reading seven verified timeframe series for ${st.symbol}…` : refreshLine());
  }

  function paintMtf() {
    if (!q('mtfPanel')) return;
    const at = now();
    const evaluate = q('mtfEvaluate');
    if (evaluate) { evaluate.disabled = st.mtfBusy; evaluate.setAttribute('aria-busy', String(st.mtfBusy)); }
    text('mtfEvaluateLabel', st.mtfBusy ? 'Evaluating 7 TF…' : 'Evaluate 7-TF Confluence');
    const model = st.mtf?.symbol === st.symbol ? st.mtf : null;
    const frames = Array.isArray(model?.frames) ? model.frames : [];
    const frameIsCurrent = frame => frame?.available === true && !frame.stale && Number.isFinite(frame.validUntilMs) && at <= frame.validUntilMs;
    const freshNow = frames.filter(frameIsCurrent).length;
    const remaining = model?.validThrough ? Math.max(0, model.validThrough - at) : 0;
    const current = Boolean(model?.ok && freshNow === 7 && remaining > 0);
    const directionTone = direction => direction === 'BUY' ? 'good' : direction === 'SELL' ? 'bad' : direction === 'WAIT' ? 'warn' : 'muted';

    const placeholders = Object.entries(SA_MTF_KEYS).map(([key, canonical]) => ({ key, canonical, timeframe: key === '1d' ? '1D' : key, available: false, validity: st.mtfBusy ? 'LOADING' : 'WAITING' }));
    const shownFrames = frames.length === 7 ? frames : placeholders;
    const grid = q('mtfGrid');
    const gridKey = JSON.stringify([st.symbol, st.mtfBusy, model?.generatedAt || null, shownFrames.map(frame => [frame.key, frame.available, frame.stale, frame.validity, frameIsCurrent(frame), frame.score, frame.reason, frame.source, frame.maStrategy?.direction, frame.maStrategy?.reason])]);
    if (grid && gridKey !== st.mtfGridKey) {
      st.mtfGridKey = gridKey;
      grid.replaceChildren(...shownFrames.map(frame => {
      const key = frame.key;
      const currentFrame = frameIsCurrent(frame);
      const direction = frame.available ? frame.direction : 'WAIT';
      const tone = !frame.available || frame.stale || (frame.validUntilMs && at > frame.validUntilMs) ? 'muted' : directionTone(direction);
      const button = el('button', 'sa-mtf-frame');
      button.type = 'button'; button.dataset.mtfTf = key; button.dataset.tone = tone;
      button.setAttribute('aria-pressed', String(key === st.mtfSelected));
      button.setAttribute('aria-label', `${frame.timeframe || frame.label} timeframe indicator detail`);
      if (frame.reason) button.title = frame.reason;
      const top = el('span', 'sa-mtf-frame-top');
      top.append(el('span', '', frame.timeframe || frame.label), el('span', 'sa-mtf-frame-validity', frame.validity || 'WAITING'));
      const score = el('span', 'sa-mtf-frame-score', Number.isFinite(frame.score) ? `${frame.score}/100` : '—');
      score.style.display = 'block'; score.dataset.tone = tone;
      const chip = el('span', 'sa-chip sa-mtf-frame-direction', frame.available ? `${direction}${currentFrame ? '' : ' · STALE'}` : (frame.validity || 'UNAVAILABLE'));
      chip.dataset.tone = tone;
      const rsi = frame.indicators?.rsi;
      const strategy = frame.available && !currentFrame ? staleMaStrategy(frame.maStrategy) : frame.maStrategy;
      const meta = el('span', 'sa-mtf-frame-meta', frame.available ? `RSI ${Number.isFinite(rsi) ? rsi.toFixed(0) : '—'} · ATR ${frame.volatilityRegime || '—'} · ${frame.candleCount} closed · EMA 20/50 ${maStrategyText(strategy)}` : 'No verified closed-candle analysis' + (strategy ? ' · EMA 20/50 ' + maStrategyText(strategy) : ''));
      button.append(top, score, chip, meta);
      return button;
      }));
    }
    if (grid) for (const button of grid.querySelectorAll('button[data-mtf-tf]')) button.setAttribute('aria-pressed', String(button.dataset.mtfTf === st.mtfSelected));

    const number = value => Number.isFinite(value) ? `${value} / 100` : '—';
    text('mtfBuy', current ? number(model.buyConfluence) : '—');
    text('mtfSell', current ? number(model.sellConfluence) : '—');
    for (const [key, value, color] of [['mtfBuyBar', current ? model.buyConfluence : 0, '#2ECC8F'], ['mtfSellBar', current ? model.sellConfluence : 0, '#F0616D']]) {
      const bar = q(key);
      if (bar) {
        bar.setAttribute('aria-valuenow', String(value));
        bar.setAttribute('aria-valuetext', current ? `${value} out of 100` : 'Unavailable');
        const fill = bar.querySelector('span'); if (fill) { fill.style.width = `${value}%`; fill.style.background = color; }
      }
    }
    const verdict = model ? (model.ok && !current ? 'STALE' : model.verdict) : st.mtfBusy ? 'EVALUATING' : '—';
    text('mtfVerdict', verdict); tone('mtfVerdict', model?.ok && !current ? 'warn' : directionTone(verdict));
    text('mtfQuality', current ? actionabilityLabel(model.qualityScore, model.gates) : 'Confluence —');
    tone('mtfQuality', current && model.gates ? (model.gates.actionable ? 'good' : 'warn') : 'muted');
    /* A review-panel failure must never take the analyzer's repaint (or its refresh tick) down with it. */
    try { review.update(model, st.symbol, current); } catch { /* gates panel unavailable; the reading still shows */ }
    text('mtfValidity', model ? `${freshNow}/7 feeds valid · ${model.ok && !current ? 'STALE' : model.validity}${remaining > 0 ? ` · ${formatMtfCountdown(remaining)}` : ''}` : '0/7 feeds valid');
    text('mtfStatus', st.mtfBusy ? `Reading seven direct timeframe series for ${st.symbol}; closed candles only…` : !model ? 'Run Evaluate 7-TF Confluence to load all seven timeframes.' : model.ok && !current ? 'Validity expired. Refresh to withdraw the old score and evaluate new closed candles.' : model.detail);
    text('mtfSource', `Source: ${model?.source || '—'}${model?.generatedAt ? ` · evaluated ${formatEat(model.generatedAt)}` : ''}`);
    text('mtfNote', model?.formulaNote || 'Weighted technical confluence, normalized 0–100. Quality score — NOT a probability of profit or win-rate guarantee.');
    const conflicts = q('mtfConflicts');
    if (conflicts) { conflicts.hidden = !model?.conflicts?.length; conflicts.textContent = model?.conflicts?.join(' ') || ''; }
    /* BEST MARKET SETUP: the central scoring engine over the same frames painted above.
       A failure here must never take the analyzer repaint down. */
    try {
      /* Panel is injected once (the MTF section's markup sits inside the rollback
         manifest's frozen adaptations, so it cannot be extended in index.html). */
      if (!q('bestVerdict')) {
        const sec = doc.createElement('section');
        sec.className = 'sa-card sa-best';
        sec.setAttribute('aria-labelledby', 'saBestTitle');
        const head = doc.createElement('div'); head.className = 'sa-cardhead';
        const heading = doc.createElement('div'); heading.className = 'sa-mtf-heading';
        const title = doc.createElement('h2'); title.id = 'saBestTitle'; title.textContent = 'BEST MARKET SETUP';
        const sub = doc.createElement('p'); sub.className = 'sa-mtf-sub';
        sub.textContent = 'Strongest technically supported setup for the selected instrument \u00b7 scoring: HTF trend 20% \u00b7 price action 20% \u00b7 setup quality 20% \u00b7 indicators 15% \u00b7 entry confirmation 15% \u00b7 event risk 10% \u00b7 confidence is a quality score, NOT a probability of profit';
        heading.append(title, sub);
        const chip = doc.createElement('span'); chip.className = 'sa-chip'; chip.dataset.sa = 'bestVerdict'; chip.dataset.tone = 'muted'; chip.textContent = 'WAIT';
        head.append(heading, chip);
        const facts = doc.createElement('dl'); facts.className = 'sa-mtf-detail-list'; facts.dataset.sa = 'bestFacts';
        const scores = doc.createElement('p'); scores.className = 'sa-mtf-status'; scores.dataset.sa = 'bestScores'; scores.setAttribute('role', 'status'); scores.setAttribute('aria-live', 'polite');
        const reasons = doc.createElement('ul'); reasons.className = 'sa-review-gates'; reasons.dataset.sa = 'bestReasons'; reasons.setAttribute('aria-label', 'Reasons supporting the setup and conditions still missing');
        const bConf = doc.createElement('p'); bConf.className = 'sa-mtf-conflicts'; bConf.dataset.sa = 'bestConflicts'; bConf.hidden = true;
        const times = doc.createElement('p'); times.className = 'sa-source'; times.dataset.sa = 'bestTimes'; times.textContent = '\u2014';
        sec.append(head, facts, scores, reasons, bConf, times);
        const reviewPanel = q('reviewPanel');
        if (reviewPanel) reviewPanel.before(sec); else root.append(sec);
      }
      const analyses = {};
      for (const fr of frames) if (fr?.canonical) analyses[fr.canonical] = fr;
      const quote = st.quote ?? (st.analysis ? { price: st.analysis.price, at: st.analysis.feedTimeMs ?? st.analysis.analysedAt ?? null } : null);
      const best = evaluateSetup({ symbol: st.symbol, analyses, quote, now: at });
      text('bestVerdict', best.state === 'UNAVAILABLE' ? 'UNAVAILABLE' : best.verdict);
      tone('bestVerdict', best.verdict === 'BUY' ? 'good' : best.verdict === 'SELL' ? 'bad' : 'muted');
      const fmtV = (v) => (Number.isFinite(v) ? v.toFixed(5).replace(/\.?0+$/, '') : '—');
      const factRows = [
        ['Instrument', `${best.symbol}${best.assetClass ? ' · ' + best.assetClass : ''}`],
        ['Price (validated)', best.price !== null ? `${fmtV(best.price)} · ${best.priceSource}` : '—'],
        ['Best analysed timeframe', best.bestTimeframe || '—'],
        ['Higher-timeframe trend', best.htfTrend],
        ['Confidence score', best.confidenceScore !== null ? `${best.confidenceScore} / 100` : '—'],
        ['Entry reference', best.entryReference !== null ? fmtV(best.entryReference) : '— (WAIT)'],
        ['Entry zone', best.entryZone ? `${fmtV(best.entryZone.low)} – ${fmtV(best.entryZone.high)}` : '—'],
        ['Technical invalidation', best.invalidationLevel !== null ? fmtV(best.invalidationLevel) : '—'],
        ['Educational targets', best.targets.length ? best.targets.map(fmtV).join(' · ') : '—'],
        ['Risk : reward to target 1', best.riskReward !== null ? `1 : ${best.riskReward}` : '—'],
        ['ATR / volatility', `${best.atr !== null ? fmtV(best.atr) : '—'}${best.volatilityLabel ? ' · ' + best.volatilityLabel : ''}`],
        ['Spread', best.spread !== null ? fmtV(best.spread) : 'unavailable from this source']
      ];
      const factsEl = q('bestFacts');
      if (factsEl) factsEl.replaceChildren(...factRows.map(([k, v]) => { const w = doc.createElement('div'); w.append(el('dt', '', k), el('dd', '', v)); return w; }));
      text('bestScores', `Bullish ${best.bullishScore ?? '—'} · Bearish ${best.bearishScore ?? '—'} · Confirmation ${best.confirmation} · Data quality ${best.dataQuality}`);
      const reasonsEl = q('bestReasons');
      if (reasonsEl) {
        const items = [...best.reasons.map((r) => `Supports: ${r}`), ...best.gates.map((g) => `Gate: ${g.detail}`), ...best.missingConditions.map((m) => `Missing: ${m}`), ...best.invalidationConditions.map((m) => `Invalidated by: ${m}`)];
        reasonsEl.replaceChildren(...(items.length ? items : ['No qualifying setup — conditions do not justify BUY or SELL.']).map((t2) => el('li', '', t2)));
      }
      const bConflicts = q('bestConflicts');
      if (bConflicts) { const all = [...(best.conflicts || [])]; bConflicts.hidden = !all.length; bConflicts.textContent = all.join(' '); }
      text('bestTimes', `Data ${best.dataTimestampMs ? formatEat(best.dataTimestampMs) : '—'} · Analysed ${formatEat(best.analysisTimestampMs)} · ${best.confidenceNote}`);
    } catch { /* best-setup panel unavailable; the MTF reading above still shows */ }

    const selected = frames.find(frame => frame.key === st.mtfSelected) || frames[0];
    text('mtfDetailTitle', selected ? `${selected.timeframe || selected.label} · full indicator detail` : 'Timeframe indicator detail');
    const detail = selected ? { ...selected, remainingMs: selected.validUntilMs ? Math.max(0, selected.validUntilMs - at) : 0, validity: selected.available && selected.validUntilMs && at > selected.validUntilMs ? 'STALE' : selected.validity, maStrategy: selected.available && !frameIsCurrent(selected) ? staleMaStrategy(selected.maStrategy) : selected.maStrategy } : null;
    const rows = detail ? mtfDetailRows(detail) : [{ label: 'Indicators', value: st.mtfBusy ? 'Loading verified closed candles…' : 'Run the seven-timeframe evaluation to inspect every requested indicator.' }];
    const list = q('mtfDetails');
    if (list) list.replaceChildren(...rows.map(row => {
      const wrap = doc.createElement('div'); wrap.append(el('dt', '', row.label), el('dd', '', row.value)); return wrap;
    }));
  }

  function paintCards() {
    const c = summaryCards(st.analysis, st.signal, now());
    const loading = !st.analysis;
    text('cardStatus', loading ? (st.busy || st.running ? 'LOADING' : '—') : c.status.value); tone('cardStatus', loading ? 'muted' : c.status.tone);
    text('cardStatusDetail', loading ? 'Waiting for analysis…' : c.status.detail);
    const decision = loading ? null : analyticalDecision(st.analysis, st.signal);
    text('cardDecision', decision ? decision.state : (st.busy ? 'ANALYZING' : '—')); tone('cardDecision', decision ? decision.tone : 'muted');
    text('cardDirection', loading ? '—' : c.direction.value); tone('cardDirection', loading ? 'muted' : c.direction.tone);
    text('cardTrend', loading ? '—' : c.direction.trend); text('cardStructure', loading ? '—' : c.direction.structure);
    text('cardConfidence', loading ? '—' : c.confidence.value); text('cardConfidenceClass', loading ? '—' : c.confidence.cls);
    tone('cardConfidenceClass', c.confidence.cls === 'High' ? 'good' : c.confidence.cls === 'Moderate' ? 'gold' : c.confidence.cls === 'Low' ? 'warn' : 'muted');
    text('cardConfidenceDetail', loading ? 'Shown only for a current, validated analysis' : c.confidence.detail);
    const bar = q('cardConfidenceBar'); if (bar) { bar.setAttribute('aria-valuenow', String(c.confidence.pct)); const s = bar.querySelector('span'); if (s) s.style.width = c.confidence.pct + '%'; }
    text('cardTime', loading ? '—' : c.time.value); text('cardTimeDetail', loading ? 'No verified candle close' : c.time.detail);
    text('cardFreshness', c.time.freshness); tone('cardFreshness', c.time.freshness === 'FRESH' ? 'good' : c.time.freshness === 'STALE' ? 'warn' : 'muted');
  }

  function paintIndicators() {
    text('indTf', st.analysis && st.analysis.status !== 'UNAVAILABLE' && st.analysis.status !== 'INVALID_DATA' ? `${st.analysis.symbol} · ${st.analysis.timeframe} · closed candles` : '—');
    const body = q('indRows');
    if (body) body.replaceChildren(...st.rows.map(r => {
      const tr = doc.createElement('tr'); tr.dataset.ind = r.key;
      const name = el('td', '', r.name);
      const value = el('td', 'v', r.value); if (r.detail) value.append(el('small', '', r.detail));
      const b = el('td', 'r'); const chip = el('span', 'sa-chip', r.badge.label); chip.dataset.tone = r.badge.tone; b.append(chip);
      tr.append(name, value, b); return tr;
    }));
    const empty = q('indEmpty');
    if (empty) { empty.hidden = st.rows.length > 0; empty.textContent = st.analysis?.status === 'UNAVAILABLE' || st.analysis?.status === 'INVALID_DATA' ? 'Indicators unavailable: ' + st.analysis.detail + (st.analysis.maStrategy ? ' EMA 20/50 strategy: ' + maStrategyText(st.analysis.maStrategy) + '.' : '') : st.busy ? 'Calculating indicators…' : 'Indicators appear after a successful analysis.'; }
  }

  function paintSignal() {
    const s = st.signal, a = st.analysis && st.analysis.status !== 'UNAVAILABLE' && st.analysis.status !== 'INVALID_DATA' ? st.analysis : null;
    const banner = q('sigBanner');
    paintDecision();
    if (!s) {
      text('sigBanner', st.busy ? 'Analyzing…' : 'Waiting for analysis…'); tone('sigBanner', 'muted');
      for (const k of ['sigSymbol', 'sigStatus', 'sigRef', 'sigSupport', 'sigResistance', 'sigStructure', 'sigConfirm', 'sigAssessment', 'sigFor', 'sigAgainst', 'sigInvalid', 'sigConfRule', 'sigData']) text(k, '—');
      q('sigRationale')?.replaceChildren(); text('sigNotice', SA_LEVEL_NOTICE); paintScannerScore(); return;
    }
    const toneOf = { 'ANALYSIS COMPLETE': 'good', WATCH: 'warn', WAIT: 'muted', 'DATA UNAVAILABLE': 'bad' }[s.status] || 'muted';
    const dirWord = a ? (a.direction === 'BULLISH' ? 'Bullish' : a.direction === 'BEARISH' ? 'Bearish' : 'Neutral') : '';
    if (banner) { banner.textContent = s.status === 'ANALYSIS COMPLETE' ? `Analysis complete — ${s.side === 'BUY' ? 'bullish' : 'bearish'} signal` : s.status === 'WATCH' ? 'Watch — direction without full confirmation' : s.status === 'WAIT' ? 'Wait — no aligned setup' : 'Data unavailable — no signal claimed'; banner.dataset.tone = toneOf; }
    text('sigSymbol', `${st.analysis?.symbol || st.symbol} · ${st.analysis?.timeframe || st.timeframe}` + (dirWord ? ' · ' + dirWord : ''));
    text('sigStatus', s.status); tone('sigStatus', toneOf);
    const d = a?.digits;
    text('sigRef', s.status !== 'DATA UNAVAILABLE' && s.levels?.ok ? `${s.side} reference ${formatPrice(s.levels.entry, d)} · stop ref ${formatPrice(s.levels.sl, d)} · target ref ${formatPrice(s.levels.tp1, d)}` : (s.levels?.detail && s.status !== 'DATA UNAVAILABLE' ? s.levels.detail : 'None'));
    text('sigSupport', a?.support.length ? a.support.map(v => formatPrice(v, d)).join(' · ') : 'None found below price');
    text('sigResistance', a?.resistance.length ? a.resistance.map(v => formatPrice(v, d)).join(' · ') : 'None found above price');
    text('sigStructure', a ? `${{ UPTREND: 'Uptrend', DOWNTREND: 'Downtrend', CONSOLIDATION: 'Consolidation' }[a.trend] || 'Trend unavailable'} · ${a.structure}` : '—');
    const cc = confirmationCount(st.rows);
    text('sigConfirm', a ? `${cc.bull} bullish · ${cc.bear} bearish of ${cc.available} (RSI, MACD, EMA 9/20/50/200, SMA 50/200) · ${s.confirmation}` : s.confirmation);
    text('sigAssessment', assessment(st.analysis, s, st.rows));
    let quote = null;
    try { quote = quoteState(st.symbol); } catch { quote = null; }
    const e = evidenceRecord(st.analysis, s, st.rows, now(), quote);
    const list = (items, none) => (items.length ? items.join(' · ') : none);
    text('sigFor', e.direction === 'WAIT' ? `No direction to support. ${e.bullish.length} readings are bullish and ${e.bearish.length} bearish.` : list(e.supporting, 'None'));
    text('sigAgainst', e.direction === 'WAIT' ? (e.bullish.length && e.bearish.length ? `Mixed: ${list(e.bullish, '')} — against ${list(e.bearish, '')}` : 'None') : list(e.contradicting, 'None'));
    text('sigInvalid', list(e.invalidation, 'Not applicable without a BUY or SELL reading'));
    text('sigConfRule', (e.confidence === null ? 'Unavailable. ' : `${Math.round(e.confidence)}/100 (${e.confidenceClass}). `) + e.confidenceRule);
    text('sigData', `${e.dataState} · ${e.source}` + (e.analysedAt ? ` · closed candle ${formatEat(e.analysedAt, { seconds: false })}` : ''));
    tone('sigData', e.dataState === 'LIVE' ? 'good' : e.dataState === 'DELAYED' ? 'warn' : 'muted');
    const lines = s.status === 'DATA UNAVAILABLE' ? [s.statusDetail || s.detail || 'No verified analysis.'] : [s.statusDetail, ...(s.rationale || [])].filter(Boolean);
    /* Conflicts, gaps and staleness are shown alongside the readings, never folded into the confidence score. */
    q('sigRationale')?.replaceChildren(...[...lines, ...(e.conflicts || [])].slice(0, 8).map(line => el('li', '', line)));
    text('sigNotice', SA_LEVEL_NOTICE + (s.source && s.source !== 'Unavailable' ? ' Validated scan source: ' + s.source + ' (' + (s.timeframe || 'MTF') + ').' : ''));
    paintScannerScore();
  }

  /* The explicit analytical state (BUY / SELL / WAIT / INSUFFICIENT DATA / STALE / DATA UNAVAILABLE / ERROR),
   * why, and until when the shown reading is current. A kept previous analysis is labelled as such. */
  function paintDecision() {
    if (!st.analysis) {
      text('sigDecision', st.busy ? 'ANALYZING' : '—'); tone('sigDecision', 'muted');
      text('sigDecisionReason', st.refreshError || (st.busy ? 'Reading verified closed candles…' : 'No analysis yet.'));
      text('sigValidity', '—'); return;
    }
    const d = analyticalDecision(st.analysis, st.signal);
    text('sigDecision', d.state); tone('sigDecision', d.tone);
    text('sigDecisionReason', (st.keptPrevious ? 'Previous analysis (latest refresh failed). ' : '') + d.reason);
    const v = signalValidity(st.analysis);
    text('sigValidity', v ? `Closed candle ${formatEat(st.analysis.analysedAt, { seconds: false })} · re-evaluated at the next close ${formatEat(v.nextCloseAt, { seconds: false })} · withdrawn as STALE after ${formatEat(v.staleAt, { seconds: false })}` : 'No current reading — nothing to expire.');
  }

  /* The Market Scanner's shared setup score for this market (computed there, shown here; never recomputed). */
  function paintScannerScore() {
    let published = null;
    try { published = scannerScore(st.symbol); } catch { published = null; }
    const view = scannerScoreText(published, st.symbol, now());
    text('sigScanner', view.text); tone('sigScanner', view.tone);
  }

  function paintHealth() {
    const h = healthSummary(st.health);
    for (const [key, part] of [['hEngine', st.health.engine], ['hMarket', st.health.market], ['hDb', st.health.database], ['hApp', st.health.app]]) {
      text(key, healthLabel(part.state)); tone(key, healthTone(part.state)); text(key + 'Detail', part.detail || '');
    }
    text('hRefresh', st.lastRefresh ? formatEat(st.lastRefresh) : 'None yet'); tone('hRefresh', st.lastRefresh ? 'muted' : 'warn');
    text('hOverall', h.label); tone('hOverall', h.tone);
    text('systemStatusText', h.overall === 'OPERATIONAL' ? 'System Online' : h.overall === 'CHECKING' ? 'Checking systems…' : h.overall === 'ERROR' ? 'System Error' : 'Degraded'); tone('systemStatus', h.tone);
  }

  function paintHistory() {
    const fs = q('filterSymbol'), ft = q('filterTimeframe'), fd = q('filterDirection');
    const filters = { symbol: fs?.value || '', timeframe: ft?.value || '', direction: fd?.value || '' };
    const view = historyRows({ serviceRows: st.serviceRows, deviceRows: st.deviceRows }, filters);
    const fill = (select, values, label) => {
      if (!select) return; const current = select.value;
      const all = doc.createElement('option'); all.value = ''; all.textContent = label;
      select.replaceChildren(all, ...values.map(v => { const o = doc.createElement('option'); o.value = v; o.textContent = v; return o; }));
      select.value = values.includes(current) ? current : '';
    };
    fill(fs, view.symbols, 'All instruments'); fill(ft, view.timeframes, 'All timeframes');
    const shown = st.showAll ? view.rows.slice(0, 300) : view.rows.slice(0, SA_HISTORY_PAGE);
    const body = q('historyRows');
    if (body) body.replaceChildren(...shown.map(r => {
      const tr = doc.createElement('tr'); tr.dataset.origin = r.origin;
      const dir = r.direction === 'BULLISH' ? ['▲ Bullish', 'sa-good'] : r.direction === 'BEARISH' ? ['▼ Bearish', 'sa-bad'] : ['● Neutral', 'sa-muted'];
      const statusTd = el('td'); const chip = el('span', 'sa-chip', r.status); chip.dataset.tone = { 'ANALYSIS COMPLETE': 'good', WATCH: 'warn', WAIT: 'muted', 'DATA UNAVAILABLE': 'bad' }[r.status] || 'muted'; statusTd.append(chip);
      const valTd = el('td', 'sa-val', r.validation[0]); valTd.dataset.tone = { good: 'good', bad: 'bad', active: 'gold' }[r.validation[1]] || 'muted';
      const when = el('td', 'sa-when', formatEat(r.at, { seconds: false }).replace(' EAT', '').slice(5)); when.title = r.origin;
      tr.append(when, el('td', '', r.symbol), el('td', dir[1], dir[0]), el('td', '', r.timeframe), statusTd, el('td', '', r.maStrategy ? maStrategyText(r.maStrategy) : 'Not recorded'), valTd);
      return tr;
    }));
    const all = q('historyAll'); if (all) { all.setAttribute('aria-pressed', String(st.showAll)); all.textContent = st.showAll ? 'Show recent' : 'View All'; all.disabled = view.rows.length <= SA_HISTORY_PAGE && !st.showAll; }
    let message = '';
    if (st.historyState === 'LOADING' && !view.total) message = 'Loading analysis history…';
    else if (!view.total) message = (st.historyDetail ? st.historyDetail + ' ' : '') + 'No analyses recorded yet. Run Analyze Market to add one.';
    else if (!view.rows.length) message = 'No analyses match these filters.';
    else if (st.historyDetail) message = st.historyDetail;
    const empty = q('historyEmpty'); if (empty) { empty.textContent = message; empty.hidden = !message; }
    text('historyCount', view.total ? `Showing ${shown.length} of ${view.rows.length} matching · assessments only, not transactions` + (view.rejected ? ` · ${view.rejected} invalid record(s) hidden` : '') : '');
  }

  function paintClock() {
    const t = now();
    const c = q('clock'); if (c) { c.textContent = formatEat(t); c.setAttribute('datetime', new Date(t).toISOString()); }
    const a = st.analysis;
    if (a && a.status !== 'UNAVAILABLE' && a.status !== 'INVALID_DATA' && !a.stale && t - a.analysedAt > a.granularity * 2000 + 60000) {
      /* Freshness is never claimed past two candle periods: replace the analysis with an explicit
       * STALE copy so the chart, evidence category, indicator rows and signal all withdraw together. */
      const stale = { ...a, stale: true, status: 'STALE', evidenceCategory: 'STALE', snapshot: a.snapshot ? { ...a.snapshot, stale: true } : null, maStrategy: staleMaStrategy(a.maStrategy), gateFrame: a.gateFrame ? { ...a.gateFrame, maStrategy: staleMaStrategy(a.gateFrame.maStrategy) } : a.gateFrame };
      st.analysis = stale; st.rows = indicatorRows(stale);
      st.signal = buildSignal(stale, null, t);
      st.health.market = { state: 'WARNING', detail: 'Last closed candle is now stale · ' + a.source };
      paintCards(); paintChart(); paintIndicators(); paintSignal(); paintHealth();
    }
    if (a && a.status !== 'UNAVAILABLE' && a.status !== 'INVALID_DATA') paintCards();
    if (!st.busy && !st.mtfBusy) text('refreshState', refreshLine());
    paintMtf();
  }

  function paintUser() {
    let name = ''; try { name = String(user() || '').trim(); } catch { name = ''; }
    const shown = name ? name.slice(0, 40) : 'Guest';
    text('user', shown);
    const initials = shown.replace(/@.*/, '').split(/[\s._-]+/).filter(Boolean).map(w => w[0]).join('').slice(0, 2).toUpperCase() || 'G';
    text('avatar', initials);
    const btn = q('profileBtn'); if (btn) btn.setAttribute('aria-label', 'Profile menu for ' + shown);
  }

  /* ---------- chart ---------- */
  const svgEl = (tag, attrs = {}) => { const n = doc.createElementNS(SVG_NS, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v)); return n; };
  function pathFor(points, x, y, key) {
    let d = '', open = false;
    points.forEach((p, i) => { const v = p[key]; if (v === null || v === undefined || !Number.isFinite(v)) { open = false; return; } d += (open ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1); open = true; });
    return d;
  }
  function timeLabel(ms, tf, prevMs) {
    const full = formatEat(ms, { seconds: false });
    const [date, time] = full.split(' ');
    if (tf === 'D1') return date.slice(5);
    const dayChanged = prevMs === null || formatEat(prevMs, { seconds: false }).split(' ')[0] !== date;
    return tf === 'H4' || dayChanged ? `${date.slice(5)} ${time}` : time;
  }
  function chartMessage(message) {
    const m = q('chartMsg'); if (m) { m.textContent = message; m.hidden = !message; }
  }
  function clearChart() { q('chart')?.replaceChildren(); }

  /* The plan follows the shown decision: a BUY or SELL plans that side; anything else shows both sides as references. */
  function currentPlan() {
    const field = key => { const v = Number(q(key)?.value); return q(key)?.value !== '' && Number.isFinite(v) ? v : null; };
    const d = st.analysis ? analyticalDecision(st.analysis, st.signal) : null;
    const side = d && (d.state === 'BUY' || d.state === 'SELL') ? d.state : null;
    return atrRiskPlan({ analysis: st.analysis, side, multiplier: atrMult, balance: field('rvBalance'), riskPct: field('rvRisk'), contractSize: field('rvContract') });
  }
  function paintAtrPlan() {
    const box = q('atrPlan'), rows = q('atrRows');
    if (!box || !rows) return;
    const plan = currentPlan();
    box.dataset.state = plan.status;
    if (plan.status === 'UNAVAILABLE') {
      rows.replaceChildren(); text('atrSide', '—'); text('atrNote', plan.reason); return;
    }
    const p = v => formatPrice(v, plan.digits), money = v => Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const cell = (label, value, sub = '', toneName = '') => {
      const d = el('div'); if (toneName) d.dataset.tone = toneName;
      const dd = el('dd', '', value); if (sub) dd.append(el('small', '', sub));
      d.append(el('dt', '', label), dd); return d;
    };
    const cells = [
      cell('ATR (14)', p(plan.atr), plan.atrPct.toFixed(3) + '% of price'),
      cell('Entry reference', p(plan.entry), 'last closed ' + plan.timeframe + ' candle'),
      cell('Stop distance', p(plan.stopDistance), plan.multiplier + ' × ATR (14)')
    ];
    for (const l of plan.levels) {
      cells.push(cell(l.side === 'BUY' ? 'Stop loss · BUY' : 'Stop loss · SELL', p(l.stop), (l.side === 'BUY' ? 'below' : 'above') + ' entry', 'stop'));
    }
    for (const l of plan.levels) {
      cells.push(cell(SA_ATR_TARGET_R + 'R target · ' + l.side, p(l.target), 'reward ' + SA_ATR_TARGET_R + ' × risk', 'target'));
    }
    if (plan.status === 'READY') {
      cells.push(cell('Planned risk', money(plan.size.riskAmount), plan.riskPct + '% of ' + money(plan.balance), 'risk'));
      const units = plan.size.units.toLocaleString('en-US', { maximumFractionDigits: plan.size.units < 10 ? 4 : 0 }) + ' units';
      cells.push(cell('Position size', plan.size.lots !== null ? plan.size.lots + ' lots' : units,
        plan.size.lots !== null ? units : 'enter the contract size to convert to lots'));
    } else {
      cells.push(cell('Planned risk', '—', 'needs balance and risk %', 'risk'), cell('Position size', '—', 'needs balance and risk %'));
    }
    rows.replaceChildren(...cells);
    text('atrSide', plan.planned ? `Planned for the current ${plan.sides[0]} decision` : 'No BUY or SELL decision — both sides shown as references');
    text('atrNote', (plan.status === 'NEEDS_INPUT' ? plan.reason + ' ' : '') + SA_ATR_NOTICE + ' Position size = planned risk ÷ stop distance.');
  }

  function paintChart() {
    const a = st.analysis, svg = q('chart'), card = q('chartCard');
    text('chartSymbol', st.symbol || '—'); text('chartTimeframe', st.timeframe);
    if (!svg) return;
    if (!a) { if (card) card.dataset.state = 'LOADING'; clearChart(); chartMessage(st.running || st.busy ? 'Loading verified closed candles…' : 'Open the Signal Analyzer to load the chart.'); text('chartSource', 'Data source: —'); text('readout', ''); return; }
    if (a.status === 'UNAVAILABLE' || a.status === 'INVALID_DATA') { if (card) card.dataset.state = a.status; clearChart(); chartMessage('Chart unavailable — ' + a.detail); text('chartSource', 'Data source: unavailable · no candles are drawn without verified data'); text('readout', ''); return; }
    const wrap = q('chartWrap');
    const W = Math.max(320, Math.round(wrap?.clientWidth || 900));
    const pts = W < 600 ? a.chart.slice(-60) : a.chart; // narrow screens: fewer, readable candles
    if (!pts.length) { clearChart(); chartMessage('No closed candles to draw.'); return; }
    if (card) card.dataset.state = a.stale ? 'STALE' : 'READY';
    chartMessage('');
    const axisW = 70, padL = 6, plotW = W - axisW - padL;
    const priceTop = 8, priceH = W < 600 ? 220 : 300, gap = 22, rsiH = 64, macdH = 74, atrH = 64, timeH = 20;
    const rsiTop = priceTop + priceH + gap, macdTop = rsiTop + rsiH + gap, atrTop = macdTop + macdH + gap, H = atrTop + atrH + timeH;
    const plan = currentPlan();
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('width', String(W)); svg.setAttribute('height', String(H));
    const n = pts.length, step = plotW / n, x = i => padL + step * (i + 0.5);
    const vals = [];
    for (const p of pts) vals.push(p.h, p.l, ...[p.bbUpper, p.bbLower, p.ema9, p.ema20, p.ema50, p.ema200, p.sma50, p.sma200].filter(v => v !== null && Number.isFinite(v)));
    if (plan.levels) for (const l of plan.levels) vals.push(l.stop, l.target); // the ATR levels stay on screen
    let lo = Math.min(...vals), hi = Math.max(...vals); if (!(hi > lo)) { hi = lo + Math.abs(lo) * 0.001 + 1e-6; }
    const pad = (hi - lo) * 0.06; lo -= pad; hi += pad;
    const y = v => priceTop + (hi - v) / (hi - lo) * priceH;
    const nodes = [];
    nodes.push(svgEl('rect', { x: 0, y: 0, width: W, height: H, fill: 'transparent' }));
    /* Price tags on the axis (last close + ATR levels): grid labels that would sit under a tag are not drawn. */
    const tagYs = [y(pts[n - 1].c), ...(plan.levels || []).flatMap(l => [y(l.stop), y(l.target)])];
    for (let i = 0; i <= 4; i++) {
      const v = lo + (hi - lo) * (i / 4), yy = y(v);
      nodes.push(svgEl('line', { x1: padL, x2: padL + plotW, y1: yy, y2: yy, class: 'sa-gridline' }));
      if (tagYs.some(ty => Math.abs(ty - yy) < 14)) continue;
      const t = svgEl('text', { x: W - axisW + 8, y: yy + 4, class: 'sa-axis' }); t.textContent = v.toFixed(a.digits); nodes.push(t);
    }
    /* Bollinger band fill (contiguous segments only) */
    let seg = [];
    const flush = () => {
      if (seg.length > 1) {
        const up = seg.map(i => `${x(i).toFixed(1)},${y(pts[i].bbUpper).toFixed(1)}`), dn = seg.slice().reverse().map(i => `${x(i).toFixed(1)},${y(pts[i].bbLower).toFixed(1)}`);
        nodes.push(svgEl('polygon', { points: up.concat(dn).join(' '), fill: 'rgba(138,160,184,.10)', stroke: 'none', 'data-series': 'bb-fill' }));
      }
      seg = [];
    };
    pts.forEach((p, i) => { if (p.bbUpper !== null && p.bbLower !== null) seg.push(i); else flush(); }); flush();
    for (const [key, color, dash] of [['bbUpper', COLORS.bb, '4 3'], ['bbLower', COLORS.bb, '4 3'], ['bbMid', COLORS.bb, '1 3']]) {
      const d = pathFor(pts, x, y, key); if (d) nodes.push(svgEl('path', { d, fill: 'none', stroke: color, 'stroke-width': 1, 'stroke-dasharray': dash, opacity: 0.8, 'data-series': key }));
    }
    /* candles */
    const bodyW = Math.max(1, Math.min(10, step * 0.62));
    pts.forEach((p, i) => {
      const color = p.c >= p.o ? COLORS.up : COLORS.down, cx = x(i);
      nodes.push(svgEl('line', { x1: cx, x2: cx, y1: y(p.h), y2: y(p.l), stroke: color, 'stroke-width': 1 }));
      const top = y(Math.max(p.o, p.c)), h = Math.max(1, Math.abs(y(p.o) - y(p.c)));
      nodes.push(svgEl('rect', { x: cx - bodyW / 2, y: top, width: bodyW, height: h, fill: color, 'data-candle': i }));
    });
    for (const [key, color] of [['sma200', COLORS.sma200], ['ema200', COLORS.ema200], ['sma50', COLORS.sma50], ['ema50', COLORS.ema50], ['ema20', COLORS.ema20], ['ema9', COLORS.ema9]]) {
      const d = pathFor(pts, x, y, key); if (d) nodes.push(svgEl('path', { d, fill: 'none', stroke: color, 'stroke-width': 1.6, 'data-series': key }));
    }
    /* verified reference price: last closed candle */
    const last = pts[n - 1], ly = y(last.c);
    nodes.push(svgEl('line', { x1: padL, x2: padL + plotW, y1: ly, y2: ly, stroke: COLORS.gold, 'stroke-width': 1, 'stroke-dasharray': '5 4', 'data-series': 'reference' }));
    nodes.push(svgEl('rect', { x: W - axisW + 2, y: ly - 10, width: axisW - 4, height: 20, rx: 4, fill: COLORS.gold }));
    const tag = svgEl('text', { x: W - axisW + 7, y: ly + 4, fill: '#14110a', 'font-size': 11.5, 'font-weight': 700, 'data-series': 'reference-label' }); tag.textContent = last.c.toFixed(a.digits); nodes.push(tag);
    const ptitle = svgEl('text', { x: padL + 6, y: priceTop + 14, class: 'sa-pane-label' }); ptitle.textContent = `${a.symbol} · ${a.timeframe} · last close ${last.c.toFixed(a.digits)}${a.stale ? ' (stale)' : ''}`; nodes.push(ptitle);
    /* ATR (14) stop loss and 2R target references at the end of the chart (last closed candle → right edge). */
    if (plan.levels?.length) {
      const x0 = Math.max(padL, padL + plotW - Math.max(70, plotW * 0.16));
      /* Tags never cover each other or the last-close tag: above the close they stack upward, below it downward,
         keeping the order of their lines (≥ 19 px apart). Each line stays at its exact price. */
      const tagOf = new Map(), levelsY = plan.levels.flatMap(l => [l.stop, l.target]).map(v => ({ v, yy: y(v) }));
      let prevUp = ly, prevDown = ly;
      for (const t of levelsY.filter(t => t.yy < ly).sort((p, q) => q.yy - p.yy)) { prevUp = Math.max(priceTop + 9, Math.min(t.yy, prevUp - 19)); tagOf.set(t.v, prevUp); }
      for (const t of levelsY.filter(t => t.yy >= ly).sort((p, q) => p.yy - q.yy)) { prevDown = Math.min(priceTop + priceH - 9, Math.max(t.yy, prevDown + 19)); tagOf.set(t.v, prevDown); }
      const mark = (value, color, label, key) => {
        const yy = y(value), ty = tagOf.get(value) ?? yy;
        if (Math.abs(ty - yy) > 0.5) nodes.push(svgEl('line', { x1: padL + plotW, x2: W - axisW + 2, y1: yy, y2: ty, stroke: color, 'stroke-width': 1, opacity: 0.8 }));
        nodes.push(svgEl('rect', { x: x0, y: Math.min(yy, ly), width: padL + plotW - x0, height: Math.max(1, Math.abs(yy - ly)), fill: color, opacity: 0.07, 'data-series': key + '-zone' }));
        nodes.push(svgEl('line', { x1: x0, x2: padL + plotW, y1: yy, y2: yy, stroke: color, 'stroke-width': 1.4, 'stroke-dasharray': '6 3', 'data-series': key }));
        nodes.push(svgEl('rect', { x: W - axisW + 2, y: ty - 9, width: axisW - 4, height: 18, rx: 4, fill: color, opacity: 0.9 }));
        const t = svgEl('text', { x: W - axisW + 6, y: ty + 4, fill: '#0b0e14', 'font-size': 10.5, 'font-weight': 700, 'data-series': key + '-label' }); t.textContent = value.toFixed(a.digits); nodes.push(t);
        const tl = svgEl('text', { x: x0 + 4, y: yy - 4, fill: color, 'font-size': 10.5, 'font-weight': 600 }); tl.textContent = label; nodes.push(tl);
      };
      for (const l of plan.levels) {
        mark(l.stop, COLORS.stop, `SL ${l.side} · ${plan.multiplier}×ATR`, 'atr-stop-' + l.side.toLowerCase());
        mark(l.target, COLORS.target, `${SA_ATR_TARGET_R}R ${l.side}`, 'atr-target-' + l.side.toLowerCase());
      }
    }
    /* RSI pane */
    const ry = v => rsiTop + (100 - v) / 100 * rsiH;
    nodes.push(svgEl('rect', { x: padL, y: rsiTop, width: plotW, height: rsiH, fill: 'rgba(255,255,255,.015)' }));
    for (const lvl of [70, 30]) {
      nodes.push(svgEl('line', { x1: padL, x2: padL + plotW, y1: ry(lvl), y2: ry(lvl), stroke: 'rgba(255,255,255,.18)', 'stroke-dasharray': '3 3' }));
      const t = svgEl('text', { x: W - axisW + 8, y: ry(lvl) + 4, class: 'sa-axis' }); t.textContent = String(lvl); nodes.push(t);
    }
    const rd = pathFor(pts, x, ry, 'rsi'); if (rd) nodes.push(svgEl('path', { d: rd, fill: 'none', stroke: COLORS.ema200, 'stroke-width': 1.4, 'data-series': 'rsi' }));
    const rl = svgEl('text', { x: padL + 6, y: rsiTop + 13, class: 'sa-pane-label' }); rl.textContent = 'RSI (14) ' + (last.rsi === null ? 'unavailable' : last.rsi.toFixed(1)); nodes.push(rl);
    /* MACD pane */
    const mv = pts.flatMap(p => [p.macd, p.macdSignal, p.macdHist]).filter(v => v !== null && Number.isFinite(v));
    const mAbs = mv.length ? Math.max(...mv.map(Math.abs)) || 1 : 1;
    const my = v => macdTop + macdH / 2 - (v / mAbs) * (macdH / 2 - 4);
    nodes.push(svgEl('rect', { x: padL, y: macdTop, width: plotW, height: macdH, fill: 'rgba(255,255,255,.015)' }));
    nodes.push(svgEl('line', { x1: padL, x2: padL + plotW, y1: my(0), y2: my(0), stroke: 'rgba(255,255,255,.18)', 'stroke-dasharray': '3 3' }));
    const z = svgEl('text', { x: W - axisW + 8, y: my(0) + 4, class: 'sa-axis' }); z.textContent = '0'; nodes.push(z);
    pts.forEach((p, i) => {
      if (p.macdHist === null || !Number.isFinite(p.macdHist)) return;
      const y0 = my(0), y1 = my(p.macdHist);
      nodes.push(svgEl('rect', { x: x(i) - bodyW / 2, y: Math.min(y0, y1), width: bodyW, height: Math.max(0.5, Math.abs(y1 - y0)), fill: p.macdHist >= 0 ? 'rgba(46,204,143,.7)' : 'rgba(240,97,109,.7)', 'data-series': 'macd-hist' }));
    });
    for (const [key, color] of [['macd', COLORS.ema20], ['macdSignal', COLORS.ema50]]) {
      const d = pathFor(pts, x, my, key); if (d) nodes.push(svgEl('path', { d, fill: 'none', stroke: color, 'stroke-width': 1.3, 'data-series': key }));
    }
    const ml = svgEl('text', { x: padL + 6, y: macdTop + 13, class: 'sa-pane-label' });
    ml.textContent = 'MACD (12, 26, 9) ' + (last.macd === null ? 'unavailable' : `${last.macd.toFixed(Math.min(a.digits + 1, 6))} · signal ${last.macdSignal === null ? '—' : last.macdSignal.toFixed(Math.min(a.digits + 1, 6))}`); nodes.push(ml);
    /* ATR (14) pane */
    const av = pts.map(p => p.atr).filter(v => v !== null && Number.isFinite(v));
    nodes.push(svgEl('rect', { x: padL, y: atrTop, width: plotW, height: atrH, fill: 'rgba(255,255,255,.015)' }));
    if (av.length) {
      let aLo = Math.min(...av), aHi = Math.max(...av); if (!(aHi > aLo)) { aHi = aLo * 1.01 + 1e-9; aLo *= 0.99; }
      const ay = v => atrTop + 4 + (aHi - v) / (aHi - aLo) * (atrH - 8);
      for (const v of [aHi, aLo]) { const t = svgEl('text', { x: W - axisW + 8, y: ay(v) + 4, class: 'sa-axis' }); t.textContent = v.toFixed(a.digits); nodes.push(t); }
      const ad = pathFor(pts, x, ay, 'atr'); if (ad) nodes.push(svgEl('path', { d: ad, fill: 'none', stroke: COLORS.atr, 'stroke-width': 1.4, 'data-series': 'atr' }));
      if (last.atr !== null && Number.isFinite(last.atr)) nodes.push(svgEl('circle', { cx: x(n - 1), cy: ay(last.atr), r: 2.6, fill: COLORS.atr, 'data-series': 'atr-last' }));
    }
    const al = svgEl('text', { x: padL + 6, y: atrTop + 13, class: 'sa-pane-label' });
    al.textContent = 'ATR (14) ' + (last.atr === null || !Number.isFinite(last.atr) ? 'unavailable' : `${last.atr.toFixed(a.digits)} · ${(last.atr / last.c * 100).toFixed(3)}% of price${plan.stopDistance ? ` · stop ${plan.multiplier}× = ${plan.stopDistance.toFixed(a.digits)}` : ''}`);
    nodes.push(al);
    /* time axis */
    const ticks = Math.max(2, Math.min(6, Math.floor(plotW / 130)));
    let prev = null;
    for (let k = 0; k < ticks; k++) {
      const i = Math.round((n - 1) * (k / (ticks - 1)));
      const t = svgEl('text', { x: Math.min(Math.max(x(i), padL + 40), padL + plotW - 40), y: H - 5, class: 'sa-axis', 'text-anchor': 'middle' });
      t.textContent = timeLabel(pts[i].t, a.timeframe, prev); prev = pts[i].t; nodes.push(t);
      nodes.push(svgEl('line', { x1: x(i), x2: x(i), y1: priceTop, y2: atrTop + atrH, class: 'sa-gridline' }));
    }
    /* crosshair */
    const cross = svgEl('line', { x1: 0, x2: 0, y1: priceTop, y2: atrTop + atrH, stroke: 'rgba(224,180,92,.5)', 'stroke-width': 1, visibility: 'hidden' });
    nodes.push(cross);
    svg.replaceChildren(...nodes);
    svg.setAttribute('aria-label', `${a.symbol} ${a.timeframe} chart of the last ${n} closed candles with EMA 9, 20, 50, 200, SMA 50, 200, Bollinger Bands (20, 2), RSI (14), MACD (12, 26, 9) and ATR (14)${plan.levels?.length ? ' with ATR stop-loss and 2R target references' : ''}. Last close ${last.c.toFixed(a.digits)} at ${formatEat(last.t + a.granularity * 1000, { seconds: false })}.`);
    svg.onpointermove = event => {
      const r = svg.getBoundingClientRect(); if (!r.width) return;
      const px = (event.clientX - r.left) * (W / r.width);
      const i = Math.max(0, Math.min(n - 1, Math.floor((px - padL) / step)));
      const p = pts[i]; cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i)); cross.setAttribute('visibility', 'visible');
      const f = v => (v === null || !Number.isFinite(v) ? '—' : v.toFixed(a.digits));
      text('readout', `${formatEat(p.t, { seconds: false })} open · O ${f(p.o)} H ${f(p.h)} L ${f(p.l)} C ${f(p.c)} · EMA9 ${f(p.ema9)} · EMA20 ${f(p.ema20)} · EMA50 ${f(p.ema50)} · EMA200 ${f(p.ema200)} · SMA50 ${f(p.sma50)} · SMA200 ${f(p.sma200)} · RSI ${p.rsi === null ? '—' : p.rsi.toFixed(1)} · ATR ${f(p.atr)}`);
    };
    svg.onpointerleave = () => { cross.setAttribute('visibility', 'hidden'); text('readout', 'Hover or tap the chart to read a candle.'); };
    text('readout', 'Hover or tap the chart to read a candle.');
    text('chartSource', `Data source: ${a.source} · ${a.candleCount} validated closed ${a.timeframe} candles (last ${n} drawn) · last close ${formatEat(last.t + a.granularity * 1000)}${a.stale ? ' · STALE' : ''} · indicators calculated from these candles only`);
  }

  function paint() { paintBusy(); paintCards(); paintChart(); paintAtrPlan(); paintIndicators(); paintSignal(); paintHealth(); paintHistory(); paintUser(); paintClock(); }

  /* ---------- lifecycle ---------- */
  let timer = null;
  function tick() {
    if (st.disposed || !st.running) return;
    /* The clock repaint must never block the refresh scheduling below it. */
    try { paintClock(); } catch { /* repaint failed this second; scheduling continues */ }
    if (doc.hidden) return; // no polling while the tab is hidden
    const t = now();
    if (!st.busy && t >= st.nextRefreshAt) { void refreshAnalysis(); void refreshHealth(); }
    if (!st.mtfBusy && t >= st.mtfNextRefreshAt) void refreshMultiTimeframe();
    if (st.historyState !== 'LOADING' && t >= st.nextHistoryAt) void refreshHistory();
  }
  const onVisibility = () => { if (!doc.hidden && st.running) tick(); else { try { paintClock(); } catch { /* repaint only */ } } };
  async function start() {
    if (st.disposed || st.running) return;
    st.running = true;
    /* Bounded like every other read here: a hosted check that never answers must not leave the
       controller "running" with no timer and no refresh loop behind it. */
    try { st.hosted = Boolean(await bounded(() => isHosted(), limits.health, 'Hosted-mode check')); } catch { st.hosted = false; }
    if (!st.running || st.disposed) return;
    st.nextRefreshAt = 0; st.mtfNextRefreshAt = 0; st.nextHistoryAt = 0; st.healthBusy = false;
    if (st.historyState === 'LOADING') st.historyState = 'PARTIAL';
    try { paint(); } catch { try { paintBusy(); } catch { /* the timer below still starts the loop */ } }
    timer = timers.setInterval(tick, 1000);
    doc.addEventListener('visibilitychange', onVisibility);
    tick();
  }
  function stop() {
    if (!st.running) return;
    st.running = false; st.generation++; st.busy = false; st.busyKey = ''; st.mtfGeneration++; st.mtfBusy = false;
    st.ioGeneration++; st.healthBusy = false;
    if (timer !== null) { timers.clearInterval(timer); timer = null; }
    doc.removeEventListener('visibilitychange', onVisibility);
    closeMenu(); paintBusy(); paintMtf();
  }
  function select(symbol) {
    if (!markets.some(i => i.s === symbol)) return false;
    if (symbolSelect) symbolSelect.value = symbol;
    if (symbol !== st.symbol) { st.symbol = symbol; changed(true); }
    return true;
  }
  function dispose() {
    stop(); st.disposed = true;
    review.dispose();
    symbolSelect?.removeEventListener('change', onSymbol);
    tfGroup?.removeEventListener('click', onTimeframe);
    q('analyze')?.removeEventListener('click', onAnalyze);
    q('mtfEvaluate')?.removeEventListener('click', onMtfEvaluate);
    q('mtfGrid')?.removeEventListener('click', onMtfGrid);
    for (const key of ['filterSymbol', 'filterTimeframe', 'filterDirection']) q(key)?.removeEventListener('change', onFilter);
    q('historyAll')?.removeEventListener('click', onAll);
    atrSelect?.removeEventListener('change', onAtrMult);
    for (const key of planInputs) q(key)?.removeEventListener('input', onPlanInput);
    profileBtn?.removeEventListener('click', onProfile);
    profileMenu?.removeEventListener('click', closeMenu);
    doc.removeEventListener('click', onDocClick);
    doc.removeEventListener('keydown', onKey);
    win?.removeEventListener('resize', onResize);
  }
  /* A first-paint failure must not make the mount itself throw: start() repaints, and the caller
     (main.js) treats a throwing mount as a dead page. Busy state is painted as the fallback. */
  try { paint(); } catch { try { paintBusy(); } catch { /* start() will repaint */ } }
  announce();
  return {
    start, stop, dispose, select,
    refresh: async () => { await Promise.all([refreshAnalysis(), refreshMultiTimeframe(), refreshHealth(), refreshHistory()]); },
    snapshot: () => ({ running: st.running, symbol: st.symbol, timeframe: st.timeframe, analysis: st.analysis, signal: st.signal, rows: st.rows, mtf: st.mtf, mtfBusy: st.mtfBusy, health: { ...st.health }, historyState: st.historyState, lastRefresh: st.lastRefresh })
  };
}

export { formatAgeShort };
