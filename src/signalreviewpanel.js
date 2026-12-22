/**
 * Signal Analyzer — "Signal gates & manual review" panel. ANALYSIS ONLY.
 *
 * Shows the four mandatory gates for the current seven-timeframe verdict, the informational review
 * ticket, the pre-trade checklist, the pending-order cheat sheet, the one-trade-at-a-time rule, the
 * 3-losses-a-day circuit breaker and the local trade log. It has no order, broker-command or
 * order-window path. The owner enters any trade by hand in MT5. All dynamic text uses textContent.
 */
import { INFORMATIONAL_LABEL } from './signalgates.js';
import {
  DEFAULT_RISK_PCT, PENDING_ORDER_CHEAT_SHEET, CHECKLIST_ITEMS, REVIEW_AFTER_TRADES,
  buildReviewTicket, checklistResult, checklistText, tradingGuard, logEntry, appendLog, markTaken,
  recordOutcome, logReview, parseLog,
} from './signalreview.js';
import { formatPrice, formatEat } from './signalanalyzermodel.js';
import { priceDigits } from './sniperdashboardmodel.js';

export const REVIEW_LOG_KEY = 'shelricktech-signal-trade-log-v1';
export const REVIEW_PREFS_KEY = 'shelricktech-signal-review-v1';
const ACCOUNT_REFRESH_MS = 15000;
const GATE_NAMES = { structure: 'Structure (range position)', alignment: 'TF alignment 1m · 5m · 15m', extension: 'Extension vs EMA200', rr: 'Reward : risk ≥ 1.5' };

