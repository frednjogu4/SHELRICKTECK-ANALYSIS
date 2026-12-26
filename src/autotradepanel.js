/*
 * Exness MT5 automatic trading panel (PC-local app only).
 *
 * The owner-authorised automation runs inside the local bridge (bridge/autotrader.py).
 * This panel only shows its verified state and journal and sends the owner's ON / OFF /
 * STOP commands; the bridge re-checks every condition itself. Nothing here sizes, opens,
 * or closes a position, and nothing is shown that the bridge did not report: a missing
 * value is shown as N/A, an unanswered request as UNVERIFIED.
 *
 * deps (injected by main.js; this module imports no bridge or broker code):
 *   command(stage, payload) -> Promise<reply>   stage: status | log | enable | disable
 *   stop() -> Promise<reply>                    the bridge emergency STOP latch
 *   isLocalApp() -> boolean                     http://127.0.0.1:8788/app on this PC
 *   connected() -> { environment } | null       the verified Exness session, if any
 *   confirm(text) -> boolean
 */

const CSS = `
.at-root{border:1px solid var(--line,#2a3140);border-radius:12px;padding:14px;margin:10px 0;background:var(--panel,#121722)}
.at-root h2{margin:0 0 4px;font-size:16px}
.at-live{display:inline-block;margin-left:8px;padding:1px 8px;border-radius:999px;background:#5c1d1d;color:#ffd7d7;font-size:11px;font-weight:700;letter-spacing:.04em}
.at-warn{margin:8px 0;padding:8px 10px;border-radius:8px;background:rgba(255,170,0,.08);border:1px solid rgba(255,170,0,.35);font-size:12.5px;line-height:1.45}
.at-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:8px;margin:10px 0}
.at-kv{border:1px solid var(--line,#2a3140);border-radius:8px;padding:8px}
.at-kv b{display:block;font-size:11px;opacity:.7;font-weight:600;text-transform:uppercase;letter-spacing:.04em}
.at-kv span{font-size:14px;font-weight:650;word-break:break-word}
.at-state-ON{color:#38d39f}.at-state-OFF{opacity:.8}.at-state-STOPPED,.at-state-BLOCKED{color:#ff6b6b}.at-state-HALTED_DAILY,.at-state-HALTED_LOSS_STREAK{color:#ffb020}
.at-controls{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:10px 0}
.at-controls input[type=text]{min-width:260px}
.at-table{width:100%;border-collapse:collapse;font-size:12px;margin-top:6px}
.at-table th,.at-table td{border-bottom:1px solid var(--line,#2a3140);padding:4px 6px;text-align:left;vertical-align:top}
.at-msg{font-size:12.5px;margin:6px 0;min-height:1em}
.at-msg.err{color:#ff6b6b}.at-msg.ok{color:#38d39f}
.at-scan{font-size:12px;line-height:1.5}
`;

function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v);
  }
  for (const kid of kids) if (kid != null) n.append(kid);
  return n;
}
const na = (v) => (v === null || v === undefined || v === '' ? 'N/A' : String(v));
const utc = (sec) => (Number.isFinite(Number(sec)) && Number(sec) > 0 ? new Date(Number(sec) * 1000).toISOString().replace('T', ' ').slice(0, 19) + ' UTC' : 'N/A');
const money = (v) => (Number.isFinite(Number(v)) ? (Number(v) < 0 ? '-' : '') + '$' + Math.abs(Number(v)).toFixed(2) : 'N/A');

/** One journal row as a short sentence; only fields the bridge wrote. */
export function describeEvent(row) {
  const r = row || {};
  const bits = [];
  for (const k of ['environment', 'symbol', 'side', 'lots', 'entry', 'sl', 'tp', 'tp1', 'risk_pct', 'net_rr', 'planned_loss_usd',
    'code', 'outcome', 'reason', 'retcode', 'net_usd', 'net_status', 'position', 'chosen', 'markets']) {
    if (r[k] !== undefined && r[k] !== null && r[k] !== '') bits.push(k + '=' + (typeof r[k] === 'object' ? JSON.stringify(r[k]) : String(r[k])));
  }
  return bits.join(' · ').slice(0, 400);
}

