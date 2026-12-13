/* ================================================================
 * AURUM — structured JSON logger with secret redaction.
 * Every line: {ts, level, scope, ...fields}. NEVER logs tokens:
 * anything matching pat_/sk-/pplx-/Bearer is redacted before output.
 * ================================================================ */

const SECRET_RE = /\b(pat_[A-Za-z0-9_-]+|sk-[A-Za-z0-9_-]+|pplx-[A-Za-z0-9_-]+|cfat_[A-Za-z0-9_-]+|gh[pousr]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+|AKIA[A-Z0-9]{16}|Bearer\s+[A-Za-z0-9._-]+)/g;
const SENSITIVE_KEY = /token|password|secret|api_?key|authorization|cookie|x-ai-|^pat$|credential|passphrase|private.?key|access.?key/i;
export function redact(value) {
  const active=new WeakSet();let nodes=0;
  function visit(v,depth=0){
    if(++nodes>1000||depth>8)return '[TRUNCATED]';
    if(v==null)return v;
    if(typeof v==='string')return v.slice(0,4096).replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*/g,'[REDACTED]').replace(SECRET_RE,'[REDACTED]');
    if(typeof v==='number')return Number.isFinite(v)?v:null;
    if(typeof v==='boolean')return v;
    if(typeof v!=='object')return '[UNSUPPORTED]';
    if(active.has(v))return '[CIRCULAR]';active.add(v);
    try{
      if(Array.isArray(v))return v.slice(0,100).map(item=>visit(item,depth+1));
      const out={},descriptors=Object.getOwnPropertyDescriptors(v);
      for(const [k,d] of Object.entries(descriptors).filter(([,d])=>d.enumerable).slice(0,100)){
        // Never invoke accessors, and never assign __proto__ through its setter.
        const safe=SENSITIVE_KEY.test(k)?'[REDACTED]':Object.hasOwn(d,'value')?visit(d.value,depth+1):'[UNAVAILABLE]';
        const key=k.slice(0,128).replace(SECRET_RE,'[REDACTED]');
        Object.defineProperty(out,key,{value:safe,enumerable:true,configurable:true,writable:true});
      }
      return out;
    }catch{return '[UNAVAILABLE]';}finally{active.delete(v);}
  }
  return visit(value);
}
function emit(level, scope, fields) {
  const safe=redact(fields||{});
  const line=JSON.stringify({...safe,ts:new Date().toISOString(),level,scope:redact(scope)});
  if(level==='error')console.error(line);else console.log(line);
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
  return 'Deriv request failed' + (code ? ` (${code})` : '') + '.';
}
