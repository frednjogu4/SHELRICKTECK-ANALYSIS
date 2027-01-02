/*
 * Volume Analysis Engine integration (30 Dec 2026): the shared engine
 * (server/lib/volumeengine.js) inside the real buildAnalysis pipeline, evidence
 * parsing in the Sniper desk, weighted-confirmation scoring in decide(), the
 * seven-timeframe MTF summary, and the Market Scanner / Watchlist notes.
 *
 * Honesty pins:
 *  - exchange-volume history produces a declared, available volume block AND
 *    activates the intel OBV/MFI/CMF studies (previously hard-coded unavailable);
 *  - Deriv-style history (zero wire volume) produces an explicit unavailable block
 *    with working FVG geometry, the desk names it as a limitation, and its score
 *    moves by nothing except possible FVG-geometry points (±3);
 *  - real bullish imbalance RAISES the desk score versus the identical evidence
 *    with the volume block stripped.
 * Sources are bundled with esbuild (as Vite does) so the shipped code is tested.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'volume-integration-'));
const entry = join(dir, 'entry.ts');
writeFileSync(entry, [
  `export { buildAnalysis, SA_TIMEFRAMES } from ${JSON.stringify(join(root, 'src/signalanalyzermodel.js'))};`,
  `export { analyzeTimeframe } from ${JSON.stringify(join(root, 'server/lib/analyzer.js'))};`,
  `export { evidenceFrom } from ${JSON.stringify(join(root, 'src/sniperdesk/engine.ts'))};`,
  `export { decide, planTfs } from ${JSON.stringify(join(root, 'src/sniperdesk/decision.ts'))};`,
  `export { buildMultiTimeframeAnalysis } from ${JSON.stringify(join(root, 'src/signalanalyzermtfmodel.js'))};`,
  `export { volumeNoteOf } from ${JSON.stringify(join(root, 'src/scanner/model.ts'))};`,
  `export { volumeFacts } from ${JSON.stringify(join(root, 'src/watch/model.ts'))};`,
].join('\n'));
const out = join(dir, 'volume.mjs');
await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'browser', outfile: out, jsx: 'automatic', logLevel: 'silent',
  define: { 'process.env.NODE_ENV': '"production"' }, nodePaths: [join(root, 'node_modules')] });
const M = await import(pathToFileURL(out).href);
test.after(() => rmSync(dir, { recursive: true, force: true }));

const NOW = Date.UTC(2026, 11, 15, 9, 0, 0);

/** Rising closed candles closing near their highs (buy-side split), with or without volume. */
function series(tf, n = 260, { volume = true } = {}) {
  const g = M.SA_TIMEFRAMES[tf];
  const last = Math.floor(NOW / 1000 / g) * g;
  const out = [];
  let p = 1.08;
  for (let i = 0; i <= n; i++) {
    const o = p, c = p + 0.0009;
    out.push({
      time: last - (n - i) * g, open: o, high: c + 0.0001, low: o - 0.0001, close: c,
      volume: volume ? 500 + i * 3 : 0,
    });
    p = c;
  }
  return out;
}
const analyze = (tf, opts) => M.buildAnalysis({
  symbol: 'EUR/USD', timeframe: tf,
  history: { source: opts.source, candles: series(tf, 260, opts) },
  analyze: M.analyzeTimeframe, nowMs: NOW,
});

test('buildAnalysis: exchange-volume history yields a declared available block and live volume studies', () => {
  const a = analyze('H1', { source: 'yahoo-public-daily', volume: true });
  assert.equal(a.status, 'AVAILABLE');
  assert.ok(a.volume, 'volume block attached');
  assert.equal(a.volume.kind, 'exchange');
  assert.equal(a.volume.available, true);
  assert.equal(a.volume.imbalance.imbalanceBias, 'BULLISH');
  assert.ok(a.volume.profile && Number.isFinite(a.volume.profile.poc));
  assert.ok(a.volume.profile.vah >= a.volume.profile.poc && a.volume.profile.poc >= a.volume.profile.val);
  assert.equal(a.evidence.indicators.volume.available, true, 'OBV/MFI/CMF studies now activate on real volume');
  assert.equal(a.evidence.indicators.volume.volumeKind, 'exchange');
});

test('buildAnalysis: Deriv zero-volume history yields an honest unavailable block, FVG still computed', () => {
  const a = analyze('H1', { source: 'deriv-public', volume: false });
  assert.equal(a.status, 'AVAILABLE', 'missing volume never breaks the analysis');
  assert.equal(a.volume.kind, 'unavailable');
  assert.equal(a.volume.available, false);
  assert.match(a.volume.reason, /no traded volume/);
  assert.equal(a.volume.profile, null);
  assert.equal(a.volume.imbalance, null);
  assert.ok(a.volume.fvg && typeof a.volume.fvg === 'object', 'FVG geometry survives');
  assert.equal(a.evidence.indicators.volume.available, false);
  assert.equal(a.evidence.indicators.volume.reason, 'PROVIDER_PUBLISHES_NO_VOLUME');
});