export function mountAutoTradePanel(root, deps) {
  if (!document.getElementById('at-style')) {
    const s = document.createElement('style'); s.id = 'at-style'; s.textContent = CSS; document.head.appendChild(s);
  }
  root.classList.add('at-root');
  root.replaceChildren();
  let timer = null, last = null, busy = false, disposed = false;
  const msg = el('div', { class: 'at-msg', role: 'status', 'aria-live': 'polite' });
  const say = (text, kind = '') => { msg.textContent = text; msg.className = 'at-msg' + (kind ? ' ' + kind : ''); };

  root.append(
    el('h2', {}, 'Exness MT5 automatic trading', el('span', { class: 'at-live', text: 'LIVE BROKER ORDERS' })),
    el('div', { class: 'at-warn', text:
      'When switched ON, the local bridge opens and manages Exness MT5 positions by itself on the account mode MT5 reports (DEMO or REAL), '
      + 'using the TECHNICAL SIGNAL (M1 / M5 / H1, finished candles of this terminal). Limits enforced by the bridge: planned loss at most 0.25% of equity per trade '
      + '(stop + spread + slippage reserve + fee), one position or pending order account-wide, no new entries for the rest of the UTC day after a 1% daily loss (the canonical protected-entry limits). '
      + 'Exits: broker SL / TP, close when the signal turns to the opposite direction, stop moved to entry once TP1 is reached. '
      + 'A REAL account risks real money and losses can exceed the plan (gaps, slippage). Confidence is an evidence measure, not a probability of profit. '
      + 'Automation keeps running while this page is closed; OFF, STOP or a bridge restart switches it off. Open positions keep their broker SL / TP.' })
  );

  if (!deps.isLocalApp()) {
    root.append(el('p', { class: 'at-msg', text: 'Available only in the PC-local app at http://127.0.0.1:8788/app on the computer running MT5. This page is read-only.' }));
    return { refresh() {}, start() {}, stop() {}, dispose() { root.replaceChildren(); } };
  }

  const grid = el('div', { class: 'at-grid' });
  const scan = el('div', { class: 'at-scan' });
  const envSel = el('select', { class: 'input', 'aria-label': 'Account mode to automate' },
    el('option', { value: 'demo', text: 'DEMO account' }), el('option', { value: 'real', text: 'REAL account (real money)' }));
  const phrase = el('input', { type: 'text', class: 'input', 'aria-label': 'Confirmation phrase', autocomplete: 'off', spellcheck: 'false' });
  const ack = el('input', { type: 'checkbox', id: 'atAck' });
  const phraseHint = el('div', { class: 'at-msg' });
  const onBtn = el('button', { type: 'button', class: 'btn sm', id: 'atOn', text: 'Switch automation ON' });
  const offBtn = el('button', { type: 'button', class: 'btn ghost sm', id: 'atOff', text: 'Switch automation OFF' });
  const stopBtn = el('button', { type: 'button', class: 'btn danger sm', id: 'atStop', text: 'STOP (emergency latch)' });
  const refreshBtn = el('button', { type: 'button', class: 'btn ghost sm', id: 'atRefresh', text: 'Refresh status' });
  const tbody = el('tbody');
  const table = el('table', { class: 'at-table', 'aria-label': 'Automation journal (newest first)' },
    el('thead', {}, el('tr', {}, el('th', { text: 'Time' }), el('th', { text: 'Event' }), el('th', { text: 'Details' }))), tbody);

  const updateHint = () => {
    const phrases = last?.automation?.confirm_phrases || {};
    const want = phrases[envSel.value];
    phraseHint.textContent = want ? 'Type exactly: ' + want : 'Confirmation phrase: N/A until the bridge reports its policy.';
  };
  envSel.addEventListener('change', updateHint);

  root.append(
    grid,
    el('div', { class: 'at-controls' }, envSel, phrase, el('label', { for: 'atAck' }, ack, ' I understand automated trading can lose money'), onBtn, offBtn, stopBtn, refreshBtn),
    phraseHint, msg,
    el('h3', { text: 'Last scan' }), scan,
    el('h3', { text: 'Journal (append-only, newest first)' }), table
  );

  const kv = (label, value, cls = '') => el('div', { class: 'at-kv' }, el('b', { text: label }), el('span', { class: cls, text: value }));

  function render(reply, events) {
    const a = reply?.automation;
    grid.replaceChildren();
    if (!a) {
      grid.append(kv('State', 'UNVERIFIED', 'at-state-BLOCKED'));
      return;
    }
    const session = deps.connected();
    const t = a.open_trade;
    grid.append(
      kv('State', a.state, 'at-state-' + a.state),
      kv('Automated account', a.on ? String(a.environment || '').toUpperCase() : 'OFF'),
      kv('Connected account (MT5)', session && session.environment ? String(session.environment).toUpperCase() : 'N/A'),
      kv('Switched on', a.on ? utc(a.enabled_at) : 'N/A'),
      kv('Limits', a.limits.max_risk_pct + '% / trade · ' + a.limits.max_daily_loss_pct + '% / day · 1 position'),
      kv('Daily halt', a.halted_day ? 'Halted ' + a.halted_day + ' (UTC)' : 'Not halted'),
      kv('Open automatic position', t ? [t.side, t.symbol, t.lots + ' lots', 'SL ' + na(t.sl), 'TP ' + na(t.tp), t.be_done ? 'stop at entry' : (t.tp1 ? 'TP1 ' + t.tp1 : '')].filter(Boolean).join(' · ') : 'None'),
      kv('Unresolved order', a.unresolved_order ? 'Awaiting MT5 evidence: ' + a.unresolved_order.trade_id : 'None'),
      kv('Journal', a.journal.ok ? a.journal.events + ' events' : 'ERROR ' + na(a.journal.error), a.journal.ok ? '' : 'at-state-BLOCKED'),
      kv('Emergency STOP', a.emergency_stop ? 'LATCHED' : 'Not latched', a.emergency_stop ? 'at-state-STOPPED' : '')
    );
    grid.append(el('div', { class: 'at-kv', style: 'grid-column:1/-1' }, el('b', { text: 'Reason' }), el('span', { text: na(a.reason) })));
    const s = a.last_scan;
    scan.replaceChildren();
    if (!s) scan.textContent = 'No scan since the automation was switched on.';
    else {
      scan.append(el('div', { text: 'Candle close ' + utc(s.close) + ' · markets ' + na(s.markets) + ' · chosen ' + na(s.chosen) + ' · ' + na(s.outcome || s.error) }));
      const res = s.results || {};
      for (const [sym, val] of Object.entries(res)) scan.append(el('div', { text: sym + ': ' + val }));
    }
    onBtn.disabled = !!a.on || a.emergency_stop || !session;
    offBtn.disabled = !a.on;
    updateHint();
    if (Array.isArray(events)) {
      tbody.replaceChildren();
      for (const row of events.slice().reverse()) {
        tbody.append(el('tr', {}, el('td', { text: utc(row.at) }), el('td', { text: String(row.event || '') }), el('td', { text: describeEvent(row) })));
      }
    }
  }

  async function refresh() {
    if (busy || disposed) return;
    if (!deps.connected()) {
      render(null);
      say('Connect the Exness account in this local app to read the automation status. OFF and STOP stay available.', '');
      offBtn.disabled = false;
      onBtn.disabled = true;
      return;
    }
    busy = true;
    try {
      const reply = await deps.command('log', { limit: 100 });
      if (reply.type === 'error') throw Object.assign(new Error(reply.message || reply.code), { code: reply.code });
      last = reply;
      render(reply, reply.events);
    } catch (e) {
      render(null);
      say('Automation status UNVERIFIED: ' + String(e && e.message || e).slice(0, 200), 'err');
    } finally { busy = false; }
  }

  onBtn.addEventListener('click', async () => {
    const env = envSel.value;
    const want = last?.automation?.confirm_phrases?.[env];
    const entered = phrase.value.trim(); // surrounding spaces ignored; the words must match exactly (capital letters)
    if (!want || entered !== want) { say('Type the exact confirmation phrase shown below the controls' + (want ? ': ' + want : '') + ' (capital letters). Nothing was switched on.', 'err'); return; }
    if (!ack.checked) { say('Tick the acknowledgement first.', 'err'); return; }
    const lim = last?.automation?.limits;
    if (!lim || !Number.isFinite(lim.max_risk_pct) || !Number.isFinite(lim.max_daily_loss_pct)) { say('The bridge has not reported its risk limits yet; refresh and try again.', 'err'); return; }
    if (!deps.confirm('Switch ON automatic trading on the ' + env.toUpperCase() + ' Exness account?\n\nThe bridge will open and manage positions by itself (max ' + lim.max_risk_pct + '% planned loss per trade, one position, ' + lim.max_daily_loss_pct + '% daily loss limit) until you switch it OFF or press STOP.')) return;
    onBtn.disabled = true;
    try {
      const reply = await deps.command('enable', { environment: env, confirmed: true, acknowledge_risk: true, confirm_phrase: entered });
      if (reply.type === 'error' || reply.ok !== true) say('Not switched on: ' + na(reply.code) + ' - ' + na(reply.message), 'err');
      else { say('Automation is ON for the ' + env.toUpperCase() + ' account (bridge-confirmed).', 'ok'); phrase.value = ''; ack.checked = false; }
    } catch (e) { say('Switch-on request UNVERIFIED: ' + String(e && e.message || e).slice(0, 200) + ' Refresh the status before trying again.', 'err'); }
    await refresh();
  });
  offBtn.addEventListener('click', async () => {
    try {
      const reply = await deps.command('disable', {});
      say(reply.ok ? 'Automation is OFF (bridge-confirmed). Open positions keep their broker SL / TP.' : 'OFF request: ' + na(reply.code), reply.ok ? 'ok' : 'err');
    } catch (e) { say('OFF request UNVERIFIED: ' + String(e && e.message || e).slice(0, 200) + ' Use STOP or close MT5 algo trading if in doubt.', 'err'); }
    await refresh();
  });
  stopBtn.addEventListener('click', async () => {
    if (!deps.confirm('Latch the bridge emergency STOP?\n\nAll app execution (automation and manual) stays OFF until the independent owner recovery. Open positions keep their broker SL / TP.')) return;
    try {
      const reply = await deps.stop();
      say(reply && reply.persisted ? 'Emergency STOP latched and saved on this PC.' : 'STOP sent; persistence ' + (reply && reply.code ? reply.code : 'UNVERIFIED') + '.', reply && reply.persisted ? 'ok' : 'err');
    } catch (e) { say('STOP request UNVERIFIED: ' + String(e && e.message || e).slice(0, 200), 'err'); }
    await refresh();
  });
  refreshBtn.addEventListener('click', () => { refresh(); });

  return {
    refresh,
    start() { if (!timer) { refresh(); timer = setInterval(() => { if (!document.hidden) refresh(); }, 5000); } },
    stop() { if (timer) { clearInterval(timer); timer = null; } },
    dispose() { disposed = true; if (timer) clearInterval(timer); timer = null; root.replaceChildren(); }
  };
}
