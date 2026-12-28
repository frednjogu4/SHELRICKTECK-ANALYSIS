/**
 * Sniper Entry V2 terminal — the market-wide part of the Overview tab and the estimate on Orders & risk.
 *
 * It paints what the scanner (src/sniperdesk/scanner.ts) already holds, through src/sniperterminalmodel.js.
 * It has no engine, request, storage or order path of its own, and writes text with textContent only.
 * The dashboard controller (src/sniperdashboard.js) owns it: one tick per second while Sniper Entry is open.
 */
import { TF_LABEL, RANK_RULE, marketSummary, signalFreshness, terminalAccessMode } from './sniperterminalmodel.js';
import { formatAge, formatPrice, priceDigits } from './sniperdashboardmodel.js';
import { maStrategyText } from '../server/lib/mastrategy.js';

const TOP = 6;
const hhmm = ms => new Date(ms).toISOString().slice(11, 16) + ' UTC';
const FRESH = { CURRENT: 'Current', STALE: 'Expired', PENDING: 'Scanning', UNAVAILABLE: 'No data' };
const amount = (v, currency) => v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + (currency ? ' ' + currency : '');
const units = v => (v >= 100 ? v.toLocaleString('en-US', { maximumFractionDigits: 0 }) : v.toFixed(v >= 1 ? 2 : 4));

