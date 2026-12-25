#!/usr/bin/env node
/*
 * Full UI audit: opens EVERY page of the built app (dist/) in a real Chromium at desktop, tablet and
 * phone size, with the real Express API behind it, and records what a user would hit:
 *
 *   - uncaught page errors and console errors          - pages that do not open or stay empty
 *   - horizontal overflow, clipped controls            - duplicate element ids
 *   - dead navigation, buttons without a name          - "LIVE" shown while the provider is unavailable
 *
 * Two provider states are exercised:
 *   fixture  every provider answer comes from a deterministic SYNTHETIC candle generator (never a market price)
 *   signals  the same, but EUR/USD and XAU/USD follow a synthetic path that passes the signal gates as a BUY and GBP/USD as a
 *            SELL, so signal cards and the volume estimate can be checked (only with --modes signals)
 *   offline  every provider refuses; the app must show unavailable / empty states and must not invent data
 *
 * With --clicks, every visible button of a page is pressed and every dropdown is changed: an error, a dropdown that
 * loses its choice or a button that changes nothing on the page is reported. Confirm dialogs are dismissed.
 *
 * With --tabs, each Sniper Entry tab is opened, checked and photographed (`<mode>-<size>-automation-<tab>.png`).
 *
 * No broker, provider or account is contacted: external requests are refused by the harness and the bridge
 * WebSocket is refused. Not part of CI (Chromium is not a repo dependency).
 *
 *   mkdir /tmp/br && cd /tmp/br && npm i playwright-core @sparticuz/chromium
 *   SHELRICKTECH_BROWSER_DEPS=/tmp/br node scripts/audit-ui-browser.mjs --out /tmp/ui-audit
 */
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import express from 'express';
import { createApp, configFromEnv } from '../server/app.js';
import { INSTRUMENTS } from '../server/lib/symbols.js';
import { allViews } from '../src/navmodel.js';

const arg = (name, fallback) => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : fallback; };
const out = resolve(arg('out', '/tmp/ui-audit'));
const only = arg('views', '') ? arg('views', '').split(',') : allViews();
const modes = arg('modes', 'fixture,offline').split(',');
const sizes = [['desktop', 1440, 1000], ['tablet', 820, 1100], ['mobile', 390, 844], ['small', 360, 740]].filter(([n]) => arg('sizes', 'desktop,tablet,mobile').split(',').includes(n));
const clicks = process.argv.includes('--clicks');
const tabs = process.argv.includes('--tabs');
const settleMs = Number(arg('settle', '1800'));
const deps = resolve(process.env.SHELRICKTECH_BROWSER_DEPS || '.');
const require = createRequire(join(deps, 'package.json'));
const { chromium } = require('playwright-core');
const { default: pack } = await import(pathToFileURL(join(deps, 'node_modules/@sparticuz/chromium/build/index.js')).href)
  .catch(() => import(pathToFileURL(require.resolve('@sparticuz/chromium')).href));

