/**
 * Owner-set risk limits panel (owner decision, 18 Dec 2026).
 *
 * The owner sets, in the PC-local app:
 *   - risk per trade      0.1% – 5%   (% of equity at the stop)
 *   - daily loss limit    1%  – 80%   (no new entries for the rest of the UTC day once reached)
 * One setting for manual / Market-execution orders, REAL automation and Sniper AUTO (DEMO and REAL).
 * The 0.10-lot cap per manual order is fixed and not part of this setting.
 *
 * The bridge (bridge/ownerlimits.py) is the only authority: it validates the range, requires the exact
 * typed phrase to RAISE a limit (e.g. "SET DAILY LOSS 20%"), applies a lower value at once, journals every
 * change and answers with the limits now in force. This panel only shows that answer and forwards the
 * owner's input; it never decides or stores a limit itself.
 */

const FIELDS = {
  risk_pct: { label: 'Risk per trade', unit: '% of equity at the stop', min: 0.1, max: 5, step: 0.05, phraseWord: 'RISK' },
  daily_loss_pct: { label: 'Daily loss limit', unit: '% of the day’s starting balance', min: 1, max: 80, step: 0.5, phraseWord: 'DAILY LOSS' }
};

export function fmtPct(v) {
  const n = Number(v);
  return Number.isFinite(n) ? String(Math.round(n * 100) / 100) : 'N/A';
}

/** The exact phrase the bridge expects for a raise (bridge/ownerlimits.py confirm_phrase). */
export function raisePhrase(field, value) {
  const f = FIELDS[field];
  return f ? 'SET ' + f.phraseWord + ' ' + fmtPct(value) + '%' : '';
}

/** Is `value` a raise compared with the limit in force (an unset value compares with the strictest default)? */
export function isRaise(field, value, snap) {
  const current = snap && typeof snap[field] === 'number' ? snap[field] : (snap?.strict_defaults?.[field] ?? (field === 'risk_pct' ? 0.25 : 1));
  return Number(value) > current + 1e-9;
}

function el(doc, tag, attrs = {}, kids = []) {
  const n = doc.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k === 'text') n.textContent = String(v);
    else n.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids) if (c) n.append(c);
  return n;
}

/**
 * deps: { command(payload) -> bridge reply, isLocalApp() -> bool, prompt(text) -> string|null,
 *         confirm(text) -> bool, audit?(action, detail) }
 */