export function mountTerminalView({ root, scanner = () => null, now = Date.now, openTab = () => {}, openWorkstation = () => {} }) {
  const doc = root.ownerDocument;
  const q = key => root.querySelector(`[data-sc="${key}"]`);
  const put = (key, value) => { const n = q(key); if (n && n.textContent !== String(value)) n.textContent = String(value); };
  const tone = (key, value) => { const n = q(key); if (n && n.dataset.tone !== value) n.dataset.tone = value; };
  const el = (tag, cls, value) => { const n = doc.createElement(tag); if (cls) n.className = cls; if (value !== undefined) n.textContent = value; return n; };
  const st = { selected: '', size: '', listKey: '', ladderKey: '', sizeKey: null };
  const handle = () => { try { const h = scanner(); return h && typeof h.terminal === 'function' ? h : null; } catch { return null; } };

  function onClick(event) {
    const row = event.target.closest?.('[data-sc-market]');
    if (row && root.contains(row)) { st.selected = row.dataset.scMarket; paint(); return; }
    const act = event.target.closest?.('[data-sc-act]');
    if (!act || !root.contains(act)) return;
    const h = handle();
    switch (act.dataset.scAct) {
      case 'scan': h?.scan(); paint(); break;
      case 'signals': openTab('scanner'); break;
      case 'card': if (st.selected) h?.open(st.selected); openTab('scanner'); break;
      case 'workstation': openWorkstation(); break;
      default: break;
    }
  }
  const onChange = event => { if (event.target === q('sizeMarket')) { st.size = event.target.value; paintSize(handle()); } };
  root.addEventListener('click', onClick);
  root.addEventListener('change', onChange);

  /* ---------- overview: the whole market ---------- */
  function paintMarket(h) {
    if (!h) { put('headline', 'The scanner is not running'); put('scope', 'Open Sniper Entry again, or use “One market in detail” below.'); return; }
    const v = h.terminal(), t = now(), s = marketSummary(v.rows);
    put('headline', s.headline);
    put('scope', v.rows.length ? v.rows.length + ' markets on ' + (TF_LABEL[v.tf] ?? v.tf) + (s.newest ? ' · newest candle closed ' + hhmm(s.newest) : '') + (v.running ? ' · scanning ' + v.done + ' of ' + v.rows.length : '') : 'The first scan starts by itself while this page is open.');
    for (const key of ['buy', 'sell', 'wait']) put(key, s[key] === null ? '—' : s[key]);
    put('none', v.rows.length ? s.total - s.current : '—');
    const none = s.stale + s.unavailable + s.pending;
    put('noneDetail', !v.rows.length ? 'No scan yet' : !none ? 'All readings are current' : [s.stale ? s.stale + ' expired' : '', s.unavailable ? s.unavailable + ' no data' : '', s.pending ? s.pending + ' scanning' : ''].filter(Boolean).join(' · '));
    put('lean', s.up === null ? 'No current reading' : 'All markets: ' + s.up + ' lean up, ' + s.down + ' down');
    const bar = q('leanBar');
    if (bar) { const n = (s.up ?? 0) + (s.down ?? 0); bar.hidden = !n; bar.firstElementChild.style.width = (n ? s.up / n * 100 : 0) + '%'; }
    put('sources', v.sources.length ? 'Prices: ' + v.sources.join(' · ') + '. Closed candles only.' : 'Prices: no source has answered yet.');
    const scanBtn = q('scanBtn'); if (scanBtn) scanBtn.disabled = v.running;

    const top = v.rows.slice(0, TOP);
    if (!top.some(r => r.display === st.selected)) st.selected = (top.find(r => r.decision) ?? top[0])?.display ?? '';
    paintList(top, t);
    paintLadder(h, top.find(r => r.display === st.selected) ?? null);
  }
  function paintList(rows, t) {
    const list = q('top'); if (!list) return;
    const key = JSON.stringify(rows.map(r => [r.display, r.state, r.side, r.held, r.score, r.reason, r.closedAt === null ? null : Math.floor((t - r.closedAt) / 60000), r.display === st.selected]));
    if (key === st.listKey) return;
    st.listKey = key;
    const focused = doc.activeElement?.dataset?.scMarket;
    list.replaceChildren(...rows.map(r => {
      const li = el('li'), b = el('button', 'sc-row'); b.type = 'button';
      b.dataset.scMarket = r.display; b.dataset.side = r.side ?? ''; b.setAttribute('aria-pressed', String(r.display === st.selected));
      const age = el('span', 'sc-age'); age.append(el('b', '', FRESH[signalFreshness(r)]), doc.createTextNode(r.ageMs === null ? '' : ' ' + (r.ageMs < 60000 ? 'just now' : formatAge(r.ageMs).split(' ')[0] + ' old')));
      age.dataset.fresh = signalFreshness(r);
      const side = el('span', 'sc-side', r.side ?? (r.state === 'SCANNING' ? '…' : r.state === 'STALE' ? 'OLD' : '—')); side.dataset.side = r.side ?? '';
      b.append(el('span', 'sc-name', r.display), side, el('span', 'sc-score', r.score === null ? '—' : r.scoreText), age, el('span', 'sc-why', (r.held ? r.held + ' held back: ' : '') + r.reason));
      li.append(b); return li;
    }));
    if (!rows.length) list.append(el('li', 'sd-empty', 'Signals appear here after the first scan.'));
    if (focused) [...list.querySelectorAll('[data-sc-market]')].find(b => b.dataset.scMarket === focused)?.focus({ preventScroll: true });
  }
  function paintLadder(h, row) {
    const box = q('ladder'), card = q('cardBtn');
    if (card) card.hidden = !row?.decision;
    if (!box) return;
    if (!row?.decision) { put('ladderTitle', 'Timeframe agreement'); put('ladderWords', row ? row.reason : 'Pick a market from the list.'); if (st.ladderKey) { box.replaceChildren(); st.ladderKey = ''; } return; }
    const lad = h.ladder(row.display);
    put('ladderTitle', row.display + ' across timeframes'); put('ladderWords', lad.words);
    const key = row.display + JSON.stringify(lad.steps.map(s => [s.tf, s.status, s.bias, s.trend, s.rsi, s.maStrategy?.direction, s.maStrategy?.available, s.maStrategy?.reason]));
    if (key === st.ladderKey) return;
    st.ladderKey = key;
    box.replaceChildren(...lad.steps.map(s => {
      const li = el('li'); li.dataset.bias = s.bias ?? ''; li.title = s.detail;
      li.append(el('b', '', s.label), el('em', '', s.bias === 'UP' ? '▲ Up' : s.bias === 'DOWN' ? '▼ Down' : s.bias === 'FLAT' ? 'Neutral' : s.status === 'PENDING' ? 'Loading…' : s.status === 'STALE' ? 'Old candle' : 'No data'),
        el('span', '', [s.bias ? s.trend.toLowerCase() : s.detail, s.bias && s.rsi !== null ? 'RSI ' + s.rsi.toFixed(0) : '', s.maStrategy ? 'EMA 20/50 ' + maStrategyText(s.maStrategy) : ''].filter(Boolean).join(' · ')));
      return li;
    }));
  }

  /* ---------- orders & risk: the estimate ---------- */
  function paintSize(h) {
    const select = q('sizeMarket'); if (!select) return;
    const v = h ? h.terminal() : null, rows = v ? v.rows.filter(r => r.state === 'ACTIVE') : [];
    const mode = terminalAccessMode({ identity: v?.environment ?? null, local: v?.local === true });
    put('accessMode', mode.label); tone('accessMode', mode.tone); put('accessDetail', mode.detail);
    const names = rows.map(r => r.display).join('|');
    if (names !== st.sizeKey && doc.activeElement !== select) {
      st.sizeKey = names;
      select.replaceChildren(...(rows.length ? rows : [{ display: '', side: '' }]).map(r => { const o = doc.createElement('option'); o.value = r.display; o.textContent = r.display ? r.display + ' · ' + r.side + ' · ' + r.scoreText : 'No current signal'; return o; }));
    }
    if (!rows.some(r => r.display === st.size)) st.size = rows[0]?.display ?? '';
    if (select.value !== st.size) select.value = st.size;
    select.disabled = !rows.length;
    const sized = st.size && h ? h.size(st.size) : null, p = sized?.plan ?? null, d = sized?.row.decision ?? null, ok = p?.status === 'ESTIMATE';
    const dg = d ? priceDigits(d.entry ?? d.price ?? 1) : 2, px = x => (typeof x === 'number' ? formatPrice(x, dg) : '—'), ccy = v?.currency ?? null;
    const levels = Boolean(p?.inputs);
    put('szEntry', levels ? px(p.inputs.entry) : '—'); put('szStop', levels ? px(p.inputs.stop) : '—'); put('szTarget', levels ? px(d.tp) : '—');
    put('szRr', levels ? p.rr.toFixed(2) + ' : 1' : '—');
    const b = sized?.budget ?? null;
    put('szRisk', b?.amount != null && levels ? amount(b.amount, b.source === 'ACCOUNT_EQUITY' ? ccy : null) : '—');
    put('szVolume', ok ? (p.lots !== null ? p.lots + ' lots' : p.volume !== undefined ? units(p.volume) + ' units' : 'unavailable') : '—');
    put('szState', !sized ? 'There is no current BUY or SELL signal, so there is nothing to size. WAIT is a valid answer.' : ok ? 'Estimate for ' + st.size + '. Nothing is sent from here.' : 'DATA UNAVAILABLE: ' + (p?.reason ?? 'no levels.'));
    const steps = [];
    if (levels) {
      steps.push('Stop distance = |' + px(p.inputs.entry) + ' − ' + px(p.inputs.stop) + '| = ' + px(p.distance));
      if (b?.amount != null) steps.push('Money at risk = ' + b.pct + '% of ' + amount(b.basis, null) + (b.source === 'ACCOUNT_EQUITY' ? ' (account equity)' : ' (your starting capital in section G; no account equity is known)') + ' = ' + amount(b.amount, null) + (b.capped ? '. Your setting is higher than the bridge allows, so the bridge limit is used' : ''));
      if (p.volume !== undefined) steps.push('Units = ' + amount(p.inputs.riskAmount, null) + ' ÷ ' + px(p.distance) + ' = ' + units(p.volume) + (p.unitsNote ? '. ' + p.unitsNote : ''));
      else if (p.unitsNote) steps.push(p.unitsNote);
      if (p.lossPerLot) steps.push('Loss per 1.00 lot at the stop = ' + amount(p.lossPerLot, ccy) + ' (broker tick value)');
      if (p.lots !== null && p.lots !== undefined) steps.push('Lots = ' + amount(p.inputs.riskAmount, null) + ' ÷ ' + amount(p.lossPerLot, null) + ' = ' + p.allowedLots.toFixed(3) + ', rounded down to ' + p.lots + (p.capped ? ' (limited by the lot cap)' : '') + '. Loss at the stop ' + amount(p.lossAtStop, ccy) + ', gain at the target ' + amount(p.gainAtTarget, ccy));
      else if (p.lotsReason) steps.push(p.lotsReason);
    }
    const list = q('szSteps'), text = steps.join('\n');
    if (list && list.dataset.text !== text) { list.dataset.text = text; list.replaceChildren(...steps.map(x => el('li', '', x))); }
  }

  let failed = false;
  function paint() {
    try { const h = handle(); paintMarket(h); paintSize(h); }
    catch (e) { if (!failed) { failed = true; console.error('Sniper Entry market view failed to paint [EXCEPTION_SUPPRESSED]'); } put('headline', 'The market view could not be drawn'); }
  }
  const rule = q('rule'); if (rule) rule.textContent = RANK_RULE;
  return {
    paint,
    size(display) { st.size = display; st.sizeKey = null; paint(); },
    /** Freshness of the scan for the System tab. */
    health() {
      const h = handle(); if (!h) return { state: 'UNKNOWN', detail: 'The scanner is not running', at: null };
      const v = h.terminal(), s = marketSummary(v.rows);
      if (!s.total) return { state: 'UNKNOWN', detail: 'No scan yet', at: null };
      return { state: s.current === s.total ? 'OK' : s.current ? 'PARTIAL' : s.pending ? 'UNKNOWN' : 'DOWN', detail: s.current + ' of ' + s.total + ' markets have a current reading on ' + (TF_LABEL[v.tf] ?? v.tf), at: s.current ? v.finishedAt : null };
    },
    dispose() { root.removeEventListener('click', onClick); root.removeEventListener('change', onChange); }
  };
}