/* ---------------- deterministic synthetic candles (labelled fixture, never a price) ---------------- */
const BASE = { 'EUR/USD': 1.1, 'GBP/USD': 1.3, 'USD/JPY': 150, 'XAU/USD': 2400, 'XAG/USD': 30, 'BTC/USD': 60000, 'ETH/USD': 3000 };
const byCode = new Map(INSTRUMENTS.filter((i) => i.deriv).map((i) => [i.deriv, i]));
const hash = (s) => [...s].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261);
function closeAt(code, t) {
  const inst = byCode.get(code), base = BASE[inst?.s] || 1.2, h = hash(code) % 1000;
  const w = (p, a) => a * Math.sin((t / p) * 2 * Math.PI + h);
  return base * (1 + w(86400 * 9, 0.012) + w(86400, 0.004) + w(5400, 0.0012) + w(700, 0.0004));
}
export function fixtureCandles(code, gran, count, endSec = Date.now() / 1000) {
  if (SIGNAL_PATH[byCode.get(code)?.s]) return signalCandles(byCode.get(code), gran, count);
  const last = Math.floor(endSec / gran) * gran, rows = [];
  for (let i = count - 1; i >= 0; i--) {
    const time = last - i * gran, open = closeAt(code, time), close = closeAt(code, Math.min(time + gran, endSec));
    const mid = [0.25, 0.5, 0.75].map((f) => closeAt(code, time + gran * f)), pad = open * 0.0001;
    rows.push({ epoch: time, open, close, high: Math.max(open, close, ...mid) + pad, low: Math.min(open, close, ...mid) - pad });
  }
  return rows;
}
/* The path tests/platform/sniper-timeframe-scanner.test.mjs uses: a trend back near its EMA 200 after a pullback. */
const SIGNAL_PATH = modes.includes('signals') ? { 'EUR/USD': 1, 'XAU/USD': 1, 'GBP/USD': -1 } : {};
function signalCandles(inst, gran, count) {
  const last = Math.floor(Date.now() / 1000 / gran) * gran, side = SIGNAL_PATH[inst.s], unit = BASE[inst.s] * 0.0015 * side;
  const path = (i) => 0.13 * i + 1.88 * Math.sin(i / 2.2) + 24.5 * Math.sin(i / 23.2 + 0.64), rows = [];
  for (let i = 401 - count; i <= 400; i++) {
    const open = BASE[inst.s] + unit * (path(i - 1) - path(400)), close = BASE[inst.s] + unit * (path(i) - path(400)), pad = Math.abs(close - open) * 0.3 + 0.08 * Math.abs(unit);
    rows.push({ epoch: last - (400 - i) * gran, open, close, high: Math.max(open, close) + pad, low: Math.min(open, close) - pad });
  }
  return rows;
}
const toRow = (c) => ({ time: c.epoch, open: c.open, high: c.high, low: c.low, close: c.close, volume: 0 });
const quoteOf = (code) => fixtureCandles(code, 60, 1)[0].close;
function derivReply(req) {
  const base = { echo_req: req, req_id: req.req_id };
  if (req.ping) return { ...base, msg_type: 'ping', ping: 'pong' };
  if (req.active_symbols) return { ...base, msg_type: 'active_symbols', active_symbols: [...byCode].map(([code, i]) => ({ underlying_symbol: code, underlying_symbol_name: i.n, market: i.c, submarket: '', exchange_is_open: 1, is_trading_suspended: 0, pip_size: 10 ** -i.d })) };
  const code = req.ticks_history || req.ticks;
  if (!byCode.has(code)) return { ...base, msg_type: 'error', error: { code: 'InvalidSymbol', message: 'Symbol is invalid' } };
  if (req.ticks) return { ...base, msg_type: 'tick', tick: { symbol: code, id: 'fixture-' + code, epoch: Math.floor(Date.now() / 1000), quote: quoteOf(code), pip_size: byCode.get(code).d } };
  return { ...base, msg_type: 'candles', candles: fixtureCandles(code, req.granularity || 60, Math.min(req.count || 100, 5000), req.end && req.end !== 'latest' ? Number(req.end) : undefined) };
}

/* The PC page starts update checks by itself; this keeps the real updater away from the checkout. */
process.env.AURUM_UPDATE_SANDBOX = '1';
const store = { listSignals: () => [], statsToday: () => ({ cost: 0, calls: 0 }), getActive: () => null, addSignal() {}, flush() {} };
const refuse = async () => { throw new Error('HARNESS_PROVIDER_OFFLINE'); };

