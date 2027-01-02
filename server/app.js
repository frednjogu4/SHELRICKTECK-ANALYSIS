import {mountSniperSimulationApi} from './snipersimulationruntime.js';
import {mountSniperCommandApi} from './snipercommandapi.js';
import {mountSniperIntelligenceApi} from './sniperintelligenceapi.js';
import {mountOperatingModeApi} from './operatingmodeapi.js';
import {BROKER_SCOPE} from './lib/brokerscope.js';
import {createExecutionModeService} from './lib/executionmode.js';
import {ENTRY_POLICY} from './lib/entrypolicy.js';
import {platformStatus} from './lib/platformcontract.js';
import {readBuildIdentity} from './lib/buildidentity.js';
import {RUNNING} from './lib/runtimeidentity.js';
import {mountPaperReplayApi} from './paperreplayapi.js';
import {mountSniperSignalApi} from './snipersignalapi.js';
import {mountMarketIntelligenceWorkspaceApi} from './marketintelligenceapi.js';
import {mountExecuteApi} from './execute.js';
import { RELEASE_POLICY } from './lib/releasepolicy.js';
import { riskPolicyView, RISK_POLICY } from './lib/riskpolicy.js';
import { executeAutomatedTrade, getAutomatedTrades, startPositionMonitor, stopPositionMonitor, automationNewsStatus } from './lib/automation.js';
import { SNIPER_AUTOMATION_DRAFT } from './lib/sniperautomationplan.js';
import { createSniperLoop } from './lib/sniperloop.js';
import {createTrustedNews} from './lib/trustednews.js';
import {mountNewsIntelApi} from './newsintelapi.js';
import { mountMarketIntelligence } from './lib/intel/routes.js';
import { createMarketDataService } from './lib/marketdata/service.js';
import { createSignalService } from './lib/marketdata/signals.js';
import { mountMarketData } from './lib/marketdata/routes.js';
import { budgetedAiCall } from './lib/aibudget.js';
import { localSecurity, localSecurityConfig } from './lib/localsecurity.js';
/* ================================================================
 * AURUM — Express app (factory for testability)
 *   POST /api/signals/analyze   { symbol, force?, withNews? } -> decision JSON
 *   POST /api/news/expectations { symbol }                    -> news brief (Perplexity)
 *   GET  /api/signals/history   ?limit=20
 *   GET  /api/signals/usage     -> today's AI spend (all engines)
 *   GET  /api/health            -> engines/feed/budget
 *
 * Market data: read-only Exness MT5 candles may be supplied by the local
 * browser bridge for MTF analysis; otherwise the explicitly labelled public
 * Deriv/Yahoo analysis fallback is used. No simulation; unavailable data fails closed.
 * AI keys: server env (ANTHROPIC/OPENAI/PERPLEXITY_API_KEY) or per-request
 * x-ai-* headers from the Settings vault. Budget DAILY_BUDGET_USD shared.
 * Identity: authenticated local operator; client identity headers are ignored.
 * ================================================================ */

import express from 'express';
import crypto from 'crypto';
import WebSocket from 'ws';
import { log, withDiagnosticContext } from './lib/log.js';
import { correlation, diagnostic } from './lib/bridgediagnostics.js';
import { runDeterministicAnalysis, votesSummary, waitReason } from './lib/analyzer.js';
import { localDecision } from './lib/localdecision.js';
import { signalDiagnostics } from './lib/gateddecision.js';
import { closedCandleSets } from './lib/closedcandles.js';
import { GATE_CONTEXT_SEC, GATE_CONTEXT_CANDLES } from './lib/closedcandles.js';
import { marketStrength } from './lib/strength.js';
import { makeDecision, availableEngines, newsBriefViaPerplexity, newsBriefAny } from './lib/decision.js';
import { waSend, waStatus, waRateOk } from './lib/wa.js';
import { evaluateRisk, bossVerdict } from './lib/riskgate.js';
import { validateAsterSignal } from './lib/astergate.js';
import { buildAsterCandleEvidence, buildAsterPlanEvidence } from './lib/asterevidence.js';
import * as productionKillSwitch from './lib/killswitch.js';
import { runPipeline } from './lib/pipeline/index.js';
import { parseRss, biasFor, calendarTodayUtc, parseFfCalendar, calendarWeek, RSS_SOURCES, automationEventsFromFf } from './lib/news.js';
import { dailyBarInfo, dailyIndex, dailyYahooSource, dailyIndexMaStrategy, parseYahooChart, indexDailySignal, dailyHistoryCandles } from './lib/indices.js';
import { sma, rsi } from './lib/indicators.js';
import { fetchCandles as derivFetchCandles, fetchCandlesByCode as derivFetchCandlesByCode, fetchActiveSymbols as derivFetchActiveSymbols, fetchTickByCode as derivFetchTickByCode, DERIV_SYMBOLS } from './lib/derivfeed.js';
import { createDerivRouter, attachDerivWs } from './derivproxy.js';
import { runBacktest } from './lib/backtest.js';
import { evaluateSetups, DEFAULT_SETUP_CONFIG } from './lib/setups.js';
import { runSetupsBacktest } from './lib/setupsBacktest.js';
import { mountOrbApi, ORB_ENABLED_ENV } from './orbapi.js';
import { detectPatterns, studyPatterns, PATTERN_KEYS, PATTERN_META, confirmedClosedCandles } from './lib/patterns.js';
import { rateLimit, dedupeBody, parseGranularity, parseIntInRange, GRANULARITIES } from './lib/limits.js';
import { resolveSymbolInput, INSTRUMENT_MAP, INSTRUMENTS, DERIV_CODE_MAP } from './lib/symbols.js';
import { derivAuthorize, derivBuy, derivSell, derivContractStatus } from './lib/tradederiv.js';
import { createPatModule } from './lib/derivpat.js';
import { todayKey } from './lib/store.js';
import { mountUpdatesApi } from './lib/updatesapi.js';
import { hostedGuard, isHostedRuntime } from './lib/hostedguard.js';
import { DRIVE_DATA_DIR, createDriveBackup, mountDriveBackupApi } from './lib/drivebackup.js';

export function configFromEnv(env = process.env) {
  return {
    ...localSecurityConfig(env),
    hosted: isHostedRuntime(env), /* read-only website copy: lib/hostedguard.js */
    apiKey: env.ANTHROPIC_API_KEY || '',
    openaiKey: env.OPENAI_API_KEY || '',
    perplexityKey: env.PERPLEXITY_API_KEY || '',
    model: env.CLAUDE_MODEL || 'claude-opus-4-1',
    openaiModel: env.OPENAI_MODEL || 'gpt-4o',
    perplexityModel: env.PERPLEXITY_MODEL || 'sonar',
    maxTokens: Number(env.CLAUDE_MAX_TOKENS || 800),
    dailyBudgetUsd: Number(env.DAILY_BUDGET_USD || 5),
    timeoutMs: Number(env.CLAUDE_TIMEOUT_MS || 30000),
    port: Number(env.PORT || 4100),
    corsOrigin: String(env.CORS_ORIGIN || '').trim(),
    derivRatePerMin: Number(env.DERIV_PROXY_RATE_PER_MIN || 60),
    backtestRatePerMin: Number(env.BACKTEST_RATE_PER_MIN || 12),
    /* The PC app on this computer reaches the scan through the local bridge (loopback peer). Its many panels share
       one user, so its scans get their own, larger allowance; remote peers keep backtestRatePerMin. */
    localScanRatePerMin: Number(env.LOCAL_SCAN_RATE_PER_MIN || 120),
    /* Candle history is read by every analysis panel (the Market State matrix alone reads six
       series per look), and on the PC every read arrives from the same loopback bridge. The scan
       allowance is far too small for that: one look plus any other open panel spent it and every
       timeframe then read "rate_limited". Loopback peers get their own allowance here; remote
       peers keep backtestRatePerMin. Replies served from the 60 s candle copy never spend one. */
    localHistoryRatePerMin: Math.max(1, Number(env.LOCAL_HISTORY_RATE_PER_MIN) || 120),
    /* A scan must ANSWER, even when the provider is slow: past this point the markets that are
       still reading come back as DATA_TIMEOUT rows instead of the whole scan being lost. The page
       asks with a 30 s deadline of its own, so the server's partial answer always arrives first. */
    scanDeadlineMs: Math.max(2000, Number(env.SCAN_DEADLINE_MS) || 22000),
    /* setups module: ANALYSIS-ONLY, opt-in. Default OFF — the endpoints below
       return 503 setups_disabled until AURUM_SETUPS_ENABLED=true. */
    setupsEnabled: String(env.AURUM_SETUPS_ENABLED || '').trim().toLowerCase() === 'true',
    /* ORB / SMC research engines: ANALYSIS-ONLY, default ON (read-only, rate-limited,
       no store writes). Set AURUM_ORB_ENABLED=false to switch the endpoints off. */
    AURUM_ORB_ENABLED: String(env.AURUM_ORB_ENABLED || 'true').trim().toLowerCase() !== 'false',
    AURUM_ORB_RATE_PER_MIN: Math.max(1, Number(env.AURUM_ORB_RATE_PER_MIN) || 12),
    AURUM_ORB_DEBUG: String(env.AURUM_ORB_DEBUG || '').trim().toLowerCase() === 'true',
    allowFramePreview: String(env.ALLOW_FRAME_PREVIEW || '').trim().toLowerCase() === 'true'
  };
}

const SYM_RE = /^[A-Z0-9/._ -]{1,24}$/;
const GRAN = { '1m': 60, '5m': 300, '15m': 900, '1h': 3600, '4h': 14400, '1d': 86400 };
function cleanSuppliedCandleSets(supplied) {
  if (!supplied || typeof supplied !== 'object') throw new Error('Candle sets are required.');
  const cleanRows = (rows, tf) => {
    /* m15 is also the signal gates' context (EMA 200 needs 200 closes): up to 300 rows, like the bridge's history cap. */
    const most = tf === 'm15' ? 300 : 200;
    if (!Array.isArray(rows) || rows.length < 50 || rows.length > most) throw new Error(tf + ' candle count must be 50–' + most + '.');
    const clean = rows.map((c) => {
      if (!c || ['time','open','high','low','close'].some(k =>
        !['number','string'].includes(typeof c[k]) || (typeof c[k] === 'string' && !c[k].trim())))
        throw new Error('Invalid ' + tf + ' candle evidence.');
      if (c.volume != null && (!['number','string'].includes(typeof c.volume) ||
        (typeof c.volume === 'string' && !c.volume.trim()) || !Number.isFinite(Number(c.volume)) || Number(c.volume) < 0))
        throw new Error('Invalid ' + tf + ' volume evidence.');
      const time = Number(c && c.time), open = Number(c && c.open), high = Number(c && c.high), low = Number(c && c.low), close = Number(c && c.close);
      if (![time, open, high, low, close].every(Number.isFinite) || time <= 0 || Math.min(open, high, low, close) <= 0 || high < Math.max(open, close, low) || low > Math.min(open, close, high)) throw new Error('Invalid ' + tf + ' OHLC candle.');
      return { time, open, high, low, close, volume: Number(c.volume) || 0 };
    });
    if (clean.some((c, i) => i > 0 && c.time <= clean[i - 1].time)) throw new Error('Unordered ' + tf + ' candles.');
    const last = clean[clean.length - 1].time, now = Date.now() / 1000;
    const maxAge = ({ m1: 180, m5: 660, h1: 7260, m15: 1860, h4: 28860, d1: 172860 })[tf] || 7260;
    if (last > now + 30 || now - last > maxAge) throw new Error('Exness ' + tf + ' candles are stale.');
    return clean;
  };
  const out = { m1: cleanRows(supplied.m1, 'm1'), m5: cleanRows(supplied.m5, 'm5'), h1: cleanRows(supplied.h1, 'h1') };
  for (const tf of ['m15', 'h4', 'd1']) if (supplied[tf] != null) out[tf] = cleanRows(supplied[tf], tf);
  return out;
}

/* A market that has only just resumed after a pause (the weekend, the daily break of gold): the
   feed is current again, but every finished candle is from before the pause, so closedCandleSets()
   reports `current: false` (lib/closedcandles.js). A reading made then gives the direction, the
   entry, the stop and the targets of the market as it stood before the pause.

   This server hands out no such reading. The PC is where an order ticket is filled from a reading,
   so the three routes that read a market answer with this instead: no signal and no level, and
   before any news or AI request is paid for and before anything is stored. It says why in the
   words of the website's row for the same state (src/hostedscan.js, resumedReading) and keeps the
   three candle fields. The first reading comes with the next 5-minute close.

   (The read-only Worker returns such a reading marked candle_current:false, and the page withholds
   it. A caller of this server does not have to know the mark to be safe.) */
const isResumed = (closed) => closed.close > 0 && !closed.current;
/* Canonical provider id for a display source label (master implementation):
   every signal response names where its candles came from, without ever
   exposing credentials or internal endpoints. */
function providerForSource(source) {
  const s = String(source || '');
  return s.includes('MT5') || s.includes('Exness') ? 'mt5-bridge' : s.includes('Yahoo') ? 'yahoo-public-daily' : 'deriv-public';
}

function resumedAnswer(symbol, source, latestCandleTime, closed) {
  return {
    symbol, error: 'STALE_DATA', data_state: 'stale',
    detail: symbol + ' has just resumed after a pause: no 5-minute candle has closed since, so a reading would describe the market before the pause. The first reading comes with the next 5-minute close.',
    source, data_source: source + ' \u00b7 resumed, waiting for a finished candle',
    provider: providerForSource(source), data_quality: 'STALE',
    latest_candle_time: latestCandleTime, candle_close: closed.close, candle_current: false
  };
}

function reusablePublicAnalysis(payload, now = Date.now()) {
  if (payload?.data_source !== 'Deriv public candles' || payload.candle_current !== true) return false;
  // This cache cannot prove provider freshness: consumers must check candle time.
  // It only isolates the public source from supplied account-specific history.
  return Number.isFinite(Number(payload.latest_candle_time)) && Number(payload.latest_candle_time) > 0;
}

