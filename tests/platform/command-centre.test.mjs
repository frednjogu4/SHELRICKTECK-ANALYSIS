import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { splitBestPick } from '../../src/bestpick.js';

const html = await readFile(new URL('../../index.html', import.meta.url), 'utf8');
const main = await readFile(new URL('../../src/main.js', import.meta.url), 'utf8');

test('Command Centre has one authoritative, read-only overview structure', () => {
  const doc = new JSDOM(html).window.document;
  const overview = doc.getElementById('view-overview');
  assert.ok(overview);
  /* The React Market Command Centre mounts into one root; the static header is its no-script fallback. */
  assert.equal(overview.querySelectorAll('#commandCentreRoot').length, 1);
  assert.equal(doc.querySelectorAll('#commandTitle').length, 1);
  assert.match(doc.getElementById('commandTitle').textContent, /MARKET COMMAND CENTRE/);
  /* Blocks the rest of the app writes to by id stay once each; the React panels adopt them. */
  for (const id of ['marketStatusTitle', 'analysisSummaryTitle', 'portfolioOverviewTitle', 'ccBestBlock', 'ccProviderBlock', 'ccPortfolioBlock', 'ovBest', 'analysisSummaryMeta', 'ovProvenance', 'feedText', 'derivPill']) {
    assert.equal(overview.querySelectorAll('#' + id).length, 1, id + ' appears once');
  }
  for (const id of ['ovMovers', 'ovPositions', 'ovSignals', 'ovNews', 'ovKpis', 'tickerTrack', 'commandMarkets']) {
    assert.equal(doc.getElementById(id), null, id + ' legacy duplicate removed');
  }
  for (const id of ['pfBalance', 'pfEquity', 'pfPl', 'pfClosed']) {
    assert.equal(doc.querySelectorAll('#' + id).length, 1, id + ' has one authoritative portfolio display');
  }
  assert.ok(doc.getElementById('settingsConnections').contains(doc.getElementById('atHealth')));
  assert.equal([...overview.querySelectorAll('button')].some((button) => /new order|place order|execute/i.test(button.textContent)), false, 'overview has no order/execute CTA');
  for (const view of ['markets', 'watch', 'trade', 'news', 'signals', 'portfolio', 'settings', 'automation']) {
    assert.ok(doc.querySelector('.nav-item[data-view="' + view + '"]'), view + ' specialist navigation preserved');
  }
  assert.match(main, /import \{mountCommandCentre\} from '\.\/command\/mount\.tsx'/);
  assert.match(main, /function ensureCommandCentre\(\)/);
  assert.equal(main.includes('function renderCommandMarkets()'), false, 'the six-card market grid was replaced by the Command Centre watchlist');
  /* The scanner card grid (and its "use in ticket" buttons) was removed with the Signal Analyzer redesign. */
  assert.equal(main.includes('function renderSignals()'), false);
  assert.equal(doc.getElementById('sigGrid'), null);
});

test('missing or invalid trade levels are explicitly incomplete and never win complete-analysis ranking', () => {
  const validBuy = { symbol: 'EUR/USD', signal: 'BUY', confidence: 62, entry: 1.1, stop_loss: 1.09, tp1: 1.12, source: 'test' };
  const missingEntry = { ...validBuy, symbol: 'GBP/USD', entry: undefined, confidence: 99 };
  const missingStop = { ...validBuy, symbol: 'USD/JPY', stop_loss: null, confidence: 98 };
  const missingTarget = { ...validBuy, symbol: 'AUD/USD', tp1: undefined, take_profit: undefined, confidence: 97 };
  const wrongDirection = { ...validBuy, symbol: 'USD/CHF', stop_loss: 1.11, confidence: 96 };
  const pick = splitBestPick([missingEntry, missingStop, missingTarget, wrongDirection, validBuy]);
  assert.equal(pick.live.symbol, 'EUR/USD');
  for (const symbol of ['GBP/USD', 'USD/JPY', 'AUD/USD', 'USD/CHF']) {
    const record = pick.liveSide.find((reading) => reading.symbol === symbol);
    assert.equal(record.analysis_status, 'INCOMPLETE', symbol);
    assert.ok(record.incomplete_reasons.length, symbol + ' reason recorded');
  }
  assert.equal(pick.liveSide.filter((reading) => reading.analysis_status === 'INCOMPLETE').length, 4);
});

test('all incomplete directional readings produce no best-pick candidate', () => {
  const pick = splitBestPick([
    { symbol: 'EUR/USD', signal: 'BUY', confidence: 90, entry: 1.1, stop_loss: 1.09 },
    { symbol: 'GBP/USD', signal: 'SELL', confidence: 89, entry: 1.2, stop_loss: 1.21, tp1: 0 }
  ]);
  assert.equal(pick.live, null);
  assert.equal(pick.liveSide.filter((reading) => reading.analysis_status === 'INCOMPLETE').length, 2);
});
