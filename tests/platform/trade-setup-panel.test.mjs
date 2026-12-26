/*
 * MEGA PRO Command Centre — phase 1: trade setup panel (src/sniperdesk/tradesetup.ts) and its wiring into the
 * Sniper desk. The backend risk gate (consecutive losses, setup records) is tested in tests/test_autotrader.py.
 *
 *   T1  every owner-requested field is present, in order, built only from the signal / spec / checks / preview
 *   T2  unavailable figures are N/A with a reason (never estimated): ATR, commission, margin before the preview
 *   T3  rejection reasons: failing checks, WAIT reasons, wide spread, max loss above the cap
 *   T4  backend (bridge automation) setups: fields, net R:R, rejection code + reason, epoch-second times
 *   T5  consecutive-loss text; the desk renders the panel and the module has no network or DOM access
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'trade-setup-test-'));
const entry = join(dir, 'entry.ts');
writeFileSync(entry, `export * from ${JSON.stringify(join(root, 'src/sniperdesk/tradesetup.ts'))};\n`);
const out = join(dir, 'setup.mjs');
await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'neutral', outfile: out, logLevel: 'silent' });
const M = await import(pathToFileURL(out).href);
test.after(() => rmSync(dir, { recursive: true, force: true }));

const NOW = Date.UTC(2026, 11, 26, 10, 7, 0);
const spec = { symbol: 'XAUUSDm', requested: 'XAU/USD', bid: 2000.0, ask: 2000.2, tickAt: NOW - 2000, digits: 2, point: 0.01, tickSize: 0.01, tickValue: 0.01, tickValueLoss: 0.01,
  contractSize: 1, volumeMin: 0.01, volumeMax: 100, volumeStep: 0.01, stopsLevel: 0, freezeLevel: 0, tradeMode: 4, fillingMode: 1, category: 'Metals', currencyProfit: 'USD', description: '', source: 'MT5' };
const evidence = [{ tf: 'M15', status: 'AVAILABLE', atr: 4.0, trend: 'UPTREND' }, { tf: 'M5', status: 'AVAILABLE', atr: 2.0, trend: 'UPTREND' }];
const signal = (over = {}) => ({ symbol: 'XAU/USD', brokerSymbol: 'XAUUSDm', engine: 'sniper-tf-models-v1', engineLabel: 'Sniper', direction: 'BUY', houseSignal: 'BUY',
  entryLow: 1999.7, entryHigh: 2000.7, entry: 2000.2, sl: 1994.2, tp: 2012.2, tp1: 2012.2, tp2: 2020.0, rr: 2, confidence: 64, evidence, reasons: ['Validated on M15.'],
  invalidation: '', at: NOW - 60_000, ageMs: 60_000, fresh: true, complete: true, tf: 'M15', expiresAt: NOW + 8 * 60_000, score: 64, supporting: ['EMA stack bullish'], minRR: 2, ...over });
const pre = (over = {}) => ({ ok: true, code: 'READY', message: '', checks: [{ id: 'volume', label: 'Volume valid', ok: true, detail: '0.39 lots' }], lots: 0.39, riskAmount: 2.5, lossPerLot: 6.0, ...over });
const account = { environment: 'demo', currency: 'USD', server: 'Exness-MT5Trial', accountMasked: '•••1234', balance: 1000, equity: 1000, freeMargin: 900, margin: 0, openPositions: 0, emergencyStopped: false, at: NOW };
const byKey = (t) => Object.fromEntries(t.rows.map(r => [r.key, r]));

test('T1 every requested field is present, in order, from the desk facts only', () => {
  const t = M.buildTradeSetup({ signal: signal(), pre: pre(), spec, account, feePerLot: 0.07, previewMargin: 80, digits: 2, now: NOW });
  assert.deepEqual(t.rows.map(r => r.key), ['entry', 'sl', 'tp1', 'tp2', 'rr', 'spread', 'atr', 'costs', 'size', 'maxLoss', 'margin', 'expiry']);
  assert.deepEqual(M.SETUP_KEYS, t.rows.map(r => r.key));
  const r = byKey(t);
  assert.equal(r.sl.value, 1994.2); assert.equal(r.tp1.value, 2012.2); assert.equal(r.tp2.value, 2020.0);
  assert.equal(r.rr.value, 2); assert.equal(r.rr.tone, 'ok');
  assert.equal(r.spread.value, 20); // (2000.2 - 2000.0) / 0.01
  assert.equal(r.atr.value, 4.0); assert.match(r.atr.text, /M15/); // the selected timeframe's ATR, not M5
  assert.equal(r.size.value, 0.39);
  // spread cost = 0.2 / 0.01 * 0.01 * 0.39 = 0.078; commission = 0.07 * 0.39 = 0.0273
  assert.ok(Math.abs(r.costs.value - (0.078 + 0.0273)) < 1e-9);
  assert.ok(Math.abs(r.maxLoss.value - (6.0 * 0.39 + 0.078 + 0.0273)) < 1e-9);
  assert.equal(r.maxLoss.tone, 'ok');
  assert.equal(r.margin.value, 80); assert.equal(r.margin.tone, 'ok');
  assert.equal(r.expiry.value, NOW + 8 * 60_000); assert.match(r.expiry.text, /valid until/);
  assert.ok(t.reasons.some(x => /not a probability/.test(x)), 'the score is labelled as a model score');
  assert.deepEqual(t.rejections, []);
  assert.equal(t.ready, true);
});

test('T2 unavailable figures are N/A with the reason and never estimated', () => {
  const noAtr = signal({ evidence: [{ tf: 'M15', status: 'UNAVAILABLE', atr: null }], tp2: null });
  const t = M.buildTradeSetup({ signal: noAtr, pre: pre(), spec, account, feePerLot: null, previewMargin: null, digits: 2, now: NOW });
  const r = byKey(t);
  assert.equal(r.atr.value, null); assert.match(r.atr.text, /not available/);
  assert.equal(r.tp2.value, null); assert.match(r.tp2.text, /no second target/);
  assert.equal(r.costs.value, null); assert.match(r.costs.text, /commission UNKNOWN/);
  assert.equal(r.margin.value, null); assert.match(r.margin.text, /broker preview/);
  assert.ok(t.rejections.some(x => /trading cost per lot is not set/.test(x)));
  assert.equal(t.ready, false, 'unknown costs never show a valid setup');
  assert.equal(M.buildTradeSetup({ signal: null, pre: null, spec, account, feePerLot: 0, previewMargin: null, digits: 2, now: NOW }), null);
});

test('T3 rejection reasons come from the checks, the WAIT reasons and the setup figures', () => {
  const wait = M.buildTradeSetup({ signal: signal({ direction: 'WAIT', entry: null, sl: null, tp: null, rr: null, reasons: ['Selected timeframe M15 is stale.'] }), pre: pre({ ok: false, lots: null }), spec, account, feePerLot: 0, previewMargin: null, digits: 2, now: NOW });
  assert.equal(wait.side, 'WAIT'); assert.equal(wait.ready, false);
  assert.ok(wait.rejections.includes('Selected timeframe M15 is stale.'));
  assert.ok(wait.rows.every(r => r.key === 'spread' || r.key === 'atr' || r.value === null), 'a WAIT has no levels (spread and ATR are market facts)');
  const failing = pre({ ok: false, code: 'QUOTE_STALE', checks: [{ id: 'quote', label: 'Quote fresh', ok: false, detail: 'Quote is STALE.' }, { id: 'positions', label: 'Position limit', ok: null, detail: 'Unknown' }] });
  const t = M.buildTradeSetup({ signal: signal(), pre: failing, spec, account, feePerLot: 0, previewMargin: null, digits: 2, now: NOW });
  assert.ok(t.rejections.includes('Quote fresh: Quote is STALE.'));
  assert.ok(t.rejections.includes('Position limit: unverified — Unknown'));
  const wide = { ...spec, ask: 2002.0 }; // 2.0 spread on a 6.0 stop = 33% > 20%
  const w = M.buildTradeSetup({ signal: signal(), pre: pre(), spec: wide, account, feePerLot: 0, previewMargin: null, digits: 2, now: NOW });
  assert.equal(byKey(w).spread.tone, 'bad');
  assert.ok(w.rejections.some(x => /^Spread:/.test(x)));
  const over = M.buildTradeSetup({ signal: signal(), pre: pre({ riskAmount: 2.0 }) /* 2.34 + costs > 2.00 */, spec, account, feePerLot: 0, previewMargin: null, digits: 2, now: NOW });
  assert.equal(byKey(over).maxLoss.tone, 'bad');
  const expired = M.buildTradeSetup({ signal: signal({ expiresAt: NOW - 1000 }), pre: pre(), spec, account, feePerLot: 0, previewMargin: null, digits: 2, now: NOW });
  assert.match(byKey(expired).expiry.text, /expired/); assert.equal(expired.ready, false);
});