export function createApp({ store, config, feed, derivConn = null, patDeps = {}, newsDeps = {}, releasePolicy = RELEASE_POLICY, sniperLoopOptions = {}, simulationService = null, signalService = null, sniperExecution = null, sniperWatch = null, paperService = null, newsIntelService = null, driveBackup = null, killSwitch = productionKillSwitch, sniperIntelligence = null, operatingMode = null, automationCalendar = null, marketDataDeps = {} }) {
  const { isTradingKilled, setTradingKilled, requireTrading, reviewStopRecovery, releaseStopRecovery } = killSwitch;
  const app = express();
  const analysisCache = new Map();
  app.set('trust proxy', false); /* behind the Railway LB: req.ip = real client so per-IP rate limits key correctly */
  const dataFeed = feed || { fetchCandles: derivFetchCandles, symbols: DERIV_SYMBOLS };
  /* The signal gates' 15-minute context (lib/gateddecision.js): GATE_CONTEXT_CANDLES across market closures.
     A failure leaves it out and the gates fail closed (the reading becomes WAIT); the reading itself stands. */
  const fetchGateContext = (symbol) => Promise.resolve()
    .then(() => dataFeed.fetchCandles(symbol, GATE_CONTEXT_SEC, GATE_CONTEXT_CANDLES, 2, { acrossClosures: true }))
    .then((rows) => (Array.isArray(rows) && rows.length ? rows : null), () => null);
  const marketFeed = feed || { fetchCandlesByCode: derivFetchCandlesByCode, fetchActiveSymbols: derivFetchActiveSymbols, fetchTickByCode: derivFetchTickByCode };


  app.use((req,res,next)=>{
    const reference=correlation(req.get('x-diagnostic-id'));
    req.diagnosticId=reference;res.set('X-Diagnostic-ID',reference);
    return withDiagnosticContext(reference,next);
  });

  /* ---- security headers (audit finding: none were present) ---- */
  app.use((req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    const reqHost = String(req.get('host') || '').toLowerCase().split(':')[0];
    if (!config.allowFramePreview && !reqHost.endsWith('.e2b.app')) {
      res.set('X-Frame-Options', 'DENY');
    }
    res.set('Referrer-Policy', 'no-referrer');
    res.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    /* report-only until the single-file inline build gets a strict CSP audit */
    res.set('Content-Security-Policy-Report-Only', "default-src 'self' https: wss: data: blob: 'unsafe-inline'");
    next();
  });

  // Readiness of this constructed application/listener only; no provider/account claims.
  app.get('/healthz', (_req,res)=>res.set('Cache-Control','no-store').json({ok:true}));
  app.use(localSecurity(config));
  app.use(express.json({ limit: '512kb' }));
  app.use(hostedGuard(config));
  app.get('/api/broker-scope', (_req,res)=>res.set('Cache-Control','no-store').json(BROKER_SCOPE));
  app.use((req,res,next)=>{
    if(!BROKER_SCOPE.derivConnectivity&&/^\/api\/deriv(?:\/|$)/i.test(req.path))return res.status(403).json({error:'DERIV_CONNECTIVITY_DISABLED',broker:'EXNESS',derivStatus:'DISABLED'});
    next();
  });
  mountSniperSignalApi(app,signalService,config);
  mountSniperCommandApi(app,{log:(event,detail)=>log.info(event,detail)});
  mountMarketIntelligenceWorkspaceApi(app,signalService);
  mountSniperIntelligenceApi(app,{service:sniperIntelligence,env:process.env,hosted:!!config.hosted,release:releasePolicy,killSwitch:isTradingKilled,feed,signalService,
    accountProvider: () => app.locals.operatingMode?.account(),
    quoteProvider: symbol => Promise.resolve(app.locals.operatingMode?.market?.(symbol, 'ANALYSIS')).then(value => value?.quote || null),
    instrumentProvider: symbol => Promise.resolve(app.locals.operatingMode?.market?.(symbol, 'ANALYSIS')).then(value => value?.instrument || null)});
  if(sniperExecution)mountExecuteApi(app,sniperExecution);
  mountPaperReplayApi(app,paperService);
  mountUpdatesApi(app);
  /* Settings backups into the Google Drive for Desktop folder (lib/drivebackup.js). The choice of folder is kept in
     server/data/, which an update keeps. Tests pass their own service with a temporary folder. */
  mountDriveBackupApi(app, driveBackup || createDriveBackup({ dataDir: DRIVE_DATA_DIR }));
  mountSniperSimulationApi(app,simulationService);
  app.get('/api/platform/status', (_req,res)=>res.set('Cache-Control','no-store').json(platformStatus({runtime:config.hosted?'render-readonly':'local',release:readBuildIdentity(),entryPolicy:ENTRY_POLICY})));
  app.get('/api/release-policy', (_req, res) => res.set('Cache-Control','no-store').json(RELEASE_POLICY));
  // Diagnostic only: no broker adapter/authorization is installed by this route.
  const executionMode=createExecutionModeService({runtime:config.hosted?'render-readonly':'local'});
  app.get('/api/execution-mode', (_req,res)=>res.set('Cache-Control','no-store').json(executionMode.status()));
  // Requirements preview only. Never infer trading authority from a saved risk profile.
  app.get('/api/sniper/automation-plan', (_req, res) => res.set('Cache-Control','no-store').json({
    ...SNIPER_AUTOMATION_DRAFT,
    executionAuthorized: false,
    notice: 'Requirements preview only. No live adapter is installed by this endpoint; release, account authorization, STOP and independent risk checks are unchanged.',
  }));
  const mutations = new Set(['/api/deriv/order','/api/deriv/fill','/api/deriv/confirm','/api/deriv/close',
    '/api/deriv/pat/confirm','/api/deriv/pat/close','/api/risk/fill','/api/automation/execute']);
  app.use((req,res,next) => {
    if (req.method !== 'GET' && mutations.has(req.path.toLowerCase().replace(/\/$/, '')) && releasePolicy.executionAvailable !== true)
      return res.status(403).json({error:RELEASE_POLICY.code,detail:RELEASE_POLICY.reason});
    next();
  });

  // Dependencies are server-owned only: no account/adapter/authority from storage or HTTP flags.
  // Production registers no continuous-loop broker adapter until its evidence contract is met.
  const sniperLoop = createSniperLoop({ ...sniperLoopOptions, policy: releasePolicy,
    authorize: typeof sniperLoopOptions.authorize !== 'function' ? undefined : async evidence => {
      if (isTradingKilled()) return { ok: false };
      const decision = await sniperLoopOptions.authorize(evidence);
      return isTradingKilled() ? { ok: false } : decision;
    } });
  app.locals.sniperLoop = sniperLoop;
  app.get('/api/sniper/loop', (_req, res) => {
    const status = sniperLoop.status();
    res.set('Cache-Control', 'no-store').json({ ...status,
      deploymentReason: releasePolicy.executionAvailable !== true ? RELEASE_POLICY.code
        : !status.available ? 'BROKER_LOOP_ADAPTER_OR_AUTHORITY_UNAVAILABLE' : null });
  });
  app.post('/api/sniper/loop/start', (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (isTradingKilled()) return res.status(503).json({ ok: false, code: 'EMERGENCY_STOP' });
    if (releasePolicy.executionAvailable !== true) return res.status(403).json({ ok: false, code: RELEASE_POLICY.code });
    const { binding, targetUsd, minStrength, maxCycles, maxSessionLossUsd } = req.body || {};
    try { res.json({ ok: true, data: sniperLoop.start({ binding, targetUsd, minStrength, maxCycles, maxSessionLossUsd }) }); }
    catch (e) { res.status(409).json({ ok: false, code: /^[A-Z_]+$/.test(e.code || '') ? e.code : 'LOOP_START_DENIED' }); }
  });
  // Revocation stays available even in an analysis-only release. Does not close existing trades.
  app.post('/api/sniper/loop/stop', (_req, res) => {
    res.set('Cache-Control', 'no-store').json({ ok: true, data: sniperLoop.stop() });
  });

  /* Owner-authorized 25 Dec 2026 PC-local automation relay (bridge/auto_bridge.py). Additive:
     canonical RELEASE_POLICY stays ANALYSIS_ONLY for hosted/browser; these routes are reachable
     only from the PC loopback and are refused on hosted by hostedguard.js. */
  const automationRL = rateLimit({ max: 20, name: 'automation' });
  /* Server-side calendar for the FAIL-CLOSED automation news gate (owner decision 26 Dec 2026). The caller
     never supplies the events. Unreachable feed -> the last copy (rejected once older than 12 h) -> none,
     and none means BLOCKED. Tests inject `automationCalendar`. */
  let autoCal = null;
  const loadAutomationCalendar = typeof automationCalendar === 'function' ? automationCalendar : async () => {
    if (autoCal && Date.now() - autoCal.at < 600000) return autoCal;
    try {
      const r = await fetch('https://nfs.faireconomy.media/ff_calendar_thisweek.json', { signal: AbortSignal.timeout(8000), headers: { 'user-agent': 'Mozilla/5.0 (compatible; aurum-calendar)' } });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const raw = await r.json();
      if (!Array.isArray(raw)) throw new Error('calendar shape');
      autoCal = { at: Date.now(), events: automationEventsFromFf(raw), source: 'ForexFactory public weekly calendar' };
    } catch { /* keep the previous copy; automationNewsStatus rejects it once it is too old */ }
    return autoCal;
  };
  const automationNews = async (symbol, newsStatus) => {
    let cal = null;
    try { cal = await loadAutomationCalendar(); } catch { cal = null; }
    return automationNewsStatus({ symbol, newsStatus, events: Array.isArray(cal?.events) ? cal.events : undefined, calendarAt: cal ? cal.at : null });
  };
  app.post('/api/automation/execute', automationRL, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (config.hosted) return res.status(403).json({ ok: false, code: 'HOSTED_READ_ONLY' });
    if (!/^(127\.|::1$|::ffff:127\.)/.test(String(req.socket?.remoteAddress || '')))
      return res.status(403).json({ ok: false, code: 'PC_LOCAL_ONLY' });
    if (isTradingKilled()) return res.status(503).json({ ok: false, code: 'EMERGENCY_STOP' });
    const body = req.body || {};
    const news = await automationNews(body.symbol, body.newsStatus);
    if (news.status === 'BLOCKED') return res.status(409).json({ ok: false, code: 'NEWS_BLOCKED', news });
    try {
      const ok = await executeAutomatedTrade(body, undefined, { throwOnError: true, hosted: config.hosted, releasePolicy,
        accountProvider: () => app.locals.operatingMode?.account?.(), killSwitch: isTradingKilled,
        operatingGuard: mode => { const reason = app.locals.operatingMode?.executionGuard?.(mode); return reason === null ? null : typeof reason === 'string' ? reason : 'OPERATING_MODE_UNVERIFIED'; } });
      return res.status(ok ? 200 : 502).json({ ok, news, trades: getAutomatedTrades() });
    } catch (e) {
      const code = e?.code || 'AUTOMATION_UNAVAILABLE';
      return res.status(code === 'EMERGENCY_STOP' ? 503 : ['INVALID_SIGNAL','INVALID_OPERATING_MODE'].includes(code) ? 400 : ['LIVE_EXECUTION_LOCKED','HOSTED_READ_ONLY'].includes(code) ? 403 : 409).json({ ok: false, code, news, trades: getAutomatedTrades() });
    }
  });
  app.get('/api/automation/status', (_req, res) => {
    let operating = null; try { operating = app.locals.operatingMode?.status?.(); } catch { /* unavailable is reported */ }
    const available = !config.hosted && isTradingKilled() === false && operating?.configuration?.main === true && operating?.configuration?.demoExecution === true && operating?.demoExecution === 'ENABLED';
    return res.set('Cache-Control', 'no-store').json({ available, canonicalReleasePolicy: RELEASE_POLICY.mode,
      automaticEntries: available, automaticClosures: available && operating?.configuration?.exit === true && operating?.services?.automation?.status === 'STARTED',
      realExecution: false, separateRealAuthorization: true, demoExecution: operating?.demoExecution || 'UNVERIFIED', demoExecutionReason: operating?.demoExecutionReason ?? null, authorization: operating?.authorization || null, operatingState: operating?.operatingState || null, newsFailOpen: false, newsFailClosed: true, openTrades: getAutomatedTrades() });
  });
  /* MEGA PRO phase 2: the one risk policy (static policy facts; no account data, no order path). */
  app.get('/api/risk-policy', (_req, res) => res.set('Cache-Control', 'no-store').json({ ...riskPolicyView(), limitsValues: RISK_POLICY }));
  app.post('/api/automation/stop', (_req, res) => {
    const result = setTradingKilled(true);
    const stopped = stopPositionMonitor(); app.locals.operatingMode?.halt?.();
    return res.set('Cache-Control', 'no-store').status(result.ok ? 200 : 503).json({ ok: result.ok, enabled: isTradingKilled(), ...stopped, ...(result.ok ? {} : { code: 'STOP_PERSISTENCE_FAILED' }) });
  });

  const trustedNews=createTrustedNews(newsDeps);
  app.post('/api/sniper/news',async(req,res)=>{
    res.set('Cache-Control','no-store');
    if(isTradingKilled())return res.status(503).json({ok:false,code:'EMERGENCY_STOP'});
    try{const proof=await trustedNews.attest(req.body);if(isTradingKilled())return res.status(503).json({ok:false,code:'EMERGENCY_STOP'});res.json(proof);}
    catch(e){res.status(503).json({ok:false,code:e.code?.startsWith('NEWS_')||e.code==='HIGH_IMPACT_NEWS'?e.code:'NEWS_SERVICE_UNAVAILABLE'});}
  });

  const userOf = (req) => req.operatorId || 'local';
  const aiKeysOf = (req) => ({
    claude: req.get('x-ai-claude') || '',
    openai: req.get('x-ai-openai') || '',
    perplexity: req.get('x-ai-perplexity') || ''
  });

  /* ---- chart pattern recognition (real candles, pure engine) ---- */
  const patternRL = rateLimit({ max: config.backtestRatePerMin, name: 'patterns' });

  app.post('/api/patterns/analyze', patternRL, async (req, res) => {
    const symbol = resolveSymbolInput(req.body?.symbol);
    if (!symbol) return res.status(400).json({ error: 'invalid_symbol', hint: 'e.g. EURUSD or EUR/USD' });
    const granularity = parseGranularity(req.body?.granularity ?? 300);
    if (!granularity) return res.status(400).json({ error: 'invalid_granularity', allowed: [60, 180, 300, 900, 1800, 3600, 7200, 14400, 86400] });
    const bars = parseIntInRange(req.body?.bars, 40, 240, 120);
    try {
      /* Request one look-ahead bar so the requested response count remains
         available after excluding the newest potentially-open candle. */
      const all = await dataFeed.fetchCandles(symbol, granularity, Math.max(bars + 1, 101));
      if (!all || all.length < 30) return res.status(502).json({ error: 'insufficient_history', got: all?.length ?? 0 });
      const closed = confirmedClosedCandles(all, granularity);
      if (closed.length < 30) return res.status(502).json({ error: 'insufficient_closed_history', got: closed.length });
      const window = closed.slice(-bars);
      const patterns = detectPatterns(window);
      res.json({ symbol, granularity, bars: window.length, patterns, candles: window, candle_close_confirmed: true, source: 'deriv-candles', ts: Date.now() });
    } catch (e) {
      res.status(502).json({ error: 'patterns_data_unavailable', detail: 'Provider request failed; sensitive details suppressed.' });
    }
  });

  app.post('/api/patterns/study', patternRL, async (req, res) => {
    const symbol = resolveSymbolInput(req.body?.symbol);
    if (!symbol) return res.status(400).json({ error: 'invalid_symbol' });
    const granularity = parseGranularity(req.body?.granularity ?? 300);
    if (!granularity) return res.status(400).json({ error: 'invalid_granularity' });
    const bars = parseIntInRange(req.body?.bars, 120, 1200, 600);
    const holdBars = parseIntInRange(req.body?.holdBars, 6, 120, 48);
    const keys = Array.isArray(req.body?.patterns) && req.body.patterns.length
      ? req.body.patterns.filter((k) => PATTERN_KEYS.includes(k)) : null;
    try {
      const candles = await dataFeed.fetchCandles(symbol, granularity, bars);
      if (!candles || candles.length < 80) return res.status(502).json({ error: 'insufficient_history', got: candles?.length ?? 0 });
      const study = studyPatterns(candles, { holdBars, keys });
      res.json(Object.assign({ symbol, granularity, source: 'deriv-candles', ts: Date.now(), meta: PATTERN_META }, study));
    } catch (e) {
      res.status(502).json({ error: 'study_data_unavailable', detail: 'Provider request failed; sensitive details suppressed.' });
    }
  });

  /* ---- Deriv secure proxy (server-side token; browser never sees it) ---- */
  /* kill switch (master §16): blocks every BUY-capable route (order/confirm/buy)
     on the env-token router too. Closes/quotes/portfolio stay open — reducing
     risk is always allowed. */
  app.use('/api/deriv', (req, _res, next) => {
    const p = String(req.path || '').replace(/\/+$/, '');
    return /\/(order|confirm|buy)$/.test(p) ? requireTrading(req, _res, next) : next();
  }, createDerivRouter({ conn: derivConn, config }));

  /* ---- backtest: walk-forward on REAL Deriv candles, indicator engine only ---- */
  app.post('/api/backtest',
    rateLimit({ max: config.backtestRatePerMin, name: 'backtest' }),
    async (req, res) => {
      const symbol = resolveSymbolInput(req.body?.symbol);
      if (!symbol) return res.status(400).json({ error: 'invalid_symbol', hint: 'e.g. EURUSD or EUR/USD' });
      const granularity = parseGranularity(req.body?.granularity ?? 300);
      if (!granularity) return res.status(400).json({ error: 'invalid_granularity', allowed: [60, 180, 300, 900, 1800, 3600, 7200, 14400, 86400] });
      const bars = parseIntInRange(req.body?.bars, 100, 1500, 500);
      try {
        const candles = await dataFeed.fetchCandles(symbol, granularity, bars);
        if (!candles || candles.length < 70) return res.status(502).json({ error: 'insufficient_history', got: candles?.length ?? 0 });
        const out = runBacktest({ candles, symbol });
        res.json(Object.assign({ granularity, source: 'deriv-candles', ts: Date.now() }, out));
      } catch (e) {
        res.status(502).json({ error: 'backtest_data_unavailable', detail: 'Provider request failed; sensitive details suppressed.' });
      }
    });

  /* ---- rule-based setups (ANALYSIS-ONLY): condition breakdown + walk-forward
          scoring. Flag OFF by default (AURUM_SETUPS_ENABLED=true to enable).
          These routes NEVER place orders, touch the sniper, or mutate state —
          display + journaling only. ---- */
  const setupsRL = rateLimit({ windowMs: 60000, max: 12, name: 'setups' });
  /* category: explicit body value wins, else the instrument universe's own
     class (forex/commodities/crypto/synthetics) — never guessed silently */
  const setupsCategory = (raw, symbol) => {
    const v = String(raw || '').toLowerCase().trim();
    if (['forex', 'commodities', 'indices', 'crypto', 'synthetic', 'synthetics'].includes(v)) return v;
    const inst = INSTRUMENT_MAP[symbol];
    if (inst) return inst.c;
    return 'forex';
  };
  const setupsGuard = (req, res) => {
    if (!config.setupsEnabled) { res.status(503).json({ error: 'setups_disabled', hint: 'Set AURUM_SETUPS_ENABLED=true to enable the analysis-only setups module.' }); return false; }
    return true;
  };
  app.post('/api/setups/analyze', setupsRL, (req, res) => {
    if (!setupsGuard(req, res)) return;
    const symbol = resolveSymbolInput(req.body?.symbol);
    if (!symbol) return res.status(400).json({ error: 'invalid_symbol', hint: 'e.g. EURUSD or EUR/USD' });
    const granularity = parseGranularity(req.body?.granularity ?? 300);
    if (!granularity) return res.status(400).json({ error: 'invalid_granularity', allowed: [60, 180, 300, 900, 1800, 3600, 7200, 14400, 86400] });
    const sessionStartUTC = Math.max(0, Math.min(23, parseIntInRange(req.body?.sessionStartUTC ?? DEFAULT_SETUP_CONFIG.orb.sessionStartUTC, 0, 23, DEFAULT_SETUP_CONFIG.orb.sessionStartUTC)));
    const category = setupsCategory(req.body?.category, symbol);
    (async () => {
      const candles = await dataFeed.fetchCandles(symbol, granularity, 400);
      const out = evaluateSetups({ symbol, candles, granularity, category, sessionStartUTC });
      res.json(Object.assign({ symbol, granularity, category, sessionStartUTC, source: 'deriv-candles', analysis_only: true, ts: Date.now() }, out));
    })().catch((e) => res.status(502).json({ error: 'setups_data_unavailable', detail: 'Provider request failed; sensitive details suppressed.' }));
  });
  app.post('/api/setups/backtest', setupsRL, (req, res) => {
    if (!setupsGuard(req, res)) return;
    const symbol = resolveSymbolInput(req.body?.symbol);
    if (!symbol) return res.status(400).json({ error: 'invalid_symbol', hint: 'e.g. EURUSD or EUR/USD' });
    const granularity = parseGranularity(req.body?.granularity ?? 300);
    if (!granularity) return res.status(400).json({ error: 'invalid_granularity', allowed: [60, 180, 300, 900, 1800, 3600, 7200, 14400, 86400] });
    const bars = parseIntInRange(req.body?.bars, 150, 1500, 800);
    const scoring = req.body?.scoring === 'r' ? 'r' : 'binary';
    const category = setupsCategory(req.body?.category, symbol);
    const sessionStartUTC = Math.max(0, Math.min(23, parseIntInRange(req.body?.sessionStartUTC ?? DEFAULT_SETUP_CONFIG.orb.sessionStartUTC, 0, 23, DEFAULT_SETUP_CONFIG.orb.sessionStartUTC)));
    (async () => {
      const candles = await dataFeed.fetchCandles(symbol, granularity, bars);
      const out = runSetupsBacktest({
        symbol, category, candles, granularity, scoring,
        horizonBars: DEFAULT_SETUP_CONFIG.horizonBars,
        spreadPips: Math.max(0, Number(req.body?.spreadPips ?? 2)),
        slippagePips: Math.max(0, Number(req.body?.slippagePips ?? 1)),
        pipSize: Number(req.body?.pipSize ?? 0.0001),
        sessionStartUTC
      });
      res.json(Object.assign({ symbol, granularity, category, source: 'deriv-candles', analysis_only: true, ts: Date.now() }, out));
    })().catch((e) => res.status(502).json({ error: 'setups_backtest_data_unavailable', detail: 'Provider request failed; sensitive details suppressed.' }));
  });

  const BOOT_ID = crypto.randomBytes(8).toString('hex'); /* changes on every (re)start — lets the UI detect stale tabs */
  app.get('/api/health', (req, res) => {
    const stats = config.hosted ? { cost: 0 } : store.statsToday('local');
    res.json({
      ok: true,
      build: BOOT_ID, // legacy process-instance marker, not the release identity
      release: readBuildIdentity(),
      ...(config.hosted ? {} : { running: RUNNING }), // the build this process was started from; the updater compares it
      runtime: config.hosted ? 'render-readonly' : 'local',
      release_policy: RELEASE_POLICY,
      engines: config.hosted ? { claude: false, chatgpt: false, perplexity: false } : { claude: Boolean(config.apiKey), chatgpt: Boolean(config.openaiKey), perplexity: Boolean(config.perplexityKey) },
      default_model: config.hosted ? 'technical' : config.model,
      live_feed: 'deriv-public',
      symbols: Object.keys(dataFeed.symbols || {}).length,
      budget: { cap: config.hosted ? 0 : config.dailyBudgetUsd, spent: stats.cost, day: todayKey() },
      available_now: config.hosted ? [] : availableEngines(config, {}).engines,
      ...(config.hosted ? { execution: false } : {})
    });
  });

  /* ---- MTF analysis on validated local Exness candles, or public Deriv fallback ---- */
  app.post('/api/signals/analyze', async (req, res) => {
    try {
      const body = req.body || {};
      const symbol = String(body.symbol || '').toUpperCase().trim();
      if (!SYM_RE.test(symbol)) return res.status(400).json({ error: 'invalid symbol' });
      if (config.hosted && (body.candleSets != null || body.dataSource === 'Exness MT5 local candles')) return res.status(403).json({ error: 'exness_local_only', detail: 'Exness candles are not accepted by the hosted API. Analyze them in the local browser/PC app.' });
      if (body.technicalOnly === true && symbol !== 'XAU/USD' && !config.hosted) return res.status(400).json({ error: 'technical_only_symbol_not_allowed', detail: 'This technical-only route is reserved for the dedicated XAU/USD monitor.' });
      const force = Boolean(body.force);
      const withNews = Boolean(body.withNews);
      const technicalOnly = config.hosted || body.technicalOnly === true;
      const user = userOf(req);
      const reqKeys = config.hosted ? {} : aiKeysOf(req);

      /* Five-minute technical-analysis cache (cost guard) unless force. A cached
         technical reading may carry an ASTER publication block; it is never
         relabelled as validated or made active merely because it is cached. */
      // Supplied account/source candles are never answered from a symbol-only public cache.
      const cacheAllowed = body.candleSets == null && !technicalOnly;
      const active = cacheAllowed ? store.getActive(user, symbol) : null;
      if (!technicalOnly && active && active.payload?.aster?.publishable === true && reusablePublicAnalysis(active.payload) && !force) {
        return res.json(Object.assign({}, active.payload, { meta: Object.assign({}, active.meta, { cached: true }) }));
      }
      const analysisCacheKey = user + ':' + symbol + ':' + withNews;
      const cachedAnalysis = analysisCache.get(analysisCacheKey);
      if (cacheAllowed && !force && cachedAnalysis && Date.now() - cachedAnalysis.at < 5 * 60 * 1000 && reusablePublicAnalysis(cachedAnalysis.payload)) {
        return res.json(Object.assign({}, cachedAnalysis.payload, {
          meta: Object.assign({}, cachedAnalysis.payload.meta, { cached: true })
        }));
      }

      /* Prefer validated read-only MT5 candles supplied by the local browser bridge.
         Legacy/server callers retain the public Deriv path as the labelled fallback. */
      let candleSets, dataSource = 'Deriv public candles';
      if (body.candleSets != null) {
        const supplied = body.candleSets;
        if (body.dataSource !== 'Exness MT5 local candles' || !supplied || typeof supplied !== 'object')
          return res.status(400).json({ error: 'invalid_candle_source' });
        try {
          candleSets = cleanSuppliedCandleSets(supplied);
          dataSource = 'Exness MT5 local candles';
        } catch (e) {
          return res.status(400).json({ error: 'invalid_exness_candles', detail: 'Provider request failed; sensitive details suppressed.' });
        }
      } else if (!DERIV_CODE_MAP[symbol] && dailyYahooSource(symbol)) {
        /* Indices, oil futures and US stocks have no Deriv feed: asking Deriv for M1/M5/H1 always failed and
           answered 502 "live data unavailable". Say what is true instead: this multi-timeframe analysis is not
           offered for them; their real daily reading is in the market scan (Yahoo daily, labelled). */
        return res.status(422).json({ error: 'unsupported_timeframe', data_quality: 'UNSUPPORTED', provider: 'yahoo-public-daily', symbol,
          detail: symbol + ' has no intraday candles from the free public sources this app uses, so the M1/M5/H1 analysis is not offered. Its daily (D1) reading is available in the market scan.' });
      } else {
        try {
          const [m1, m5, h1] = await Promise.all([
            dataFeed.fetchCandles(symbol, GRAN['1m'], 120),
            dataFeed.fetchCandles(symbol, GRAN['5m'], 120),
            dataFeed.fetchCandles(symbol, GRAN['1h'], 120)
          ]);
          if (!m1?.length || !m5?.length || !h1?.length) throw new Error('empty candles');
          candleSets = { m1, m5, h1 };
        } catch (e) {
          return res.status(502).json({ error: 'live_data_unavailable', provider: 'deriv-public', data_quality: 'UNAVAILABLE', detail: 'Provider request failed; sensitive details suppressed.' });
        }
      }

      /* ASTER independently requests its D1/H4/H1/M15 evidence. If a timeframe
         is unavailable, it remains absent and the evidence builder reports UNKNOWN;
         the technical PC-parity reading continues to use its original M1/M5/H1 sets. */
      if (dataSource === 'Deriv public candles') {
        const extra = await Promise.allSettled([
          /* 15m doubles as the signal gates' context: GATE_CONTEXT_CANDLES across closures (ASTER still reads its last 120). */
          dataFeed.fetchCandles(symbol, GATE_CONTEXT_SEC, GATE_CONTEXT_CANDLES, 2, { acrossClosures: true }),
          dataFeed.fetchCandles(symbol, GRAN['4h'], 120),
          dataFeed.fetchCandles(symbol, GRAN['1d'], 120)
        ]);
        for (const [i, tf] of ['m15', 'h4', 'd1'].entries()) {
          const result = extra[i];
          if (result.status === 'fulfilled' && Array.isArray(result.value)) candleSets[tf] = result.value;
        }
      }

      /* One reading per finished 5-minute candle, the same one the Cloudflare site and the
         browser make from these candles (lib/closedcandles.js). `latest_candle_time` stays the
         newest 1-minute candle the feed returned, finished or not: it says whether the feed is
         current. `candle_close` is the 5-minute close the reading belongs to. `candle_current`
         is true for a reading this route hands out; it is false only when the feed holds no
         finished 5-minute candle at all (candle_close 0), which the analysis reports itself. */
      const latestCandleTime = Number(candleSets.m1[candleSets.m1.length - 1]?.time || 0);
      const closed = closedCandleSets(candleSets);
      /* Just resumed after a pause: no reading (see resumedAnswer above). 409: the request is in
         order, the market is not in a state to be read yet. */
      if (isResumed(closed)) return res.status(409).json(resumedAnswer(symbol, dataSource, latestCandleTime, closed));
      const det = runDeterministicAnalysis(symbol, closed.sets, { current: closed.current });
      const price = det.analyses.m1?.currentPrice ?? null;
      const sentiment = det.sentiment || { score: 50, bias: 'neutral', source: 'derived' };

      /* optional news brief via Perplexity (needs key) */
      let newsBrief = '';
      if (withNews && !technicalOnly) {
        const perpKey = reqKeys.perplexity || config.perplexityKey;
        if (perpKey) {
          try {
            const brief = await budgetedAiCall({store,config,session:user,model:config.perplexityModel,endpoint:'/api/news',engine:'perplexity',promptBytes:1000},()=>newsBriefViaPerplexity(symbol, perpKey, config.perplexityModel, Math.min(config.timeoutMs, 20000)));
            newsBrief = brief.text;
          } catch { newsBrief = ''; }
        }
      }

      const { decision, meta } = technicalOnly
        ? { decision: localDecision(det), meta: { mode: 'technical', reason: 'technical_only', engines: [], spent: 0, cap: config.hosted ? 0 : config.dailyBudgetUsd } }
        : await makeDecision({ det, symbol, sentiment, config, store, user, reqKeys, newsBrief });

      const wr = decision.signal === 'WAIT' ? waitReason(det, { maxAgeSec: 3 * 3600 + 300 }, decision) : null;
      const payload = Object.assign({}, decision, {
        symbol,
        timeframe: 'MTF',
        price,
        mtf_signal: det.mtfSignal,
        maStrategy: det.maStrategy, maStrategyTimeframe: det.maStrategyTimeframe, maStrategies: det.maStrategies,
        votes: votesSummary(det.analyses),
        wait_reason: wr ? wr.code : null,
        wait_detail: wr ? wr.detail : null,
        data_ok: det.ok,
        sentiment_score: sentiment.score,
        sentiment_source: sentiment.source,
        news: newsBrief ? { available: true, brief: newsBrief } : { available: false, reason: technicalOnly ? 'technical_only' : 'no_perplexity_key' },
        data_source: dataSource,
        provider: providerForSource(dataSource),
        data_quality: closed.current ? 'VALID' : 'STALE',
        latest_candle_time: latestCandleTime,
        candle_close: closed.close,
        candle_current: closed.current,
        /* GOLD MARKET STRENGTH: deterministic technical evidence from the same
           completed candle sets — shared with the browser fallback (strength.js). */
        diagnostics: signalDiagnostics(det, decision),
        strength: marketStrength(closed.sets, { currentPresent: !!closed.current })
      });
      /* ASTER strategy inventory: keep the repository's two strategy families
         separate. The source currently defines 4 rule-based setups and 12
         chart patterns (16 inventory entries, not 15). Each family is evaluated
         against the same completed M5 candle window; no strategies are invented. */
      let asterStrategyEvaluation;
      try {
        const m5Window = closed.sets.m5;
        const ruleBased = evaluateSetups({
          symbol, candles: m5Window, granularity: GRAN['5m'],
          category: setupsCategory(null, symbol)
        });
        const detected = detectPatterns(m5Window);
        const detectedByKey = new Map(detected.map((p) => [p.key, p]));
        asterStrategyEvaluation = {
          ruleBasedSetups: {
            expected: ruleBased.results.length,
            evaluated: ruleBased.results.length,
            results: ruleBased.results
          },
          chartPatterns: {
            expected: PATTERN_KEYS.length,
            evaluated: PATTERN_KEYS.length,
            results: PATTERN_KEYS.map((key) => ({
              key,
              state: detectedByKey.has(key) ? 'DETECTED' : 'NOT_DETECTED',
              detection: detectedByKey.get(key) || null
            }))
          },
          totalInventoryEntries: ruleBased.results.length + PATTERN_KEYS.length,
          source: 'completed M5 candles'
        };
      } catch (strategyError) {
        asterStrategyEvaluation = {
          ruleBasedSetups: { expected: 4, evaluated: 0, results: [] },
          chartPatterns: { expected: PATTERN_KEYS.length, evaluated: 0, results: [] },
          totalInventoryEntries: 4 + PATTERN_KEYS.length,
          error: 'Strategy validation failed; details suppressed.'
        };
      }
      const rawDirection = String(payload.signal || '').toUpperCase();
      const asterDirection = rawDirection === 'BUY' ? 'LONG' : rawDirection === 'SELL' ? 'SHORT' : rawDirection;
      const asterSets = Array.isArray(candleSets.m15) && candleSets.m15.length > 120 ? Object.assign({}, candleSets, { m15: candleSets.m15.slice(-120) }) : candleSets;
      const candleEvidence = buildAsterCandleEvidence({ candleSets: asterSets, direction: asterDirection });
      const planEvidence = buildAsterPlanEvidence({
        direction: asterDirection, entry: payload.entry, stopLoss: payload.stop_loss,
        tp1: payload.tp1, tp2: payload.tp2
      });
      const aster = validateAsterSignal({
        symbol,
        direction: asterDirection,
        setupDetected: ['BUY', 'SELL', 'LONG', 'SHORT'].includes(rawDirection),
        evidence: Object.assign({}, candleEvidence.evidence, {
          symbolValid: true,
          candleCloseConfirmed: closed.current === true,
          stopLossValid: planEvidence.stopLossValid,
          measuredTargetsValid: planEvidence.measuredTargetsValid
        }),
        confluence: candleEvidence.confluence,
        evidenceDetails: {
          bidAskValid: 'The Deriv public feed implementation supplies one quote, not an independently verified bid and ask.',
          spreadValid: 'Spread cannot be calculated without a trusted bid/ask pair.',
          newsValidated: 'No trusted, timestamped, instrument-matched news validation is wired into this analysis request.',
          positionSizingValid: 'No authenticated account equity, account currency, or position-size evidence is available.',
          brokerConstraintsValid: 'No authenticated broker instrument specification or account constraint evidence is available.',
          riskWithinLimit: 'Account-specific monetary risk cannot be verified without authenticated account and sizing data.'
        },
        rrAtTp1: planEvidence.rrAtTp1,
        accountRiskPercent: null,
        configuredRiskLimitPercent: Number(process.env.ASTER_MAX_ACCOUNT_RISK_PERCENT)
      }, {
        minimumConfluenceScore: Number.isFinite(Number(process.env.ASTER_MIN_CONFLUENCE_SCORE))
          ? Number(process.env.ASTER_MIN_CONFLUENCE_SCORE) : 70
      });
      payload.aster = Object.assign({}, aster, {
        strategyEvaluation: asterStrategyEvaluation,
        candleEvidence: candleEvidence.frames,
        planEvidence: planEvidence.diagnostics,
        evidenceSource: candleEvidence.source,
        unresolvedEvidence: aster.checks.filter((check) => check.status === 'UNKNOWN').map((check) => check.name)
      });
      /* Keep the deterministic technical reading byte-for-byte compatible with
         the browser and Worker. ASTER is a separate publication decision: it
         may block publication, but must never rewrite signal/levels/wait fields. */
      payload.aster.publicationBlocked = !aster.publishable;
      payload.aster.publicationDecision = aster.publishable
        ? 'ALLOW_MANUAL_REVIEW'
        : 'BLOCK_PUBLICATION';
      log.info('aster.validation', {
        symbol, status: aster.status, score: aster.score,
        checks: aster.checks, rejectionReasons: aster.rejectionReasons
      });
      const fullMeta = Object.assign({}, meta, { cached: false, at: new Date().toISOString() });

      if (!technicalOnly) {
        /* Keep an auditable history row for every completed analysis, but only
           ASTER-approved results are active. The cache stores the technical
           reading separately so fail-closed publication does not break parity. */
        store.addSignal({
          user, symbol, timeframe: 'MTF',
          signal: payload.signal, confidence: payload.confidence, entry: payload.entry,
          active: aster.publishable, created_at: new Date().toISOString(),
          model: payload.model, meta: fullMeta, payload
        });
        if (cacheAllowed) analysisCache.set(analysisCacheKey, { at: Date.now(), payload: Object.assign({}, payload, { meta: fullMeta }) });
      }

      res.json(Object.assign({}, payload, { meta: fullMeta }));
    } catch (e) {
      res.status(500).json({ error: 'analysis_unavailable', data_quality: 'UNAVAILABLE', detail:'Internal details suppressed.' });
    }
  });

  /* ---- technical-only scan on REAL candles (no AI cost) ----
     Used by the scanner grid: honest deterministic signals, $0 AI. */
  const idxCache = new Map(); /* index -> {at, candles} (15-min TTL) */
  const scanRemoteRL = rateLimit({ max: config.backtestRatePerMin, name: 'scan' });
  const scanLocalRL = rateLimit({ max: config.localScanRatePerMin, name: 'scan-local' });
  /* The TCP peer, not a forwarded header: only a process on this computer (the PC bridge) counts as local. */
  const loopbackPeer = (req) => /^(127\.|::1$|::ffff:127\.)/.test(String(req.socket?.remoteAddress || ''));
  app.post('/api/signals/scan', (req, res, next) => (loopbackPeer(req) ? scanLocalRL : scanRemoteRL)(req, res, next), async (req, res) => {
    const supplied = Array.isArray(req.body?.symbols) ? req.body.symbols.length : 0;
    const wanted = Array.isArray(req.body?.symbols) ? req.body.symbols.slice(0, 14) : [];
    if (!wanted.length) return res.status(400).json({ error: 'symbols_required' });
    /* Bounded concurrency: at most 4 symbols fetch provider candles at once, so one slow
       provider cannot fan out into 14x4 simultaneous upstream requests. Order is preserved. */
    const SCAN_CONCURRENCY = 4;
    const scanDeadlineMs = Math.max(0, Number(config.scanDeadlineMs) || 0);
    /* One deadline for the whole answer, not per market: the caller needs a complete response
       before its own timeout, and a market still reading at the deadline says so explicitly. */
    let scanDeadlineTimer = null;
    const scanDeadline = scanDeadlineMs ? new Promise((resolveDeadline) => {
      scanDeadlineTimer = setTimeout(() => resolveDeadline(true), scanDeadlineMs);
      if (scanDeadlineTimer.unref) scanDeadlineTimer.unref();
    }) : null;
    const withinDeadline = (symbol, work) => (scanDeadline
      ? Promise.race([work, scanDeadline.then(() => ({
        symbol,
        error: 'DATA_TIMEOUT',
        provider: dailyYahooSource(symbol) ? 'yahoo-public-daily' : 'deriv-public', data_quality: 'UNAVAILABLE',
        detail: 'Candles were still loading when the scan deadline passed. Read again shortly; nothing is estimated.',
        ts: Date.now()
      }))])
      : work);
    let scanActive = 0; const scanWaiters = [];
    const scanSlot = async (fn) => {
      if (scanActive >= SCAN_CONCURRENCY) await new Promise(r => scanWaiters.push(r));
      scanActive++;
      try { return await fn(); } finally { scanActive--; scanWaiters.shift()?.(); }
    };
    const out = await Promise.all(wanted.map(async (rawSym) => {
      const symbol = String(rawSym || '').toUpperCase().trim();
      if (!SYM_RE.test(symbol)) return { symbol: symbol.slice(0, 40), error: 'INVALID_SYMBOL', provider: null, data_quality: 'INVALID_DATA', detail: 'Symbol is not in a supported format.' };
      return withinDeadline(symbol, scanSlot(async () => { try {
        /* Stock indices (US and GER40): Deriv does not carry them (probe-verified) — daily
           candles from Yahoo's public endpoint, one-timeframe technical read,
           labelled 'technical-daily'. Analysis-only: no order levels invented. */
        /* Indices keep their exact existing branch; oil futures and US stocks
           (universal registry additions with no Deriv code) take the same
           honest daily-context-only path via their Yahoo daily source. */
        const index = dailyYahooSource(symbol);
        if (index) {
          let rows = idxCache.get(symbol);
          if (!rows || Date.now() - rows.at > 900000) {
            const r = await fetch('https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(index.yahoo) + '?interval=1d&range=1y', { signal: AbortSignal.timeout(9000), headers: { 'user-agent': 'Mozilla/5.0 (compatible; aurum-indices)' } });
            if (!r.ok) throw new Error('index feed HTTP ' + r.status);
            const json = await r.json(), candles = parseYahooChart(json), at = Date.now();
            rows = { at, candles, bar: dailyBarInfo(json, candles, at) };
            idxCache.set(symbol, rows);
          }
          const sig = indexDailySignal(rows.candles, { sma, rsi });
          if (!sig.ok) throw new Error('insufficient history for ' + symbol);
          const strategy = dailyIndexMaStrategy(rows.candles, rows.bar?.final);
          return {
            symbol, price: sig.price, mtf_signal: 'DAILY_CONTEXT_ONLY', data_ok: true,
            maStrategy: strategy, maStrategyTimeframe: 'D1', maStrategies: { d1: strategy },
            signal: 'WAIT', context_signal: sig.context_signal, bias: sig.bias,
            analysis_status: sig.analysis_status, tradeable: false, votes: sig.votes,
            wait_reason: sig.wait_reason, wait_detail: sig.wait_detail,
            confidence: null, entry: null, stop_loss: null, tp1: null, tp2: null,
            tf: 'DAILY (index)', model: 'technical-daily', source: 'Yahoo Finance public daily data', provider: 'yahoo-public-daily', data_quality: 'VALID', ts: Date.now()
          };
        }
        const [m1, m5, h1, m15] = await Promise.all([
          dataFeed.fetchCandles(symbol, GRAN['1m'], 120),
          dataFeed.fetchCandles(symbol, GRAN['5m'], 120),
          dataFeed.fetchCandles(symbol, GRAN['1h'], 120),
          fetchGateContext(symbol)
        ]);
        /* Finished candles only, as of the last 5-minute close: the same reading the Cloudflare
           site makes (lib/closedcandles.js; see /api/signals/analyze above for the three fields). */
        const closed = closedCandleSets(m15 ? { m1, m5, h1, m15 } : { m1, m5, h1 });
        const latestCandleTime = Number(m1?.[m1.length - 1]?.time || 0);
        /* Just resumed after a pause: a row without a reading (see resumedAnswer above). */
        if (isResumed(closed)) return Object.assign(resumedAnswer(symbol, 'Deriv public candles', latestCandleTime, closed), { ts: Date.now() });
        const det = runDeterministicAnalysis(symbol, closed.sets, { current: closed.current });
        const dec = localDecision(det);
        const scanDirection = String(dec.signal || '').toUpperCase();
        const scanAster = validateAsterSignal({
          symbol,
          direction: scanDirection === 'BUY' ? 'LONG' : scanDirection === 'SELL' ? 'SHORT' : scanDirection,
          setupDetected: scanDirection === 'BUY' || scanDirection === 'SELL' || scanDirection === 'LONG' || scanDirection === 'SHORT',
          evidence: {
            symbolValid: true, marketDataFresh: det.ok === true,
            candleCloseConfirmed: closed.current === true,
            bidAskValid: null, spreadValid: null, ohlcValid: null,
            d1Trend: null, h4Trend: null, h1Setup: null, m15Confirmation: null,
            indicatorsValid: null, structureValid: null, newsValidated: null,
            stopLossValid: null, measuredTargetsValid: null, positionSizingValid: null,
            brokerConstraintsValid: null, riskWithinLimit: null
          },
          confluence: {
            htfStructure: null, priceAction: null, setupQuality: null,
            indicators: null, entryConfirmation: null, newsConditions: null
          },
          rrAtTp1: dec.atr_target_ratio == null ? null : Number(dec.atr_target_ratio),
          accountRiskPercent: null,
          configuredRiskLimitPercent: Number(process.env.ASTER_MAX_ACCOUNT_RISK_PERCENT)
        }, {
          minimumConfluenceScore: Number(process.env.ASTER_MIN_CONFLUENCE_SCORE || 70)
        });
        const price = det.analyses.m1?.currentPrice ?? null;
        const wr = dec.signal === 'WAIT' ? waitReason(det, { maxAgeSec: 3 * 3600 + 300 }, dec) : null;
        return {
          symbol, price, mtf_signal: det.mtfSignal, data_ok: det.ok,
          maStrategy: det.maStrategy, maStrategyTimeframe: det.maStrategyTimeframe, maStrategies: det.maStrategies,
          /* Preserve the canonical deterministic reading for PC/browser/Worker parity.
             ASTER independently controls whether it may be published or acted on. */
          signal: dec.signal,
          aster: Object.assign({}, scanAster, {
            publicationBlocked: !scanAster.publishable,
            publicationDecision: scanAster.publishable ? 'ALLOW_MANUAL_REVIEW' : 'BLOCK_PUBLICATION'
          }),
          bias: dec.bias, votes: votesSummary(det.analyses),
          wait_reason: wr ? wr.code : null, wait_detail: wr ? wr.detail : null,
          confidence: dec.confidence,
          entry: dec.entry, stop_loss: dec.stop_loss, tp1: dec.tp1, tp2: dec.tp2,
          rrr: dec.rrr, atr_target_ratio: dec.atr_target_ratio, atr_unit: dec.atr_unit, rr_basis: dec.rr_basis,
          structural_stop: dec.structural_stop, structural_target: dec.structural_target, gates: dec.gates, diagnostics: signalDiagnostics(det, dec),
          tf: 'MTF 1m/5m/1h', model: 'technical',
          /* This scan reads Deriv public candles only (feed: 'deriv-public'). Naming it lets the
             page tie a reading to its source (src/signallease.js) instead of guessing. */
          source: 'Deriv public candles', provider: 'deriv-public',
          data_quality: closed.current ? 'VALID' : 'STALE',
          latest_candle_time: latestCandleTime, candle_close: closed.close, candle_current: closed.current,
          ts: Date.now()
        };
      } catch (e) {
        return { symbol, error: 'FEED_ERROR', provider: dailyYahooSource(symbol) ? 'yahoo-public-daily' : 'deriv-public', data_quality: 'UNAVAILABLE', detail: 'Provider request failed; sensitive details suppressed.' };
      }
      }));
    }));
    if (scanDeadlineTimer) clearTimeout(scanDeadlineTimer);
    const timedOut = out.filter((r) => r && r.error === 'DATA_TIMEOUT').length;
    res.json({
      results: out, feed: 'deriv-public', ts: Date.now(),
      deadline_ms: scanDeadlineMs || null,
      ...(timedOut ? { partial: true, timed_out: timedOut } : {}),
      ...(supplied > wanted.length ? { omitted: supplied - wanted.length } : {})
    });
  });

  /* ---- Exness MT5 automation: the gold-card TECHNICAL SIGNAL on MT5 closed candles ----
     Called only by the PC bridge (bridge/autotrader.py) through its loopback proxy, which
     sends the local API token. The reading is the SAME engine as the TECHNICAL SIGNAL card
     (closedCandleSets -> runDeterministicAnalysis -> localDecision, as /api/signals/scan),
     computed on the candles the connected MT5 terminal itself returned. This route computes
     a reading only: it never sends, sizes or authorises an order. */
  const AUTOTRADE_ENGINE = 'gold-card-technical-mtf-v1';
  const autotradeCaller = (req) => loopbackPeer(req)
    && String(req.get('x-aurum-local-api-token') || '') !== '' && req.get('x-aurum-local-api-token') === config.localApiToken;
  app.get('/api/autotrade/universe', (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!autotradeCaller(req)) return res.status(403).json({ error: 'autotrade_local_bridge_only' });
    res.json({ engine: AUTOTRADE_ENGINE, markets: INSTRUMENTS.map((i) => ({ symbol: i.s, category: i.c })) });
  });
  /* News gate for the bridge automation (bridge/autotrader.py `_enter`): the same fail-closed check, on the
     server's calendar. Read-only; it never sends, sizes or authorises an order. */
  app.post('/api/autotrade/news', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!autotradeCaller(req)) return res.status(403).json({ error: 'autotrade_local_bridge_only' });
    const symbol = String(req.body?.symbol || '').trim().slice(0, 24);
    if (!/^[A-Za-z0-9/._-]{2,24}$/.test(symbol)) return res.status(400).json({ error: 'invalid_symbol' });
    res.json({ engine: 'automation-news-fail-closed-v1', news: await automationNews(symbol), ts: Date.now() });
  });
  app.post('/api/autotrade/signal', (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!autotradeCaller(req)) return res.status(403).json({ error: 'autotrade_local_bridge_only' });
    if (isTradingKilled()) return res.status(503).json({ error: 'EMERGENCY_STOP' });
    const symbol = resolveSymbolInput(req.body?.symbol);
    if (!symbol) return res.status(400).json({ error: 'invalid_symbol' });
    let sets;
    try { sets = cleanSuppliedCandleSets(req.body?.candleSets); }
    catch { return res.status(422).json({ error: 'invalid_exness_candles', symbol }); }
    const closed = closedCandleSets(sets);
    if (!(closed.close > 0) || closed.current !== true)
      return res.status(409).json({ error: 'no_current_closed_candle', symbol, candle_close: closed.close || null });
    /* Gated like every other reading (lib/gateddecision.js): the bridge sends M15 as the gate context, and
       a BUY / SELL the gates do not pass is WAIT here, so DEMO AUTO never trades it. Levels are unchanged. */
    const det = runDeterministicAnalysis(symbol, closed.sets, { current: closed.current });
    const dec = localDecision(det);
    const pos = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null);
    res.json({
      engine: AUTOTRADE_ENGINE, symbol, signal: String(dec.signal || 'WAIT').toUpperCase(),
      confidence: Number.isFinite(Number(dec.confidence)) ? Number(dec.confidence) : null,
      entry: pos(dec.entry), stop_loss: pos(dec.stop_loss), tp1: pos(dec.tp1), tp2: pos(dec.tp2), rrr: dec.rrr ?? null,
      atr_target_ratio: dec.atr_target_ratio ?? null, gates: dec.gates,
      /* M5 ATR (the house timeframe) for the trade-setup panel; null when the analysis did not produce one. */
      atr_m5: pos(det.analyses?.m5?.indicators?.atr),
      wait_reason: (waitReason(det, {}, dec) || {}).code || null,
      mtf_signal: det.mtfSignal, votes: votesSummary(det.analyses), data_ok: det.ok === true,
      maStrategy: det.maStrategy, maStrategyTimeframe: det.maStrategyTimeframe, maStrategies: det.maStrategies,
      data_source: 'Exness MT5 local candles', candle_close: closed.close, candle_current: true, ts: Date.now()
    });
  });


  /* ---- broker-discovered Deriv market catalogue (read-only data) ---- */
  const marketRL = rateLimit({ max: config.backtestRatePerMin, name: 'markets' });
  app.get('/api/markets/deriv', marketRL, async (_req, res) => {
    try {
      if (typeof marketFeed.fetchActiveSymbols !== 'function') return res.status(503).json({ error: 'deriv_catalog_unavailable' });
      const markets = await marketFeed.fetchActiveSymbols();
      res.json({ markets, source: 'Deriv public active_symbols', data_status: 'live_catalogue', ts: Date.now() });
    } catch (e) {
      res.status(502).json({ error: 'deriv_catalog_unavailable', detail: 'Provider request failed; sensitive details suppressed.' });
    }
  });
  app.post('/api/markets/deriv/candles', marketRL, async (req, res) => {
    const code = String(req.body?.code || '').trim();
    if (!/^[A-Za-z0-9_]{2,32}$/.test(code)) return res.status(400).json({ error: 'invalid_market_code' });
    const granularity = parseGranularity(req.body?.granularity);
    if (![60, 300, 3600].includes(granularity)) return res.status(400).json({ error: 'invalid_granularity', allowed: [60, 300, 3600] });
    try {
      if (typeof marketFeed.fetchActiveSymbols !== 'function' || typeof marketFeed.fetchCandlesByCode !== 'function') return res.status(503).json({ error: 'deriv_market_history_unavailable' });
      const markets = await marketFeed.fetchActiveSymbols();
      const market = markets.find((m) => m.code === code);
      if (!market) return res.status(404).json({ error: 'market_not_active_on_deriv' });
      const count = parseIntInRange(req.body?.count, 50, 300, 120);
      const candles = await marketFeed.fetchCandlesByCode(code, granularity, count);
      if (!Array.isArray(candles) || candles.length < 50) return res.status(502).json({ error: 'insufficient_history', got: candles?.length ?? 0 });
      res.json({ code, name: market.name, market: market.market, candles, source: 'Deriv public candles', data_status: 'live', ts: Date.now() });
    } catch (e) {
      res.status(502).json({ error: 'deriv_market_history_unavailable', detail: 'Provider request failed; sensitive details suppressed.' });
    }
  });
  app.post('/api/markets/deriv/tick', marketRL, async (req, res) => {
    const code = String(req.body?.code || '').trim();
    if (!/^[A-Za-z0-9_]{2,32}$/.test(code)) return res.status(400).json({ error: 'invalid_market_code' });
    try {
      if (typeof marketFeed.fetchActiveSymbols !== 'function' || typeof marketFeed.fetchTickByCode !== 'function') return res.status(503).json({ error: 'deriv_market_tick_unavailable' });
      const markets = await marketFeed.fetchActiveSymbols();
      const market = markets.find((m) => m.code === code);
      if (!market) return res.status(404).json({ error: 'market_not_active_on_deriv' });
      const tick = await marketFeed.fetchTickByCode(code);
      res.json({ code, name: market.name, quote: tick.quote, epoch: tick.epoch, source: 'Deriv public tick', data_status: 'live', ts: Date.now() });
    } catch (e) {
      res.status(502).json({ error: 'deriv_market_tick_unavailable', detail: 'Provider request failed; sensitive details suppressed.' });
    }
  });

  /* ---- Deriv REAL account (PAT validated per request, never stored) ---- */
  const connectRL = rateLimit({ windowMs: 60000, max: Number(process.env.DERIV_CONNECT_RATE_PER_MIN || 12), name: 'deriv-connect' });
  /* ---- six-role analysis pipeline (master §5): SCOUT→NEWS→CHARTS→STRATEGY→RISK→BOSS.
     Analysis + verdict only — this route NEVER executes anything. ---- */
  app.post('/api/pipeline/analyze', connectRL, async (req, res) => {
    try {
      const symbol = String(req.body?.symbol || '');
      if (!symbol) return res.status(400).json({ error: 'bad_symbol' });
      let candleSets, dataSource = 'Deriv public candles';
      if (req.body?.candleSets != null) {
        if (req.body.dataSource !== 'Exness MT5 local candles') return res.status(400).json({ error: 'invalid_candle_source' });
        try { candleSets = cleanSuppliedCandleSets(req.body.candleSets); dataSource = 'Exness MT5 local candles'; }
        catch (e) { return res.status(400).json({ error: 'invalid_exness_candles', detail: 'Provider request failed; sensitive details suppressed.' }); }
      } else {
        const [m1, m5, h1, m15] = await Promise.all([
          dataFeed.fetchCandles(symbol, GRAN['1m'], 120),
          dataFeed.fetchCandles(symbol, GRAN['5m'], 120),
          dataFeed.fetchCandles(symbol, GRAN['1h'], 120),
          fetchGateContext(symbol),
        ]);
        candleSets = m15 ? { m1, m5, h1, m15 } : { m1, m5, h1 };
      }
      /* The finished candles of the last 5-minute close: the ones the reading shown above this
         panel was made from (/api/signals/analyze, lib/closedcandles.js), so the six roles and
         that reading speak of the same candles. */
      const closed = closedCandleSets(candleSets);
      /* Just resumed after a pause: the six roles are not asked to judge the market as it was before it. */
      if (isResumed(closed)) return res.status(409).json(resumedAnswer(symbol, dataSource, Number(candleSets.m1?.[candleSets.m1.length - 1]?.time || 0), closed));
      const det = runDeterministicAnalysis(symbol, closed.sets, { current: closed.current });
      const dec = localDecision(det);
      const pipeline = runPipeline({
        symbol, det, dec,
        /* Browser-supplied news/risk assertions are untrusted. Until the server
           owns a verified feed and authoritative account/risk state, fail closed. */
        newsItems: null,
        rule: {},
        riskInput: { killSwitch: isTradingKilled() },
      });
      pipeline.charts.dataSource = dataSource;
      res.json({ ok: true, pipeline, data_source: dataSource, candle_close: closed.close, candle_current: closed.current,
        maStrategy: det.maStrategy, maStrategyTimeframe: det.maStrategyTimeframe, maStrategies: det.maStrategies });
    } catch (e) {
      res.status(502).json({ error: 'pipeline_failed', detail: 'Provider request failed; sensitive details suppressed.' });
    }
  });
  const derivPatOf = (req) => String(req.get('x-deriv-pat') || req.body?.pat || '').trim();
  /* secrets never appear in logs — mask to shape only */
  const maskSecret = (v) => v ? '[REDACTED]' : '(none)';
  const derivLog = (event, fields) => log.info('deriv.audit', Object.assign({ event }, fields));
  /* App ID for account calls: per-session header -> body -> server env (never hard-coded). */
  const derivAppOf = (req) => String(req.get('x-deriv-appid') || req.body?.appId || process.env.DERIV_APP_ID || '').trim();

  /* ---- PAT-mode risk gates --------------------------------------
     Deriv's official WS is Cloudflare-walled against datacenter IPs
     (520 from Railway), so account calls execute in the USER'S BROWSER
     (PAT is session-only by design). The server validates, enforces the
     stake / max-open / daily-loss limits BEFORE every order, and books
     reported fills. The env-token proxy mode stays fully server-side. */
  const derivLimits = () => ({
    maxStakeUsd: Number(process.env.DERIV_MAX_STAKE_USD || 50),
    maxOpenTrades: Number(process.env.DERIV_MAX_OPEN_TRADES || 10),
    dailyLossLimitUsd: Number(process.env.DERIV_DAILY_LOSS_LIMIT_USD || 25)
  });
  const patRisk = { opens: new Map(), day: new Map(), reservations: new Map() };
  const ticketCtx = new Map(); // ticketId -> { accountId, derivSymbol, side, amount } (for confirm-side re-quote) // user -> count / {d,pnl}
  const patUser = (req) => userOf(req) || 'local';
  const patDayPnl = (u) => {
    const rec = patRisk.day.get(u);
    const today = new Date().toISOString().slice(0, 10);
    if (!rec || rec.d !== today) return 0;
    return rec.pnl;
  };
  const patBookPnl = (u, pnl) => {
    const today = new Date().toISOString().slice(0, 10);
    const rec = patRisk.day.get(u);
    if (!rec || rec.d !== today) patRisk.day.set(u, { d: today, pnl: Number(pnl) || 0 });
    else rec.pnl += Number(pnl) || 0;
  };

  /* NEW-API PAT sessions: PAT lives in server memory; browser only holds sid */
  const patApi = createPatModule(patDeps);

  app.post('/api/deriv/connect', (req, res) => {
    const pat = derivPatOf(req);
    const appId = derivAppOf(req);
    if (!/^[A-Za-z0-9._~-]{4,200}$/.test(pat)) {
      return res.status(401).json({ error: 'deriv_rejected', detail: 'Enter the API token from home.deriv.com → profile → API Management → API Tokens (Trade scope), or switch to the New API · PAT tab.' });
    }
    if (!/^[A-Za-z0-9._~-]{1,64}$/.test(appId)) {
      return res.status(401).json({ error: 'deriv_rejected', detail: 'Paste the Deriv App ID exactly as shown — it may contain letters (free: api.deriv.com → Register app).' });
    }
    res.json({ ok: true, mode: 'pat_browser', environment: process.env.ENVIRONMENT || 'demo', limits: derivLimits() });
  });

  app.post('/api/deriv/order', connectRL, dedupeBody({ name: 'deriv-order' }), (req, res) => {
    const { amount } = req.body || {};
    const pat = derivPatOf(req);
    if (!pat) return res.status(401).json({ error: 'no_pat', hint: 'Connect your Deriv account first.' });
    /* classic path executes FROM THE BROWSER: allowed on loopback (127.0.0.1 / ::1)
       by default for the local trading app unless explicitly set to 'false', and
       gated behind DERIV_ALLOW_BROWSER_EXEC=true on non-loopback hosts. */
    const realMode = String(process.env.ENVIRONMENT || 'demo').toLowerCase() === 'real';
    const rawBrowserExec = String(process.env.DERIV_ALLOW_BROWSER_EXEC || '').trim().toLowerCase();
    const remoteIp = String(req.socket?.remoteAddress || req.ip || '');
    const isLoopback = remoteIp === '127.0.0.1' || remoteIp === '::1' || remoteIp === '::ffff:127.0.0.1';
    const browserExecAllowed = rawBrowserExec ? rawBrowserExec === 'true' : isLoopback;
    if (realMode && !browserExecAllowed) {
      return res.status(403).json({ error: 'classic_exec_disabled', detail: 'Classic (browser-executed) orders are disabled for REAL accounts on remote servers. Use the PAT tab (server-executed) or set DERIV_ALLOW_BROWSER_EXEC=true on the server.' });
    }
    derivLog('classic_gate', { pat: maskSecret(pat), amount: Number(amount) || 0 });
    const u = patUser(req);
    const L = derivLimits();
    const stake = Number(amount);
    if (!Number.isFinite(stake) || stake <= 0) return res.status(400).json({ error: 'bad_amount' });
    if (stake > L.maxStakeUsd) return res.status(400).json({ error: 'stake_limit', detail: 'Stake $' + stake.toFixed(2) + ' exceeds the server-side limit of $' + L.maxStakeUsd + ' per trade.' });
    const opens = patRisk.opens.get(u) || 0;
    if (opens >= L.maxOpenTrades) return res.status(400).json({ error: 'open_trades_limit', detail: 'Server-side limit: at most ' + L.maxOpenTrades + ' open trades (currently ' + opens + ').' });
    const loss = patDayPnl(u);
    if (loss <= -L.dailyLossLimitUsd) return res.status(400).json({ error: 'daily_loss_limit', detail: 'Daily loss limit of $' + L.dailyLossLimitUsd + ' reached (today: $' + loss.toFixed(2) + '). Trading pauses until tomorrow.' });
    patRisk.opens.set(u, opens + 1);
    res.json({ ok: true, approved: true, limits: L, risk: { opens: opens + 1, dayPnl: loss } });
  });

  /* fill report from the browser-executed trade (books realized P/L) */
  app.post('/api/deriv/fill', (req, res) => {
    const u = patUser(req);
    const { kind, pnl } = req.body || {};
    if (kind === 'close') {
      patRisk.opens.set(u, Math.max(0, (patRisk.opens.get(u) || 1) - 1));
      if (pnl != null && Number.isFinite(Number(pnl))) patBookPnl(u, Number(pnl));
    }
    res.json({ ok: true, dayPnl: patDayPnl(u), opens: patRisk.opens.get(u) || 0 });
  });

  app.post('/api/deriv/close', (req, res) => {
    const pat = derivPatOf(req);
    const contractId = Number(req.body?.contract_id);
    if (!pat) return res.status(401).json({ error: 'no_pat' });
    if (!contractId) return res.status(400).json({ error: 'contract_id_required' });
    res.json({ ok: true, approved: true, contract_id: contractId });
  });

  /* ---- NEW-API PAT routes (server-executed, limits-gated) ---- */
  app.post('/api/deriv/pat/session', connectRL, async (req, res) => {
    const pat = derivPatOf(req);
    const appId = derivAppOf(req);
    if (!/^[A-Za-z0-9._~-]{4,200}$/.test(pat) || /\s/.test(pat)) {
      return res.status(401).json({ error: 'deriv_rejected', detail: 'Enter the PAT you generated in your Deriv dashboard (no spaces).' });
    }
    /* Per Deriv: the App ID is copied EXACTLY from the registered application —
       it is NOT documented as digits-only, so accept alphanumeric ids verbatim. */
    if (!/^[A-Za-z0-9._-]{1,64}$/.test(appId) || /\s/.test(appId)) {
      return res.status(401).json({ error: 'deriv_rejected', detail: 'Your Deriv-App-ID is required — copy it EXACTLY from your Deriv application (it may contain letters).' });
    }
    try {
      derivLog('session_attempt', { app_id: maskSecret(appId), pat: maskSecret(pat) });
      const sess = await patApi.createSession(pat, appId);
      const u = patUser(req);
      derivLog('session_ok', { app_id: maskSecret(appId), accounts: sess.accounts.length, primary: String(sess.primary.account_id).slice(0, 3) + '…' });
      res.json({ ok: true, sid: sess.sid, accounts: sess.accounts, primary: sess.primary, environment: sess.environment, limits: derivLimits(), user: u });
    } catch (e) {
      const safeCode=typeof e?.code==='string'&&/^[A-Za-z][A-Za-z0-9_]{1,63}$/.test(e.code)&&!/(TOKEN|SECRET|PASSWORD|KEY)/i.test(e.code)?e.code:'unknown';
      derivLog('session_fail', { app_id: maskSecret(appId), code: safeCode });
      res.status(e.code === 'bad_pat' ? 401 : 502).json({ error: 'pat_session_failed', detail: e.code==='bad_pat'?'Deriv rejected authentication: Invalid token or missing authorization. Verify the token and scopes locally.':'Broker/provider request failed; details suppressed.' });
    }
  });

  /* ---- admin diagnostics (audit Task 1.6): masked, key-gated ---- */
  app.post('/api/deriv/diagnose', connectRL, async (req, res) => {
    const key = String(req.get('x-diag-key') || '');
    const expected = String(process.env.AURUM_DIAG_KEY || '');
    if (!expected || !key || key.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(key), Buffer.from(expected))) {
      return res.status(403).json({ error: 'diag_disabled_or_forbidden', hint: 'Set AURUM_DIAG_KEY on the server and send it as the x-diag-key header.' });
    }
    const pat = derivPatOf(req);
    const appId = derivAppOf(req);
    const out = { ts: new Date().toISOString(), pat: maskSecret(pat), app_id: maskSecret(appId), checks: {} };
    /* 1) REST accounts probe (same request the connect flow makes) */
    try {
      const sess = await patApi.createSession(pat, appId);
      out.checks.rest_accounts = { ok: true, accounts: sess.accounts.map((a) => ({ account_id: String(a.account_id).slice(0, 3) + '…', account_type: a.account_type, balance: a.balance, currency: a.currency, status: a.status })) };
      patApi.drop(sess.sid); /* probe session discarded immediately */
    } catch (e) {
      out.checks.rest_accounts = { ok: false, code: e.code || 'rest_error', detail: 'Provider request failed; sensitive details suppressed.' };
    }
    /* 2) public WS reachability (feed) — no auth */
    out.checks.public_ws = await new Promise((resolve) => {
      try {
        const ws = new WebSocket(process.env.DERIV_PUBLIC_URL_OVERRIDE || 'wss://api.derivws.com/trading/v1/options/ws/public');
        const t = setTimeout(() => { try { ws.close(); } catch (e) {} resolve({ ok: false, detail: 'timeout' }); }, 6000);
        ws.on('open', () => { ws.send(JSON.stringify({ ping: 1 })); });
        ws.on('message', () => { clearTimeout(t); try { ws.close(); } catch (e) {} resolve({ ok: true }); });
        ws.on('error', (e) => { clearTimeout(t); resolve({ ok: false, detail: 'Provider request failed; sensitive details suppressed.' }); });
      } catch (e) { resolve({ ok: false, detail: 'Provider request failed; sensitive details suppressed.' }); }
    });
    /* 3) scope hints per Deriv docs */
    if (out.checks.rest_accounts && out.checks.rest_accounts.ok === false && /403|scope/i.test(out.checks.rest_accounts.detail || '')) {
      out.checks.scope_hint = 'Deriv signalled a scope problem — the PAT must include the Trade scope (and Read where offered) for accounts + OTP.';
    }
    res.json(out);
  });

  /* ---- generic server-side risk gate (audit Task 5): used by Exness bridge path ---- */
  app.post('/api/risk/gate', connectRL, (req, res) => {
    const u = patUser(req);
    const L = derivLimits();
    const stake = Number(req.body?.amount);
    if (!Number.isFinite(stake) || stake <= 0) return res.status(400).json({ error: 'bad_amount' });
    if (stake > L.maxStakeUsd) return res.status(400).json({ error: 'stake_limit', detail: 'Stake $' + stake.toFixed(2) + ' exceeds the server-side limit of $' + L.maxStakeUsd + ' per trade.' });
    const once = String(req.body?.once || '').trim().slice(0, 128);
    const reservationKey = once ? (u + ':' + once) : null;
    if (reservationKey && patRisk.reservations.has(reservationKey)) {
      return res.status(409).json({ error: 'duplicate_order', detail: 'This order intent was already reserved; use a fresh idempotency key for a new intent.' });
    }
    const report = evaluateRisk({
      limits: L,
      stake,
      opens: undefined, // app counters are not broker account evidence
      dayPnl: undefined,
      killSwitch: isTradingKilled(),
      venue: String(req.body?.venue || 'mt5'),
      rr: req.body?.rr,
      entry: req.body?.entry,
      sl: req.body?.sl,
      tp: req.body?.tp,
      marketHours: req.body?.marketHours,
      newsBlocked: req.body?.newsBlocked,
    });
    const boss = bossVerdict({ risk: report, setup: req.body?.setup || { present: false } });
    derivLog('risk_gate', { user: u, amount: stake, verdict: report.verdict });
    if (!report.approved) {
      return res.status(400).json({ error: 'risk_blocked', detail: report.reason, checks: report.checks, verdict: report.verdict, boss, killSwitch: isTradingKilled() });
    }
    patRisk.opens.set(u, (patRisk.opens.get(u) || 0) + 1);
    if (reservationKey) {
      patRisk.reservations.set(reservationKey, { user: u, once, status: 'pending', at: Date.now() });
      if (patRisk.reservations.size > 10000) {
        for (const [k, v] of patRisk.reservations) {
          if (v.status === 'released' || v.status === 'closed') patRisk.reservations.delete(k);
          if (patRisk.reservations.size <= 8000) break;
        }
      }
    }
    res.json({
      ok: true, approved: true, limits: L, reservation: once || null,
      risk: { opens: patRisk.opens.get(u) || 0, dayPnl: patDayPnl(u) },
      checks: report.checks, verdict: report.verdict, reason: report.reason, boss,
      killSwitch: isTradingKilled(),
    });
  });

  /* kill switch control (§16): stopping is always allowed; release needs a fresh,
     same-operator review and explicit confirmation, plus the diagnostics key if configured. */
  const releaseStop = (req) => releaseStopRecovery({operator:userOf(req),reviewId:req.body?.reviewId,
    confirmed:req.body?.confirmed,diagKey:req.headers['x-aurum-diag'] || req.body?.diag});
  const stopFailure = (r) => r.code === 'FRESH_STOP_RELEASE_CONFIRMATION_REQUIRED'
    ? { ...r, detail: 'Fresh STOP review and explicit confirmation are required.' }
    : r;
  app.get('/api/ctl/killswitch', connectRL, (_req, res) => {
    res.set('Cache-Control','no-store').json({ ok: true, enabled: isTradingKilled() });
  });
  app.post('/api/ctl/killswitch/review-release', connectRL, (req, res) => {
    res.set('Cache-Control','no-store').json(reviewStopRecovery(userOf(req)));
  });
  app.post('/api/ctl/killswitch/release', connectRL, (req, res) => {
    const result = releaseStop(req);
    if (result.ok && !result.enabled) app.locals.operatingMode?.resume?.();
    res.set('Cache-Control','no-store').status(result.ok ? 200 : 409).json(stopFailure(result));
  });
  app.post('/api/ctl/killswitch', connectRL, (req, res) => {
    const value = req.body?.on;
    const on = value === true || value === 'true' || value === 1;
    if (!on && value !== false && value !== 'false' && value !== 0) {
      return res.status(400).json({ ok: false, error: 'invalid_stop_state', detail: 'Provide an explicit on value.', enabled: isTradingKilled() });
    }
    const r = on ? setTradingKilled(true) : releaseStop(req);
    if (r.enabled) { sniperLoop.stop(); stopPositionMonitor(); app.locals.operatingMode?.halt?.(); }
    derivLog('killswitch', { on, ok: r.ok });
    if (!r.ok) {
      if (r.code) return res.status(409).json(stopFailure(r));
      if (on) return res.status(503).json({ error: 'stop_persistence_failed', detail: r.detail, enabled: r.enabled });
      return res.status(403).json({ error: 'diag_key_required', detail: r.detail, enabled: r.enabled });
    }
    if (!on && !r.enabled) app.locals.operatingMode?.resume?.();
    res.set('Cache-Control','no-store').json({ ok: true, enabled: r.enabled });
  });

  app.post('/api/risk/fill', (req, res) => {
    const u = patUser(req);
    const { kind, pnl } = req.body || {};
    const once = String(req.body?.once || '').trim().slice(0, 128);
    const key = once ? (u + ':' + once) : null;
    const reservation = key ? patRisk.reservations.get(key) : null;
    if (kind === 'release') {
      if (!reservation || reservation.status !== 'pending') {
        return res.status(409).json({ error: 'reservation_not_pending', detail: 'No releasable pending order reservation matches this intent.' });
      }
      reservation.status = 'released';
      patRisk.opens.set(u, Math.max(0, (patRisk.opens.get(u) || 0) - 1));
    } else if (kind === 'open' && reservation && reservation.status === 'pending') {
      reservation.status = 'committed';
      reservation.at = Date.now();
    } else if (kind === 'close') {
      if (!reservation || reservation.status !== 'committed') {
        return res.status(409).json({ error: 'reservation_not_committed', detail: 'No committed Exness order reservation matches this close.' });
      }
      reservation.status = 'closed';
      patRisk.opens.set(u, Math.max(0, (patRisk.opens.get(u) || 0) - 1));
      if (pnl != null && Number.isFinite(Number(pnl))) patBookPnl(u, Number(pnl));
    }
    res.json({ ok: true, dayPnl: patDayPnl(u), opens: patRisk.opens.get(u) || 0 });
  });

  app.post('/api/deriv/pat/proposal', async (req, res) => {
    const { sid, accountId, symbol, amount, side, duration, duration_unit } = req.body || {};
    if (!patApi.has(String(sid || ''))) return res.status(401).json({ error: 'no_session', detail: 'Reconnect your Deriv PAT session.' });
    const u = patUser(req);
    const L = derivLimits();
    const stake = Number(amount);
    if (!Number.isFinite(stake) || stake <= 0) return res.status(400).json({ error: 'bad_amount' });
    if (stake > L.maxStakeUsd) return res.status(400).json({ error: 'stake_limit', detail: 'Stake $' + stake.toFixed(2) + ' exceeds the server-side limit of $' + L.maxStakeUsd + ' per trade.' });
    const opens = patRisk.opens.get(u) || 0;
    if (opens >= L.maxOpenTrades) return res.status(400).json({ error: 'open_trades_limit', detail: 'Server-side limit: at most ' + L.maxOpenTrades + ' open trades.' });
    if (patDayPnl(u) <= -L.dailyLossLimitUsd) return res.status(400).json({ error: 'daily_loss_limit', detail: 'Daily loss limit of $' + L.dailyLossLimitUsd + ' reached.' });
    const code = (DERIV_SYMBOLS || {})[String(symbol || '')];
    if (!code) {
      const supported = Object.keys(DERIV_SYMBOLS || {}).sort().join(', ');
      return res.status(400).json({ error: 'unsupported_symbol', detail: 'No Deriv contract is mapped for "' + String(symbol || '') + '". Supported symbols: ' + supported + '.' });
    }
    try {
      const quote = await patApi.quote(String(sid), { accountId: String(accountId || ''), derivSymbol: code, side, amount: stake, duration: Number(duration) || 5, duration_unit: duration_unit || 'm' });
      const tid = crypto.randomUUID();
      patApi.stashTicket(tid, String(sid), quote);
      /* context so confirm can re-quote on a fresh connection — proposal ids
         are PER-CONNECTION (official docs), so a recycled socket invalidates them */
      ticketCtx.set(tid, { accountId: String(accountId || ''), derivSymbol: code, side, amount: stake });
      res.json({ ok: true, ticket: { id: tid, symbol, side, amount: stake, duration: quote.duration, duration_unit: quote.duration_unit }, quote: { payout: quote.payout, stake, currency: quote.currency, duration: quote.duration, duration_unit: quote.duration_unit, clamped: !!quote.clamped, requested: quote.requested, lineup_note: quote.lineup_note, ranges: quote.ranges } });
    } catch (e) {
      if(e.code==='unsupported_crypto_contract')return res.status(502).json({error:'unsupported_contract',detail:'Deriv new options API offers no Rise/Fall contracts for crypto. Use the MT5 bridge for supported CFDs.'});
      let detail = /duration/i.test(String(e.message || e)) ? 'Contract duration unavailable.' : 'Broker quote unavailable; sensitive details suppressed.';
      if (/duration/i.test(detail)) detail += ' — pick another duration in the trade ticket (Deriv offers different ranges per symbol; forex usually starts at 15 minutes).';
      res.status(502).json({ error: 'pat_quote_failed', detail });
    }
  });

  /* fresh balances for the account switcher (PAT held server-side; browser has only the sid) */
  app.post('/api/deriv/pat/refresh', connectRL, async (req, res) => {
    const sid = String((req.body || {}).sid || '');
    if (!patApi.has(sid)) return res.status(401).json({ error: 'no_session', detail: 'Reconnect your Deriv PAT session.' });
    try {
      res.json({ ok: true, accounts: await patApi.listAccounts(sid) });
    } catch (e) {
      res.status(502).json({ error: 'pat_refresh_failed', detail: 'Broker/provider request failed; details suppressed.' });
    }
  });

  app.post('/api/deriv/pat/confirm', async (req, res) => {
    const ticketId = String(req.body?.ticket?.id || '');
    const t = patApi.takeTicketAny(ticketId);
    const ctx = ticketCtx.get(ticketId); ticketCtx.delete(ticketId); /* single-use */
    if (!t || !ctx) return res.status(400).json({ error: 'ticket_stale', detail: 'Quote expired — place the order again (the ticket only decides symbol/side/stake/duration; the buy always uses a brand-new quote).' });
    try {
      /* ALWAYS a fresh proposal right before the buy — only that id is used.
         The stashed quote's id is never sent, so recycled-id failures cannot happen. */
      const { order, requoted, freshQuote } = await patApi.confirmSmartFresh(t.sid, { duration: t.quote.duration, duration_unit: t.quote.duration_unit }, ctx);
      const u = patUser(req);
      patRisk.opens.set(u, (patRisk.opens.get(u) || 0) + 1);
      derivLog('confirm_fresh_quote', { ticket: '…' + ticketId.slice(-6), payout: freshQuote.payout, duration: freshQuote.duration + freshQuote.duration_unit });
      res.json({ ok: true, order, requoted: true, fresh: { payout: freshQuote.payout, duration: freshQuote.duration, duration_unit: freshQuote.duration_unit } });
    } catch (e) {
      res.status(502).json({ error: 'pat_buy_failed', detail: 'Broker/provider request failed; details suppressed.' });
    }
  });

  /* settlement tracking for open Deriv binary contracts (docs-verified shape) */
  app.post('/api/deriv/pat/contract_status', async (req, res) => {
    const sid = String((req.body || {}).sid || '');
    const contractId = Number((req.body || {}).contract_id);
    const accountId = String((req.body || {}).accountId || '');
    if (!patApi.has(sid)) return res.status(401).json({ error: 'no_session', detail: 'Reconnect your Deriv PAT session.' });
    if (!contractId) return res.status(400).json({ error: 'contract_id_required' });
    try {
      res.json({ ok: true, contract: await patApi.contractStatus(sid, accountId, contractId) });
    } catch (e) {
      res.status(502).json({ error: 'contract_status_failed', detail: 'Broker/provider request failed; details suppressed.' });
    }
  });

  app.post('/api/deriv/pat/portfolio', async (req, res) => {
    const sid = String((req.body || {}).sid || '');
    const accountId = String((req.body || {}).accountId || '');
    if (!patApi.has(sid)) return res.status(401).json({ error: 'no_session', detail: 'Reconnect your Deriv PAT session.' });
    try {
      res.json({ ok: true, contracts: await patApi.portfolio(sid, accountId) });
    } catch (e) {
      res.status(502).json({ error: 'portfolio_failed', detail: 'Broker/provider request failed; details suppressed.' });
    }
  });

  app.post('/api/deriv/pat/close', async (req, res) => {
    const sid = String(req.body?.sid || '');
    const contractId = Number(req.body?.contract_id);
    if (!patApi.has(sid)) return res.status(401).json({ error: 'no_session' });
    if (!contractId) return res.status(400).json({ error: 'contract_id_required' });
    const lastSell = Number((patRisk.sellAt && patRisk.sellAt.get(sid)) || 0);
    if (Date.now() - lastSell < 1200) {
      return res.status(429).json({ error: 'sell_throttled', detail: 'Sells are limited to one per moment - this contract will settle at expiry regardless and the result books automatically.' });
    }
    if (!patRisk.sellAt) patRisk.sellAt = new Map();
    patRisk.sellAt.set(sid, Date.now());
    try {
      const result = await patApi.close(sid, contractId);
      const u = patUser(req);
      patRisk.opens.set(u, Math.max(0, (patRisk.opens.get(u) || 1) - 1));
      if (Number.isFinite(result.price)) patBookPnl(u, result.price - Number(req.body?.stake || 0));
      res.json({ ok: true, result: { contract_id: contractId, sold_for: result.price } });
    } catch (e) {
      res.status(502).json({ error: 'pat_close_failed', detail: 'Broker/provider request failed; details suppressed.' });
    }
  });

  app.post('/api/deriv/status', async (req, res) => {
    const pat = derivPatOf(req);
    const contractId = Number(req.body?.contract_id);
    if (!pat || !contractId) return res.status(400).json({ error: 'pat_and_contract_id_required' });
    try {
      res.json({ ok: true, contract: await derivContractStatus(pat, derivAppOf(req), contractId) });
    } catch (e) {
      res.status(400).json({ error: 'deriv_status_failed', detail: 'Broker/provider request failed; details suppressed.' });
    }
  });

  /* ---- news + expected outcomes (Perplexity) ---- */
  app.post('/api/news/expectations', async (req, res) => {
    if (config.hosted) return res.set('Cache-Control', 'no-store').status(403).json({ error: 'hosted_technical_only', detail: 'AI news briefs are unavailable on the hosted copy. The public news feed is keyless.' });
    const symbol = String(req.body?.symbol || '').toUpperCase().trim();
    if (!SYM_RE.test(symbol)) return res.status(400).json({ error: 'invalid symbol' });
    const user = userOf(req);
    const k = aiKeysOf(req);
    const keys = {
      engine: String(req.body?.engine || 'auto'),
      perplexity: config.perplexityKey || k.perplexity || '',
      claude: config.apiKey || k.claude || '',
      openai: config.openaiKey || k.openai || '',
      perplexityModel: config.perplexityModel,
      claudeModel: config.model,
      openaiModel: 'gpt-4o-mini'
    };
    if (!keys.perplexity && !keys.claude && !keys.openai) {
      return res.status(400).json({ error: 'no_ai_key', hint: 'Add ANY of: Perplexity, Claude (Anthropic) or ChatGPT (OpenAI) key in Settings.' });
    }
    try {
      const brief = await newsBriefAny(symbol, keys, config.timeoutMs, {store,config,session:user,endpoint:'/api/news/expectations'});
      res.json({ symbol, ts: Date.now(), brief: brief.text, engine: brief.engine, model: brief.model });
    } catch (e) {
      const friendly = e?.code==='ai_budget_blocked'?'AI budget exhausted; technical mode remains available.':'AI provider unavailable; sensitive details suppressed.';
      res.status(502).json({ error: 'brief_unavailable', detail: friendly });
    }
  });

  /* ---- historical candles for the educational analytics (verified live feed,
         server-fetched, cached 60s; feeds the Learn/Calculator lab) ---- */
  const histCache = new Map(); /* sym|g|count, with |across for the other kind of series -> {at, payload} */
  /* `across_closures: true` asks for the newest `count` candles there are, reaching back across the hours
     in which the market was closed (the Market state view; see fetchCandlesByCode in lib/derivfeed.js).
     Anything else is the request as it always was. The two are different series, so each has its own copy. */
  const histKeyOf = (body) => {
    const wanted = String(body?.sym || '').toUpperCase();
    const known = Object.keys(dataFeed.symbols || {}).find((d) => String(d).toUpperCase() === wanted);
    const granularity = parseGranularity(body?.granularity);
    if (!known || !granularity) return null;
    const count = parseIntInRange(body?.count, 50, 2000, 400);
    return known + '|' + granularity + '|' + count + (body?.across_closures === true ? '|across' : '');
  };
  const histCopy = (body) => {
    const key = histKeyOf(body);
    const hit = key ? histCache.get(key) : null;
    return hit && Date.now() - hit.at < 60000 ? hit : null;
  };
  /* This route feeds every analysis panel: the Market State matrix reads six series per look, the chart,
     the scanner and Market Intelligence read their own. On the PC all of them arrive from the same loopback
     bridge, so one budget of twelve a minute was spent by a single look plus one open panel — and the matrix
     then said "rate_limited" on all seven timeframes. Loopback peers get their own allowance and a reply that
     is already in histCache (no provider work) spends none, so opening a second panel never refuses the first.
     Remote peers keep the original budget; localSecurity.js still caps any peer at 600 requests a minute. */
  const historyLimited = rateLimit({
    max: config.backtestRatePerMin, name: 'history',
    detail: 'Too many candle requests in one minute; the next candles are read shortly.'
  });
  const historyLocalLimited = rateLimit({
    max: config.localHistoryRatePerMin, name: 'history-local',
    detail: 'Too many candle requests in one minute; the next candles are read shortly.'
  });
  app.post('/api/history/candles', (req, res, next) => {
    const copy = histCopy(req.body);
    if (copy) return res.json(copy.payload); /* the same candles are already here: nothing is spent */
    return (loopbackPeer(req) ? historyLocalLimited : historyLimited)(req, res, next);
  }, async (req, res) => {
    try {
      const wanted = String(req.body.sym || '').toUpperCase();
      /* Known = has a real Deriv code. The catalogue lists the index CFDs with NO code (Deriv rejects them), so a
         bare key match would send US30 to Deriv and return feed_unavailable; the Worker already checks the code. */
      const known = Object.keys(dataFeed.symbols || {}).find((d) => String(d).toUpperCase() === wanted && dataFeed.symbols[d]);
      if (!known) {
        /* Stock indices have no Deriv market. Their only free public candles are Yahoo Finance DAILY bars (the
           same source and cache as the index scan): D1 is served from there, labelled; intraday is refused with
           an explicit reason instead of a bare unknown_symbol. Nothing is resampled or invented. */
        const index = dailyYahooSource(wanted); /* indices AND oil futures (USOIL->CL=F, UKOIL->BZ=F aliases inside) */
        if (!index) return res.status(400).json({ error: 'unknown_symbol' });
        const g = parseGranularity(req.body.granularity);
        if (!g) return res.status(400).json({ error: 'bad_granularity', allowed: GRANULARITIES });
        if (g !== 86400) return res.status(422).json({ error: 'intraday_unavailable', detail: wanted + ' has no intraday candles from the free public sources this app uses; only D1 (Yahoo Finance daily) is available.' });
        const n = parseIntInRange(req.body.count, 50, 2000, 400);
        let rows = idxCache.get(wanted);
        if (!rows || Date.now() - rows.at > 900000) {
          const r = await fetch('https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(index.yahoo) + '?interval=1d&range=1y', { signal: AbortSignal.timeout(9000), headers: { 'user-agent': 'Mozilla/5.0 (compatible; aurum-indices)' } });
          if (!r.ok) throw new Error('index feed HTTP ' + r.status);
          const json = await r.json(), parsed = parseYahooChart(json), at = Date.now();
          rows = { at, candles: parsed, bar: dailyBarInfo(json, parsed, at) };
          idxCache.set(wanted, rows);
        }
        const daily = dailyHistoryCandles(rows.candles, n);
        if (daily.length < 30) return res.status(502).json({ error: 'insufficient_history', got: daily.length });
        return res.json({ source: 'yahoo-public-daily', instrument: wanted, granularity: 86400, count: daily.length, fetched_at: new Date(rows.at).toISOString(), candles: daily });
      }
      const granularity = parseGranularity(req.body.granularity);
      if (!granularity) return res.status(400).json({ error: 'bad_granularity', allowed: GRANULARITIES });
      const count = parseIntInRange(req.body.count, 50, 2000, 400);
      const acrossClosures = req.body.across_closures === true;
      const key = histKeyOf(req.body);
      const hit = histCopy(req.body);
      if (hit) return res.json(hit.payload);
      const raw = acrossClosures
        ? await dataFeed.fetchCandles(known, granularity, count, undefined, { acrossClosures: true }) /* undefined: the feed's own number of retries */
        : await dataFeed.fetchCandles(known, granularity, count);
      /* validate the provider response before it can be displayed (brief Phase 3.3) */
      const candles = (Array.isArray(raw) ? raw : [])
        .map((c) => ({ time: Number(c && c.time), open: Number(c && c.open), high: Number(c && c.high), low: Number(c && c.low), close: Number(c && c.close), volume: Number(c && c.volume) || 0 }))
        .filter((c) => Number.isFinite(c.time) && c.time > 0 && [c.open, c.high, c.low, c.close].every((v) => Number.isFinite(v) && v > 0));
      if (candles.length < 30) return res.status(502).json({ error: 'insufficient_history', got: candles.length });
      const payload = { source: 'deriv-public', instrument: known, granularity, count: candles.length, fetched_at: new Date().toISOString(), candles };
      histCache.set(key, { at: Date.now(), payload });
      if (histCache.size > 40) histCache.delete(histCache.keys().next().value);
      res.json(payload);
    } catch (e) {
      res.status(502).json({ error: 'feed_unavailable', detail: 'The live data provider did not return history for this request. Try again shortly.' });
    }
  });

  /* ---- market-moving headlines (public RSS, keyless) + conservative
         keyword-tone bias, ALWAYS labelled 'heuristic' (not AI, not advice) ---- */
  let newsCache = { at: 0, payload: null };
  app.get('/api/news/feed', async (req, res) => {
    if (newsCache.payload && Date.now() - newsCache.at < 300000) return res.json(newsCache.payload);
    const items = [];
    for (const src of RSS_SOURCES) {
      if (items.length >= 12) break;
      try {
        const r = await fetch(src.url, { signal: AbortSignal.timeout(8000), headers: { 'user-agent': 'Mozilla/5.0 (compatible; aurum-news)' } });
        if (!r.ok) continue;
        for (const it of parseRss(await r.text())) {
          if (items.length >= 12) break;
          items.push({ title: it.title, link: it.link, source: src.name, published: it.published, t: it.t != null ? it.t : null, bias: biasFor(it.title) });
        }
      } catch (e) { /* try next source */ }
    }
    if (!items.length) return res.status(502).json({ error: 'news_unavailable', detail: 'No headline source reachable right now. The TradingView timeline in the News view is independent and may still work.' });
    const payload = { ts: new Date().toISOString(), engine: 'heuristic', note: config.hosted ? 'Direction chips are a keyword heuristic — not AI, not advice. AI is unavailable on this hosted copy.' : 'Direction chips are a keyword heuristic — not AI, not advice. Add an AI key in Settings for real AI calls.', items, fetched_at: Date.now() };
    newsCache = { at: Date.now(), payload };
    res.json(payload);
  });

  /* ---- ForexFactory weekly schedule with source-read timestamp, matching the Worker contract. ---- */
  let calCache = { at: 0, payload: null };
  app.get('/api/news/calendar', async (req, res) => {
    if (calCache.payload && Date.now() - calCache.at < 600000) return res.json(calCache.payload);
    try {
      const r = await fetch('https://nfs.faireconomy.media/ff_calendar_thisweek.json', { signal: AbortSignal.timeout(8000), headers: { 'user-agent': 'Mozilla/5.0 (compatible; aurum-calendar)' } });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const rawRows = await r.json();
      const readAt = Date.now();
      const rows = parseFfCalendar(rawRows, new Date(readAt));
      const payload = { ts: new Date(readAt).toISOString(), fetched_at: readAt, day: new Date(readAt).toISOString().slice(0, 10), source: 'ForexFactory public weekly calendar', events: rows, week: calendarWeek(rawRows) };
      calCache = { at: Date.now(), payload };
      res.json(payload);
    } catch (e) {
      res.status(502).json({ error: 'calendar_unavailable', detail: 'Calendar feed unreachable. The TradingView calendar below is independent and may still work.' });
    }
  });

  /* ---- ORB / SMC research engines (ANALYSIS-ONLY): opening-range breakout, session
          intelligence, liquidity sweep → displacement → BOS → FVG → retrace sequence.
          Read-only, rate-limited, no store writes, no order path. See docs/orb-smc/. ---- */
  mountOrbApi(app, { dataFeed, config, releasePolicy: RELEASE_POLICY, log });

  /* ---- News & Economic Intelligence: the central calendar / news service (provider adapters, cache,
         retry with backoff, health). Read-only; the keyed provider's key never leaves the server. ---- */
  const newsIntel = mountNewsIntelApi(app, { service: newsIntelService, env: process.env, log, rateLimit });
  /* ---- Market Intelligence: registry, multi-timeframe evidence engine, scanner, history and research.
         GET only, ANALYSIS_ONLY; never orders (server/lib/intel/, docs/MARKET_INTELLIGENCE_AUDIT_AND_PLAN.md). ---- */
  mountMarketIntelligence(app, { feed: dataFeed, newsService: newsIntel, env: process.env, signalService, log: (e) => { try { (log[e.level] || log.info)(e.scope || 'intel', e); } catch { /* logging never breaks a request */ } } });
  /* ---- Multi-provider market data + canonical signal service (server/lib/marketdata/, docs/MARKET_DATA_PROVIDERS.md).
         GET only, ANALYSIS_ONLY. Provider keys are read here on the server and never sent to a browser. ---- */
  const mdLog = (e) => { try { (log[e.level] || log.info)(e.scope || 'marketdata', e); } catch { /* logging never breaks a request */ } };
  const marketData = marketDataDeps.service || createMarketDataService({ env: process.env, fetchImpl: marketDataDeps.fetchImpl || globalThis.fetch, feed: marketFeed, log: mdLog, environment: isHostedRuntime(process.env) ? 'hosted-process' : 'local-process' });
  const canonicalSignals = marketDataDeps.signals || createSignalService({ marketData, log: mdLog, environment: isHostedRuntime(process.env) ? 'hosted-process' : 'local-process' });
  mountMarketData(app, { marketData, signals: canonicalSignals, log: mdLog });
  app.locals.marketData = marketData;
  app.locals.canonicalSignals = canonicalSignals;
  mountOperatingModeApi(app, { service: operatingMode, env: process.env, hosted: !!config.hosted, killSwitch: isTradingKilled,
    intelligence: () => app.locals.sniperIntelligence, marketIntelligence: () => app.locals.marketIntelligence, signalService, watch: sniperWatch,
    automationMonitor: { start: () => startPositionMonitor(symbol => app.locals.operatingMode?.market?.(symbol, 'ANALYSIS'), { hosted: !!config.hosted, accountProvider: () => app.locals.operatingMode?.account?.(), killSwitch: isTradingKilled }), stop: stopPositionMonitor } });

  /* ---- WhatsApp Cloud API: status + push (env: WA_PHONE_NUMBER_ID, WA_TOKEN, WA_TO,
          WA_AUTO_SHARE=true for the server-side auto feed; token NEVER logged) ---- */
  app.get('/api/wa/status', (req, res) => res.json(waStatus()));
  app.post('/api/wa/push', rateLimit({ windowMs: 60000, max: 12, name: 'wa-push' }), async (req, res) => {
    const text = String(req.body?.text || '').slice(0, 1200);
    if (!text.trim()) return res.status(400).json({ error: 'text_required' });
    const st = waStatus();
    if (!st.configured) return res.status(503).json({ error: 'wa_not_configured', hint: st.hint });
    if (!waRateOk()) return res.status(429).json({ error: 'wa_throttled', detail: 'Too many WhatsApp messages in a minute - throttled.' });
    try {
      const r = await waSend(text);
      res.json({ ok: true, id: r && r.messages && r.messages[0] && r.messages[0].id ? 'sent' : 'sent' });
    } catch (e) {
      res.status(502).json({ error: 'wa_send_failed', detail: 'Provider request failed; sensitive details suppressed.' });
    }
  });

  app.get('/api/signals/history', (req, res) => {
    if (req.query.source === 'canonical') {
      /* Canonical signal service history (in memory, this process only). */
      const raw = req.query.limit === undefined ? 50 : (/^\d+$/.test(String(req.query.limit)) ? Number(req.query.limit) : NaN);
      if (!Number.isInteger(raw) || raw < 1 || raw > 500) return res.status(400).json({ error: 'invalid_limit' });
      const symbol = typeof req.query.symbol === 'string' && /^[A-Za-z0-9][A-Za-z0-9 /._-]{0,31}$/.test(req.query.symbol) ? req.query.symbol : null;
      return res.set('cache-control', 'no-store').json({ source: 'canonical', storage: 'memory', signals: canonicalSignals.history({ symbol, timeframe: req.query.timeframe || null, limit: raw }), mode: 'ANALYSIS_ONLY', executionAvailable: false });
    }
    const rawLimit = req.query.limit;
    const limit = rawLimit === undefined ? 20 : (/^\d+$/.test(String(rawLimit)) ? Number(rawLimit) : NaN);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) return res.status(400).json({ error: 'invalid_limit' });
    const rows = store.listSignals({ user: userOf(req), limit });
    res.json({
      signals: rows.map((r) => ({
        created_at: r.created_at, symbol: r.symbol, signal: r.signal,
        confidence: r.confidence, entry: r.entry, model: r.model
      }))
    });
  });

  app.get('/api/signals/usage', (req, res) => {
    /* device-wide budget view — the cap never resets between sessions */
    const stats = store.statsToday('local');
    res.json(Object.assign({}, stats, { cap: config.dailyBudgetUsd }));
  });

  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const status = error?.type === 'entity.too.large' ? 413 : error instanceof SyntaxError ? 400 : 500;
    const reference = req.diagnosticId || correlation();
    const code = status === 400 || status === 413 ? 'INVALID_CONFIGURATION' : 'UNKNOWN_BRIDGE_ERROR';
    const detail = diagnostic(code, 'backend', reference);
    log.error('app.request_failed', { diagnostic: detail, status });
    res.status(status).json({error: status===400?'invalid_json':status===413?'request_too_large':'internal_error', diagnostic: detail, diagnostic_code: code, diagnostic_id: reference});
  });
  app.locals.derivConn = derivConn;
  return app;
}