async function startServer(mode) {
  const code = (s) => INSTRUMENTS.find((i) => i.s === s)?.deriv;
  const feed = mode !== 'offline' ? {
    symbols: Object.fromEntries(INSTRUMENTS.map((i) => [i.s, i.deriv])),
    fetchCandles: async (s, g, n) => { if (!code(s)) throw new Error('no fixture'); return fixtureCandles(code(s), g, n).map(toRow); },
    fetchCandlesByCode: async (c, g, n) => fixtureCandles(c, g, n).map(toRow),
    fetchActiveSymbols: async () => derivReply({ active_symbols: 'brief' }).active_symbols.map((s) => ({ code: s.underlying_symbol, name: s.underlying_symbol_name, market: s.market, submarket: '', subgroup: '', symbolType: '', pipSize: s.pip_size, open: true, suspended: false })),
    fetchTickByCode: async (c) => ({ code: c, quote: quoteOf(c), epoch: Math.floor(Date.now() / 1000) }),
  } : { symbols: {}, fetchCandles: refuse, fetchCandlesByCode: refuse, fetchActiveSymbols: refuse, fetchTickByCode: refuse };
  const realFetch = globalThis.fetch;
  globalThis.fetch = (u, o) => (/^http:\/\/127\.0\.0\.1/.test(String(u?.url || u)) ? realFetch(u, o) : refuse());
  const app = createApp({ store, feed, config: { ...configFromEnv({}), localApiToken: 'ui-audit-harness-token', localScanRatePerMin: 5000, backtestRatePerMin: 5000 } });
  app.use(express.static(arg('dist', 'dist')));
  const server = createServer(app);
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

/* What the page itself reports about its current state. Runs in the browser. */
function inspect(view) {
  const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };
  const section = [...document.querySelectorAll('section.view, .view')].find((el) => el.classList.contains('active') && visible(el)) || document.querySelector('main') || document.body;
  const ids = {}; document.querySelectorAll('[id]').forEach((el) => { ids[el.id] = (ids[el.id] || 0) + 1; });
  const name = (b) => (b.getAttribute('aria-label') || b.title || b.textContent || '').trim();
  /* Controls that stick out of the screen without a scrolling parent to reach them. */
  const reachable = (el) => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowX) && p.scrollWidth > p.clientWidth) return true; return false; };
  const clipped = [...section.querySelectorAll('button,select,input,a')].filter(visible).filter((el) => { const r = el.getBoundingClientRect(); return (r.right > innerWidth + 3 || r.left < -3) && !reachable(el); });
  const text = section.innerText || '';
  return {
    view, section: section.id || section.className, textLength: text.trim().length,
    overflowX: document.documentElement.scrollWidth - innerWidth,
    duplicateIds: Object.entries(ids).filter(([, n]) => n > 1).map(([id]) => id),
    unnamedButtons: [...section.querySelectorAll('button')].filter(visible).filter((b) => !name(b)).map((b) => b.outerHTML.slice(0, 120)),
    clipped: clipped.map((el) => (el.id || name(el) || el.outerHTML).slice(0, 60)),
    badText: (text.match(/\b(NaN|undefined|Infinity|\[object Object\])\b/g) || []).slice(0, 5),
    liveLabels: (text.match(/[^\n]*\bLIVE\b[^\n]*/g) || []).slice(0, 8),
    activeNav: document.querySelectorAll(`[data-view="${view}"].active,[data-view="${view}"][aria-current]`).length,
  };
}

/* Press every button and change every dropdown of the open page. Elements are found again by position each time,
   because a press may redraw the page. */
