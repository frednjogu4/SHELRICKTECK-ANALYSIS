/* ================================================================
 * ORB / SMC API surface (ANALYSIS ONLY).
 *
 * Mounted by server/app.js after the existing auth/CSRF boundary, in the
 * same way the rule-based setups routes are mounted. These endpoints:
 *   • read candles through the feed the platform already uses
 *   • run the deterministic engines in server/lib/orb, server/lib/smc
 *   • return derived research with a full evidence trail
 * They never place, modify or close an order, never touch the sniper,
 * the risk gate, or any execution path, and never write to a store.
 * ================================================================ */

import { analyzeOrb, orbSummaryRow, ORB_DURATIONS } from './lib/orb/orb.js';
import { analyzeSmcFlow } from './lib/smc/engine.js';
import { analyzePlaybooks, PLAYBOOK_ENGINE_VERSION } from './lib/smc/playbooks.js';
import { analyzeCombined, CLASSIFICATIONS } from './lib/orbsmc/combine.js';
import { buildSignalCard, REQUIRED_FIELDS } from './lib/orbsmc/card.js';
import { runOrbSmcBacktest, COST_DEFAULTS } from './lib/orbsmc/backtest.js';
import { SESSION_DEFINITIONS, resolveSessionWindows, sessionOffsetReport, currentSessionLabel } from './lib/orb/sessions.js';
import { BREAKOUT_DEFAULTS } from './lib/orb/breakout.js';
import { QUALITY_DEFAULTS } from './lib/orb/quality.js';
import { BIAS_DEFAULTS } from './lib/orb/bias.js';
import { LIQUIDITY_DEFAULTS } from './lib/smc/liquidity.js';
import { DISPLACEMENT_DEFAULTS } from './lib/smc/displacement.js';
import { BOS_DEFAULTS } from './lib/smc/structure.js';
import { FVG_DEFAULTS } from './lib/smc/fvg.js';
import { PLAN_DEFAULTS } from './lib/smc/plan.js';
import { SEQUENCE_STATUSES } from './lib/smc/sequence.js';
import { rateLimit, parseIntInRange, parseGranularity, GRANULARITIES } from './lib/limits.js';
import { resolveSymbolInput, INSTRUMENT_MAP } from './lib/symbols.js';

export const ORB_ENABLED_ENV = 'AURUM_ORB_ENABLED';

/**
 * Timeframes the engines support (Part C item 20).
 * `served: false` marks a timeframe the engines can analyse but the
 * platform's candle feed does not currently provide — it is never offered
 * as if the data were available.
 */
export const ORB_TIMEFRAMES = Object.freeze([
  { label: '1D', sec: 86400, served: true }, { label: '4H', sec: 14400, served: true },
  { label: '2H', sec: 7200, served: GRANULARITIES.includes(7200) },
  { label: '1H', sec: 3600, served: true }, { label: '15M', sec: 900, served: true },
  { label: '5M', sec: 300, served: true }, { label: '1M', sec: 60, served: true }
]);

const ANALYSIS_ONLY = Object.freeze({
  analysisOnly: true,
  executionImplied: false,
  disclaimer: 'Research classification derived from closed candles. Not a trade instruction, not an order, and not a statement of expected profit. A setup is confirmed only when every mandatory condition is satisfied in sequence; missing data yields NO_CONFIRMED_SETUP.'
});

/** Resolve a timeframe to seconds, strictly: '7M' is refused, never rounded. */
const ALIAS = {
  '1D': 86400, '4H': 14400, '2H': 7200, '1H': 3600, '30M': 1800, '15M': 900,
  '5M': 300, '3M': 180, '1M': 60, '1m': 60, '5m': 300, '15m': 900, '30m': 1800,
  '1h': 3600, '2h': 7200, '4h': 14400, '1d': 86400
};
function seconds(raw) {
  if (raw == null || raw === '') return null;
  if (typeof raw === 'number' || /^\d+$/.test(String(raw).trim())) {
    const v = Number(raw);
    return Number.isFinite(v) && v > 0 ? Math.round(v) : null;
  }
  const key = String(raw).trim();
  return ALIAS[key] != null ? ALIAS[key] : ALIAS[key.toUpperCase()] != null ? ALIAS[key.toUpperCase()] : null;
}

