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
import { safeHeadlineLink } from '../../server/lib/news.js';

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

test('Gold headlines render only HTTP(S) links and escape titles from untrusted API data', () => {
  const dom = new JSDOM('<div id="goldHeadlines"></div>');
  const { document } = dom.window;
  const safeLine = main.split('\n').find((l) => l.startsWith('const safeHref='));
  const matchLine = main.split('\n').find((l) => l.startsWith('const GOLD_NEWS_MATCH='));
  const safeHref = vm.runInNewContext(safeLine.replace('const safeHref=', '(').replace(/;\s*$/, ')'), { safeHeadlineLink });
  const GOLD_NEWS_MATCH = vm.runInNewContext(matchLine.replace('const GOLD_NEWS_MATCH=', '(').replace(/;\s*$/, ')'));
  const context = { $: (s) => document.querySelector(s), escHtml, safeHref, GOLD_NEWS_MATCH, goldHeadlineError: '', goldHeadlineItems: [
    { title: 'Gold unsafe', link: 'javascript:alert(1)' }, { title: 'Gold encoded', link: 'javascript&#58;alert(1)' },
    { title: 'Gold data', link: 'data:text/html,hello' }, { title: 'Gold <script>title</script>', link: 'https://example.test/story?a=1&b=2' }
  ] };
  vm.runInNewContext(slice('function renderGoldHeadlines(){', 'async function refreshGoldNews('), context);
  context.renderGoldHeadlines();
  const anchors = [...document.querySelectorAll('#goldHeadlines a')];
  assert.deepEqual(anchors.map((a) => a.getAttribute('href')), ['#', '#', '#', 'https://example.test/story?a=1&b=2']);
  assert.equal(anchors[3].textContent, 'Gold <script>title</script>');
  assert.equal(document.querySelector('script'), null);
  assert.ok(anchors.every((a) => a.target === '_blank' && a.rel === 'noopener'));
  dom.window.close();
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