export function mountRiskLimitsPanel(root, deps) {
  if (!root) throw new Error('Risk limits panel root missing.');
  let snap = null, msg = '', tone = 'muted', busy = false, disposed = false;

  function inForce(field) {
    if (!snap) return 'UNVERIFIED';
    if (typeof snap[field] === 'number') return fmtPct(snap[field]) + '% (set by you)';
    const m = snap.not_set_means?.manual?.[field], a = snap.not_set_means?.automation?.[field];
    return 'Not set — manual orders ' + fmtPct(m) + '%, automation ' + fmtPct(a) + '%';
  }

  function render() {
    if (disposed) return;
    const d = root.ownerDocument;
    const local = deps.isLocalApp();
    const bad = !!snap && snap.integrity === 'JOURNAL_INVALID_DEFAULTS_USED';
    const missing = !!snap && snap.integrity === 'REAL_LIMITS_FILE_MISSING';
    const editable = local && !!snap && !bad && !busy;
    const hist = Array.isArray(snap?.history) ? snap.history.slice(-5).reverse() : [];
    const rows = Object.entries(FIELDS).map(([k, f]) => el(d, 'div', { class: 'set-row', 'data-rl-row': k }, [
      el(d, 'div', {}, [
        el(d, 'div', { class: 't', text: f.label }),
        el(d, 'div', { class: 'd', text: f.unit + ' · allowed ' + f.min + '% – ' + f.max + '%' }),
        el(d, 'div', { class: 'd' }, [el(d, 'b', { 'data-rl': 'now-' + k, text: inForce(k) })])
      ]),
      el(d, 'span', { style: 'display:flex;gap:6px;align-items:center' }, [
        el(d, 'input', { class: 'input mono', style: 'width:90px', type: 'number', 'data-rl-input': k, min: f.min, max: f.max, step: f.step,
          value: snap && typeof snap[k] === 'number' ? snap[k] : '', disabled: !editable, 'aria-label': f.label + ' %' }),
        d.createTextNode('%'),
        el(d, 'button', { type: 'button', class: 'btn sm', 'data-rl-apply': k, disabled: !editable, text: 'Apply' })
      ])
    ]));
    root.replaceChildren(...[
      el(d, 'div', { class: 'card-head' }, [el(d, 'h3', { text: 'Risk limits (you set them)' })]),
      el(d, 'p', { class: 'd', style: 'margin:0 0 8px', text: 'One setting for manual and Market-execution orders, REAL automation and Sniper AUTO (DEMO and REAL). '
        + 'Raising a limit needs a typed confirmation; lowering applies at once. The bridge enforces it before every order. '
        + 'The 0.10-lot cap per manual order stays fixed.' }),
      snap ? null : el(d, 'div', { class: 'd', 'data-rl': 'unverified', text: 'Limits are UNVERIFIED until the local bridge answers.' }),
      bad ? el(d, 'div', { class: 'd t-bad', 'data-rl': 'integrity', text: 'The risk-limit journal failed its integrity check, so the strictest defaults (0.25% / 1%) apply everywhere. Restore or remove bridge/owner_risk_limits.jsonl to change them.' }) : null,
      missing ? el(d, 'div', { class: 'd', 'data-rl': 'journalMissing', text: 'No risk-limit journal exists on this PC yet (bridge/owner_risk_limits.jsonl is missing), so no owner-set limits are in force: the per-path defaults shown below apply, and any raise needs the typed confirmation. The journal is created the first time a limit is set in the PC app.' }) : null,
      ...rows,
      local ? null : el(d, 'div', { class: 'd', 'data-rl': 'pcOnly', text: 'Changing limits works only in the PC app (http://127.0.0.1:8788/app). This view is read-only.' }),
      el(d, 'div', { class: 'd t-' + tone, 'data-rl': 'msg', role: 'status', text: msg }),
      hist.length ? el(d, 'div', { class: 'd', 'data-rl': 'history', text: 'Recent changes: ' + hist.map((h) => (h.field === 'risk_pct' ? 'risk ' : 'daily ')
        + (h.old == null ? 'not set' : fmtPct(h.old) + '%') + ' → ' + fmtPct(h.value) + '% (' + String(h.direction).toLowerCase() + ', '
        + new Date(h.at * 1000).toISOString().slice(0, 16).replace('T', ' ') + ' UTC)').join(' · ') }) : null
    ].filter(Boolean));
  }

  async function refresh() {
    try {
      const r = await deps.command({});
      if (r?.type === 'risk_limits') snap = r;
      else { snap = null; msg = r?.message || 'The bridge did not report the risk limits.'; tone = 'bad'; }
    } catch (e) { snap = null; msg = 'Risk limits UNVERIFIED: ' + (e?.message || e); tone = 'bad'; }
    render();
  }

  async function apply(field) {
    if (busy || !snap || !deps.isLocalApp()) return;
    const input = root.querySelector('[data-rl-input="' + field + '"]');
    const value = Number(input?.value);
    const f = FIELDS[field];
    if (!Number.isFinite(value) || value < f.min || value > f.max) { msg = f.label + ' must be between ' + f.min + '% and ' + f.max + '%.'; tone = 'bad'; render(); return; }
    let phrase = null;
    if (isRaise(field, value, snap)) {
      const want = raisePhrase(field, value);
      const big = field === 'daily_loss_pct' && value > 10 ? ' You could lose up to ' + fmtPct(value) + '% of the account in a single day.' : field === 'risk_pct' && value > 1 ? ' Each trade could lose ' + fmtPct(value) + '% of equity at its stop.' : '';
      if (!deps.confirm('Raise ' + f.label.toLowerCase() + ' to ' + fmtPct(value) + '%? This applies to manual orders, REAL automation and Sniper AUTO, including real money.' + big)) { msg = 'Cancelled; nothing changed.'; tone = 'muted'; render(); return; }
      phrase = deps.prompt('Type exactly: ' + want);
      if (phrase == null) { msg = 'Cancelled; nothing changed.'; tone = 'muted'; render(); return; }
    }
    busy = true; msg = 'Sending to the bridge…'; tone = 'muted'; render();
    try {
      const r = await deps.command({ set: { field, value, confirm_phrase: phrase } });
      if (r?.type === 'risk_limits') snap = r;
      msg = r?.message || (r?.ok ? 'Saved.' : 'Refused; nothing changed.');
      tone = r?.ok ? 'good' : 'bad';
      deps.audit?.('RISK_LIMIT_' + (r?.ok ? r.code : 'REFUSED'), field + '=' + fmtPct(value) + '%');
    } catch (e) { msg = 'Not confirmed by the bridge: ' + (e?.message || e) + ' — refresh before trying again.'; tone = 'bad'; }
    busy = false; render();
  }

  function onClick(e) {
    const btn = e.target?.closest?.('[data-rl-apply]');
    if (btn && root.contains(btn)) void apply(btn.getAttribute('data-rl-apply'));
  }
  root.addEventListener('click', onClick);
  render();
  return {
    refresh,
    snapshot: () => snap,
    dispose() { disposed = true; root.removeEventListener('click', onClick); }
  };
}
