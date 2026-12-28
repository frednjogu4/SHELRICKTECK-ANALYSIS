import { readBridgeTokenFile } from './localsecurity.js';
import { timestamp } from './sniperintelligence/contract.js';
import { safeCode } from './sniperintelligence/health.js';
import { maskAccount, safeServer } from './bridgediagnostics.js';

const finite = n => typeof n === 'number' && Number.isFinite(n);
const pos = n => finite(n) && n > 0;
const norm = s => String(s || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
const known = new Set(['EURUSD', 'GBPUSD', 'USDJPY', 'GBPJPY', 'AUDUSD', 'USDCAD', 'USDCHF', 'NZDUSD', 'XAUUSD', 'XAGUSD', 'US30', 'NAS100', 'US500', 'SPX500', 'GER40', 'UK100', 'USOIL', 'UKOIL', 'BTCUSD', 'ETHUSD']);
const processEvidence = p => p && typeof p === 'object' ? { pid: Number.isSafeInteger(p.pid) ? p.pid : null, instanceId: typeof (p.instanceId ?? p.instance_id) === 'string' && /^[A-Za-z0-9_.:-]{1,80}$/.test(p.instanceId ?? p.instance_id) ? p.instanceId ?? p.instance_id : null, startedAt: typeof (p.startedAt ?? p.started_at) === 'string' && /^\d{4}-\d{2}-\d{2}T.*Z$/.test(p.startedAt ?? p.started_at) ? p.startedAt ?? p.started_at : null } : null;
const heartbeatEvidence = value => { const v = typeof value === 'object' ? value?.timestamp ?? value?.at : value; return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:?\d{2})$/.test(v) ? v : null; };

