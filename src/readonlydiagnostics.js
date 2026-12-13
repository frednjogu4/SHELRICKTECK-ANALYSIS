/** Allowlisted presentation only. No raw credentials, account identifiers or backend errors. */
export const READ_ONLY_NOTICE = 'REAL and DEMO accounts are read-only in this release.';
const code = value => typeof value === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(value) ? value : 'UNKNOWN';
const iso = value => typeof value === 'number' && Number.isFinite(value) && value > 0 && value < 8.64e12
  ? new Date(value * 1000).toISOString() : 'UNKNOWN';
export function verifiedMt5Account(account, transport, failed = false, now = Date.now()/1000) {
  return transport === 'connected' && !failed && account?.identity_verified === true && account.terminal_connected === true
    && ['real','demo'].includes(account.environment) && typeof account.ts === 'number'
    && Number.isFinite(account.ts) && now >= account.ts && now - account.ts <= 45;
}
export function explicitDerivMode(account = {}, verifiedEnvironment = null) {
  // Never guess from account-number prefixes, missing flags, socket state or truthiness.
  if (verifiedEnvironment === 'demo' || verifiedEnvironment === 'real') return verifiedEnvironment;
  if (account.is_virtual === true || account.is_virtual === 1) return 'demo';
  if (account.is_virtual === false || account.is_virtual === 0) return 'real';
  return null;
}
export function readOnlyDiagnosticLines({status = {}, account = null, hosted = false, apiRuntime = null, reading = null, pageBuild = null, deriv = null, now = Date.now()/1000} = {}) {
  const verified = !hosted && status.broker === 'CONNECTED';
  const server = verified && typeof account?.server === 'string' && /^[\w .:\-]{1,100}$/.test(account.server) ? account.server : 'UNKNOWN';
  const mode = verified && ['real','demo'].includes(status.mode) ? status.mode.toUpperCase() : 'UNKNOWN';
  const candle = typeof reading?.latest_candle_time === 'number' ? reading.latest_candle_time : null;
  const derivFresh = deriv?.authenticated === true && typeof deriv.observedAt === 'number' && now>=deriv.observedAt && now-deriv.observedAt<=45;
  const derivMode = derivFresh && ['real','demo'].includes(deriv.environment) ? deriv.environment.toUpperCase() : 'UNKNOWN';
  return [READ_ONLY_NOTICE,
    `Runtime: ${hosted ? 'CLOUDFLARE — read-only cloud; no local Windows MT5 access' : 'LOCAL PAGE — local API and bridge must be verified separately'}`,
    `Page build: ${typeof pageBuild === 'string' && /^[a-zA-Z0-9._-]{1,64}$/.test(pageBuild) ? pageBuild : 'UNKNOWN'}`,
    `API connectivity: ${apiRuntime?.ok === true ? 'AVAILABLE' : 'UNKNOWN / UNAVAILABLE'}`,
    `API release policy: ${apiRuntime?.analysisOnly === true ? 'ANALYSIS_ONLY / execution false' : 'UNVERIFIED / MISMATCH — execution remains blocked'}`,
    `API runtime: ${apiRuntime?.runtime === 'cloudflare-readonly' ? 'cloudflare-readonly' : apiRuntime?.runtime === 'local' ? 'local' : 'UNKNOWN'}`,
    `Runtime agreement: ${!apiRuntime?.runtime ? 'UNVERIFIED' : apiRuntime.runtime === (hosted?'cloudflare-readonly':'local') ? 'MATCH' : 'MISMATCH — no execution permitted'}`,
    `Deriv authentication: ${deriv?.authenticated === true ? 'ACCOUNT RESPONSE RECEIVED (not execution authorization)' : 'UNKNOWN / NOT CONNECTED'}`,
    `Deriv account type: ${derivMode} · snapshot: ${derivFresh ? 'CURRENT at '+iso(deriv.observedAt) : 'UNKNOWN / STALE'}`,
    `Bridge process/socket: ${hosted ? 'UNAVAILABLE FROM CLOUD' : code(status.transport)}`,
    `MT5 authentication: ${verified ? 'VERIFIED ACCOUNT SNAPSHOT' : 'UNKNOWN — socket alone is not authentication'}`,
    `Account identity: ${verified ? 'VERIFIED / CURRENT' : 'UNKNOWN / STALE — account data withheld'}`,
    `Account type: ${mode} · server: ${server}`,
    `Snapshot observed: ${verified ? iso(status.snapshotAt) : 'UNKNOWN'}`,
    `Symbol availability: ${reading && !reading.error && !reading.fallback && reading.broker_symbol ? 'VERIFIED BY MT5 CANDLE RESPONSE' : 'UNVERIFIED — public fallback is not broker symbol availability'}`,
    `Latest provider candle: ${reading && !reading.error ? iso(candle) : 'UNKNOWN'}`,
    `Last analysis error: ${reading?.error ? (['STALE_DATA','FEED_ERROR','NO_DATA','ACCOUNT_CHANGED','ANALYSIS_UNAVAILABLE','UNSUPPORTED_SYMBOL'].includes(reading.error)?reading.error:'ANALYSIS_UNAVAILABLE') : 'NONE OBSERVED / NOT YET CHECKED'}`,
    `Error observed: ${reading?.error ? iso(reading.diagnostic_at) : 'NOT AVAILABLE'}`,
    `Emergency STOP: ${code(status.emergencyStop)} (unchanged by diagnostics)`,
    'Execution / automatic entries / auto-close / pending-order changes: UNAVAILABLE',
    'Saved sizing, monetary targets and trading limits: preserved, inactive; no execution settings are edited here.'
  ];
}
export function paintReadOnlyDiagnostics(node, context) {
  if (node) node.textContent = readOnlyDiagnosticLines(context).join('\n');
}