async function exercise(page, view, tab = '') {
  const dead = [], lost = [], seen = new Set();
  const home = async () => { await page.keyboard.press('Escape'); await page.evaluate((v) => { if (location.hash !== '#/' + v) location.hash = '#/' + v; }, view); if (tab) await page.$eval('#seTab-' + tab, (n) => n.getAttribute('aria-selected') === 'true' || n.click()).catch(() => {}); };
  const scan = () => page.evaluate((inTab) => {
    const section = [...document.querySelectorAll('.view.active')][0] || document.body;
    window.__auditMutations = 0;
    window.__auditObserver?.disconnect();
    window.__auditObserver = new MutationObserver((list) => { window.__auditMutations += list.length; });
    window.__auditObserver.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
    const label = (el) => (el.id || el.getAttribute('aria-label') || el.textContent || el.title || '').trim().replace(/\s+/g, ' ').slice(0, 60);
    const show = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const controls = [...section.querySelectorAll('button,select')].filter((el) => show(el) && !el.disabled && !(inTab && el.getAttribute('role') === 'tab'));
    controls.forEach((el, i) => el.setAttribute('data-audit-i', String(i)));
    return controls.map((el, i) => ({ i, tag: el.tagName, label: label(el), pressed: el.getAttribute('aria-pressed') === 'true' || el.getAttribute('aria-selected') === 'true' || el.classList.contains('active') || el.classList.contains('on') }));
  }, tab);
  for (let round = 0; round < 90; round++) {
    const next = (await scan()).find((c) => !seen.has(c.tag + c.label) && !/log ?out|sign ?out|lock/i.test(c.label));
    if (!next) break;
    seen.add(next.tag + next.label);
    const press = (target, pause) => page.evaluate(async ([i, tag, pauseMs]) => {
      const el = document.querySelector(`[data-audit-i="${i}"]`); if (!el) return { gone: true };
      const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
      const hash = location.hash;
      window.__auditObserver.takeRecords(); window.__auditMutations = 0;
      if (tag === 'SELECT') {
        const option = [...el.options].find((o) => !o.disabled && o.value !== el.value); if (!option) return { ok: true };
        const id = el.id, want = option.value; el.value = want;
        el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); await wait(450);
        const again = el.isConnected ? el : id && document.getElementById(id);
        return { ok: true, lost: again ? again.value !== want : false };
      }
      el.click(); await wait(pauseMs);
      return { ok: true, changed: window.__auditMutations > 0 || location.hash !== hash };
    }, [target.i, target.tag, pause]).catch((e) => ({ error: e.message.slice(0, 160) }));
    let result = await press(next, 220);
    /* A redraw between finding and pressing can swallow one press; only a button that does nothing twice is reported. */
    if (result.changed === false && !next.pressed) {
      const again = (await scan()).find((c) => c.tag === next.tag && c.label === next.label);
      if (again && !again.pressed) result = await press(again, 900); else result = { ok: true };
    }
    if (result.lost) lost.push(next.label);
    if (next.tag === 'BUTTON' && result.changed === false && !next.pressed) dead.push(next.label);
    await home();
  }
  return { pressed: seen.size, dead, lost };
}