/** Only explicitly loopback HTTP(S) is allowed. Never send credentials through a public host or redirect. */
export function brokerGatewayUrl(value = 'http://127.0.0.1:8788') {
  let u;
  try { u = new URL(String(value || '').trim()); } catch { return null; }
  if (!['http:', 'https:'].includes(u.protocol) || !['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname) || u.username || u.password || u.search || u.hash || u.pathname !== '/') return null;
  return u.origin;
}

export function createOperatingBroker({ env = process.env, fetchImpl = globalThis.fetch, clock = Date.now, timeoutMs = 4000 } = {}) {
  const url = brokerGatewayUrl(env.AURUM_MT5_GATEWAY_URL || 'http://127.0.0.1:8788');
  const token = () => String(env.AURUM_BRIDGE_TOKEN || readBridgeTokenFile(env.AURUM_BRIDGE_TOKEN_FILE) || '').trim();
  let last = null;
  const configured = () => Boolean(url && token());
  async function get(path, expectedKey = null) {
    if (!url) return { connected: false, verified: false, code: 'MT5_GATEWAY_URL_INVALID' };
    const secret = token();
    if (!secret) return { connected: false, verified: false, code: 'MT5_GATEWAY_TOKEN_NOT_CONFIGURED' };
    try {
      const headers = { 'x-aurum-local-api-token': secret };
      if (typeof expectedKey === 'string' && /^[a-f0-9]{32}$/.test(expectedKey)) headers['x-aurum-account-binding'] = expectedKey;
      const response = await fetchImpl(url + path, { method: 'GET', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(timeoutMs), headers });
      const data = await response.json().catch(() => null);
      if (!data || data.schema !== 'aurum-operating-broker-v1') return { connected: false, verified: false, code: response.status === 401 || response.status === 403 ? 'MT5_GATEWAY_AUTH_FAILED' : 'MT5_GATEWAY_PROTOCOL_UNVERIFIED' };
      if (!response.ok && ![409, 503].includes(response.status)) return { connected: false, verified: false, code: response.status === 401 || response.status === 403 ? 'MT5_GATEWAY_AUTH_FAILED' : 'MT5_GATEWAY_PROTOCOL_UNVERIFIED' };
      if (!response.ok && data.connected !== false) return { connected: false, verified: false, code: 'MT5_GATEWAY_PROTOCOL_UNVERIFIED' };
      return data;
    } catch { return { connected: false, verified: false, code: 'MT5_GATEWAY_UNAVAILABLE' }; }
  }
  function accountEvidence(data) {
    const a = data?.account, at = timestamp(a?.timestamp ?? a?.verifiedAt ?? a?.at), server = safeServer(a?.server);
    const recent = at !== null && at <= clock() + 1000 && clock() - at <= 45000;
    const verified = data?.connected === true && data?.verified === true && data?.broker === 'EXNESS' && data?.terminalConnected === true && a?.identityVerified === true
      && ['demo', 'real'].includes(a?.environment) && typeof a?.accountKey === 'string' && /^[a-f0-9]{32}$/.test(a.accountKey)
      && server && server !== '[REDACTED]' && typeof a?.currency === 'string' && /^[A-Z]{3}$/.test(a.currency) && recent;
    const environment = verified ? a.environment : null;
    const value = { connected: verified, verified, configured: configured(), environment, account: verified ? {
      accountMasked: typeof a.accountMasked === 'string' && /^[•*x]{3,}[A-Za-z0-9]{0,4}$/.test(a.accountMasked) ? a.accountMasked : typeof a.login === 'number' || typeof a.login === 'string' ? maskAccount(a.login) : null, accountKey: a.accountKey, server, currency: a.currency,
      environment, mode: environment.toUpperCase(), broker: 'EXNESS', timestamp: at, trusted: true, identityVerified: true, equity: finite(a.equity) ? a.equity : null,
      balance: finite(a.balance) ? a.balance : null, freeMargin: finite(a.freeMargin) ? a.freeMargin : null,
      dayStartEquity: finite(a.dayStartEquity) ? a.dayStartEquity : null, dailyLoss: finite(a.dailyLoss) ? a.dailyLoss : null,
      openPositions: Array.isArray(a.openPositions) ? a.openPositions : null, pending: Array.isArray(a.pending) ? a.pending : null,
      positions: finite(a.positions) ? a.positions : null, pendingOrders: finite(a.pendingOrders) ? a.pendingOrders : null,
      dailyOrders: finite(a.dailyOrders) ? a.dailyOrders : null, consecutiveLosses: finite(a.consecutiveLosses) ? a.consecutiveLosses : null,
      exposureNotional: finite(a.exposureNotional) ? a.exposureNotional : null, symbolExposure: a.symbolExposure || {},
      executionAvailable: a.executionAvailable === true, feeConfigured: a.feeConfigured === true, emergencyStopped: a.emergencyStopped === true,
    } : null, code: verified ? null : safeCode(data?.code, 'MT5_ACCOUNT_UNVERIFIED'), observedAt: clock(), terminalConnected: typeof data?.terminalConnected === 'boolean' ? data.terminalConnected : null, heartbeat: heartbeatEvidence(data?.heartbeat ?? data?.heartbeatAt), process: processEvidence(data?.process ?? data?.bridgeProcess) };
    if (value.account && (!pos(value.account.equity) || !pos(value.account.freeMargin) || value.account.currency !== 'USD')) value.account.executionAvailable = false;
    return value;
  }
  async function account(expectedKey = null) {
    const data = await get('/operating/account', expectedKey);
    const value = accountEvidence(data);
    if (value.verified && expectedKey && value.account?.accountKey !== expectedKey) { value.connected = false; value.verified = false; value.account = null; value.code = 'MT5_ACCOUNT_CHANGED'; }
    last = value;
    return value;
  }
  async function market(symbol, expectedKey = null) {
    const key = norm(symbol);
    if (!known.has(key)) return null;
    const data = await get('/operating/market?symbol=' + encodeURIComponent(key), expectedKey);
    const q = data?.quote, i = data?.instrument, at = timestamp(q?.timestamp ?? q?.time);
    if (data?.connected !== true || data?.verified !== true || data?.broker !== 'EXNESS' || data?.terminalConnected !== true || !q || !i || at === null || at > clock() + 1000 || clock() - at > 45000 || !pos(q.bid) || !pos(q.ask) || q.ask < q.bid || typeof data.accountKey !== 'string' || !/^[a-f0-9]{32}$/.test(data.accountKey) || expectedKey && data.accountKey !== expectedKey) return null;
    const instrument = { symbol: key, brokerSymbol: i.brokerSymbol || key, contractSize: i.contractSize, lotStep: i.lotStep, minUnits: i.minUnits, maxUnits: i.maxUnits,
      conversionRate: i.conversionRate, currency: i.currency, marginPerUnit: i.marginPerUnit, tickSize: i.tickSize, stopsLevel: i.stopsLevel };
    return { accountKey: data.accountKey, quote: { bid: q.bid, ask: q.ask, price: (q.bid + q.ask) / 2, timestamp: at, provider: 'Exness MT5', verified: true,
      roundTripCostPerUnit: finite(q.roundTripCostPerUnit) ? q.roundTripCostPerUnit : null, slippagePerUnit: finite(q.slippagePerUnit) ? q.slippagePerUnit : null }, instrument };
  }
  return { configured, account, market, status: () => last };
}