const durations = (raw) => {
  const list = Array.isArray(raw) ? raw : raw == null ? [] : String(raw).split(',');
  const out = list.map((d) => Number(String(d).replace(/[^0-9]/g, ''))).filter((d) => ORB_DURATIONS.includes(d));
  return out.length ? [...new Set(out)] : [15];
};

const categoryFor = (raw, symbol) => {
  const v = String(raw || '').toLowerCase().trim();
  if (['forex', 'commodities', 'indices', 'crypto', 'synthetic', 'synthetics'].includes(v)) return v === 'synthetic' ? 'synthetics' : v;
  const inst = INSTRUMENT_MAP[symbol];
  return inst ? inst.c : 'forex';
};

const decimalsFor = (symbol, category) => (INSTRUMENT_MAP[symbol] && INSTRUMENT_MAP[symbol].d) || (category === 'commodities' ? 2 : 5);
const tickFor = (decimals) => Math.pow(10, -decimals);

/**
 * @param {object} app      express app
 * @param {object} deps     { dataFeed, config, store }
 */
export function mountOrbApi(app, { dataFeed, config = {}, releasePolicy = null, log = null } = {}) {
  /* server-side diagnostics only: codes and the route, never provider payloads */
  const debug = String(config.AURUM_ORB_DEBUG ?? process.env.AURUM_ORB_DEBUG ?? '').toLowerCase() === 'true';
  const note = (path, code, message, raw) => {
    if (log && typeof log.info === 'function') {
      const fields = { path, code, message: String(message || '').slice(0, 160) };
      /* stack traces are for the operator, and only ever under the debug flag:
         they never reach a response body */
      if (debug) fields.stack = String(raw || '').slice(0, 2000);
      log.info('orb.error', fields);
    }
  };
  const enabled = String(config[ORB_ENABLED_ENV] ?? process.env[ORB_ENABLED_ENV] ?? 'true').trim().toLowerCase() !== 'false';
  /* analysis endpoints hit the market-data feed, so they get their own small
     allowance; configurable so tests and self-hosters can widen it */
  const perMin = Number(config.AURUM_ORB_RATE_PER_MIN);
  const rl = rateLimit({ windowMs: 60000, max: Number.isFinite(perMin) && perMin > 0 ? perMin : 12, name: 'orb' });
  const base = '/api/orb';

  const guard = (req, res) => {
    if (!enabled) { res.status(503).json(Object.assign({ error: 'orb_disabled', hint: 'Set ' + ORB_ENABLED_ENV + '=false only to disable; the module is analysis-only.' }, ANALYSIS_ONLY)); return false; }
    if (releasePolicy && releasePolicy.mode && releasePolicy.mode !== 'ANALYSIS_ONLY') {
      /* the module is designed for analysis-only deployments; refuse to run
         where an execution-enabled policy would imply otherwise */
      res.status(503).json({ error: 'orb_policy_mismatch', mode: releasePolicy.mode });
      return false;
    }
    res.set('Cache-Control', 'no-store');
    return true;
  };

  const fail = (res, status, code, detail) => {
    if (res.headersSent) { res.end(); return; }
    res.status(status).json(Object.assign({ error: code, detail }, ANALYSIS_ONLY));
  };
  /* client errors are 400, a missing history is 422, a provider failure is 503.
     The engine's own message goes to the server log, never to the response. */
  const reject = (req, res, path, e) => {
    const code = e && e.code ? e.code : 'orb_request_failed';
    const status = /^invalid_/.test(code) ? 400 : code === 'insufficient_history' ? 422 : 503;
    note(path, code, safeMessage(e), e && e.stack);
    fail(res, status, code, status === 503 ? 'Market data unavailable for this request. No analysis is invented.' : safeMessage(e));
  };

  /* ---------------- capability / defaults ---------------- */
  app.get(base + '/config', (req, res) => {
    if (!guard(req, res)) return;
    res.json(Object.assign({
      enabled,
      timeframes: ORB_TIMEFRAMES,
      granularitySeconds: [...GRANULARITIES],
      durations: [...ORB_DURATIONS],
      classifications: [...CLASSIFICATIONS],
      sequenceStatuses: [...SEQUENCE_STATUSES],
      playbookEngineVersion: PLAYBOOK_ENGINE_VERSION,
      playbooks: ['structure-anchored-levels', 'ict-ote-reversal', 'ema-crossover-smc', 'cup-and-handle', 'mtf-ladder', 'macd-crossover-model', 'multiple-confluences', 'fvg-execution-model'],
      playbookTimeframes: ['1D', '4H', '1H', '15M', '5M', '1M'],
      requiredCardFields: [...REQUIRED_FIELDS],
      defaults: {
        breakout: BREAKOUT_DEFAULTS, quality: QUALITY_DEFAULTS, bias: BIAS_DEFAULTS,
        liquidity: LIQUIDITY_DEFAULTS, displacement: DISPLACEMENT_DEFAULTS, bos: BOS_DEFAULTS,
        fvg: FVG_DEFAULTS, plan: PLAN_DEFAULTS, costs: COST_DEFAULTS
      },
      sessions: SESSION_DEFINITIONS,
      policy: ANALYSIS_ONLY
    }, ANALYSIS_ONLY));
  });

  /* ---------------- session intelligence for one instrument ---------------- */
  app.post(base + '/sessions', rl, (req, res) => {
    if (!guard(req, res)) return;
    const symbol = resolveSymbolInput(req.body?.symbol);
    if (!symbol || !/^[A-Z0-9][A-Z0-9/._ -]{1,23}$/i.test(String(symbol))) return fail(res, 400, 'invalid_symbol', 'e.g. EURUSD or EUR/USD');
    const category = categoryFor(req.body?.category, symbol);
    const instrument = Object.assign({}, INSTRUMENT_MAP[symbol] || {}, { s: symbol, c: category });
    const atSec = Number.isFinite(Number(req.body?.atSec)) ? Number(req.body.atSec) : Math.floor(Date.now() / 1000);
    const resolved = resolveSessionWindows(instrument, atSec * 1000);
    res.json(Object.assign({
      symbol, category, atSec,
      current: currentSessionLabel(instrument, atSec),
      windows: resolved.windows,
      offsets: sessionOffsetReport(instrument, atSec * 1000),
      definition: resolved.definition,
      ok: resolved.ok, reason: resolved.reason || null
    }, ANALYSIS_ONLY));
  });

  /* ---------------- ORB report ---------------- */
  app.post(base + '/analyze', rl, async (req, res) => {
    if (!guard(req, res)) return;
    try {
      const p = await readRequest(req, dataFeed);
      const report = analyzeOrb(p.args);
      /* the scanner row is nested, never merged onto the report: flattening it
         would clobber report fields that share a name (session, symbol) */
      res.json(Object.assign({ symbol: p.symbol, category: p.category, granularity: p.granularitySec, source: p.source }, report, { summary: orbSummaryRow(report) }, ANALYSIS_ONLY));
    } catch (e) { reject(req, res, 'analyze', e); }
  });

  /* ---------------- SMC flow ---------------- */
  app.post(base + '/smc', rl, async (req, res) => {
    if (!guard(req, res)) return;
    try {
      const p = await readRequest(req, dataFeed);
      const out = analyzeSmcFlow(Object.assign({}, p.args, {
        sessionWindows: p.orbReport && p.orbReport.session && p.orbReport.session.available ? p.orbReport.session.windows : null,
        openingRange: p.orbReport && p.orbReport.ranges && p.orbReport.ranges[0] ? p.orbReport.ranges[0].range : null
      }));
      res.json(Object.assign({ symbol: p.symbol, category: p.category, source: p.source }, out, ANALYSIS_ONLY));
    } catch (e) { reject(req, res, 'smc', e); }
  });

  /* ---------------- SMC/ICT chart playbooks (8 setups) ----------------
     Structure-anchored SL/TP, ICT→OTE reversal, 9/21 EMA crossover + SMC,
     4H cup & handle (options A/B), the Daily/4H→1H→15M→5M ladder,
     MACD (12,26,9) crossover + structure, the minimum-3-confluences stack,
     and the FVG execution model (needs the next-lower timeframe for LTF MSS).
     Multi-timeframe fetch is best-effort per layer: a frame the feed does
     not serve is reported missing in availableFrames, never fabricated.
     The forming candle of every frame is dropped (closed candles only). */
  const PLAYBOOK_FRAMES = { '1D': 86400, '4H': 14400, '1H': 3600, '15M': 900, '5M': 300, '1M': 60 };
  app.post(base + '/playbooks', rl, async (req, res) => {
    if (!guard(req, res)) return;
    try {
      const symbol = resolveSymbolInput(req.body?.symbol);
      if (!symbol || !/^[A-Z0-9][A-Z0-9/._ -]{1,23}$/i.test(String(symbol))) return fail(res, 400, 'invalid_symbol', 'e.g. XAUUSD or EUR/USD');
      if (!dataFeed || typeof dataFeed.fetchCandles !== 'function') { const e = new Error('no_feed'); e.code = 'no_feed'; throw e; }
      const category = categoryFor(req.body?.category, symbol);
      const decimals = decimalsFor(symbol, category);
      const nowSec = Math.floor(Date.now() / 1000);
      const wanted = Array.isArray(req.body?.timeframes) && req.body.timeframes.length
        ? req.body.timeframes.map((t) => String(t).toUpperCase()).filter((t) => PLAYBOOK_FRAMES[t])
        : Object.keys(PLAYBOOK_FRAMES);
      const frames = {};
      await Promise.all([...new Set(wanted)].map(async (label) => {
        const sec = PLAYBOOK_FRAMES[label];
        try {
          const rows = await dataFeed.fetchCandles(symbol, sec, label === '1D' ? 320 : 300);
          if (!Array.isArray(rows)) return;
          const closed = rows.filter((c) => c && Number.isFinite(Number(c.time)) && Number(c.time) + sec <= nowSec + 30);
          if (closed.length >= 40) frames[label] = closed;
        } catch { /* layer reported missing by the engine, never invented */ }
      }));
      if (!Object.keys(frames).length) { const e = new Error('insufficient_history'); e.code = 'insufficient_history'; throw e; }
      const tfRaw = String(req.body?.timeframe || '15M').toUpperCase();
      const out = analyzePlaybooks({
        symbol, frames, timeframe: PLAYBOOK_FRAMES[tfRaw] ? tfRaw : '15M',
        tickSize: tickFor(decimals),
        config: req.body?.config && typeof req.body.config === 'object' ? req.body.config : {}
      });
      res.json(Object.assign({ symbol, category, source: 'feed-candles', playbookEngineVersion: PLAYBOOK_ENGINE_VERSION }, out, ANALYSIS_ONLY));
    } catch (e) { reject(req, res, 'playbooks', e); }
  });

  /* ---------------- combined + universal signal card ---------------- */
  app.post(base + '/combined', rl, async (req, res) => {
    if (!guard(req, res)) return;
    try {
      const p = await readRequest(req, dataFeed);
      const combined = analyzeCombined(p.args);
      const card = buildSignalCard(combined, { nowSec: p.nowSec, sourceModule: req.body?.module || 'API' });
      res.json(Object.assign({ symbol: p.symbol, category: p.category, source: p.source }, { combined, card }, ANALYSIS_ONLY));
    } catch (e) { reject(req, res, 'combined', e); }
  });

  /* ---------------- historical validation ---------------- */
  app.post(base + '/backtest', rl, async (req, res) => {
    if (!guard(req, res)) return;
    try {
      const p = await readRequest(req, dataFeed, { bars: [200, 1500, 1200] });
      const out = runOrbSmcBacktest(Object.assign({}, p.args, {
        durations: durations(req.body?.durations),
        methods: (Array.isArray(req.body?.methods) ? req.body.methods : ['CLOSE']).filter((m) => m === 'CLOSE' || m === 'WICK'),
        strategies: (Array.isArray(req.body?.strategies) ? req.body.strategies : ['ORB', 'SMC']).filter((s) => ['ORB', 'SMC', 'COMBINED'].includes(s)),
        costs: req.body?.costs || {},
        folds: parseIntInRange(req.body?.folds, 1, 8, 3),
        oosFraction: Number.isFinite(Number(req.body?.oosFraction)) ? Number(req.body.oosFraction) : 0.3,
        stepBars: parseIntInRange(req.body?.stepBars, 1, 30, 3),
        warmup: parseIntInRange(req.body?.warmup, 60, 900, 300),
        accountBalance: Number(req.body?.accountBalance) || 10000,
        pipSize: Number(req.body?.pipSize) || tickFor(p.decimals) * 10
      }));
      res.json(Object.assign({ symbol: p.symbol, category: p.category, source: p.source, candles: p.candles.length }, out, ANALYSIS_ONLY));
    } catch (e) { reject(req, res, 'backtest', e); }
  });

  return { base, enabled };
}

