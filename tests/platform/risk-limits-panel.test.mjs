/*
 * Owner-set risk limits panel (src/risklimitspanel.js) under jsdom with a MOCK bridge command (no bridge,
 * no broker). Owner decision 18 Dec 2026: risk per trade 0.1–5 %, daily loss 1–80 %, one setting for every
 * order path, changes only in the PC app, a RAISE needs the typed phrase with the new value, a lowering
 * applies at once, every change is audited, the 0.10-lot cap stays fixed.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (p) => readFileSync(join(root, p), 'utf8');
const dom = new JSDOM('<!doctype html><html><body><div id="ownerRiskLimitsCard"></div></body></html>', { url: 'http://127.0.0.1:8788/app' });
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'Event']) {
  Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true, writable: true });
}
const { mountRiskLimitsPanel, raisePhrase, isRaise, fmtPct } = await import('../../src/risklimitspanel.js');
const tick = () => new Promise((r) => setTimeout(r, 0));

function reply(over = {}) {
  return { type: 'risk_limits', ok: true, code: 'RISK_LIMITS', message: '', version: 'owner-risk-limits-v1', risk_pct: null, daily_loss_pct: null,
    not_set_means: { manual: { risk_pct: 1, daily_loss_pct: 3 }, automation: { risk_pct: 0.25, daily_loss_pct: 1 } },
    strict_defaults: { risk_pct: 0.25, daily_loss_pct: 1 }, ranges: { risk_pct: [0.1, 5], daily_loss_pct: [1, 80] },
    max_lots_per_order: 0.1, integrity: 'OK', history: [], ...over };
}

let last = null;
function mount({ local = true, replies = [], prompt = () => null, confirm = () => true } = {}) {
  const host = document.getElementById('ownerRiskLimitsCard');
  last?.dispose();
  host.replaceChildren();
  const calls = [], prompts = [], confirms = [], audits = [];
  let state = reply();
  const deps = {
    command: async (payload) => {
      calls.push(payload);
      const next = replies.length ? replies.shift() : null;
      if (typeof next === 'function') return (state = next(payload, state));
      return next || state;
    },
    isLocalApp: () => local,
    prompt: (t) => { prompts.push(t); return prompt(t); },
    confirm: (t) => { confirms.push(t); return confirm(t); },
    audit: (a, d) => audits.push([a, d])
  };
  last = mountRiskLimitsPanel(host, deps);
  return { panel: last, host, calls, prompts, confirms, audits };
}
const setInput = (host, field, v) => { host.querySelector('[data-rl-input="' + field + '"]').value = String(v); };
const apply = async (host, field) => { host.querySelector('[data-rl-apply="' + field + '"]').click(); await tick(); await tick(); };

test('phrase and raise helpers match bridge/ownerlimits.py', () => {
  assert.equal(raisePhrase('daily_loss_pct', 20), 'SET DAILY LOSS 20%');
  assert.equal(raisePhrase('risk_pct', 0.5), 'SET RISK 0.5%');
  assert.equal(raisePhrase('risk_pct', 2.25), 'SET RISK 2.25%');
  assert.equal(fmtPct(80), '80');
  // unset compares with the strictest default (0.25 % / 1 %)
  assert.equal(isRaise('risk_pct', 0.5, reply()), true);
  assert.equal(isRaise('risk_pct', 0.2, reply()), false);
  assert.equal(isRaise('daily_loss_pct', 1, reply()), false);
  assert.equal(isRaise('daily_loss_pct', 20, reply({ daily_loss_pct: 10 })), true);
  assert.equal(isRaise('daily_loss_pct', 5, reply({ daily_loss_pct: 10 })), false);
  const py = read('bridge/ownerlimits.py');
  assert.match(py, /'SET %s %s%%' % \(label, fmt_pct\(value\)\)/);
  assert.match(py, /RISK_RANGE = \(0\.1, 5\.0\)/);
  assert.match(py, /DAILY_RANGE = \(1\.0, 80\.0\)/);
});

test('before the bridge answers the limits read UNVERIFIED and nothing is editable', () => {
  const { host } = mount();
  assert.match(host.textContent, /UNVERIFIED until the local bridge answers/);
  for (const i of host.querySelectorAll('input, button')) assert.equal(i.disabled, true);
});

test('shows what is in force while unset, and the fixed 0.10-lot cap', async () => {
  const { panel, host } = mount();
  await panel.refresh();
  assert.match(host.querySelector('[data-rl="now-risk_pct"]').textContent, /Not set — manual orders 1%, automation 0\.25%/);
  assert.match(host.querySelector('[data-rl="now-daily_loss_pct"]').textContent, /Not set — manual orders 3%, automation 1%/);
  assert.match(host.textContent, /allowed 0\.1% – 5%/);
  assert.match(host.textContent, /allowed 1% – 80%/);
  assert.match(host.textContent, /0\.10-lot cap per manual order stays fixed/);
  assert.equal(host.querySelector('[data-rl-input="daily_loss_pct"]').getAttribute('max'), '80');
  assert.equal(host.querySelector('[data-rl-input="risk_pct"]').getAttribute('max'), '5');
});

test('a raise needs a confirm and the exact typed phrase; the bridge gets the phrase and the change is audited', async () => {
  const { panel, host, calls, prompts, confirms, audits } = mount({
    prompt: () => 'SET DAILY LOSS 20%',
    replies: [null, (p, s) => ({ ...s, daily_loss_pct: p.set.value, code: 'RISK_LIMIT_RAISED', message: 'Daily loss limit raised to 20%.',
      history: [{ field: 'daily_loss_pct', old: null, value: 20, direction: 'RAISE', at: 1800000000 }] })]
  });
  await panel.refresh();
  setInput(host, 'daily_loss_pct', 20);
  await apply(host, 'daily_loss_pct');
  assert.equal(confirms.length, 1);
  assert.match(confirms[0], /Raise daily loss limit to 20%\?.*real money.*lose up to 20% of the account in a single day/s);
  assert.equal(prompts[0], 'Type exactly: SET DAILY LOSS 20%');
  assert.deepEqual(calls.at(-1), { set: { field: 'daily_loss_pct', value: 20, confirm_phrase: 'SET DAILY LOSS 20%' } });
  assert.match(host.querySelector('[data-rl="now-daily_loss_pct"]').textContent, /20% \(set by you\)/);
  assert.match(host.querySelector('[data-rl="msg"]').textContent, /raised to 20%/);
  assert.match(host.querySelector('[data-rl="history"]').textContent, /daily not set → 20% \(raise, /);
  assert.deepEqual(audits, [['RISK_LIMIT_RISK_LIMIT_RAISED', 'daily_loss_pct=20%']]);
});

test('cancelling the confirm or the phrase sends nothing', async () => {
  let m = mount({ confirm: () => false });
  await m.panel.refresh();
  setInput(m.host, 'risk_pct', 2); await apply(m.host, 'risk_pct');
  assert.equal(m.calls.length, 1); assert.equal(m.prompts.length, 0);
  assert.match(m.host.textContent, /Cancelled; nothing changed/);
  m = mount({ prompt: () => null });
  await m.panel.refresh();
  setInput(m.host, 'risk_pct', 2); await apply(m.host, 'risk_pct');
  assert.equal(m.calls.length, 1);
  assert.match(m.confirms[0], /Each trade could lose 2% of equity at its stop/);
});

test('a lowering applies at once (no confirm, no phrase); out-of-range values never reach the bridge', async () => {
  const { panel, host, calls, prompts, confirms } = mount({ replies: [reply({ daily_loss_pct: 30 })] });
  await panel.refresh();
  setInput(host, 'daily_loss_pct', 5); await apply(host, 'daily_loss_pct');
  assert.equal(prompts.length + confirms.length, 0);
  assert.deepEqual(calls.at(-1), { set: { field: 'daily_loss_pct', value: 5, confirm_phrase: null } });
  const before = calls.length;
  for (const [f, v] of [['daily_loss_pct', 81], ['daily_loss_pct', 0.5], ['risk_pct', 5.5], ['risk_pct', 0.05]]) {
    setInput(host, f, v); await apply(host, f);
  }
  assert.equal(calls.length, before);
  assert.match(host.querySelector('[data-rl="msg"]').textContent, /between 0\.1% and 5%/);
});

test('a bridge refusal is shown and audited as refused', async () => {
  const { panel, host, audits } = mount({ prompt: () => 'SET RISK 1%', replies: [null, (p, s) => ({ ...s, ok: false, code: 'RISK_LIMIT_PHRASE_MISMATCH', message: 'Type exactly: SET RISK 1%' })] });
  await panel.refresh();
  setInput(host, 'risk_pct', 1); await apply(host, 'risk_pct');
  assert.match(host.querySelector('[data-rl="msg"]').textContent, /Type exactly: SET RISK 1%/);
  assert.deepEqual(audits, [['RISK_LIMIT_REFUSED', 'risk_pct=1%']]);
});

test('hosted / non-local views are read-only; a damaged journal blocks edits', async () => {
  let m = mount({ local: false });
  await m.panel.refresh();
  assert.match(m.host.textContent, /works only in the PC app/);
  for (const i of m.host.querySelectorAll('input, button')) assert.equal(i.disabled, true);
  m = mount({ replies: [reply({ integrity: 'JOURNAL_INVALID_DEFAULTS_USED' })] });
  await m.panel.refresh();
  assert.match(m.host.textContent, /failed its integrity check, so the strictest defaults \(0\.25% \/ 1%\) apply everywhere/);
  for (const i of m.host.querySelectorAll('input, button')) assert.equal(i.disabled, true);
});

test('a missing limits journal is reported distinctly (REAL_LIMITS_FILE_MISSING), edits stay available locally', async () => {
  const m = mount({ replies: [reply({ integrity: 'REAL_LIMITS_FILE_MISSING' })] });
  await m.panel.refresh();
  assert.match(m.host.textContent, /No risk-limit journal exists on this PC yet \(bridge\/owner_risk_limits\.jsonl is missing\)/);
  assert.match(m.host.textContent, /no owner-set limits are in force/);
  assert.equal(m.host.querySelector('[data-rl="journalMissing"]') !== null, true);
  /* Missing journal is the normal pre-setup state, not damage: local edits remain enabled. */
  for (const i of m.host.querySelectorAll('input, button')) assert.equal(i.disabled, false);
});

test('static wiring: DOM APIs only, mounted in Settings → Risk, PC-only command', () => {
  const src = read('src/risklimitspanel.js');
  assert.doesNotMatch(src, /innerHTML|insertAdjacentHTML|outerHTML|\beval\(|new Function/);
  assert.match(read('index.html'), /<div class="card" id="ownerRiskLimitsCard"[ >]/);
  assert.match(read('index.html'), /data-set-jump="ownerRiskLimitsCard"/);
  assert.match(read('src/controlcentre/sections.tsx'), /LegacySlot ids=\{\['ownerRiskLimitsCard'\]\}/);
  assert.match(read('src/controlcentre/sections.ts'), /ownerRiskLimitsCard: ?'risk'/);
  const main = read('src/main.js');
  assert.match(main, /mountRiskLimitsPanel/);
  assert.match(main, /isCloudflareReadonlyMode\(\)\?Promise\.reject\(new Error\('risk limits live in the PC app bridge/);
  assert.match(read('bridge/mt5_bridge.py'), /"risk_limits": handle_risk_limits/);
});
