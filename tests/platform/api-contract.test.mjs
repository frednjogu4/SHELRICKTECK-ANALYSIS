/*
 * API contract: every /api/... path the browser code calls is served by the
 * Express server (server/, incl. mounted routers) or the Cloudflare Worker.
 * A call to a route that exists nowhere fails silently in the browser (the
 * former /api/market/candles fallback did exactly that), so this test keeps
 * the frontend and the servers in step.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const walk = (dir, ext) => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  if (statSync(path).isDirectory()) return name === 'tests' || name === 'node_modules' ? [] : walk(path, ext);
  return ext.test(name) ? [path] : [];
});
const read = (path) => readFileSync(path, 'utf8');

function frontendCalls() {
  const used = new Map();
  for (const file of walk(join(root, 'src'), /\.(js|ts|tsx)$/)) {
    for (const m of read(file).matchAll(/['`"](\/api\/[A-Za-z0-9_/-]*)/g)) {
      if (!used.has(m[1])) used.set(m[1], new Set());
      used.get(m[1]).add(relative(root, file));
    }
  }
  return used;
}

function serverRoutes() {
  const routes = new Set();
  const files = [...walk(join(root, 'server'), /\.js$/), ...walk(join(root, 'cloudflare'), /\.(js|mjs)$/)];
  for (const file of files) {
    const text = read(file);
    for (const m of text.matchAll(/['`"](\/api\/[A-Za-z0-9_/:.*-]*)['`"]/g)) routes.add(m[1]);
    /* const base='/api/x'; app.get(base+'/y') */
    const base = /const base\s*=\s*'(\/api\/[A-Za-z0-9_/-]+)'/.exec(text);
    if (base) for (const m of text.matchAll(/base\s*\+\s*'(\/[A-Za-z0-9_/:.-]*)'/g)) routes.add(base[1] + m[1]);
  }
  /* Routers mounted under a prefix in server/app.js: app.use('/api/deriv', ..., createDerivRouter(...)) */
  const derivRouter = read(join(root, 'server/derivproxy.js'));
  assert.ok(/app\.use\('\/api\/deriv'[\s\S]{0,400}createDerivRouter\(/.test(read(join(root, 'server/app.js'))), 'deriv router mount found');
  for (const m of derivRouter.matchAll(/\br\.(?:get|post|delete|put)\('(\/[A-Za-z0-9_/:.-]*)'/g)) routes.add('/api/deriv' + m[1]);
  return routes;
}

function served(path, routes) {
  for (const route of routes) {
    if (route === path) return true;
    const pattern = '^' + route.replace(/[.]/g, '\\.').replace(/:[A-Za-z_]+/g, '[^/]+').replace(/\*/g, '.*') + '$';
    if (new RegExp(pattern).test(path)) return true;
    /* a prefix the caller completes at run time, e.g. '/api/sniper/signals/revisions/' + id */
    if (path.endsWith('/') && route.startsWith(path)) return true;
  }
  return false;
}

test('every API path called by the frontend has a server or Worker route', () => {
  const used = frontendCalls();
  const routes = serverRoutes();
  assert.ok(used.size > 40, 'frontend calls found: ' + used.size);
  assert.ok(routes.size > 60, 'server routes found: ' + routes.size);
  const missing = [...used].filter(([path]) => !served(path, routes)).map(([path, files]) => path + ' <- ' + [...files].join(', '));
  assert.deepEqual(missing, [], 'frontend calls without a route:\n' + missing.join('\n'));
});

test('the dead /api/market/candles fallback is gone; history goes through the validated endpoint', () => {
  const main = read(join(root, 'src/main.js'));
  assert.ok(!main.includes('/api/market/candles'));
  const mtf = main.slice(main.indexOf('async function fetchMultiTimeframeCandles('), main.indexOf('function initMtfConfluenceUi('));
  assert.ok(mtf.includes('historyCandles(sym, gran, 220, { acrossClosures: true, browser: false })'));
  const bt = main.slice(main.indexOf('async function runHistoricalStrategyBacktest('), main.indexOf('async function runHistoricalStrategyBacktest(') + 2500);
  assert.ok(bt.includes('historyCandles(sym, gran, 300, { acrossClosures: true, browser: false })'));
  assert.ok(main.includes("const r=await api('/api/history/candles'"), 'historyCandles uses the server-validated route');
});