test('evidenceFrom: parses the volume block defensively; garbage becomes null', () => {
  const good = analyze('H1', { source: 'yahoo-public-daily', volume: true });
  const ev = M.evidenceFrom('H1', good);
  assert.ok(ev.volume && ev.volume.available === true);
  assert.equal(ev.volume.kind, 'exchange');
  assert.equal(ev.volume.imbalanceBias, 'BULLISH');
  assert.ok(Number.isFinite(ev.volume.deltaPct20));
  const bad = M.evidenceFrom('H1', { ...good, volume: 'not-an-object' });
  assert.equal(bad.volume, null);
  const junkFields = M.evidenceFrom('H1', { ...good, volume: { available: true, kind: 42, imbalance: { deltaPct20: 'x' } } });
  assert.equal(typeof junkFields.volume.kind, 'string', 'non-string kind is coerced safely');
  assert.equal(junkFields.volume.deltaPct20, null, 'non-numeric delta becomes null, never NaN-as-number');
});

function deskEvidence(source, volume) {
  return ['H1', 'M15', 'H4', 'D1'].map((tf) => M.evidenceFrom(tf, analyze(tf, { source, volume })));
}
const decideH1 = (evidence) => M.decide({ symbol: 'EUR/USD', tf: 'H1', evidence, now: NOW, allowLastClose: true });

test('decide: real bullish volume raises the score versus identical evidence with volume stripped', () => {
  const withVol = deskEvidence('yahoo-public-daily', true);
  const stripped = withVol.map((e) => ({ ...e, volume: null }));
  const dVol = decideH1(withVol);
  const dNo = decideH1(stripped);
  assert.equal(dVol.volume?.available, true);
  assert.ok(dVol.score > dNo.score, `score ${dVol.score} > stripped ${dNo.score}`);
  assert.ok(dVol.supporting.some((s) => /Volume imbalance bullish/.test(s)), 'imbalance named as supporting evidence');
  assert.ok(dVol.confidence >= dNo.confidence - 0, 'confidence follows the volume-backed score');
});

test('decide: Deriv unavailable volume is a named limitation and moves the score by at most FVG points', () => {
  const deriv = deskEvidence('deriv-public', false);
  const stripped = deriv.map((e) => ({ ...e, volume: null }));
  const dDeriv = decideH1(deriv);
  const dNo = decideH1(stripped);
  assert.equal(dDeriv.volume?.available, false);
  assert.equal(dDeriv.volume?.kind, 'unavailable');
  assert.ok(dDeriv.limitations.some((s) => /Volume unavailable on H1/.test(s)), 'limitation names the missing volume');
  assert.ok(Math.abs(dDeriv.score - dNo.score) <= 3, `score ${dDeriv.score} vs stripped ${dNo.score}: only FVG geometry (±3) may differ`);
});

test('seven-timeframe summary: Deriv histories report volume unavailable on every timeframe', () => {
  const histories = {};
  for (const tf of ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1']) {
    histories[tf] = { source: 'deriv-public', candles: series(tf, 240, { volume: false }) };
  }
  const mtf = M.buildMultiTimeframeAnalysis({ symbol: 'EUR/USD', histories, errors: {}, nowMs: NOW });
  assert.ok(mtf.frames.every((f) => f.volume), 'every frame carries a volume block');
  assert.ok(mtf.frames.every((f) => f.volume.kind === 'unavailable'));
  assert.equal(mtf.volumeMtf.unavailable, mtf.frames.length);
  assert.match(mtf.volumeMtf.headline, /unavailable on every timeframe/);
});

test('scanner and watchlist notes carry the declared kind honestly', () => {
  const ex = analyze('H1', { source: 'yahoo-public-daily', volume: true });
  const note = M.volumeNoteOf(ex);
  assert.match(note, /Exchange volume/);
  assert.match(note, /imbalance \+/);
  const dv = analyze('H1', { source: 'deriv-public', volume: false });
  assert.match(M.volumeNoteOf(dv), /unavailable/);
  assert.equal(M.volumeNoteOf({ status: 'AVAILABLE' }), null);
  const facts = M.volumeFacts(ex);
  assert.match(facts.label, /Exchange volume/);
  const factsDv = M.volumeFacts(dv);
  assert.match(factsDv.label, /unavailable/i);
  assert.match(factsDv.detail, /withheld/);
});
