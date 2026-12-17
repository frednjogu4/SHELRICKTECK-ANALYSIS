/*
 * Phase 3 A — the shared quote store (src/quotes.js) and its wiring in src/main.js.
 *   - one store, one freshness rule (LIVE < 15 s, DELAYED < 5 min, STALE, UNAVAILABLE)
 *   - only finite positive prices with a real timestamp are stored; nothing is estimated
 *   - the newest quote wins, whatever the source; an older reply never overwrites a newer one
 *   - bid / ask only as a two-sided pair from the same quote; a feed price clears a broker spread
 *   - every price writer (Deriv feed, MT5 index poll, Market State / Pro Scalper subscriptions)
 *     puts into the store and every commandQuote reader reads from it; the side maps are gone
 *   - live price cells ([data-px]) carry the quote's freshness and are re-marked when the feed stops
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createQuoteStore, quoteFreshness, quoteTimeMs, quoteTitle, QUOTE_LIVE_MS, QUOTE_DELAYED_MS, QUOTE_SOURCES } from '../../src/quotes.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (p) => readFileSync(join(root, p), 'utf8');
const NOW = Date.UTC(2026, 11, 17, 10, 0, 0);

test('one freshness rule: LIVE < 15 s, DELAYED < 5 min, then STALE; no time → UNAVAILABLE', () => {
  assert.equal(QUOTE_LIVE_MS, 15_000);
  assert.equal(QUOTE_DELAYED_MS, 300_000);
  assert.equal(quoteFreshness(NOW - 1_000, NOW), 'LIVE');
  assert.equal(quoteFreshness(NOW - 14_999, NOW), 'LIVE');
  assert.equal(quoteFreshness(NOW - 15_000, NOW), 'DELAYED');
  assert.equal(quoteFreshness(NOW - 299_999, NOW), 'DELAYED');
  assert.equal(quoteFreshness(NOW - 300_000, NOW), 'STALE');
  assert.equal(quoteFreshness(0, NOW), 'UNAVAILABLE');
  assert.equal(quoteFreshness(null, NOW), 'UNAVAILABLE');
  assert.equal(quoteFreshness(NOW + 3_600_000, NOW), 'STALE', 'a time far in the future is never trusted as live');
  assert.equal(quoteFreshness(Math.floor((NOW - 2_000) / 1000), NOW), 'LIVE', 'epoch seconds are accepted');
  assert.equal(quoteTimeMs(1_800_000_000), 1_800_000_000_000);
  assert.equal(quoteTimeMs('x'), 0);
});

test('only verified quotes are stored: finite positive price, a real time and a known source', () => {
  const q = createQuoteStore({ now: () => NOW });
  for (const bad of [
    { price: 0, at: NOW, source: 'deriv' }, { price: -1, at: NOW, source: 'deriv' }, { price: NaN, at: NOW, source: 'deriv' },
    { price: '', at: NOW, source: 'deriv' }, { price: true, at: NOW, source: 'deriv' }, { price: 100, at: 0, source: 'deriv' },
    { price: 100, source: 'deriv' }, { price: 100, at: NOW, source: 'guess' }, { price: 100, at: NOW }
  ]) assert.equal(q.put('XAU/USD', bad), false, JSON.stringify(bad));
  assert.equal(q.put('', { price: 1, at: NOW, source: 'deriv' }), false);
  const none = q.get('XAU/USD');
  assert.deepEqual([none.price, none.at, none.source, none.freshness, none.ageMs], [null, 0, null, 'UNAVAILABLE', null]);
  assert.equal(quoteTitle(none), 'No verified quote');
});

test('the newest quote wins whatever the source; an older reply never overwrites it', () => {
  let now = NOW;
  const q = createQuoteStore({ now: () => now });
  const seen = [];
  q.subscribe((sym, row) => seen.push([sym, row.price, row.source]));
  assert.ok(q.put('US30', { price: 44000.5, bid: 44000, ask: 44001, at: NOW - 2_000, source: 'mt5' }));
  assert.equal(q.put('US30', { price: 43990, at: NOW - 60_000, source: 'deriv' }), false, 'older');
  const g = q.get('US30');
  assert.deepEqual([g.price, g.bid, g.ask, g.source, g.sourceLabel, g.freshness, g.ageMs], [44000.5, 44000, 44001, 'mt5', QUOTE_SOURCES.mt5, 'LIVE', 2_000]);
  now += 20_000;
  assert.equal(q.get('US30').freshness, 'DELAYED', 'freshness is computed at read time from the quote\'s own time');
  assert.match(quoteTitle(q.get('US30')), /Broker bid\/ask \(Exness MT5 bridge\) · DELAYED · 22 s old/);
  now += 400_000;
  assert.equal(q.get('US30').freshness, 'STALE');
  assert.match(quoteTitle(q.get('US30')), /STALE · 7 min old/);
  assert.deepEqual(seen, [['US30', 44000.5, 'mt5']]);
});

test('bid / ask only as a two-sided pair from the same quote; a feed price clears an earlier broker spread', () => {
  const q = createQuoteStore({ now: () => NOW });
  q.put('EUR/USD', { price: 1.1, bid: 1.1001, ask: 1.1, at: NOW - 3_000, source: 'mt5' }); // crossed
  assert.deepEqual([q.get('EUR/USD').bid, q.get('EUR/USD').ask], [null, null]);
  q.put('EUR/USD', { price: 1.10005, bid: 1.1, ask: 1.1001, at: NOW - 2_000, source: 'mt5' });
  assert.deepEqual([q.get('EUR/USD').bid, q.get('EUR/USD').ask], [1.1, 1.1001]);
  q.put('EUR/USD', { price: 1.1002, at: NOW - 1_000, source: 'deriv' });
  const g = q.get('EUR/USD');
  assert.deepEqual([g.price, g.bid, g.ask, g.source], [1.1002, null, null, 'deriv'], 'never a feed price with another source\'s spread');
});

test('wiring: one store; every writer puts into it; commandQuote reads it; side maps and copied freshness rules are gone', () => {
  const main = read('src/main.js');
  assert.match(main, /import \{ createQuoteStore, quoteFreshness, quoteTitle \} from '\.\/quotes\.js';/);
  assert.equal((main.match(/createQuoteStore\(/g) || []).length, 1, 'one quote store');
  assert.match(main, /quotes\.put\(sym,\{price:q\.px,at:q\.time,source:'deriv'\}\)/, 'the Deriv feed writes the store');
  assert.match(main, /quotes\.put\(base,\{price:px,bid:q\.bid,ask:q\.ask,at:tickMs,source:'mt5'\}\)/, 'the MT5 index poll writes the store');
  assert.equal((main.match(/quotes\.put\(symbol,\{price:px,at,source:'deriv'\}\)/g) || []).length, 2, 'Market State and Pro Scalper subscriptions write the store');
  const cq = main.slice(main.indexOf('function commandQuote(sym){'), main.indexOf('function commandBroker(){'));
  assert.match(cq, /quotes\.get\(sym\)/);
  assert.doesNotMatch(cq, /I\.p|I\.t|I\.bid/, 'commandQuote no longer reads the instrument objects');
  assert.doesNotMatch(main, /marketStateLiveQuotes|proScalperLiveQuotes/, 'no per-view quote copies');
  assert.doesNotMatch(main, /age<15000\?'LIVE'|age<30000\?'LIVE'/, 'no copied freshness thresholds');
  assert.match(main, /setInterval\(paintQuoteFreshness,5000\)/, 'price cells are re-marked when the feed stops');
  assert.match(main, /el\.dataset\.quote!==q\.freshness/);
  assert.doesNotMatch(read('src/quotes.js'), /from '[^']*(bridge|derivws|marketdata|sniper)[^']*'|fetch\(|document\./, 'the store is pure');
  const html = read('index.html');
  assert.match(html, /\[data-px\]\[data-quote="DELAYED"\],\[data-px\]\[data-quote="STALE"\]/);
});
