import { openOperatingStore, createHostedOperatingStore, operatingStorePath, OPERATING_DEFAULTS } from './operatingstore.js';
import { createOperatingBroker } from './operatingbroker.js';
import { monitorSymbols } from './sniperintelligence/monitor.js';
import { AGENTS } from './sniperintelligence/contract.js';
import { health, fromLegacy } from './sniperintelligence/health.js';
import { mt5Diagnostics } from './mt5health.js';
import { safeServer } from './bridgediagnostics.js';

const state = (status, detail = null, at = null) => ({ status, detail, at });
const nowMs = v => typeof v === 'number' && Number.isFinite(v) ? (v < 1e11 ? v * 1000 : v) : null;
const fresh = (at, now, max) => at !== null && at <= now + 1000 && now - at <= max;
const service = fn => typeof fn === 'function' ? fn() : fn;
const sameKey = (key, account) => !!key && key === account?.accountKey;

export function createOperatingModeService({ env = process.env, hosted = false, store = null, broker = null, intelligence = null, marketIntelligence = null, signalService = null, watch = null, automationMonitor = null, killSwitch = () => false, clock = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, brokerIntervalMs = 10000, analysisIntervalMs = 60000 } = {}) {
  let storage = store, storageError = null;
  try { storage ||= hosted ? createHostedOperatingStore({ now: clock }) : openOperatingStore(operatingStorePath(env), { now: clock }); }
  catch { storage = createHostedOperatingStore({ now: clock }); storageError = 'OPERATING_STORAGE_UNAVAILABLE'; }
  const gateway = broker || (hosted ? null : createOperatingBroker({ env, clock }));
  const runtime = new Map(); let started = false, halted = false, generation = 0, brokerTimer = null, analysisTimer = null, brokerBusy = false, brokerFailures = 0, analysisBusy = false, analysisCursor = 0;
  let latestBroker = null, latestAnalysis = null, latestModel = [], accountBinding = null, mt5Health = null;
  let demoArmed = null, stopping = false;
  const symbols = monitorSymbols(env);
  try { accountBinding = storage.getEvidence('mt5-account-binding'); } catch { /* configuration storage reports its own failure */ }
  const config = () => storage.get();
  const stopped = () => { try { const value = killSwitch(); return typeof value === 'boolean' ? value : null; } catch { return null; } };
  /* Demo-execution authorization lifecycle: CONFIGURED -> CONNECTED -> VERIFIED ->
     ACCOUNT_BOUND -> ARMED -> READY. `stage` names the first incomplete step and
     `reason` is its exact fail-closed code (null only at READY). Arming is explicit,
     in-memory only, and cleared by stop()/halt()/configure-restart/process restart. */
  function authorizationFor(cfg, kill) {
    const pending = (stage, reason) => ({ stage, ready: false, reason, armed: demoArmed !== null, armedAt: demoArmed?.at ?? null });
    if (hosted) return pending('CONFIGURED', 'HOSTED_READ_ONLY');
    if (kill === true) return pending('CONFIGURED', 'EMERGENCY_STOP');
    if (kill !== false) return pending('CONFIGURED', 'KILL_SWITCH_UNVERIFIED');
    if (!cfg.main) return pending('CONFIGURED', 'MAIN_OPERATING_MODE_DISABLED');
    if (!cfg.demoExecution) return pending('CONFIGURED', 'DEMO_EXECUTION_NOT_CONFIGURED');
    if (!cfg.mt5Connection) return pending('CONFIGURED', 'MT5_CONNECTION_NOT_CONFIGURED');
    if (!started) return pending('CONFIGURED', 'MAIN_OPERATING_MODE_NOT_STARTED');
    if (latestBroker?.connected !== true || !fresh(nowMs(latestBroker?.account?.timestamp), clock(), 45000)) return pending('CONNECTED', 'MT5_NOT_CONNECTED');
    const a = latestBroker?.account;
    if (latestBroker?.verified !== true || a?.trusted !== true || !['demo', 'real'].includes(a?.environment)) return pending('VERIFIED', 'MT5_ACCOUNT_UNVERIFIED');
    if (!accountBinding?.accountKey) return pending('ACCOUNT_BOUND', 'ACCOUNT_NOT_BOUND');
    if (a.accountKey !== accountBinding.accountKey) return pending('ACCOUNT_BOUND', 'MT5_ACCOUNT_CHANGED');
    if (accountBinding.server && a.server && a.server !== accountBinding.server) return pending('ACCOUNT_BOUND', 'MT5_SERVER_MISMATCH');
    if (a.environment !== 'demo') return pending('ACCOUNT_BOUND', 'ACCOUNT_ENVIRONMENT_NOT_DEMO');
    if (!demoArmed) return pending('ARMED', 'DEMO_NOT_ARMED');
    return { stage: 'READY', ready: true, reason: null, armed: true, armedAt: demoArmed.at };
  }
  function record(name, status, detail = null) { runtime.set(name, state(status, detail, clock())); }
  function services() { return { intelligence: service(intelligence), market: service(marketIntelligence), signals: service(signalService), watch: service(watch), automation: service(automationMonitor) }; }
  function serviceResult(name, result, currentGeneration = generation) {
    if (currentGeneration !== generation || !started) return;
    if (result?.started === false || result?.enabled === false) { record(name, 'UNAVAILABLE', result.reason || result.source || 'SERVICE_DISABLED'); return; }
    if (result?.ok === false) { record(name, 'ERROR', result.code || result.reason || 'SERVICE_START_FAILED'); return; }
    record(name, 'STARTED');
  }
  function setService(name, svc, method) {
    if (!svc || typeof svc[method] !== 'function') { record(name, 'UNAVAILABLE', 'SERVICE_NOT_INSTALLED'); return; }
    const currentGeneration = generation;
    try { const result = svc[method](); if (result && typeof result.then === 'function') result.then(value => serviceResult(name, value, currentGeneration), () => { if (started && currentGeneration === generation) record(name, 'ERROR', 'SERVICE_START_FAILED'); }); else serviceResult(name, result, currentGeneration); }
    catch { record(name, 'ERROR', 'SERVICE_START_FAILED'); }
  }
  function stopService(name, svc) {
    if (!svc) return;
    try { const method = typeof svc.stop === 'function' ? svc.stop : typeof svc.stopBackground === 'function' ? svc.stopBackground : null; if (method) method.call(svc); }
    catch { record(name, 'ERROR', 'SERVICE_STOP_FAILED'); }
  }
  function scheduleBroker(delay) {
    if (!started) return;
    if (brokerTimer !== null) clearTimer(brokerTimer);
    brokerTimer = setTimer(() => { brokerTimer = null; void probeBroker().finally(() => { if (started) scheduleBroker(brokerFailures ? Math.min(60000, brokerIntervalMs * 2 ** Math.min(brokerFailures - 1, 3)) : brokerIntervalMs); }); }, delay);
    brokerTimer?.unref?.();
  }
  async function probeBroker() {
    if (stopped() !== false) { if (started) halt(); return latestBroker; }
    if (brokerBusy || !started || !config().main || !config().mt5Connection) return latestBroker;
    if (!gateway || typeof gateway.account !== 'function' || (typeof gateway.configured === 'function' && !gateway.configured())) { latestBroker = { connected: false, verified: false, configured: false, code: hosted ? 'HOSTED_READ_ONLY' : 'MT5_GATEWAY_NOT_CONFIGURED', observedAt: clock() }; mt5Health=mt5Diagnostics(latestBroker,{now:clock(),expectedKey:accountBinding?.accountKey,expectedServer:accountBinding?.server,previous:mt5Health,configured:false}); record('broker', 'UNAVAILABLE', latestBroker.code); return latestBroker; }
    brokerBusy = true;
    try {
      const value = await gateway.account(accountBinding?.accountKey || null); let observation = value;
      if (accountBinding?.accountKey && !value?.account && ['MT5_ACCOUNT_CHANGED', 'MT5_SERVER_MISMATCH'].includes(value?.code)) {
        try { const observed = await gateway.account(null); if (observed?.verified === true && observed?.connected === true && observed.account?.trusted === true) observation = { ...observed, code: value.code }; } catch { /* keep the explicit bound-account mismatch */ }
      }
      mt5Health = mt5Diagnostics(observation,{now:clock(),expectedKey:accountBinding?.accountKey,expectedServer:accountBinding?.server,previous:mt5Health,configured:true});
      if (value?.verified === true && value?.connected === true && value.account?.trusted === true && value.account?.environment && value.account?.emergencyStopped !== true && nowMs(value.account.timestamp) !== null && fresh(nowMs(value.account.timestamp), clock(), 45000)) {
        const key = value.account.accountKey;
        if (accountBinding?.accountKey && !sameKey(key, accountBinding)) { latestBroker = { connected: false, verified: false, configured: true, code: 'MT5_ACCOUNT_CHANGED', observedAt: clock() }; brokerFailures++; record('broker', 'DISCONNECTED', latestBroker.code); }
        else if (accountBinding?.server && value.account.server && accountBinding.server !== value.account.server) { latestBroker = { connected: false, verified: false, configured: true, code: 'MT5_SERVER_MISMATCH', observedAt: clock() }; brokerFailures++; record('broker', 'DISCONNECTED', latestBroker.code); }
        else { latestBroker = value; brokerFailures = 0; record('broker', 'CONNECTED'); }
      } else { latestBroker = value?.account?.emergencyStopped === true ? { connected: false, verified: false, configured: true, code: 'EMERGENCY_STOP', observedAt: clock() } : value || { connected: false, verified: false, configured: true, code: 'MT5_ACCOUNT_UNVERIFIED', observedAt: clock() }; brokerFailures++; record('broker', 'DISCONNECTED', latestBroker.code || 'MT5_ACCOUNT_UNVERIFIED'); }
    } catch { brokerFailures++; latestBroker = { connected: false, verified: false, configured: true, code: 'MT5_GATEWAY_UNAVAILABLE', observedAt: clock() }; mt5Health=mt5Diagnostics(latestBroker,{now:clock(),expectedKey:accountBinding?.accountKey,expectedServer:accountBinding?.server,previous:mt5Health,configured:true}); record('broker', 'DISCONNECTED', latestBroker.code); }
    finally { brokerBusy = false; }
    return latestBroker;
  }
  async function analyzeOnce() {
    if (stopped() !== false) { if (started) halt(); return null; }
    if (analysisBusy || !started || !config().main || !config().marketAnalysis) return null;
    const svc = services().intelligence;
    if (!svc || typeof svc.analyze !== 'function') { record('analysis', 'UNAVAILABLE', 'INTELLIGENCE_NOT_INSTALLED'); return null; }
    analysisBusy = true;
    const symbol = symbols[analysisCursor % Math.max(symbols.length, 1)] || 'EUR/USD';
    analysisCursor++;
    try {
      const result = await svc.analyze({ symbol, timeframe: 'M15', operatingFeatures: config() });
      if (result?.status !== 200 || !result.body) throw Error('ANALYSIS_UNAVAILABLE');
      const value = result.body, market = value.agents?.['market-structure'];
      const good = value.dataVerified === true;
      latestAnalysis = { symbol, timeframe: 'M15', at: clock(), id: value.id || null, status: value.status || 'WAIT', reason: value.reason || null, dataVerified: good, proposal: value.proposal || null, agents: value.agents || {}, models: value.models || null };
      record('analysis', good ? 'ACTIVE' : 'DEGRADED', good ? null : value.reason || 'ANALYSIS_DATA_UNAVAILABLE');
      return latestAnalysis;
    } catch { record('analysis', 'DEGRADED', 'ANALYSIS_UNAVAILABLE'); return null; }
    finally { analysisBusy = false; }
  }
  function scheduleAnalysis(delay) {
    if (!started) return;
    if (analysisTimer !== null) clearTimer(analysisTimer);
    analysisTimer = setTimer(() => { analysisTimer = null; void analyzeOnce().finally(() => { if (started) scheduleAnalysis(analysisIntervalMs); }); }, delay);
    analysisTimer?.unref?.();
  }
  function start() {
    if (started && config().main && stopped() === false) return { started: true };
    if (started && stopped() !== false) halt();
    generation++;
    if (!config().main) { record('main', 'DISABLED'); return { started: false, reason: 'MAIN_OPERATING_MODE_DISABLED' }; }
    if (stopped() !== false) { if (stopped() === true) halted = true; record('main', stopped() === true ? 'HALTED' : 'ERROR', stopped() === true ? 'EMERGENCY_STOP' : 'KILL_SWITCH_UNVERIFIED'); return { started: false, reason: stopped() === true ? 'EMERGENCY_STOP' : 'KILL_SWITCH_UNVERIFIED' }; }
    started = true; halted = false; record('main', 'ENABLED');
    const s = services(), cfg = config();
    if (cfg.monitoring) { setService('monitor', s.intelligence, 'start'); setService('scanner', s.market, 'startBackground'); setService('signals', s.signals, 'start'); if (s.watch) setService('watch', s.watch, 'start'); }
    if (cfg.marketAnalysis) { if (cfg.monitoring) record('intelligence', runtime.get('monitor')?.status === 'STARTED' ? 'STARTED' : 'STARTING', runtime.get('monitor')?.status === 'STARTED' ? null : runtime.get('monitor')?.detail || null); else if (s.intelligence && typeof s.intelligence.analyze === 'function') record('intelligence', 'STARTED'); else record('intelligence', 'UNAVAILABLE', 'INTELLIGENCE_NOT_INSTALLED'); }
    if (cfg.monitoring && cfg.exit) setService('automation', s.automation, 'start');
    if (cfg.mt5Connection && !hosted) scheduleBroker(0);
    if (cfg.marketAnalysis && !hosted) scheduleAnalysis(0);
    return { started: true };
  }
  function stop() {
    stopping = true; demoArmed = null;
    if (!started) { stopping = false; return; }
    started = false; generation++;
    if (brokerTimer !== null) clearTimer(brokerTimer); if (analysisTimer !== null) clearTimer(analysisTimer); brokerTimer = null; analysisTimer = null;
    const s = services(); stopService('monitor', s.intelligence); stopService('scanner', s.market); stopService('signals', s.signals); stopService('watch', s.watch); stopService('automation', s.automation);
    for (const name of ['main', 'monitor', 'intelligence', 'analysis', 'scanner', 'signals', 'watch', 'automation']) if (runtime.get(name)?.status === 'STARTED' || runtime.get(name)?.status === 'ACTIVE' || runtime.get(name)?.status === 'ENABLED') record(name, 'STOPPED');
    stopping = false;
  }
  function halt() { const was = started; stop(); if (was) halted = true; if (was) record('main', 'HALTED', 'EMERGENCY_STOP'); }
  function resume() { if (halted && stopped() === false) { halted = false; return start(); } return null; }
  function configure(patch, revision) {
    if (hosted) return { ok: false, code: 'HOSTED_READ_ONLY' };
    if (storageError) return { ok: false, code: storageError };
    try { const next = storage.configure(patch, revision); if (stopped() !== false) { if (started) halt(); return { ok: true, configuration: next }; } if (started || generation > 0) { stop(); start(); } return { ok: true, configuration: next }; }
    catch (e) { return { ok: false, code: e?.code || 'OPERATING_CONFIGURATION_UNAVAILABLE' }; }
  }
  function intelligenceEvidence() {
    const svc = services().intelligence; let value = null;
    try { value = typeof svc?.status === 'function' ? svc.status() : null; } catch { record('intelligence', 'ERROR', 'INTELLIGENCE_STATUS_UNAVAILABLE'); }
    latestModel = Array.isArray(value?.models) ? value.models.map(m => ({ role: m.role, configured: m.configured === true, available: m.available === true, verified: m.verified === true, reason: m.reason || null, model: m.model || null, provider: m.provider || null, health: m.health || null })) : [];
    return value || {};
  }
  function monitorEvidence(intel) {
    if (stopped() === true) return state('HALTED', 'EMERGENCY_STOP');
    if (!started) return state('STOPPED', 'MONITOR_NOT_STARTED');
    const m = intel.monitor || (typeof services().intelligence?.monitor === 'function' ? services().intelligence.monitor() : null);
    const running = intel.running === true || intel.started === true || runtime.get('monitor')?.status === 'STARTED';
    const at = nowMs(m?.completedAt ?? m?.at);
    const evidence = m?.status === 'RUNNING' && at !== null && fresh(at, clock(), Math.max(90000, (intel.monitorConfig?.intervalMs || 15000) * 3));
    if (runtime.get('monitor')?.status === 'UNAVAILABLE') return state('UNAVAILABLE', runtime.get('monitor').detail || 'MONITOR_DISABLED');
    if (runtime.get('monitor')?.status === 'ERROR') return state('ERROR', runtime.get('monitor').detail || 'MONITOR_START_FAILED');
    if (hosted && (!intel.monitorConfig?.enabled || String(env.SNIPER_INTELLIGENCE_MONITOR || '').toLowerCase() !== 'true')) return state('UNAVAILABLE', 'HOSTED_BACKGROUND_MONITOR_DISABLED');
    if (!running) return state(runtime.get('monitor')?.status === 'ERROR' ? 'ERROR' : 'STARTING', runtime.get('monitor')?.detail || 'MONITOR_NOT_STARTED');
    if (!evidence) return state('STARTING', 'WAITING_FOR_MONITOR_EVIDENCE');
    if (!Number.isFinite(m.fresh) || m.fresh < 1) return state('DEGRADED', 'NO_FRESH_MARKET_DATA', at);
    return state('ACTIVE', null, at);
  }
  function aiEvidence(intel) {
    if (stopped() === true) return state('HALTED', 'EMERGENCY_STOP');
    if (hosted) return state('UNAVAILABLE', 'HOSTED_BACKGROUND_AI_DISABLED');
    if (!started) return state('STOPPED', 'INTELLIGENCE_NOT_STARTED');
    const models = Array.isArray(intel.models) ? intel.models : [];
    const roles = ['A','B']; const available = roles.every(role=>models.some(m=>m.role===role&&m.available===true&&m.verified===true)) || (roles.every(role=>latestAnalysis?.models?.[role]?.status==='AVAILABLE'&&(latestAnalysis.models[role].verified===true||latestAnalysis.models[role].health?.status==='HEALTHY')));
    const modelReason = models.length ? 'AI_MODELS_UNAVAILABLE' : 'AI_MODEL_EVIDENCE_UNAVAILABLE';
    const market = intel.components?.market;
    if (market?.status === 'STALE' || market?.status === 'INVALID_DATA') return state('DEGRADED', market.code || (market.status === 'STALE' ? 'MARKET_DATA_STALE' : 'INVALID_CANDLES'), market.lastCheckedAt || clock());
    const good = latestAnalysis?.dataVerified === true && fresh(latestAnalysis.at, clock(), Math.max(analysisIntervalMs * 3, 180000));
    if (good) return state(available ? 'ACTIVE' : 'DEGRADED', available ? null : modelReason, latestAnalysis.at);
    const completed = intel.lastAnalysisAt && fresh(nowMs(intel.lastAnalysisAt), clock(), Math.max(analysisIntervalMs * 3, 180000));
    if (completed && intel.lastAnalysisVerified === true) return state(available ? 'ACTIVE' : 'DEGRADED', available ? null : modelReason, nowMs(intel.lastAnalysisAt));
    if (runtime.get('analysis')?.status === 'DEGRADED') return state('DEGRADED', runtime.get('analysis').detail || 'ANALYSIS_DATA_UNAVAILABLE', runtime.get('analysis').at);
    if (runtime.get('intelligence')?.status === 'ERROR') return state('ERROR', runtime.get('intelligence').detail, runtime.get('intelligence').at);
    return state('STARTING', 'WAITING_FOR_VERIFIED_ANALYSIS', runtime.get('intelligence')?.at || null);
  }
  function status() {
    const kill = stopped();
    if (kill === true && started) halt();
    const cfg = config(), intel = intelligenceEvidence(), monitor = cfg.main && cfg.monitoring ? monitorEvidence(intel) : state('DISABLED'), ai = cfg.main && cfg.marketAnalysis ? aiEvidence(intel) : state('DISABLED');
    const brokerAt = nowMs(latestBroker?.account?.timestamp);
    const verified = kill === false && cfg.main && cfg.mt5Connection && latestBroker?.verified === true && latestBroker?.connected === true && latestBroker.account?.trusted === true && ['demo', 'real'].includes(latestBroker.account.environment) && fresh(brokerAt, clock(), 45000);
    const brokerState = !cfg.main || !cfg.mt5Connection ? state('DISABLED') : kill === true ? state('HALTED', 'EMERGENCY_STOP') : verified ? state('CONNECTED', null, brokerAt) : state('DISCONNECTED', latestBroker?.code || (gateway && (!gateway.configured || gateway.configured()) ? 'WAITING_FOR_MT5_VERIFICATION' : 'MT5_GATEWAY_NOT_CONFIGURED'), latestBroker?.observedAt || null);
    if (hosted) brokerState.detail = 'HOSTED_READ_ONLY';
    const account = verified && accountBinding?.accountKey === latestBroker.account.accountKey ? latestBroker.account.environment.toUpperCase() : 'UNVERIFIED';
    const authorization = authorizationFor(cfg, kill);
    const demoBlocked = authorization.ready ? null : authorization.reason;
    const agentStates = Object.fromEntries(AGENTS.map(a => [a.id, latestAnalysis?.agents?.[a.id] ? { status: latestAnalysis.agents[a.id].status, reason: latestAnalysis.agents[a.id].reason || null } : { status: cfg.main && cfg.marketAnalysis ? 'STARTING' : 'DISABLED', reason: null }]));
    const featureState = key => key === 'liveExecution' ? state('LOCKED') : !cfg.main || !cfg[key] ? state('DISABLED') : key === 'mt5Connection' ? brokerState : key === 'marketAnalysis' || key === 'brain' ? ai : key === 'monitoring' ? monitor : key === 'demoExecution' ? state(demoBlocked ? 'BLOCKED' : 'ENABLED', demoBlocked) : state(started ? 'ENABLED' : 'STARTING');
    const features = Object.fromEntries(Object.keys(OPERATING_DEFAULTS).map(key => [key, featureState(key)]));
    const failures = [storageError && { service: 'configuration', code: storageError }, ['ERROR', 'DEGRADED'].includes(ai.status) && { service: 'ai', code: ai.detail }, ['ERROR', 'UNAVAILABLE', 'DEGRADED'].includes(monitor.status) && { service: 'monitor', code: monitor.detail }, brokerState.status === 'DISCONNECTED' && cfg.mt5Connection && cfg.main && !hosted && { service: 'mt5', code: brokerState.detail }, ...(cfg.main && cfg.marketAnalysis ? latestModel.filter(m => m.configured === false || m.available === false && m.verified === false).map(m => ({ service: 'model-' + m.role, code: m.reason || 'MODEL_UNAVAILABLE' })) : []), ...Object.entries(agentStates).filter(([, v]) => v.status === 'UNAVAILABLE').map(([name, v]) => ({ service: name, code: v.reason || 'AGENT_UNAVAILABLE' }))].filter(Boolean);
    const systemHealth = storageError || ai.status === 'ERROR' || monitor.status === 'ERROR' || kill === null ? 'ERROR' : kill === true ? 'HALTED' : !cfg.main ? 'DEGRADED' : failures.length || (cfg.marketAnalysis && ai.status !== 'ACTIVE') || (cfg.monitoring && monitor.status !== 'ACTIVE') ? 'DEGRADED' : 'HEALTHY';
    const operatingState = stopping ? 'STOPPING' : kill === true ? 'HALTED' : systemHealth === 'ERROR' ? 'ERROR' : !cfg.main || !started ? 'OFF' : failures.length ? 'DEGRADED' : (cfg.marketAnalysis && ai.status === 'STARTING') || (cfg.monitoring && monitor.status === 'STARTING') ? 'STARTING' : systemHealth === 'DEGRADED' ? 'DEGRADED' : 'RUNNING';
    const common = {ai:intel.health||fromLegacy('ai-brain',ai.status,clock(),ai.detail),monitor:fromLegacy('monitor',monitor.status,clock(),monitor.detail),mt5:mt5Health||mt5Diagnostics(latestBroker,{now:clock(),expectedKey:accountBinding?.accountKey,expectedServer:accountBinding?.server,configured:!!gateway}),market:intel.components?.market||latestAnalysis?.market?.health||null,structure:intel.components?.structure||null,modelA:intel.components?.modelA||latestModel.find(m=>m.role==='A')?.health||null,modelB:intel.components?.modelB||latestModel.find(m=>m.role==='B')?.health||null,orderBook:intel.sources?.orderBook||intel.components?.orderBook||null,funding:intel.sources?.funding||intel.components?.funding||null,derivatives:intel.sources?.derivatives||intel.components?.derivatives||null,scanner:intel.components?.scanner||null,database:intel.components?.database||null,api:intel.components?.api||null,indicators:intel.components?.indicators||null,worker:intel.components?.worker||null,system:health('operating',systemHealth==='HEALTHY'?'HEALTHY':systemHealth==='HALTED'?'DISABLED':systemHealth==='ERROR'?'UNAVAILABLE':'DEGRADED',systemHealth==='HEALTHY'?null:ai.detail||monitor.detail||brokerState.detail||null,{at:clock()})};
    return { schema: 'aurum-operating-mode-v1', runtime: hosted ? 'hosted-readonly' : 'local', mode: authorization.ready ? 'DEMO_READY' : 'SIGNALS_ONLY', operatingState, authorization, configuration: cfg, main: cfg.main ? 'ENABLED' : 'DISABLED', runtimeState: kill === true ? 'HALTED' : !cfg.main ? 'DISABLED' : started ? 'RUNNING' : 'STOPPED', aiIntelligence: ai, monitoring: monitor, mt5: brokerState, account, demoExecution: demoBlocked ? 'BLOCKED' : 'ENABLED', demoExecutionReason: demoBlocked, liveExecution: 'LOCKED', systemHealth, health:common.system,components:common,mt5Diagnostics:common.mt5,killSwitch: kill, models: latestModel, agents: agentStates, features, services: Object.fromEntries(runtime), failures, accountBinding: accountBinding ? { ...accountBinding } : null, latestAnalysis, storage: { kind: storage.kind, durable: storage.kind === 'sqlite' && !storageError, error: storageError }, recovery: { brokerBackoffMs: brokerFailures ? Math.min(60000, brokerIntervalMs * 2 ** Math.min(brokerFailures - 1, 3)) : brokerIntervalMs, failures: brokerFailures, generation }, at: clock() };
  }
  function executionGuard(mode) {
    const m = String(mode || '').toUpperCase();
    if (m === 'LIVE' || m === 'REAL') return 'LIVE_EXECUTION_LOCKED';
    if (m !== 'DEMO') return 'DEMO_ACCOUNT_REQUIRED';
    const kill = stopped();
    if (kill === true && started) halt();
    const a = authorizationFor(config(), kill);
    return a.ready ? null : a.reason;
  }
  /* Explicit demo arming. Requires prior confirmation and every lifecycle step
     through ACCOUNT_BOUND (verified, bound, DEMO environment, fresh evidence,
     kill switch verified inactive). Never persisted: stop/halt/restart disarm. */
  function armDemo(confirmed) {
    if (hosted) return { ok: false, code: 'HOSTED_READ_ONLY' };
    if (confirmed !== true) return { ok: false, code: 'DEMO_ARM_CONFIRMATION_REQUIRED' };
    if (storageError) return { ok: false, code: storageError };
    const kill = stopped();
    if (kill === true) return { ok: false, code: 'EMERGENCY_STOP' };
    if (kill !== false) return { ok: false, code: 'KILL_SWITCH_UNVERIFIED' };
    const a = authorizationFor(config(), kill);
    if (!a.ready && a.reason !== 'DEMO_NOT_ARMED') return { ok: false, code: a.reason || 'DEMO_ARM_UNAVAILABLE', stage: a.stage };
    if (!demoArmed) demoArmed = { at: clock() };
    return { ok: true, status: status() };
  }
  function disarmDemo() {
    demoArmed = null;
    return { ok: true, status: status() };
  }
  async function account() {
    if (!started || !config().main || !config().mt5Connection || stopped() !== false) return null;
    const at = nowMs(latestBroker?.account?.timestamp);
    if (latestBroker?.account?.trusted === true && latestBroker.account.accountKey && fresh(at, clock(), 45000)) return accountBinding?.accountKey === latestBroker.account.accountKey ? latestBroker.account : null;
    const value = await probeBroker();
    return value?.account?.accountKey && accountBinding?.accountKey === value.account.accountKey ? value.account : null;
  }
  async function rebind(confirmed, expectedKey = null) {
    if (hosted) return { ok: false, code: 'HOSTED_READ_ONLY' };
    if (confirmed !== true) return { ok: false, code: 'EXPLICIT_ACCOUNT_REBIND_REQUIRED' };
    if (stopped() !== false) return { ok: false, code: stopped() === true ? 'EMERGENCY_STOP' : 'KILL_SWITCH_UNVERIFIED' };
    if (storageError) return { ok: false, code: storageError };
    if (expectedKey !== null && (typeof expectedKey !== 'string' || !/^[a-f0-9]{32}$/.test(expectedKey))) return { ok: false, code: 'MT5_ACCOUNT_UNVERIFIED' };
    if (!started || !config().main || !config().mt5Connection || !gateway?.account) return { ok: false, code: 'MT5_GATEWAY_NOT_CONFIGURED' };
    let value;
    try { value = await gateway.account(null); } catch { return { ok: false, code: 'MT5_GATEWAY_UNAVAILABLE' }; }
    const a = value?.account, at = nowMs(a?.timestamp), server = safeServer(a?.server);
    if (value?.verified !== true || value?.connected !== true || a?.trusted !== true || !/^[a-f0-9]{32}$/.test(a.accountKey || '') || !['demo', 'real'].includes(a.environment) || !server || !server.trim() || server === '[REDACTED]' || a.emergencyStopped === true || !fresh(at, clock(), 45000)) return { ok: false, code: value?.code || 'MT5_ACCOUNT_UNVERIFIED' };
    if (expectedKey !== null && a.accountKey !== expectedKey) return { ok: false, code: 'MT5_ACCOUNT_CHANGED' };
    const next = { accountKey: a.accountKey, environment: a.environment, server, currency: a.currency };
    try { storage.putEvidence('mt5-account-binding', next); } catch { return { ok: false, code: 'OPERATING_STORAGE_UNAVAILABLE' }; }
    accountBinding = next; latestBroker = value; mt5Health = mt5Diagnostics(value,{now:clock(),expectedKey:next.accountKey,expectedServer:next.server,previous:mt5Health,configured:true}); brokerFailures = 0; record('broker', 'CONNECTED');
    return { ok: true, status: status() };
  }
  async function market(symbol, mode = 'ANALYSIS') {
    if (!gateway?.market || !started || !config().main || !config().mt5Connection) return null;
    const a = await account();
    if (!a || a.accountKey !== accountBinding?.accountKey || (String(mode).toUpperCase() === 'DEMO' && a.environment !== 'demo') || ['LIVE', 'REAL'].includes(String(mode).toUpperCase())) return null;
    const value = await gateway.market(symbol, a.accountKey);
    return value && value.accountKey === a.accountKey ? value : null;
  }
  return { start, stop, halt, resume, status, configure, executionGuard, armDemo, disarmDemo, account, market, probeBroker, analyzeOnce, rebind, close() { stop(); if (!store) storage.close?.(); } };
}
