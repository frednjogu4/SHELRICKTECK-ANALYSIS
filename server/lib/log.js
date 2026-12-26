/* Structured JSON logs. The same redaction boundary is used by diagnostics and the browser. */
import { AsyncLocalStorage } from 'node:async_hooks';
import { redact as sharedRedact, environmentSecrets, correlation, runtimeSecretValues } from './bridgediagnostics.js';
import { writeDiagnostic } from './diagnosticstore.js';

const requestContext = new AsyncLocalStorage();
export function withDiagnosticContext(id, callback) { return requestContext.run({ diagnostic_id:correlation(id) }, callback); }
export function currentDiagnosticId() { return requestContext.getStore()?.diagnostic_id || null; }
export function redact(value) { return sharedRedact(value,[...environmentSecrets(process.env),...runtimeSecretValues()]); }
function emit(level, scope, fields) {
  const safe=redact(fields||{}), context=currentDiagnosticId();
  const clean=safe&&typeof safe==='object'&&!Array.isArray(safe)?safe:{};
  const record={...clean,ts:new Date().toISOString(),level,scope:redact(scope)};
  if(context)record.diagnostic_id=context;
  const line=JSON.stringify(record);
  if(level==='error')console.error(line);else console.log(line);
  writeDiagnostic(record);
}

export const log = {
  info: (scope, fields) => emit('info', scope, fields),
  warn: (scope, fields) => emit('warn', scope, fields),
  error: (scope, fields) => emit('error', scope, fields)
};

/* user-friendly messages for Deriv error codes — never leak internals */
const FRIENDLY = {
  InvalidSymbol: 'That symbol is not available on Deriv.',
  AuthorizationFailed: 'Deriv rejected the API token — check DERIV_API_TOKEN.',
  InvalidToken: 'Deriv rejected the API token — check DERIV_API_TOKEN.',
  RateLimit: 'Deriv rate limit hit — try again in a moment.',
  amount_lim: 'Stake exceeds your Deriv account limit.',
  InvalidStake: 'Stake not allowed for this contract.',
  insufficient: 'Insufficient balance in the Deriv account.',
  market_is_closed: 'That market is closed right now.',
  buyspot_err: 'Deriv could not fill the order.',
  proposal_expired: 'The price quote expired — request a new one.',
  '{"code":"WS"}': 'Deriv WebSocket error — reconnecting.'
};
export function friendlyDerivError(code, message) {
  if (code && FRIENDLY[code]) return FRIENDLY[code];
  if (message && FRIENDLY[message]) return FRIENDLY[message];
  if (code && /rate/i.test(String(code))) return FRIENDLY.RateLimit;
  const safeCode=typeof code==='string'&&/^[A-Z][A-Z0-9_]{2,47}$/.test(code)&&!/(TOKEN|SECRET|PASSWORD|KEY)/.test(code)?code:null;
  return 'Deriv request failed' + (safeCode ? ` (${safeCode})` : '') + '.';
}
