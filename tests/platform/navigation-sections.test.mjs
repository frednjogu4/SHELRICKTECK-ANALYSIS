/*
 * Eight-section navigation (src/navmodel.js) — the table, its helpers, and the
 * sidebar markup in index.html built from the same sections. Every specialist
 * page keeps its own view and appears exactly once.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NAV_GROUPS, NAV_LABELS, allViews, groupOf, crumbOf, subnavOf, hashOf, viewFromHash, parseCollapsed } from '../../src/navmodel.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const html = readFileSync(join(root, 'index.html'), 'utf8');
const main = readFileSync(join(root, 'src/main.js'), 'utf8');
const metaBlock = main.slice(main.indexOf('const VIEW_META={'), main.indexOf('};', main.indexOf('const VIEW_META={')));
const META_VIEWS = [...metaBlock.matchAll(/^\s{2}([a-z]+):\[/gm)].map((m) => m[1]);

test('the eight sections, in order', () => {
  assert.deepEqual(NAV_GROUPS.map((g) => g.label), [
    'Overview Dashboard', 'Market Intelligence', 'AI Analysis & Signals', 'Sniper Trading',
    'Trading & Portfolio', 'Trading Tools', 'Intelligence & Reports', 'System Administration'
  ]);
  assert.ok(Object.isFrozen(NAV_GROUPS) && NAV_GROUPS.every((g) => Object.isFrozen(g) && Object.isFrozen(g.views)));
});

test('every page of the app is in exactly one section and nothing else is', () => {
  assert.equal(META_VIEWS.length, 24); // 21 + Risk & Exposure, Performance Analytics, Account Management
  const views = allViews();
  assert.equal(new Set(views).size, views.length, 'no page listed twice');
  assert.deepEqual([...views].sort(), [...META_VIEWS].sort(), 'navigation and VIEW_META list the same pages');
  for (const v of views) assert.ok(NAV_LABELS[v], v + ' has a label');
  assert.deepEqual(Object.keys(NAV_LABELS).sort(), [...views].sort());
});

test('section responsibilities follow the specification', () => {
  const at = (v) => groupOf(v).id;
  for (const v of ['markets', 'state', 'tv', 'watch']) assert.equal(at(v), 'market');
  for (const v of ['signals', 'proscalper']) assert.equal(at(v), 'signals');
  for (const v of ['automation', 'sniper']) assert.equal(at(v), 'sniper');
  for (const v of ['portfolio', 'positions', 'pending', 'history', 'risk', 'analytics', 'accounts', 'trade']) assert.equal(at(v), 'trading');
  for (const v of ['learn', 'gold', 'backtest']) assert.equal(at(v), 'tools');
  for (const v of ['intelligence', 'news']) assert.equal(at(v), 'reports');
  for (const v of ['settings', 'security']) assert.equal(at(v), 'admin');
  assert.equal(groupOf('nothing'), null);
});

test('breadcrumb and sub-navigation', () => {
  assert.equal(crumbOf('overview'), '');
  assert.equal(crumbOf('positions'), 'Trading & Portfolio');
  assert.deepEqual(subnavOf('overview'), []);
  const items = subnavOf('positions');
  assert.deepEqual(items.filter((i) => !i.related).map((i) => i.view), ['portfolio', 'positions', 'pending', 'history', 'risk', 'analytics', 'accounts', 'trade']);
  assert.deepEqual(items.filter((i) => i.current).map((i) => i.view), ['positions']);
  const rel = items.filter((i) => i.related);
  assert.deepEqual(rel.map((i) => [i.view, i.group]), [['learn', 'Trading Tools']]);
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
  assert.deepEqual(parseCollapsed('["tools","tools","admin"]'), ['tools', 'admin']);
  for (const bad of ['', 'x', '{}', '[1,null]', '["nope"]', null, undefined, '"tools"']) assert.deepEqual(parseCollapsed(bad), []);
});

test('index.html sidebar is built from the same eight sections and keeps every page button', () => {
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
      assert.ok(chunk.includes(`data-nav-group-toggle="${g.id}" aria-expanded="true" aria-controls="navGroup-${g.id}"`), g.id + ' header toggles its list');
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

test('main.js routes through the navigation model and keeps the page titles', () => {
  assert.ok(main.includes("from './navmodel.js'"));
  assert.ok(main.includes('syncNavSections(view);'));
  assert.ok(main.includes("window.addEventListener('popstate'"));
  assert.ok(!/innerHTML/.test(main.slice(main.indexOf('function syncNavSections'), main.indexOf('function navRoute'))), 'sub-navigation is built with DOM nodes, not markup strings');
  assert.ok(metaBlock.includes("learn:['Calculator Lab'"));
});