await mkdir(out, { recursive: true });
const report = { scope: 'Real Chromium, real Express API, SYNTHETIC fixture candles or refused providers. No provider, broker or account contacted.', results: [] };
const browser = await chromium.launch({ executablePath: await pack.executablePath(), args: pack.args, headless: true });
try {
  for (const mode of modes) {
    const { server, base } = await startServer(mode);
    for (const [size, width, height] of sizes) {
      const context = await browser.newContext({ viewport: { width, height }, serviceWorkers: 'block', isMobile: size === 'mobile', hasTouch: size !== 'desktop' });
      await context.route('**/*', (route) => (route.request().url().startsWith(base) || /^(data|blob):/.test(route.request().url()) ? route.continue() : route.abort()));
      await context.routeWebSocket(/.*/, (ws) => {
        if (mode === 'offline' || !ws.url().includes('derivws.com')) { ws.close({ code: 1011 }); return; }
        const timers = [];
        ws.onMessage((raw) => {
          const req = JSON.parse(raw);
          ws.send(JSON.stringify(derivReply(req)));
          if (req.ticks && req.subscribe) timers.push(setInterval(() => { try { ws.send(JSON.stringify(derivReply(req))); } catch { /* closed */ } }, 1500));
        });
        ws.onClose(() => timers.forEach(clearInterval));
      });
      const page = await context.newPage();
      let sink = [];
      page.on('dialog', (d) => { d.dismiss().catch(() => {}); });
      page.on('pageerror', (e) => sink.push('pageerror: ' + (e.stack || e.message).slice(0, 400)));
      page.on('console', (m) => { if (m.type() === 'error' && !/net::ERR|Failed to load resource|WebSocket connection/.test(m.text())) sink.push('console: ' + m.text().slice(0, 300)); });
      await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.__aurumAppStarted === true, null, { timeout: 20000 });
      if (!(await page.$eval('#appShell', (n) => n.classList.contains('ready')))) await page.$eval('#guestBtn', (n) => n.click());
      await page.waitForTimeout(settleMs);
      for (const view of only) {
        const t0 = Date.now();
        await page.evaluate((v) => { location.hash = '#/' + v; }, view);
        await page.waitForTimeout(settleMs);
        const row = await page.evaluate(inspect, view);
        /* Main-thread stall: how late a 50 ms timer fires on the settled page. */
        row.stallMs = await page.evaluate(() => new Promise((ok) => { let worst = 0, last = performance.now(), n = 0; const t = setInterval(() => { const now = performance.now(); worst = Math.max(worst, now - last - 50); last = now; if (++n === 20) { clearInterval(t); ok(Math.round(worst)); } }, 50); }));
        if (clicks && !tabs) row.controls = await exercise(page, view);
        Object.assign(row, { mode, size, ms: Date.now() - t0, errors: sink }); sink = [];
        report.results.push(row);
        await page.screenshot({ path: join(out, `${mode}-${size}-${view}.png`), fullPage: false });
        const shots = [];
        /* --tabs: every Sniper Entry tab, with the strongest signal card open and the whole tab in the picture. */
        if (tabs && view === 'automation') for (const tab of await page.$$eval('#view-automation [role=tab]', (n) => n.map((x) => x.dataset.seTab))) {
          await page.$eval('#seTab-' + tab, (n) => n.click());
          await page.waitForTimeout(settleMs);
          if (tab === 'scanner') { await page.$eval('[data-ssc-focus]', (n) => n.click()).catch(() => sink.push('no signal card to open')); await page.waitForTimeout(settleMs); }
          const state = await page.evaluate(inspect, view);
          Object.assign(state, { view: view + ':' + tab, mode, size, ms: 0, stallMs: 0, errors: sink }); sink = [];
          report.results.push(state);
          if (clicks) shots.push([state, tab]);
          /* The sticky header and tab bar would float over a tall picture. */
          await page.evaluate(() => { document.querySelectorAll('.topbar,.se-tabs').forEach((n) => { n.style.position = 'relative'; }); });
          await page.locator('#sniperDashboard').screenshot({ path: join(out, `${mode}-${size}-${view}-${tab}.png`) });
        }
        for (const [state, tab] of shots) {
          await page.$eval('#seTab-' + tab, (n) => n.click());
          state.controls = await exercise(page, view, tab);
          state.errors.push(...sink); sink = [];
        }
      }
      await context.close();
    }
    server.closeAllConnections?.(); server.close();
  }
} finally { await browser.close(); }

const bad = report.results.filter((r) => r.errors.length || r.overflowX > 2 || r.duplicateIds.length || r.unnamedButtons.length || r.clipped.length || r.badText.length || r.textLength < 40 || r.controls?.dead.length || r.controls?.lost.length || (r.mode === 'offline' && r.liveLabels.length));
await writeFile(join(out, 'report.json'), JSON.stringify(report, null, 2));
for (const r of bad) console.log(JSON.stringify({ at: `${r.mode}/${r.size}/${r.view}`, ...(r.errors.length && { errors: r.errors }), ...(r.overflowX > 2 && { overflowX: r.overflowX }), ...(r.duplicateIds.length && { dup: r.duplicateIds }), ...(r.unnamedButtons.length && { unnamed: r.unnamedButtons }), ...(r.clipped.length && { clipped: r.clipped }), ...(r.badText.length && { badText: r.badText }), ...(r.textLength < 40 && { empty: r.textLength }), ...(r.controls?.dead.length && { noEffect: r.controls.dead }), ...(r.controls?.lost.length && { dropdownLost: r.controls.lost }), ...(r.mode === 'offline' && r.liveLabels.length && { live: r.liveLabels }) }));
if (clicks) console.log(`${report.results.reduce((n, r) => n + (r.controls?.pressed || 0), 0)} buttons and dropdowns exercised.`);
console.log(`${report.results.length} page states checked, ${bad.length} with findings. Worst main-thread stall ${Math.max(...report.results.map((r) => r.stallMs))} ms.`);
process.exit(bad.length ? 1 : 0);