export function mountSignalReviewPanel({ root, storage = globalThis.localStorage, now = Date.now, tradeContext = null } = {}) {
  const inert = { update() {}, refreshAccount: async () => null, snapshot: () => null, dispose() {} };
  const panel = root?.querySelector('[data-sa="reviewPanel"]');
  if (!panel) return inert;
  const doc = panel.ownerDocument;
  const q = key => panel.querySelector(`[data-sa="${key}"]`);
  const el = (tag, cls, content) => { const n = doc.createElement(tag); if (cls) n.className = cls; if (content !== undefined) n.textContent = String(content); return n; };
  const text = (key, value) => { const n = q(key); if (n) n.textContent = String(value); };

  const st = {
    model: null, symbol: '', current: false, log: parseLog(storage?.getItem(REVIEW_LOG_KEY)), account: null, accountAt: 0, accountError: '',
    accountBusy: null, ticket: null, logId: null, paintKey: '', disposed: false, opener: null,
    prefs: { riskPct: DEFAULT_RISK_PCT, contract: {} }, balanceEdited: false,
  };
  try {
    const saved = JSON.parse(storage?.getItem(REVIEW_PREFS_KEY) || 'null');
    if (saved && Number.isFinite(saved.riskPct) && saved.riskPct > 0 && saved.riskPct <= 5) st.prefs.riskPct = saved.riskPct;
    if (saved && saved.contract && typeof saved.contract === 'object') st.prefs.contract = Object.fromEntries(Object.entries(saved.contract).filter(([, v]) => Number.isFinite(v) && v > 0));
  } catch { /* unreadable preference */ }
  const savePrefs = () => { try { storage?.setItem(REVIEW_PREFS_KEY, JSON.stringify(st.prefs)); } catch { /* private mode */ } };
  const saveLog = () => { try { storage?.setItem(REVIEW_LOG_KEY, JSON.stringify(st.log)); } catch { /* private mode */ } };

  for (const node of panel.querySelectorAll('[data-sa="rvLabel"]')) node.textContent = INFORMATIONAL_LABEL;
  const riskInput = q('rvRisk'), balanceInput = q('rvBalance'), contractInput = q('rvContract');
  if (riskInput) riskInput.value = String(st.prefs.riskPct);
  const cheat = q('rvCheat');
  if (cheat) cheat.replaceChildren(...PENDING_ORDER_CHEAT_SHEET.map(row => { const tr = el('tr'); tr.append(el('th', '', row.type), el('td', '', row.where), el('td', '', row.use)); return tr; }));

  const num = input => { const v = Number(input?.value); return input && input.value !== '' && Number.isFinite(v) ? v : null; };
  const fmt = value => formatPrice(Number.isFinite(value) ? value : null, priceDigits(st.model?.gates?.context?.price || value));
  const guard = () => tradingGuard({ account: st.account, log: st.log, nowMs: now() });

  async function refreshAccount(force = false) {
    if (typeof tradeContext !== 'function') return null;
    if (!force && now() - st.accountAt < ACCOUNT_REFRESH_MS) return st.account;
    if (st.accountBusy) return st.accountBusy;
    st.accountBusy = (async () => {
      try {
        const value = await tradeContext();
        st.account = value && value.source === 'mt5' ? value : null; st.accountError = '';
        if (!st.balanceEdited && balanceInput && Number.isFinite(value?.balance)) balanceInput.value = String(value.balance);
      } catch (error) {
        st.account = null; st.accountError = String(error?.message || error || 'Account read failed').slice(0, 160);
      } finally { st.accountAt = now(); st.accountBusy = null; }
      if (!st.disposed) { st.paintKey = ''; paint(); }
      return st.account;
    })();
    return st.accountBusy;
  }

  function gateRows() {
    const list = q('rvGates'); if (!list) return;
    const gated = st.current ? st.model?.gates : null;
    if (!gated) { list.replaceChildren(el('li', 'sa-review-gate', st.model ? 'Gates wait for a current seven-timeframe evaluation.' : 'Run the seven-timeframe evaluation to check the gates.')); return; }
    const noSide = gated.confluenceVerdict !== 'BUY' && gated.confluenceVerdict !== 'SELL';
    list.replaceChildren(...Object.entries(gated.gates).map(([key, gate]) => {
      const li = el('li', 'sa-review-gate');
      const state = noSide && gate.code === 'NO_DIRECTION' ? 'N/A' : gate.pass ? 'PASS' : 'BLOCK';
      const chip = el('span', 'sa-chip', state); chip.dataset.tone = state === 'PASS' ? 'good' : state === 'BLOCK' ? 'bad' : 'muted';
      li.dataset.gate = key; li.dataset.state = state;
      li.append(chip, el('strong', '', ` ${GATE_NAMES[key]} `), el('span', '', gate.detail));
      return li;
    }));
  }

  function guardText() {
    const g = guard();
    const node = q('rvGuard'); if (!node) return g;
    const source = st.account ? g.source : typeof tradeContext === 'function' && st.accountError ? `Trade log on this device (MT5 read failed: ${st.accountError})` : g.source;
    node.textContent = `${g.message || 'No open signal trade · circuit breaker clear.'} Losses today: ${g.lossesToday}/3 · open positions: ${g.openPositions} · source: ${source}.`;
    node.dataset.tone = g.breaker ? 'bad' : g.oneTradeBlock ? 'warn' : 'good';
    return g;
  }

  function ticketRows() {
    const box = q('rvSheet'), rows = q('rvSheetRows');
    const t = st.ticket;
    if (box) box.hidden = !t?.ok;
    if (!rows || !t?.ok) return;
    const size = t.size;
    const items = [
      ['Symbol', t.symbol], ['Direction', `${t.direction} · ${t.setup}`], ['Order type to choose in F9', t.orderType],
      ['Entry (last closed 1m price)', fmt(t.entry)],
      ['Stop loss', `${fmt(t.stopLoss)} · ${t.stopRule}`], ['Take profit', `${fmt(t.takeProfit)} · ${t.targetRule}`],
      ['Stop distance', fmt(t.stopDistance)], ['Reward : risk', t.rr.toFixed(2)],
      ['Position size', size ? `Risk ${size.riskAmount} (${t.riskPct}% of ${t.balance}) ÷ ${fmt(t.stopDistance)} = ${size.units} units${size.lots !== null ? ` ≈ ${size.lots} lots` : ' · enter the contract size to convert to lots'}` : 'Enter balance and risk % to size the position'],
      ['Range frame', `${t.contextFrame} swing range and ATR`],
    ];
    rows.replaceChildren(...items.map(([label, value]) => { const wrap = el('div'); wrap.append(el('dt', '', label), el('dd', '', value)); return wrap; }));
  }

  function logRows() {
    const review = logReview(st.log);
    text('rvLogSummary', review.unlocked
      ? `Review unlocked: ${review.taken} trades taken from ${review.signals} logged signals.`
      : `${review.signals} signals logged · ${review.taken}/${REVIEW_AFTER_TRADES} trades taken — the review unlocks after ${REVIEW_AFTER_TRADES} trades (${review.remaining} to go).`);
    const box = q('rvReview');
    if (box) {
      box.hidden = !review.unlocked;
      if (review.unlocked) {
        const blocked = Object.entries(review.blockedBy).map(([gate, n]) => `${gate} ${n}`).join(' · ') || 'none';
        box.replaceChildren(
          el('p', '', `Closed ${review.closed}: ${review.wins} win · ${review.losses} loss · ${review.breakeven} breakeven. Actionable signals: ${review.actionable}/${review.signals}.`),
          el('p', '', `Gate blocks across all logged signals: ${blocked}. Trades taken against a BLOCKED verdict: ${review.takenBlocked}.`));
      } else box.replaceChildren();
    }
    const body = q('rvLogRows'); if (!body) return;
    const shown = st.log.slice(0, 25);
    if (!shown.length) { const tr = el('tr'); const td = el('td', '', 'No signals logged yet.'); td.colSpan = 6; tr.append(td); body.replaceChildren(tr); return; }
    body.replaceChildren(...shown.map(row => {
      const tr = el('tr'); tr.dataset.logId = row.id;
      const gates = Object.entries(row.gates || {}).map(([k, v]) => `${k} ${v}`).join(' · ');
      const verdict = row.actionability === 'ACTIONABLE' ? row.verdict : `${row.verdict} (${row.confluenceVerdict} blocked: ${row.reasons.join(', ')})`;
      const taken = el('td');
      if (!row.taken) taken.textContent = 'No';
      else if (row.outcome) taken.textContent = `Yes · ${row.outcome}`;
      else {
        taken.append(el('span', '', 'Yes · result: '));
        for (const outcome of ['win', 'loss', 'breakeven']) { const b = el('button', 'sa-review-mini', outcome); b.type = 'button'; b.dataset.outcome = outcome; b.dataset.logId = row.id; taken.append(b); }
      }
      tr.append(el('td', '', formatEat(row.at)), el('td', '', row.symbol), el('td', '', verdict), el('td', '', gates), el('td', '', Number.isFinite(row.score) ? `${row.score}/100` : '—'), taken);
      return tr;
    }));
  }

  function controls(g) {
    const open = q('rvOpen'); if (!open) return;
    const gated = st.current ? st.model?.gates : null;
    let reason = '';
    if (!gated) reason = 'Waiting for a current seven-timeframe evaluation.';
    else if (!gated.actionable) reason = `No ticket: ${gated.headline} (reasons: ${gated.reasons.join(', ')}).`;
    else if (g.breaker) reason = g.message;
    else if (g.oneTradeBlock) reason = g.message;
    open.disabled = Boolean(reason);
    text('rvStatus', reason || `${gated.setup || gated.verdict} is ACTIONABLE. Review the ticket and complete the checklist before any manual entry.`);
    if (reason && st.ticket) { st.ticket = null; closeModal(); }
  }

  function paint() {
    if (st.disposed) return;
    const gated = st.current ? st.model?.gates : null;
    text('rvHeadline', gated ? `${gated.headline} · Actionability: ${gated.actionability}` : 'Run the seven-timeframe evaluation to check the gates.');
    const head = q('rvHeadline'); if (head) head.dataset.tone = gated ? (gated.actionable ? 'good' : 'warn') : 'muted';
    gateRows();
    const g = guardText();
    controls(g);
    ticketRows();
    logRows();
  }

  /** Called by the analyzer on every MTF paint; cheap when nothing changed. */
  function update(model, symbol, current) {
    st.model = model || null; st.symbol = symbol || ''; st.current = Boolean(current);
    if (st.current && model?.gates) {
      const before = st.log;
      st.log = appendLog(st.log, logEntry({ symbol, model, nowMs: model.generatedAt || now() }));
      if (st.log !== before) saveLog();
      st.logId = st.log.find(row => row.symbol === symbol)?.id || null;
    }
    const key = JSON.stringify([symbol, current, model?.generatedAt || null, model?.verdict, model?.actionability, st.log.length, st.account?.openPositions ?? null]);
    if (key !== st.paintKey) {
      st.paintKey = key; paint();
      if (current && model?.gates) void refreshAccount();
    }
  }

  /* ---------- checklist modal ---------- */
  const modal = q('rvModal'), checklist = q('rvChecklist'), ack = q('rvAck');
  function checklistState() {
    const checked = Object.fromEntries([...(checklist?.querySelectorAll('input[data-check]') || [])].map(box => [box.dataset.check, box.checked]));
    const result = checklistResult(st.ticket, checked);
    if (ack) ack.disabled = !result.ok || guard().blocked;
    text('rvChecklistStatus', guard().blocked ? guard().message : result.ok ? 'All four confirmed. Enter the trade by hand in MT5; this app sends nothing.' : result.reason);
  }
  function openModal() {
    if (!modal || !st.ticket?.ok) return;
    checklist?.replaceChildren(...CHECKLIST_ITEMS.map(item => {
      const li = el('li'); const label = el('label'); const box = doc.createElement('input');
      box.type = 'checkbox'; box.dataset.check = item.id;
      if (item.id === 'c' && st.ticket.rr < 1.5) box.disabled = true;
      label.append(box, el('span', '', ` (${item.id}) ${checklistText(item, st.ticket)}`)); li.append(label); return li;
    }));
    st.opener = doc.activeElement;
    modal.hidden = false;
    checklistState();
    checklist?.querySelector('input')?.focus();
  }
  function closeModal() {
    if (!modal || modal.hidden) return;
    modal.hidden = true;
    if (st.opener && typeof st.opener.focus === 'function') st.opener.focus();
    st.opener = null;
  }

  async function onOpen() {
    const gated = st.current ? st.model?.gates : null;
    if (!gated?.actionable) return;
    await refreshAccount(true);
    if (st.disposed) return;
    const g = guard();
    if (g.blocked) { st.ticket = null; paint(); return; }
    const contract = num(contractInput);
    st.ticket = buildReviewTicket({ symbol: st.symbol, gated, balance: num(balanceInput), riskPct: num(riskInput), contractSize: contract });
    if (!st.ticket.ok) text('rvStatus', st.ticket.reason);
    ticketRows();
  }
  function onInput(event) {
    const t = event.target;
    if (t === balanceInput) st.balanceEdited = true;
    if (t === riskInput) { const v = num(riskInput); if (v && v > 0 && v <= 5) { st.prefs.riskPct = v; savePrefs(); } }
    if (t === contractInput && st.symbol) { const v = num(contractInput); if (v && v > 0) st.prefs.contract[st.symbol] = v; else delete st.prefs.contract[st.symbol]; savePrefs(); }
    if (st.ticket?.ok && [balanceInput, riskInput, contractInput].includes(t)) {
      st.ticket = buildReviewTicket({ symbol: st.symbol, gated: st.model?.gates, balance: num(balanceInput), riskPct: num(riskInput), contractSize: num(contractInput) });
      ticketRows();
    }
  }
  function onAck() {
    const result = checklistResult(st.ticket, Object.fromEntries([...(checklist?.querySelectorAll('input[data-check]') || [])].map(box => [box.dataset.check, box.checked])));
    if (!result.ok || guard().blocked || !st.logId) { checklistState(); return; }
    st.log = markTaken(st.log, st.logId); saveLog();
    st.ticket = null; closeModal(); st.paintKey = ''; paint();
  }
  function onPanelClick(event) {
    const target = event.target;
    if (!(target instanceof doc.defaultView.HTMLElement)) return;
    const outcomeButton = target.closest('button[data-outcome]');
    if (outcomeButton) { st.log = recordOutcome(st.log, outcomeButton.dataset.logId, outcomeButton.dataset.outcome, now()); saveLog(); st.paintKey = ''; paint(); return; }
    if (target.closest('[data-sa="rvChecklistOpen"]')) { openModal(); return; }
    if (target.closest('[data-sa="rvCancel"]')) { closeModal(); return; }
    if (target === modal) closeModal();
  }
  function onKey(event) { if (event.key === 'Escape' && modal && !modal.hidden) { event.preventDefault(); closeModal(); } }
  function onSymbolContract() { if (contractInput) contractInput.value = st.prefs.contract[st.symbol] ? String(st.prefs.contract[st.symbol]) : ''; }

  const openButton = q('rvOpen');
  openButton?.addEventListener('click', onOpen);
  ack?.addEventListener('click', onAck);
  checklist?.addEventListener('change', checklistState);
  panel.addEventListener('input', onInput);
  panel.addEventListener('click', onPanelClick);
  panel.addEventListener('keydown', onKey);
  paint();

  return {
    update(model, symbol, current) { const changed = symbol !== st.symbol; update(model, symbol, current); if (changed) onSymbolContract(); },
    refreshAccount,
    snapshot: () => ({ log: st.log.slice(), ticket: st.ticket, guard: guard(), account: st.account }),
    dispose() {
      st.disposed = true;
      openButton?.removeEventListener('click', onOpen);
      ack?.removeEventListener('click', onAck);
      checklist?.removeEventListener('change', checklistState);
      panel.removeEventListener('input', onInput);
      panel.removeEventListener('click', onPanelClick);
      panel.removeEventListener('keydown', onKey);
    },
  };
}
