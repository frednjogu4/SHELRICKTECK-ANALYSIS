#!/usr/bin/env node
// Offline telemetry acceptance only. All broker/feed/socket traffic is blocked.
import { createRequire } from 'node:module';
import { resolve, join, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { mkdir, writeFile } from 'node:fs/promises';
const require = createRequire(join(resolve(process.env.SHELRICKTECH_BROWSER_DEPS || '.'), 'package.json'));
const puppeteer = require('puppeteer-core');
const { default: chromium } = await import(pathToFileURL(resolve(dirname(require.resolve('@sparticuz/chromium')), '../esm/index.js')).href);
const base = process.env.SHELRICKTECH_BROWSER_URL || 'http://127.0.0.1:4180/';
const output = resolve('docs/screenshots/sniper-loop'); await mkdir(output, { recursive: true });
const report = { scope: 'Offline Chromium telemetry fixtures only. No real trades, broker connections or fills. All external traffic blocked.', checks: [], errors: [] };
const browser = await puppeteer.launch({ executablePath: await chromium.executablePath(), args: [...chromium.args, '--no-sandbox'], headless: true });
try {
  for (const [name, width, height, available] of [['desktop-fixture', 1440, 1000, true], ['mobile-fixture', 390, 844, true], ['mobile-unavailable', 390, 844, false]]) {
    const page = await browser.newPage(); await page.setViewport({ width, height });
    page.on('pageerror', e => report.errors.push({ name, error: e.message })); let stopped = false;
    const fixture = () => ({ contract: 'sniper-loop-v1', enabled: !stopped, phase: stopped ? 'RECONCILE_REQUIRED' : 'MONITORING',
      reason: 'TEST_FIXTURE_NOT_A_LIVE_TRADE', serverTime: Date.now(), nextCheckAt: Date.now() + 2000,
      completedCycles: 2, sessionProfitUsd: 5.95, active: { symbol: 'TEST XAUUSD', direction: 'SELL', timeframe: 'M5', entryPrice: 2000, entryAt: Date.now() - 60000, netProfitUsd: 1.5, targetUsd: 3 },
      best: { symbol: 'TEST XAUUSD', direction: 'SELL', timeframe: 'M5', strength: 92 }, notice: 'TEST FIXTURE ONLY — not live execution. Target fill is not guaranteed.' });
    await page.setRequestInterception(true); page.on('request', r => {
      const url = new URL(r.url());
      if (url.origin === new URL(base).origin && !url.pathname.startsWith('/api')) return r.continue();
      if (available && url.pathname === '/api/sniper/loop') return r.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(fixture()) });
      if (available && url.pathname === '/api/sniper/loop/stop') { stopped = true; return r.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: fixture() }) }); }
      return r.abort();
    });
    await page.evaluateOnNewDocument(() => Object.defineProperty(window, 'WebSocket', { value: undefined, configurable: true }));
    await page.goto(base, { waitUntil: 'domcontentloaded' }); await page.waitForFunction(() => window.__aurumAppStarted === true, { timeout: 15000 });
    if (!await page.$eval('#appShell', n => n.classList.contains('ready'))) await page.$eval('#guestBtn', n => n.click());
    await page.evaluate(() => { const label = document.createElement('div'); label.textContent = 'OFFLINE TELEMETRY FIXTURE — NO LIVE TRADES / NO ORDERS'; label.style.cssText = 'position:fixed;bottom:0;left:0;right:0;padding:8px;background:#382800;color:#ffe099;font-size:11px;z-index:9999;text-align:center'; document.body.append(label); });
    for (const [view, selector] of [['overview', '#dashboardSniperLoopPanel'], ['automation', '#sniperLoopPanel']]) {
      await page.$eval(`[data-view="${view}"]`, n => n.click());
      await page.$eval(`${selector} [data-loop="refresh"]`, n => n.click());
      if (available) await page.waitForFunction(sel => document.querySelector(`${sel} [data-loop="trade"]`).textContent.includes('TEST XAUUSD'), { timeout: 10000 }, selector);
      report.checks.push(await page.evaluate(({ name, view, selector, available }) => {
        const root = document.querySelector(selector), text = k => root.querySelector(`[data-loop="${k}"]`).textContent;
        return { name, view, visible: root.getBoundingClientRect().width > 0, noOverflow: document.documentElement.scrollWidth <= innerWidth + 2,
          stateCorrect: available ? /ON/.test(text('state')) : text('state') === 'UNAVAILABLE',
          telemetryCorrect: !available || (text('trade').includes('SELL') && text('profit').includes('$1.50 / $3.00') && text('cycles').includes('2 cycles')),
          entryNotPromised: !available || text('countdown').includes('conditional'), executionStillDisabled: document.getElementById('sniperExecToggle').disabled };
      }, { name, view, selector, available }));
      await page.$eval(selector, n => n.scrollIntoView({ block: 'center' })); await page.screenshot({ path: join(output, `${name}-${view}.png`) });
    }
    if (available) {
      await page.$eval('#sniperLoopPanel [data-loop="stop"]', n => n.click());
      await page.waitForFunction(() => document.querySelector('#sniperLoopPanel [data-loop="state"]').textContent.startsWith('OFF'), { timeout: 5000 });
      report.checks.push({ name, backendOffConfirmed: stopped });
    }
    await page.close();
  }
} finally { await browser.close(); }
const failed = report.checks.filter(c => Object.values(c).some(v => v === false));
await writeFile(join(output, 'verification.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ checks: report.checks.length, failed, errors: report.errors }, null, 2));
if (failed.length || report.errors.length) process.exitCode = 1;
