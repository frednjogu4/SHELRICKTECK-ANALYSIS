/*
 * Navigation (src/navmodel.js) — the table, its helpers, and the sidebar markup
 * in index.html built from the same sections. Every specialist page keeps its
 * own view and appears exactly once.
 *
 * The master engineering directive of 24 Dec 2026 (phase 4) replaced the eight
 * sections with fifteen platform areas in a fixed order, plus one PC account
 * section the website does not offer. The checks of the old layout were kept and
 * re-pointed; the area order, the PC-only rule, the removed section and the
 * heading/menu agreement are checked in addition.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NAV_GROUPS, NAV_LABELS, allViews, groupOf, crumbOf, subnavOf, hashOf, viewFromHash, parseCollapsed, PLATFORM_AREAS, DEFAULT_COLLAPSED, isPrivateHost, groupVisible } from '../../src/navmodel.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const html = readFileSync(join(root, 'index.html'), 'utf8');
const main = readFileSync(join(root, 'src/main.js'), 'utf8');
const metaBlock = main.slice(main.indexOf('const VIEW_META={'), main.indexOf('};', main.indexOf('const VIEW_META={')));
const META_VIEWS = [...metaBlock.matchAll(/^\s{2}([a-z]+):\[/gm)].map((m) => m[1]);

test('the platform areas in the order of the directive, then the PC account section', () => {
  assert.deepEqual(PLATFORM_AREAS.map((v) => NAV_LABELS[v]), [
    'Market Command Centre', 'Market Overview', 'Market Scanner', 'Signal Analyzer', 'Pro Scalper', 'Sniper Command Centre', 'Sniper Alerts',
    'Watchlist', 'Market Intelligence', 'Strategy Research', 'Charting Centre', 'Economic Calendar', 'Analysis History', 'System Health',
    'Settings and Diagnostics'
  ]);
  assert.deepEqual(NAV_GROUPS.map((g) => g.label), ['Market Command Centre', 'Markets', 'Signals', 'Sniper Intelligence', 'Research', 'History & System', 'PC account']);
  assert.deepEqual(NAV_GROUPS.filter((g) => g.pcOnly).map((g) => g.id), ['pc']);
  assert.equal(NAV_GROUPS.at(-1).id, 'pc', 'the PC account section comes last');
  assert.deepEqual([...DEFAULT_COLLAPSED], ['pc'], 'and is closed until it is opened');
  assert.ok(Object.isFrozen(NAV_GROUPS) && NAV_GROUPS.every((g) => Object.isFrozen(g) && Object.isFrozen(g.views)));
});

test('the menu offers the PC account section on the PC only', () => {
  const pc = NAV_GROUPS.at(-1);
  for (const h of ['localhost', '127.0.0.1', '[::1]', '::1', '192.168.1.20', '10.0.0.4', '172.16.0.9', '172.31.255.1', '169.254.1.1', 'desktop-pc', 'mypc.local', '', undefined]) {
    assert.equal(isPrivateHost(h), true, String(h)); assert.equal(groupVisible(pc, h), true, String(h));
  }
  for (const h of ['cloudflare-staging.frednjogu4.workers.dev', 'shelricktech.com', 'x.up.railway.app', 'x.onrender.com', '8.8.8.8', '172.32.0.1', '192.169.0.1', 'localhost.evil.com', '10.0.0.1.evil.com', '2606:4700::1']) {
    assert.equal(isPrivateHost(h), false, h); assert.equal(groupVisible(pc, h), false, h);
    for (const g of NAV_GROUPS.slice(0, -1)) assert.equal(groupVisible(g, h), true, g.id);
  }
});

test('Reputation is not a section, page, control or style of the platform', () => {
  for (const [name, text] of [['navigation', readFileSync(join(root, 'src/navmodel.js'), 'utf8')], ['index.html', html], ['main.js', main]]) {
    assert.ok(!/reputation/i.test(text), name + ' names no Reputation section');
  }
  assert.equal(groupOf('reputation'), null);
  assert.equal(viewFromHash('#/reputation'), null);
});

test('ChartGPT was removed: no page, menu entry, view or route remains', () => {
  for (const [name, text] of [['navigation', readFileSync(join(root, 'src/navmodel.js'), 'utf8')], ['index.html', html], ['main.js', main]]) {
    assert.ok(!/chartgpt/i.test(text), name + ' names no ChartGPT page');
  }
  assert.equal(groupOf('chartgpt'), null);
  assert.equal(viewFromHash('#/chartgpt'), null);
});

test('every page of the app is in exactly one section and nothing else is', () => {
  assert.equal(META_VIEWS.length, 26); // 24 + Analysis History, System Health
  const views = allViews();
  assert.equal(new Set(views).size, views.length, 'no page listed twice');
  assert.deepEqual([...views].sort(), [...META_VIEWS].sort(), 'navigation and VIEW_META list the same pages');
  for (const v of views) assert.ok(NAV_LABELS[v], v + ' has a label');
  assert.deepEqual(Object.keys(NAV_LABELS).sort(), [...views].sort());
});

test('section responsibilities follow the specification', () => {
  const at = (v) => groupOf(v).id;
  assert.equal(at('overview'), 'overview');
  for (const v of ['state', 'markets']) assert.equal(at(v), 'markets');
  for (const v of ['signals', 'proscalper']) assert.equal(at(v), 'signals');
  for (const v of ['automation', 'sniper']) assert.equal(at(v), 'sniper', 'Sniper is a standalone workspace, not part of Signals');
  for (const v of ['watch', 'intelligence', 'gold', 'tv', 'news']) assert.equal(at(v), 'research');
  for (const v of ['records', 'health', 'settings']) assert.equal(at(v), 'system');
  for (const v of ['portfolio', 'positions', 'pending', 'history', 'risk', 'analytics', 'accounts', 'trade', 'learn', 'backtest', 'security']) assert.equal(at(v), 'pc');
  assert.equal(groupOf('nothing'), null);
});

test('breadcrumb and sub-navigation', () => {
  assert.equal(crumbOf('overview'), '');
  assert.equal(crumbOf('positions'), 'PC account');
  assert.equal(crumbOf('health'), 'History & System');
  assert.equal(crumbOf('records'), 'History & System');
  assert.deepEqual(subnavOf('records').filter((i) => i.current).map((i) => i.view), ['records']);
  assert.deepEqual(subnavOf('overview'), []);
  const items = subnavOf('positions');
  assert.deepEqual(items.filter((i) => !i.related).map((i) => i.view), ['portfolio', 'positions', 'pending', 'history', 'risk', 'analytics', 'accounts', 'trade', 'learn', 'backtest', 'security']);
  assert.deepEqual(items.filter((i) => i.current).map((i) => i.view), ['positions']);
  const rel = items.filter((i) => i.related);
  assert.deepEqual(rel.map((i) => [i.view, i.group]), [['settings', 'History & System']]);
  for (const g of NAV_GROUPS) for (const r of g.related) assert.ok(!g.views.includes(r) && groupOf(r), g.id + ' cross-link ' + r + ' points to another section');
  assert.deepEqual(subnavOf('nothing'), []);
});

test('#/view addresses: only known pages, only the #/ form', () => {
  for (const v of allViews()) { assert.equal(hashOf(v), '#/' + v); assert.equal(viewFromHash(hashOf(v)), v); }
  for (const h of ['', '#', '#positions', '#/', '#/nothing', '#/Positions', '#/positions/x', '#/../settings', '#/positions?x=1', null, undefined, 42]) {
    assert.equal(viewFromHash(h), null, String(h));
  }
  assert.equal(hashOf('nothing'), '');
});

test('remembered collapsed sections: only known ids, never throws', () => {
  assert.deepEqual(parseCollapsed('["pc","pc","system"]'), ['pc', 'system']);
  for (const bad of ['', 'x', '{}', '[1,null]', '["nope"]', null, undefined, '"pc"', '["tools","admin"]']) assert.deepEqual(parseCollapsed(bad), []);
});

test('index.html sidebar is built from the same sections and keeps every page button', () => {
  const nav = html.slice(html.indexOf('<nav class="nav" id="mainNav"'), html.indexOf('</nav>', html.indexOf('<nav class="nav" id="mainNav"')));
  const groupIds = [...nav.matchAll(/<div class="nav-group[^"]*" data-nav-group="([a-z]+)">/g)].map((m) => m[1]);
  assert.deepEqual(groupIds, NAV_GROUPS.map((g) => g.id));
  const buttons = [...nav.matchAll(/class="nav-item[^"]*" data-view="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepEqual(buttons, allViews(), 'buttons appear in section order');
  const chunks = nav.split(/<div class="nav-group[^"]*" data-nav-group=/).slice(1);
  chunks.forEach((chunk, i) => {
    const g = NAV_GROUPS[i];
    assert.deepEqual([...chunk.matchAll(/data-view="([a-z]+)"/g)].map((m) => m[1]), [...g.views], g.id + ' holds its pages');
    if (g.views.length > 1) {
      assert.ok(chunk.includes(`data-nav-group-toggle="${g.id}" aria-expanded="${!DEFAULT_COLLAPSED.includes(g.id)}" aria-controls="navGroup-${g.id}"`), g.id + ' header toggles its list');
      assert.ok(chunk.includes(`id="navGroup-${g.id}" role="group"`));
      assert.ok(chunk.includes('<span>' + g.label.replace('&', '&amp;') + '</span>'));
    } else {
      assert.ok(!chunk.includes('data-nav-group-toggle'), 'a one-page section has no collapsible header');
    }
  });
  for (const v of allViews()) {
    const btn = nav.slice(nav.indexOf(`data-view="${v}"`), nav.indexOf('</button>', nav.indexOf(`data-view="${v}"`)));
    assert.ok(btn.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').includes(NAV_LABELS[v]), v + ' button shows its label');
  }
  assert.equal((html.match(/id="viewSubnav"/g) || []).length, 1);
  assert.equal((html.match(/id="topSection"/g) || []).length, 1);
});

test('the page heading in the top bar is the name the menu uses', () => {
  const titles = Object.fromEntries([...metaBlock.matchAll(/^\s{2}([a-z]+):\['([^']+)'/gm)].map((m) => [m[1], m[2]]));
  for (const v of PLATFORM_AREAS) assert.equal(titles[v], NAV_LABELS[v], v);
  assert.ok(html.includes('id="view-records"') && html.includes('id="analysisHistoryRoot"'));
  assert.ok(html.includes('id="view-health"') && html.includes('id="systemHealthRoot"'));
});

test('main.js routes through the navigation model and keeps the page titles', () => {
  assert.ok(main.includes("from './navmodel.js'"));
  assert.ok(main.includes('syncNavSections(view);'));
  assert.ok(main.includes("window.addEventListener('popstate'"));
  assert.ok(!/innerHTML/.test(main.slice(main.indexOf('function syncNavSections'), main.indexOf('function navRoute'))), 'sub-navigation is built with DOM nodes, not markup strings');
  assert.ok(metaBlock.includes("learn:['Calculator Lab'"));
});

test('the signal review card cannot grow wider than a phone screen (its wide log table scrolls inside it)', () => {
  assert.match(html, /\.sa-review\{display:grid;grid-template-columns:minmax\(0,1fr\);/);
  assert.match(html, /\.sa-review-scroll\{overflow-x:auto\}/);
});
