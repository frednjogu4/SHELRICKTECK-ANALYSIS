import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { initSettingsPanels } from '../../src/tradingcommand.js';

test('Settings exposes central scanner automation and persists changes to the scanner contract', () => {
  const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  const dom = new JSDOM(html, { url: 'https://settings-automation.test/' });
  try {
    const { window } = dom;
    const { document } = window;
    const panels = initSettingsPanels(document);
    assert.ok(panels);
    assert.equal(panels.select('settingsAutomationCard'), true);

    const card = document.getElementById('settingsAutomationCard');
    assert.ok(card);
    assert.equal(card.hidden, false);
    assert.match(card.textContent, /ANALYSIS ONLY/);
    assert.match(card.textContent, /2H · not implemented/);
    assert.match(card.textContent, /Automatic simulated BUY\/SELL entry.*not enabled/s);

    const events = [];
    window.addEventListener('shelricktech:scanner-settings-change', event => events.push(event.detail));
    const autoScan = card.querySelector('[data-scanner-setting="autoScan"]');
    autoScan.checked = false;
    autoScan.dispatchEvent(new window.Event('change', { bubbles: true }));

    const interval = card.querySelector('[data-scanner-setting="intervalSec"]');
    interval.value = '300';
    interval.dispatchEvent(new window.Event('change', { bubbles: true }));

    const saved = JSON.parse(window.localStorage.getItem('shelricktech-market-scanner-settings-v1'));
    assert.equal(saved.automation.autoScan, false);
    assert.equal(saved.automation.autoDetect, true);
    assert.equal(saved.intervalSec, 300);
    assert.equal(events.length, 2);
    assert.equal(events[0].automation.autoScan, false);
    assert.equal(events[1].intervalSec, 300);

    assert.equal(card.querySelector('[data-scanner-setting="autoBuy"]'), null);
    assert.equal(card.querySelector('[data-scanner-setting="autoSell"]'), null);
  } finally {
    dom.window.close();
  }
});
