/*
 * Text from a broker, a saved record or a restored backup is shown as text.
 * The real escHtml of src/main.js is run here, and the tables that print such
 * values are checked to pass every one of them through it.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';

const main = readFileSync(new URL('../../src/main.js', import.meta.url), 'utf8');
const line = main.split('\n').find((l) => l.startsWith('const escHtml = '));
const escHtml = vm.runInNewContext(line.replace('const escHtml = ', '(').replace(/;\s*$/, ')'));
const slice = (from, to) => { const a = main.indexOf(from); assert.ok(a >= 0, from); const b = main.indexOf(to, a); assert.ok(b > a, to); return main.slice(a, b); };

test('escaped text cannot open a tag or leave a quoted attribute, single or double', () => {
  const attack = `"'><img src=x onerror="window.hit=1"> onx='1`;
  for (const html of [`<b title="${escHtml(attack)}">${escHtml(attack)}</b>`, `<b title='${escHtml(attack)}'>${escHtml(attack)}</b>`]) {
    const { document } = new JSDOM(html).window;
    assert.equal(document.querySelectorAll('img').length, 0);
    assert.deepEqual(document.querySelector('b').getAttributeNames(), ['title']);
    assert.equal(document.querySelector('b').textContent, attack);
  }
  assert.equal(escHtml(null), ''); assert.equal(escHtml(0), '0');
});

test('positions, history, pending orders and automation cards escape every stored or broker value', () => {
  const blocks = {
    positions: slice("  const bin=isBinaryPos(p);\n  const tr=document.createElement('tr');", '    closeCol;\n'),
    history: slice("tr.innerHTML='<td class=\"tiny faint mono\">'+dateStr(h.t)", 'hb.appendChild(tr);'),
    pending: slice('  tbody.innerHTML = mt5PendingOrdersCache.map((o) => {', "  }).join('');"),
    automation: slice("    el.className='bot-card';", "    el.querySelector('.bot-arm')")
  };
  for (const [name, raw] of Object.entries({
    positions: /'\+p\.(?:sym|side|id|profitTarget)\+'/, history: /'\+h\.(?:sym|side)\+'/,
    pending: /\$\{(?:o\.(?:ticket|price_open|sl|tp|symbol|order_type)|env)\b/, automation: /'\+b\.(?:name|desc|type|risk)\+'/
  })) {
    assert.doesNotMatch(blocks[name], raw, name);
    assert.match(blocks[name], /escHtml\(/, name);
  }
});
