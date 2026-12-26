/* Shared, dependency-free MT5 diagnostic vocabulary and redaction (Node and browser). */
export const REDACTED = '[REDACTED]';
export const DIAGNOSTIC_CODES = Object.freeze({
  BRIDGE_OFFLINE: { description:'The local bridge could not be reached.', recovery:'Check the intended local installation and its bridge window; start it explicitly if it is not running. Do not launch another copy.', intervention:'temporary' },
  BRIDGE_MULTIPLE_INSTANCES: { description:'More than one bridge or a conflicting listener was found.', recovery:'Inspect the PID and installation locally; the owner must choose and stop only the intended extra process. No process was stopped or restarted automatically.', intervention:'owner' },
  IDENTITY_BOUND: { description:'Identity verification failed: this bridge is already bound to a different account or server.', recovery:'Compare the masked accounts and exact server locally. Inspect existing positions before an owner-managed restart; browser disconnect does not clear the binding. No automatic rebind, restart or login retry is performed.', intervention:'owner' },
  IDENTITY_MISMATCH: { description:'Identity verification failed: the requested and observed identities do not match.', recovery:'Compare the masked account and exact server with MT5 and Exness Personal Area; explicitly reconnect only when they match.', intervention:'owner' },
  AUTHENTICATION_FAILED: { description:'Authentication failed or was rejected.', recovery:'Verify the exact Exness server, selected account mode and trading password locally. Do not share credentials; explicitly retry only after reviewing the terminal.', intervention:'owner' },
  SERVER_MISMATCH: { description:'Identity verification failed: the authenticated server differs from the requested server.', recovery:'Compare the exact server shown in MT5 and Exness Personal Area; enter that server explicitly.', intervention:'owner' },
  ACCOUNT_MISMATCH: { description:'Identity verification failed: the authenticated account differs from the requested account.', recovery:'Compare the masked accounts locally and confirm the intended account in MT5; no account switch is performed automatically.', intervention:'owner' },
  CONNECTION_TIMEOUT: { description:'The connection or verification timed out; its outcome is unverified.', recovery:'Inspect the terminal and wait for its result before explicitly retrying. No automatic login replay or order is performed.', intervention:'temporary' },
  INVALID_CONFIGURATION: { description:'The bridge or connection configuration is invalid or incomplete.', recovery:'Review the local configuration and required fields without sharing credentials; correct it explicitly and retry.', intervention:'owner' },
  PROVIDER_UNAVAILABLE: { description:'The broker or a third-party provider is unavailable; no outcome is assumed.', recovery:'Check the terminal and provider connectivity; wait for recovery and inspect the outcome before explicitly retrying.', intervention:'temporary' },
  UNKNOWN_BRIDGE_ERROR: { description:'The bridge could not complete the operation; internal details are suppressed.', recovery:'Use the diagnostic reference and check the intended bridge console locally. Do not retry an uncertain order; inspect its outcome first.', intervention:'temporary' },
});
const ALIASES = Object.freeze({
  BRIDGE_UNREACHABLE:'BRIDGE_OFFLINE', BRIDGE_TRANSPORT_UNAVAILABLE:'BRIDGE_OFFLINE', BRIDGE_TRANSPORT_CLOSED:'BRIDGE_OFFLINE', BRIDGE_CLOSED:'BRIDGE_OFFLINE', BRIDGE_PORT_BUSY:'BRIDGE_MULTIPLE_INSTANCES', PORT_IN_USE:'BRIDGE_MULTIPLE_INSTANCES', MULTIPLE_INSTANCES:'BRIDGE_MULTIPLE_INSTANCES',
  BRIDGE_TOKEN_REJECTED:'AUTHENTICATION_FAILED', BRIDGE_TOKEN_REQUIRED:'AUTHENTICATION_FAILED', BRIDGE_AUTH_REQUIRED:'AUTHENTICATION_FAILED', AUTHORIZATION_FAILED:'AUTHENTICATION_FAILED', AUTH_REQUIRED:'AUTHENTICATION_FAILED', auth_required:'AUTHENTICATION_FAILED', PASSWORD_REQUIRED:'AUTHENTICATION_FAILED', SESSION_AUTHENTICATION_REQUIRED:'AUTHENTICATION_FAILED', SESSION_CONSENT_REQUIRED:'AUTHENTICATION_FAILED', INVALID_LOGIN:'INVALID_CONFIGURATION',
  SERVER_REQUIRED:'INVALID_CONFIGURATION', SERVER_INVALID_CHARACTERS:'INVALID_CONFIGURATION', INVALID_MODE:'INVALID_CONFIGURATION', BRIDGE_PROTOCOL_ERROR:'INVALID_CONFIGURATION', BRIDGE_DESTINATION_REJECTED:'INVALID_CONFIGURATION', TERMINAL_MISMATCH:'INVALID_CONFIGURATION', TERMINAL_NOT_FOUND:'INVALID_CONFIGURATION', MT5_GATEWAY_URL_INVALID:'INVALID_CONFIGURATION', MT5_GATEWAY_TOKEN_NOT_CONFIGURED:'INVALID_CONFIGURATION',
  AUTH_TIMEOUT:'CONNECTION_TIMEOUT', BRIDGE_RESPONSE_TIMEOUT:'CONNECTION_TIMEOUT', BRIDGE_DIAGNOSTIC_TIMEOUT:'CONNECTION_TIMEOUT', LOGIN_OUTCOME_UNVERIFIED:'CONNECTION_TIMEOUT', AUTH_BUSY:'CONNECTION_TIMEOUT',
  BROKER_MISMATCH:'IDENTITY_MISMATCH', SESSION_IDENTITY_CHANGED:'IDENTITY_MISMATCH', SESSION_BROKER_MISMATCH:'IDENTITY_MISMATCH', MT5_ACCOUNT_CHANGED:'ACCOUNT_MISMATCH', ACCOUNT_IDENTITY_MISMATCH:'ACCOUNT_MISMATCH',
  TERMINAL_UNAVAILABLE:'PROVIDER_UNAVAILABLE', NETWORK_DISCONNECTED:'PROVIDER_UNAVAILABLE', MT5_TERMINAL_RECONNECTING:'PROVIDER_UNAVAILABLE', MT5_TERMINAL_DISCONNECTED:'PROVIDER_UNAVAILABLE', TERMINAL_NOT_CONNECTED:'PROVIDER_UNAVAILABLE', ACCOUNT_UNAVAILABLE:'PROVIDER_UNAVAILABLE', INITIALIZATION_FAILED:'PROVIDER_UNAVAILABLE', CONNECTOR_ERROR:'PROVIDER_UNAVAILABLE', MT5_GATEWAY_UNAVAILABLE:'BRIDGE_OFFLINE', MT5_GATEWAY_AUTH_FAILED:'AUTHENTICATION_FAILED', MT5_GATEWAY_PROTOCOL_UNVERIFIED:'INVALID_CONFIGURATION',
});
const KEY = /pass(?:word|wd|phrase)?|token|secret|api[_-]?key|authorization|cookie|credential|private[_-]?key|access[_-]?key|diag(?:nostic)?[_-]?key|(?:encryption|signing|webhook)[_-]?key|(?:twilio[_-]?)?account[_-]?sid|(?:from|recipient|phone)[_-]?number|session(?:[_-]?(?:id|key|ref))?$|^_?sid$|^pat$|^ref$|auth[_-]?(?:payload|data|body|request|response)|broker[_-]?auth|^headers?$|x[-_]ai[-_]/i;
const ACCOUNT = /^(?:account(?:[_-]?(?:number|id|no|login|masked))?|login(?:[_-]?(?:id|number))?|mt5[_-]?account(?:[_-]?(?:number|id))?|accountid|loginid|requested[_-]?account[_-]?masked)$/i;
const MASK = /^[•*x]{3,}[A-Za-z0-9]{0,4}$/i;
const ID = /^[A-Za-z0-9_.:-]{1,80}$/;
const runtimeSecrets=new Set();
export function registerSecrets(...values){for(const value of values)if(typeof value==='string'&&value.length>=4&&value.length<=4096)runtimeSecrets.add(value);}
export function runtimeSecretValues(){return [...runtimeSecrets];}
const SECRET = /\b(?:pat_[A-Za-z0-9_-]+|sk-[A-Za-z0-9_-]+|sk_(?:live|test)_[A-Za-z0-9_]+|pplx-[A-Za-z0-9_-]+|cfat_[A-Za-z0-9_-]+|github_pat_[A-Za-z0-9_]+|gh[pousr]_[A-Za-z0-9_]+|xox[baprs]-[A-Za-z0-9-]+|AIza[A-Za-z0-9_-]{20,}|AKIA[A-Z0-9]{16}|AC[a-f0-9]{32}|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|Bearer\s+[^\s,;]+|Basic\s+[A-Za-z0-9+/=]+)/gi;
const ASSIGNMENT = /(\b(?:[A-Za-z0-9_]*?(?:password|passwd|passphrase|token|secret|api[_-]?key|authorization|cookie|session[_-]?id)|(?:AURUM|DERIV|OPENAI|ANTHROPIC|PERPLEXITY|TWILIO|FIRECRAWL|WA)_[A-Z0-9_]+)\b["']?\s*[:=]\s*)(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s,;}&]+)/gi;
const ACCOUNT_TEXT = /(\b(?:account(?:[ _-]?(?:number|id|no))?|login(?:[ _-]?(?:id|number))?)\b["']?\s*[:=#]?\s*)((?:CR|VRTC|MF|MLT|VRW|ROT)?[0-9]{4,20})(?![A-Za-z0-9])/gi;
const BROKER_ACCOUNT = /\b(?:CR|VRTC|MF|MLT|VRW|ROT)[0-9]{5,20}\b/gi;
const LONG_NUMBER = /(?<![A-Za-z0-9_-])(?<!pid )(?<!pid:)(?<!pid=)\d{6,20}(?![A-Za-z0-9_-])/gi;
const PATH = /(?:[A-Z]:\\|\\\\[^\\\s]+\\[^\\\s]+|\/(?:home|Users|var|tmp|private|workspace)\/)[^\s,;"']+/gi;

export function maskAccount(value) {
  if (value === null || value === undefined || typeof value === 'boolean') return '••••';
  const text = String(value);
  if (MASK.test(text)) return text;
  const tail=text.slice(-4);
  return text.length>4 && /^[A-Za-z0-9]{4}$/.test(tail) ? '••••'+tail : '••••';
}
export function safeServer(value, visible=false) {
  if(typeof value!=='string'||!value||value.length>256)return null;
  const probe=(visible?value.replace(/\\u([0-9a-f]{4})/gi,(all,hex)=>{const point=parseInt(hex,16);return point<32||point>126?'':all;}):value).replace(/%([0-9a-f]{2})/gi,(_,hex)=>String.fromCharCode(parseInt(hex,16)));
  if(/password|passwd|token|secret|authorization|cookie|credential|session[_-]?id|api[_-]?key|bearer|basic|https?:\/\/|[=@?&\\/]/i.test(probe)||/^[0-9]{5,20}$/.test(value.trim()))return REDACTED;
  if(visible)return Array.from(value).map(c=>c.charCodeAt(0)>=32&&c.charCodeAt(0)<=126?c:'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0')).join('').slice(0,256);
  return Array.from(value).every(c=>c.charCodeAt(0)>=32&&c.charCodeAt(0)<=126)?value:null;
}
export function safeText(value, secrets=[]) {
  if(!['string','number'].includes(typeof value)||typeof value==='number'&&!Number.isFinite(value))return '';
  let text=String(value);
  if(/Traceback \(most recent call last\)|File ["'][^"']+["'], line \d+|\bat\s+[^\n]+:\d+:\d+|(?:node:)?internal\/[^\s]+|^\s*At (?:line|[A-Z]:\\|\/)|CategoryInfo\s*:/i.test(text))return '[EXCEPTION_SUPPRESSED]';
  for(const secret of [...new Set([...secrets,...runtimeSecrets].filter(v=>['string','number'].includes(typeof v)).map(String))].sort((a,b)=>b.length-a.length)) if(secret.length>=4) text=text.split(secret).join(REDACTED);
  return text.replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*/g,REDACTED).replace(SECRET,REDACTED).replace(ASSIGNMENT,(_,key)=>key+REDACTED).replace(/(https?:\/\/)[^/\s:@]+:[^@\s/]+@/gi,'$1[REDACTED]@').replace(/(https?:\/\/[^\s?&#]+)[?#][^\s"']+/gi,'$1[REDACTED]').replace(ACCOUNT_TEXT,(_,key,id)=>key+maskAccount(id)).replace(BROKER_ACCOUNT,id=>maskAccount(id)).replace(LONG_NUMBER,id=>maskAccount(id)).replace(PATH,'[PATH]').replace(/[\x00-\x08\x0b-\x1f\x7f]/g,' ').slice(0,4096);
}
export function redact(value, secrets=[], {maxLength=4096,omitSecrets=false}={}) {
  const active=new WeakSet();let nodes=0;
  function visit(v,depth=0){
    if(++nodes>1000||depth>8)return '[TRUNCATED]';
    if(v==null)return v;
    if(typeof v==='string')return safeText(v,secrets).slice(0,maxLength);
    if(typeof v==='number')return Number.isFinite(v)?v:null;
    if(typeof v==='boolean')return v;
    if(v instanceof Error)return '[EXCEPTION_SUPPRESSED]';
    if(typeof v!=='object')return '[UNSUPPORTED]';
    if(active.has(v))return '[CIRCULAR]';active.add(v);
    try{
      if(Array.isArray(v))return v.slice(0,100).map(item=>visit(item,depth+1));
      const out={},descriptors=Object.getOwnPropertyDescriptors(v);
      for(const [k,d] of Object.entries(descriptors).filter(([,d])=>d.enumerable).slice(0,100)){
        const key=safeText(k).slice(0,128);let safe;
        const authObject=/^(?:auth|authentication)$/i.test(k)&&(Object.hasOwn(d,'value')&&(typeof d.value==='object'||!['verified','unverified','failed','required','none','not_authenticated'].includes(String(d.value).toLowerCase())));
        if(KEY.test(k)||authObject){if(omitSecrets)continue;safe=REDACTED;}
        else if(ACCOUNT.test(k))safe=Object.hasOwn(d,'value')&&['string','number'].includes(typeof d.value)?maskAccount(d.value):null;
        else if(['server','selected_server','account_snapshot_server'].includes(k))safe=Object.hasOwn(d,'value')?safeServer(d.value):null;
        else if(k==='requested_server_visible')safe=Object.hasOwn(d,'value')?safeServer(d.value,true):null;
        else if(['accountKey','account_key','journal_account_key'].includes(k))safe=Object.hasOwn(d,'value')&&typeof d.value==='string'&&/^(?:[a-f0-9]{32}|[A-Za-z0-9_-]{1,64})$/.test(d.value)&&!/(password|token|secret)/i.test(d.value)?d.value:REDACTED;
        else if(['source_fingerprint','disk_source_fingerprint','install_label','terminal_path_label'].includes(k))safe=Object.hasOwn(d,'value')&&typeof d.value==='string'&&/^[a-f0-9]{6,64}$/.test(d.value)?d.value:null;
        else if(['stack','stack_trace','traceback','exception','cause'].includes(k)){if(omitSecrets)continue;safe='[EXCEPTION_SUPPRESSED]';}
        else safe=Object.hasOwn(d,'value')?visit(d.value,depth+1):'[UNAVAILABLE]';
        Object.defineProperty(out,key,{value:safe,enumerable:true,configurable:true,writable:true});
      }
      return out;
    }catch{return '[UNAVAILABLE]';}finally{active.delete(v);}
  }
  return visit(value);
}
export function environmentSecrets(env) {
  if(!env||typeof env!=='object')return [];
  return Object.entries(env).filter(([key,value])=>KEY.test(key)&&typeof value==='string'&&value.length>=4).map(([,value])=>value);
}
export function canonicalCode(code) { return typeof code==='string'&&Object.hasOwn(DIAGNOSTIC_CODES,code)?code:typeof code==='string'&&Object.hasOwn(ALIASES,code)?ALIASES[code]:'UNKNOWN_BRIDGE_ERROR'; }
export function correlation(value) {
  if(typeof value==='string'&&/^diag-(?:[a-f0-9]{24}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/.test(value))return value;
  if(globalThis.crypto?.randomUUID)return 'diag-'+globalThis.crypto.randomUUID();
  const bytes=new Uint8Array(12);if(globalThis.crypto?.getRandomValues)globalThis.crypto.getRandomValues(bytes);else for(let i=0;i<bytes.length;i++)bytes[i]=Math.floor(Math.random()*256);
  return 'diag-'+Array.from(bytes,n=>n.toString(16).padStart(2,'0')).join('');
}
export function diagnostic(code='UNKNOWN_BRIDGE_ERROR',component='mt5-bridge',reference=null,{description,recovery,now,evidence}={}) {
  const canonical=canonicalCode(code), d=DIAGNOSTIC_CODES[canonical];
  const out={code:canonical,description:typeof description==='string'&&description?safeText(description):d.description,
    timestamp:new Date(now===undefined?Date.now():now).toISOString(),component:typeof component==='string'&&/^[A-Za-z0-9_.-]{1,64}$/.test(component)?component:'mt5-bridge',
    diagnostic_id:correlation(reference),recovery:typeof recovery==='string'&&recovery?safeText(recovery):d.recovery,intervention:d.intervention,temporary:d.intervention==='temporary'};
  if(evidence&&typeof evidence==='object'&&!Array.isArray(evidence))out.evidence=redact(evidence);
  return out;
}
export function sanitizeDiagnostic(value, fallback='UNKNOWN_BRIDGE_ERROR', component='mt5-bridge', secrets=[]) {
  if(!value||typeof value!=='object'||Array.isArray(value))return null;
  const d=diagnostic(value.code||fallback,component,value.diagnostic_id||value.correlation_id);
  if(typeof value.timestamp==='string'&&/^\d{4}-\d{2}-\d{2}T[0-9:.]+Z$/.test(value.timestamp))d.timestamp=value.timestamp;
  if(typeof value.description==='string'&&value.description)d.description=safeText(value.description,secrets);
  if(typeof value.recovery==='string'&&value.recovery)d.recovery=safeText(value.recovery,secrets);
  if(value.evidence&&typeof value.evidence==='object'&&!Array.isArray(value.evidence))d.evidence=redact(value.evidence,secrets);
  return d;
}
export function providerMessage(value) {
  const text=String(value||'').toLowerCase();
  for(const [pattern,safe] of [[/authorization failed|auth failed|invalid account/,'Authorization failed'],[/ipc timeout|timed out|timeout/,'IPC timeout'],[/no ipc connection|ipc connection/,'No IPC connection'],[/no connection|network/,'No connection'],[/invalid params|invalid parameter/,'Invalid parameters'],[/not found|not exist/,'Not found'],[/terminal: success|^success$|request completed|^done$/,'Success'],[/trade disabled|not allowed|forbidden/,'Trading not permitted'],[/too many requests/,'Too many requests'],[/not enough money|no money/,'Insufficient funds'],[/invalid stops/,'Invalid stops'],[/market closed/,'Market closed'],[/requote/,'Requote']])if(pattern.test(text))return safe;
  return 'Provider details suppressed.';
}