test('T4 bridge automation setups keep the bridge figures and the rejection', () => {
  const at = NOW / 1000;
  const sent = M.setupFromBackend({ at, symbol: 'US30', side: 'BUY', entry: 100, sl: 98.5, tp1: 103.38, tp2: 104, tp: 104, rr_gross: 2.67, net_rr: 2.41, min_net_rr: 2,
    spread_points: 0, spread_stop_ratio: 0, max_spread_stop_ratio: 0.2, atr: null, costs_usd: 0.1, spread_cost_usd: 0, slippage_cost_usd: 0.03, fees_usd: 0.07,
    lots: 1.66, max_loss_usd: 2.59, risk_pct: 0.2499, risk_cap_usd: 2.5, margin: 12, margin_free: 1000, max_margin_fraction: 0.8, candle_close: at - 30, expires_at: at + 570,
    reasons: ['Votes: M5 +3 BUY'], outcome: 'ORDER_SENT', ok: true, rejection: null }, NOW, null, 'USD');
  assert.equal(sent.source, 'BRIDGE_AUTOMATION'); assert.equal(sent.ready, true); assert.deepEqual(sent.rejections, []);
  const r = byKey(sent);
  assert.equal(r.rr.value, 2.41); assert.match(r.rr.text, /net of costs/);
  assert.match(r.atr.text, /not supplied/);
  assert.equal(r.expiry.value, (at + 570) * 1000);
  assert.equal(sent.at, NOW);
  const rej = M.setupFromBackend({ at, symbol: 'US30', side: 'SELL', signal_entry: 100, sl: 101.5, tp1: 96.6, outcome: 'MARGIN', ok: false, margin: 99999, margin_free: 1000, max_margin_fraction: 0.8,
    rejection: { code: 'MARGIN', reason: 'Required margin is above the allowed share of free margin.' } }, NOW);
  assert.equal(rej.ready, false);
  assert.deepEqual(rej.rejections, ['MARGIN: Required margin is above the allowed share of free margin.']);
  assert.equal(byKey(rej).margin.tone, 'bad');
  assert.match(byKey(rej).entry.text, /market price not reached/);
  assert.equal(M.setupFromBackend(null, NOW), null);
  assert.equal(M.setupFromBackend({ side: 'BUY' }, NOW), null);
});

test('T5 consecutive-loss text, desk wiring and module purity', () => {
  assert.equal(M.lossStreakText({ count: 3, max: 3, halted: true }).tone, 'bad');
  assert.match(M.lossStreakText({ count: 1, max: 3, halted: false }).text, /1 of 3/);
  assert.equal(M.lossStreakText(undefined).tone, 'na');
  const src = readFileSync(join(root, 'src/sniperdesk/tradesetup.ts'), 'utf8');
  for (const bad of [/\bfetch\(/, /innerHTML/, /document\./, /WebSocket/, /placeOrder|order_send|stageSignal/, /Math\.random/]) assert.doesNotMatch(src, bad);
  const desk = readFileSync(join(root, 'src/sniperdesk/desk.ts'), 'utf8');
  assert.match(desk, /from '\.\/tradesetup\.ts'/);
  assert.match(desk, /\+ setupCard\(\) \+ monitoringCard\(\)/, 'the panel is part of the existing desk, not a separate dashboard');
  assert.match(desk, /backendSetupsHtml\(a\)/, 'the automation pane shows the setups the bridge evaluated');
});