/** Shared request parsing: instrument, timeframes, candles, daily context. */
async function readRequest(req, dataFeed, { bars = [120, 1000, 500] } = {}) {
  const symbol = resolveSymbolInput(req.body?.symbol);
  /* a symbol must survive normalisation AND look like an instrument: blanks,
     punctuation-only strings and over-long values are refused, not guessed */
  if (!symbol || !/^[A-Z0-9][A-Z0-9/._ -]{1,23}$/i.test(String(symbol)) || !/[A-Z0-9]{2}/i.test(String(symbol))) {
    const e = new Error('invalid_symbol'); e.code = 'invalid_symbol'; throw e;
  }
  const granularitySec = seconds(req.body?.timeframe ?? req.body?.granularity ?? 300);
  if (granularitySec === null || !GRANULARITIES.includes(granularitySec)) {
    const e = new Error('invalid_granularity: allowed ' + GRANULARITIES.join('s, ') + 's, or a label such as 5M/15M/1H');
    e.code = 'invalid_granularity';
    throw e;
  }
  const count = parseIntInRange(req.body?.bars, bars[0], bars[1], bars[2]);
  const category = categoryFor(req.body?.category, symbol);
  const instrument = Object.assign({}, INSTRUMENT_MAP[symbol] || {}, { s: symbol, c: category });
  const decimals = decimalsFor(symbol, category);

  const candles = await dataFeed.fetchCandles(symbol, granularitySec, count);
  if (!Array.isArray(candles) || candles.length < 40) { const e = new Error('insufficient_history: ' + (candles ? candles.length : 0) + ' candles'); e.code = 'insufficient_history'; throw e; }
  if (candles.length < 120) {
    /* the report is allowed to run, but the engines will label their own output
       INSUFFICIENT rather than the route pretending it is usable */
    for (const c of candles) if (!Number.isFinite(c.time)) { const e = new Error('invalid_candles'); e.code = 'invalid_candles'; throw e; }
  }
  /* higher timeframe context is fetched best-effort; a failure there is
     reported by the engines as unavailable context, never faked */
  let daily = null;
  try { daily = await dataFeed.fetchCandles(symbol, 86400, Math.min(320, bars[1])); } catch { daily = null; }
  let htf = null;
  try { htf = await dataFeed.fetchCandles(symbol, Math.min(14400, granularitySec * 12), 200); } catch { htf = null; }

  const nowSec = Math.floor(Date.now() / 1000);
  return {
    symbol, category, granularitySec, decimals, candles, source: 'feed-candles', nowSec,
    args: {
      symbol, instrument, category, granularitySec, candles, daily, htf,
      durations: durations(req.body?.durations),
      sessionId: req.body?.sessionId || null,
      nowSec,
      newsEvents: Array.isArray(req.body?.newsEvents) ? req.body.newsEvents : null,
      account: Number.isFinite(Number(req.body?.accountBalance)) ? { balance: Number(req.body.accountBalance), currency: req.body?.currency || null } : null,
      platformRisk: req.body?.platformRisk && typeof req.body.platformRisk === 'object' ? req.body.platformRisk : null,
      tickSize: tickFor(decimals),
      decimals,
      config: req.body?.config && typeof req.body.config === 'object' ? req.body.config : {}
    }
  };
}

function safeMessage(e) {
  /* never echo provider payloads, keys or credentials — codes and a short
     whitelisted phrase only */
  if (!e) return 'unknown_error';
  if (e.code) return e.code;
  const m = String(e.message || '').slice(0, 160);
  return /^(insufficient_history|invalid_|granularity|need at least)/i.test(m) ? m : 'Provider request failed; sensitive details suppressed.';
}