/** Exact GET-only diagnostic adapter. A Response object is not parsed account/STOP evidence. */
export async function readOnlyDiagnosticRequest(request, path, options = {}) {
  if (!['/api/health','/api/ctl/killswitch'].includes(path) || (options.method && options.method !== 'GET'))
    throw new Error('READ_ONLY_DIAGNOSTIC_ROUTE_REQUIRED');
  const response = await request(path, {...options,method:'GET'});
  if (!response?.ok || typeof response.json !== 'function') throw new Error('DIAGNOSTIC_API_UNAVAILABLE');
  const body = await response.json();
  if(path === '/api/ctl/killswitch')return {enabled:typeof body?.enabled==='boolean'?body.enabled:null};
  return {ok:body?.ok===true,runtime:['local','cloudflare-readonly'].includes(body?.runtime)?body.runtime:null};
}

/** Presentation identity from a received Deriv account snapshot, never a render-time heartbeat.
 * Missing account metrics stay unknown; balance is not equity or free margin.
 */
export function derivSnapshotIdentity(account = {}, {environment = null, observedAtMs = null, nowMs = Date.now()} = {}) {
  const mode = explicitDerivMode(account, environment);
  const flagMode = explicitDerivMode(account);
  const id = account.loginid ?? account.account_id;
  const current = typeof observedAtMs === 'number' && Number.isFinite(observedAtMs)
    && observedAtMs > 0 && nowMs >= observedAtMs && nowMs - observedAtMs <= 45000;
  const currency = typeof account.currency === 'string' && /^[A-Z]{3}$/.test(account.currency) ? account.currency : null;
  const money = value => currency && typeof value === 'number' && Number.isFinite(value) ? value : null;
  const validId = ['string','number'].includes(typeof id) && /^[A-Za-z0-9_-]{1,80}$/.test(String(id));
  const connected = current && !!mode && validId && (!flagMode || flagMode === mode);
  return {connected, environment: connected ? mode : null, accountId: connected ? '••••' + String(id).slice(-4) : null,
    currency, balance: money(account.balance), equity: money(account.equity), freeMargin: money(account.margin_free),
    marginLevel: null, dailyRealizedPl: money(account.daily_realized_pl),
    syncTsSec: typeof observedAtMs === 'number' && Number.isFinite(observedAtMs) ? observedAtMs / 1000 : 0};
}
