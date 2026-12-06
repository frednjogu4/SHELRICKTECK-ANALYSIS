import { RELEASE_POLICY } from './releasepolicy.js';

export const STATUS_NAMES = Object.freeze(['CONNECTED','DISCONNECTED','CONNECTING','STALE','UNKNOWN','UNAVAILABLE','ERROR']);
export const nullableNumber = value => value !== null && value !== undefined && !(typeof value === 'string' && !value.trim()) && typeof value !== 'boolean' && Number.isFinite(Number(value)) ? Number(value) : null;
const fresh = (at, now, maxAge = 45) => {
  const stamp = nullableNumber(at);
  return stamp !== null && stamp > 0 && now >= stamp && now - stamp <= maxAge;
};

/** Public read model only. No credential, token or raw account object is copied.
 * A socket status, account snapshot and permission report are independent facts.
 */
export function systemStatus({ buildId = null, hosted = false, transport = 'not_running', account = null,
  snapshotFailed = false, permissions = null, permissionFailed = false, market = 'idle', lastTickAt = 0,
  symbol = null, timeframe = null, emergencyStopped = null, browserPaused = false, now = Date.now()/1000 } = {}) {
  const socket = hosted ? 'UNAVAILABLE' : transport === 'connecting' ? 'CONNECTING'
    : transport === 'error' ? 'ERROR' : transport === 'connected' ? 'CONNECTED' : 'DISCONNECTED';
  const accountFresh = fresh(account?.ts, now);
  const broker = socket !== 'CONNECTED' ? socket : snapshotFailed ? 'ERROR'
    : !account ? 'UNKNOWN' : !accountFresh ? 'STALE'
    : account.terminal_connected === false ? 'DISCONNECTED'
    : account.terminal_connected === true && account.identity_verified === true && ['demo','real'].includes(account.environment) ? 'CONNECTED' : 'UNKNOWN';
  const stamp = permissions?.observed_at;
  const requiredFlags={terminal_connected:true,identity_verified:true,terminal_trade_allowed:true,terminal_tradeapi_disabled:false,account_trade_allowed:true,account_trade_expert:true};
  const flagsKnown=Object.keys(requiredFlags).every(k=>typeof permissions?.[k]==='boolean');
  const flagsAllowed=Object.entries(requiredFlags).every(([k,v])=>permissions?.[k]===v);
  const permissionState = hosted ? 'UNAVAILABLE' : socket !== 'CONNECTED' ? 'UNKNOWN' : permissionFailed ? 'ERROR'
    : permissions?.freshness === 'STALE' || (nullableNumber(stamp) !== null && !fresh(stamp, now)) ? 'STALE'
    : permissions?.freshness === 'CURRENT' && fresh(stamp, now) ? (!flagsKnown?'UNKNOWN':flagsAllowed?'CONNECTED':'ERROR') : 'UNKNOWN';
  const marketState = ['connecting','reconnecting'].includes(market) ? 'CONNECTING' : market === 'error' ? 'ERROR'
    : market === 'unavailable' ? 'UNAVAILABLE' : market === 'live' ? (fresh(lastTickAt/1000,now,30) ? 'CONNECTED' : 'STALE')
    : market === 'closed' ? 'DISCONNECTED' : 'UNKNOWN';
  return Object.freeze({ buildId: typeof buildId === 'string' ? buildId : null,
    symbol, timeframe, market: marketState, marketSource: 'Deriv public ticks', lastTickAt: lastTickAt || null,
    transport: socket, broker, mode: broker === 'CONNECTED' && ['demo','real'].includes(account?.environment) ? account.environment : null,
    snapshotAt: nullableNumber(account?.ts), permissions: permissionState, diagnosticAt: nullableNumber(stamp),
    // Snapshot freshness is not a heartbeat. No heartbeat is claimed without evidence.
    heartbeat: 'UNKNOWN', browserPaused: browserPaused === true, emergencyStop: emergencyStopped === true ? 'LATCHED' : emergencyStopped === false ? 'CLEAR' : 'UNKNOWN',
    execution: RELEASE_POLICY.executionAvailable ? 'UNKNOWN' : 'UNAVAILABLE', releaseCode: RELEASE_POLICY.code,
    balance: broker === 'CONNECTED' ? nullableNumber(account?.balance) : null,
    equity: broker === 'CONNECTED' ? nullableNumber(account?.equity) : null });
}

export function paintSystemStatus(node, status) {
  if (!node) return;
  node.textContent = `Build ${status.buildId || 'UNKNOWN'} · ${status.symbol || 'No symbol'} / ${status.timeframe || 'UNKNOWN'} · Market ${status.market} (public ticks) · Socket ${status.transport} · Broker ${status.broker} · Permissions ${status.permissions} · Bridge STOP ${status.emergencyStop} · Browser pause ${status.browserPaused ? 'ON' : 'OFF'} · Execution ${status.execution}`;
  node.dataset.brokerState = status.broker;
  node.dataset.marketState = status.market;
}
