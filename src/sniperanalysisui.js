/** Public/read-only analysis UI. Deliberately has no broker command or execution dependency. */
import { currentFallbackReading } from './hostedscan.js';

export function mountSniperAnalysis({ root, buttons = [], select, scan, onResult = () => {}, onSelect = () => {}, timeoutMs = 30000, now = Date.now }) {
  if (!root || !select) return { run: async () => {}, paint() {}, select() {}, dispose() {} };
  const doc = root.ownerDocument;
  const triggers = [...new Set([root.querySelector('[data-analysis="run"]'), ...buttons].filter(Boolean))];
  let busy = false, disposed = false, generation = 0, cancel = null;
  const node = key => root.querySelector(`[data-analysis="${key}"]`);
  const text = (key, value) => { const n = node(key); if (n) n.textContent = value; };
  const mounted = () => !disposed && root.isConnected;
  function paint() {
    if (!mounted()) return;
    root.setAttribute('aria-busy', String(busy));
    for (const button of triggers) {
      button.disabled = busy;
      button.setAttribute('aria-disabled', String(busy));
      button.textContent = busy ? 'Reading candles…' : 'Analyze selected market (read-only)';
      button.title = 'Read verified candles. No broker connection, execution authorization or STOP release required.';
    }
  }
  function clearResult() { node('result')?.replaceChildren(); }
  function row(label, value) {
    const line = doc.createElement('div');
    const name = doc.createElement('b'); name.textContent = label + ': ';
    line.append(name, doc.createTextNode(String(value))); node('result')?.append(line);
  }
  function show(reading) {
    clearResult();
    const unavailable = !!reading.error;
    const state = unavailable ? 'UNAVAILABLE' : reading.signal === 'WAIT' ? 'WAIT' : 'ANALYSIS AVAILABLE';
    text('state', state);
    text('status', `${reading.symbol} · ${state}. Read-only check completed; no order requested.`);
    row('Market', reading.symbol);
    row('Source', reading.data_source || reading.source || 'Unavailable');
    row('Timeframes', reading.tf || reading.timeframe || 'M1 / M5 / H1 (requested)');
    const raw = Number(reading.latest_candle_time);
    const timeMs = raw > 1e12 ? raw : raw * 1000;
    row('Latest provider candle', raw > 0 && Number.isFinite(timeMs) && timeMs <= 8.64e15 ? new Date(timeMs).toISOString() : 'Unknown — not inferred from request time');
    row('Finding', unavailable ? reading.detail || 'No verified candle history is available. Retry when the feed is reachable.'
      : reading.wait_detail || reading.rationale || (reading.signal === 'WAIT' ? 'No confirmed multi-timeframe setup. Wait for alignment.' : `${reading.signal} technical confluence; not execution authorization.`));
    if (!unavailable && ['BUY', 'SELL'].includes(reading.signal)) {
      for (const [key,label] of [['entry','Entry reference'],['stop_loss','SL reference'],['tp1','TP1 reference'],['tp2','TP2 reference']])
        row(label, typeof reading[key] === 'number' && Number.isFinite(reading[key]) && reading[key] > 0 ? reading[key] : 'Unavailable');
    }
    if(!unavailable && reading.indicator_proof){
      row('Indicator evidence',reading.indicator_proof.notice);
      for(const evidence of reading.indicator_proof.timeframes||[]){
        row(evidence.timeframe, evidence.status==='AVAILABLE'
          ? `${evidence.count} closed candles · ${evidence.trend} · score ${evidence.biasScore} · last closed ${new Date(evidence.latestClosedAt*1000).toISOString()}`
          : `UNAVAILABLE · ${evidence.reason}`);
        if(evidence.status==='AVAILABLE'){
          for(const [name,value] of Object.entries(evidence.indicators||{}))row(`${evidence.timeframe} ${name}`,value===null?'Unavailable — insufficient history':typeof value==='object'?JSON.stringify(value):value);
          row(`${evidence.timeframe} support/resistance`,JSON.stringify(evidence.levels));
          row(`${evidence.timeframe} volume`,evidence.volume);
        }
      }
    }
    row('Execution', 'Disabled — analysis does not arm trading or change emergency STOP.');
  }
  function selectionChanged() {
    generation++; cancel?.(); cancel = null; busy = false; clearResult();
    text('state', 'READY'); text('status', `${select.value} selected. Read-only analysis is available without a broker account.`);
    onSelect(select.value); paint();
  }
  async function run() {
    if (busy || !mounted()) return;
    const symbol = select.value;
    if (!symbol) { text('state','UNAVAILABLE'); text('status','Select a supported market first.'); return; }
    busy = true; const version = ++generation;
    clearResult(); text('state','LOADING'); text('status', `${symbol} · Fetching verified candles. This check times out after ${Math.round(timeoutMs / 1000)} seconds.`); paint();
    let timer;
    try {
      const interrupted = new Promise((_, reject) => {
        cancel = () => reject(new Error('SELECTION_CHANGED'));
        timer = setTimeout(() => reject(new Error('ANALYSIS_TIMEOUT')), timeoutMs);
      });
      const readings = await Promise.race([Promise.resolve().then(() => scan([symbol])), interrupted]);
      if (!mounted() || version !== generation || select.value !== symbol) return;
      const answer = Array.isArray(readings) ? readings.find(r => r?.symbol === symbol) : null;
      const reading = answer ? currentFallbackReading(answer, now()) : { symbol, error:'NO_DATA', detail:'No analysis was returned for the selected market.', source:'unavailable' };
      show(reading); onResult(reading);
    } catch (error) {
      if (mounted() && version === generation) {
        const reading = {symbol,error:'ANALYSIS_UNAVAILABLE',source:'unavailable',detail:error?.message === 'ANALYSIS_TIMEOUT'
          ? 'The candle request timed out. The controls are available again; retry or choose another market. No order was requested.'
          : 'Read-only analysis could not complete. Check feed/API availability, then retry. No order was requested.'};
        show(reading); onResult(reading);
      }
    } finally {
      clearTimeout(timer);
      if (version === generation) { busy = false; cancel = null; paint(); }
    }
  }
  const click = event => {
    // The original broker-hub trigger sits below this panel; bring its feedback into view.
    if (!root.contains(event.currentTarget)) root.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
    void run();
  };
  for (const button of triggers) button.addEventListener('click',click);
  select.addEventListener('change',selectionChanged);
  selectionChanged();
  return { run, paint, select(symbol) { if ([...select.options].some(o=>o.value===symbol) && select.value!==symbol) { select.value=symbol; selectionChanged(); } },
    dispose() { disposed=true; generation++; cancel?.(); for(const b of triggers)b.removeEventListener('click',click);select.removeEventListener('change',selectionChanged); } };
}
