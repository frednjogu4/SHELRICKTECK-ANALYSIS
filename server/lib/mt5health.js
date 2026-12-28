import { health, safeCode } from './sniperintelligence/health.js';
import { observationTime } from './sniperintelligence/sources.js';
import { maskAccount, safeServer } from './bridgediagnostics.js';

const key = value => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value) ? value : null;
const pid = value => Number.isSafeInteger(value) && value > 0 ? value : null;
const id = value => typeof value === 'string' && /^[A-Za-z0-9_.:-]{1,80}$/.test(value) && !/password|token|secret|authorization|cookie|credential/i.test(value) && !/^\d{6,}$/.test(value) ? value : null;
const masked = value => typeof value === 'string' && /^[•*x]{3,}[A-Za-z0-9]{0,4}$/.test(value) ? value : null;
const processOf = p => p && typeof p === 'object' ? { pid: pid(p.pid), instanceId: id(p.instance_id ?? p.instanceId), startedAt: typeof (p.started_at ?? p.startedAt) === 'string' && /^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:?\d{2})$/.test(p.started_at ?? p.startedAt) && Number.isFinite(Date.parse(p.started_at ?? p.startedAt)) ? p.started_at ?? p.startedAt : null, installLabel: typeof (p.install_label ?? p.installLabel) === 'string' && /^[a-f0-9]{6,64}$/.test(p.install_label ?? p.installLabel) ? p.install_label ?? p.installLabel : null } : null;
const sameProcess = (a, b) => !a || !b || a.pid === null || b.pid === null ? null : a.pid === b.pid && (!a.startedAt || !b.startedAt || a.startedAt === b.startedAt) && (!a.instanceId || !b.instanceId || a.instanceId === b.instanceId);
export function mt5Diagnostics(data = null, { now = Date.now(), expectedKey = null, expectedServer = null, previous = null, configured = true } = {}) {
  const at = now, raw = data && typeof data === 'object' ? data : {}, account = raw.account && typeof raw.account === 'object' ? raw.account : null;
  const process = processOf(raw.process ?? raw.bridgeProcess), prior = previous?.processIdentity || null, processMatch = sameProcess(process, prior);
  const heartbeatRaw = raw.heartbeat ?? raw.heartbeatAt ?? raw.process?.heartbeatAt ?? raw.process?.heartbeat_at;
  const heartbeatAt = observationTime(typeof heartbeatRaw === 'object' ? heartbeatRaw?.timestamp ?? heartbeatRaw?.at : heartbeatRaw);
  const accountAt = observationTime(account?.timestamp ?? account?.verifiedAt ?? account?.at);
  const observedServer = safeServer(account?.server ?? raw.server), requestedServer = safeServer(expectedServer);
  const server = observedServer && observedServer.trim() && observedServer !== '[REDACTED]' ? observedServer : null, wanted = requestedServer && requestedServer.trim() && requestedServer !== '[REDACTED]' ? requestedServer : null;
  const accountKey = key(account?.accountKey ?? raw.accountKey), expected = key(expectedKey);
  const accountMismatch = !!expected && !!accountKey && accountKey !== expected;
  const serverMismatch = !!wanted && !!server && server !== wanted;
  const rawCode = safeCode(raw.code, null);
  const gatewayCode = rawCode && rawCode.startsWith('MT5_GATEWAY') ? rawCode : configured === false ? 'MT5_GATEWAY_NOT_CONFIGURED' : raw.connected !== true && !process?.pid && heartbeatAt === null ? 'MT5_GATEWAY_UNAVAILABLE' : null;
  const reachable = raw.connected === true || (!!process?.pid || heartbeatAt !== null) && !gatewayCode;
  const gateway = health('mt5-gateway', reachable ? 'HEALTHY' : gatewayCode === 'MT5_GATEWAY_NOT_CONFIGURED' || gatewayCode === 'MT5_GATEWAY_TOKEN_NOT_CONFIGURED' || gatewayCode === 'MT5_GATEWAY_URL_INVALID' ? 'CONFIGURATION_REQUIRED' : gatewayCode === 'MT5_GATEWAY_AUTH_FAILED' ? 'UNAVAILABLE' : 'DISCONNECTED', gatewayCode, { at, lastSuccessAt: reachable ? at : previous?.gateway?.lastSuccessAt ?? null, provider: 'Exness MT5' });
  const processHealth = health('mt5-process', processMatch === false ? 'INVALID_DATA' : process?.pid !== null && process?.pid !== undefined ? 'HEALTHY' : 'UNAVAILABLE', processMatch === false ? 'MT5_PROCESS_MISMATCH' : process?.pid !== null && process?.pid !== undefined ? null : 'MT5_PROCESS_UNVERIFIED', { at });
  const heartbeat = health('mt5-heartbeat', heartbeatAt === null ? 'UNAVAILABLE' : heartbeatAt > at + 1000 ? 'INVALID_DATA' : at - heartbeatAt > 45000 ? 'STALE' : 'HEALTHY', heartbeatAt === null ? 'MT5_HEARTBEAT_UNAVAILABLE' : heartbeatAt > at + 1000 ? 'INVALID_SOURCE_TIME' : at - heartbeatAt > 45000 ? 'MT5_HEARTBEAT_STALE' : null, { at, dataTimestamp: heartbeatAt, lastSuccessAt: heartbeatAt !== null && heartbeatAt <= at + 1000 && at - heartbeatAt <= 45000 ? at : previous?.heartbeat?.lastSuccessAt ?? null });
  const terminal = raw.terminalConnected === true ? health('mt5-terminal', 'HEALTHY', null, { at }) : raw.terminalConnected === false || rawCode === 'MT5_TERMINAL_DISCONNECTED' ? health('mt5-terminal', 'DISCONNECTED', 'MT5_TERMINAL_DISCONNECTED', { at }) : health('mt5-terminal', 'UNAVAILABLE', 'MT5_TERMINAL_UNVERIFIED', { at });
  const accountState = raw.connected === true && raw.verified === true && account?.identityVerified === true && accountKey && server && accountAt !== null && accountAt <= at + 1000 && at - accountAt <= 45000 ? 'HEALTHY' : accountAt !== null && (accountAt > at + 1000 || at - accountAt > 45000) ? 'STALE' : account ? 'INVALID_DATA' : 'UNAVAILABLE';
  const accountHealth = health('mt5-account-response', accountState, accountState === 'HEALTHY' ? null : rawCode || (accountState === 'STALE' ? 'MT5_ACCOUNT_UNVERIFIED' : account ? 'MT5_ACCOUNT_RESPONSE_INVALID' : 'MT5_ACCOUNT_NOT_AUTHENTICATED'), { at, dataTimestamp: accountAt, lastSuccessAt: accountState === 'HEALTHY' ? at : previous?.account?.lastSuccessAt ?? null });
  const serverHealth = health('mt5-server', serverMismatch ? 'INVALID_DATA' : server ? 'HEALTHY' : 'UNAVAILABLE', serverMismatch ? 'MT5_SERVER_MISMATCH' : server ? null : 'MT5_ACCOUNT_UNVERIFIED', { at });
  const identityCode = accountMismatch || rawCode === 'MT5_ACCOUNT_CHANGED' ? 'MT5_ACCOUNT_CHANGED' : serverMismatch || rawCode === 'MT5_SERVER_MISMATCH' ? 'MT5_SERVER_MISMATCH' : rawCode === 'IDENTITY_BOUND' ? 'IDENTITY_BOUND' : account?.identityVerified === false ? 'MT5_IDENTITY_MISMATCH' : account?.identityVerified === true && accountKey ? null : 'MT5_ACCOUNT_NOT_AUTHENTICATED';
  const identity = health('mt5-identity', identityCode ? identityCode === 'MT5_ACCOUNT_CHANGED' || identityCode === 'MT5_SERVER_MISMATCH' || identityCode === 'IDENTITY_BOUND' || identityCode === 'MT5_IDENTITY_MISMATCH' ? 'INVALID_DATA' : 'UNAVAILABLE' : 'HEALTHY', identityCode, { at });
  const bindingCode = expected ? accountMismatch || rawCode === 'MT5_ACCOUNT_CHANGED' ? 'MT5_ACCOUNT_CHANGED' : serverMismatch || rawCode === 'MT5_SERVER_MISMATCH' ? 'MT5_SERVER_MISMATCH' : accountKey ? null : 'MT5_ACCOUNT_NOT_AUTHENTICATED' : 'MT5_ACCOUNT_NOT_BOUND';
  const binding = health('mt5-binding', !expected ? 'CONFIGURATION_REQUIRED' : bindingCode === 'MT5_ACCOUNT_CHANGED' || bindingCode === 'MT5_SERVER_MISMATCH' ? 'INVALID_DATA' : bindingCode ? 'UNAVAILABLE' : 'HEALTHY', bindingCode, { at });
  return { gateway, process: processHealth, heartbeat, account: accountHealth, server: serverHealth, terminal, identity, binding, processIdentity: process, accountKey: accountState === 'HEALTHY' ? accountKey : null, accountMasked: masked(account?.accountMasked) || (typeof account?.login === 'number' || typeof account?.login === 'string' ? maskAccount(account.login) : null), serverName: server || null, lastCheckedAt: at };
}
