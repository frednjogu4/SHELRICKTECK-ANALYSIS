import {BROKER_SCOPE} from '../server/lib/brokerscope.js';
import {verifyExnessSnapshot} from './exnessaccount.js';
import { RELEASE_POLICY, MUTATING_BRIDGE_COMMANDS, assertExecutionAvailable } from './releasepolicy.js';
import { LOCAL_MANUAL_BRIDGE_COMMANDS, LOCAL_MANUAL_MANAGEMENT_ACTIONS, localManualAvailable, setLocalManualCapability } from './localmanual.js';
import { sanitizeProcessIdentity, sanitizeIdentityCheck } from './mt5processidentity.js';
import { redact, safeText, sanitizeDiagnostic, canonicalCode, diagnostic, safeServer } from '../server/lib/bridgediagnostics.js';
/* ================================================================
 * Shelricktech — Exness (MT5) bridge client.
 * Talks to the LOCAL bridge process the user runs next to MetaTrader
 * 5 (default ws://127.0.0.1:8787 — configurable in Automation).
 * The bridge is NOT part of this app: until it is running the status
 * stays 'not running' and trading through Exness stays locked. No fake
 * connection states, ever.
 *
 * Bridge protocol (JSON text frames, every request carries an `id`
 * that the reply echoes back):
 *   -> {id, type:'login',    login, password, server}
 *   <- {id, type:'logged',   balance, equity, currency, account}
 *   -> {id, type:'order', environment:'demo'|'real', symbol, side, volume, sl, tp, preview_id, intent_id, confirmed:true}
 *   <- {id, type:'filled',   ticket, price}
 *   -> {id, type:'close',    ticket}
 *   <- {id, type:'closed',   ticket, profit}
 *   -> {id, type:'positions'}
 *   <- {id, type:'positions', list:[{ticket,symbol,side,volume,price,profit,sl,tp}]}
 *   -> {id, type:'account'}
 *   <- {id, type:'account', balance, equity, margin_free, currency, leverage}
 *   -> {id, type:'symbols'} (authenticated local terminal catalogue)
 *   -> {id, type:'history', symbol, timeframe:'M1'|'M5'|'H1', count}
 * ================================================================ */

// Generic release flag stays closed (no automatic, one-click or hosted orders).
const MT5_MANUAL_ORDER_EXECUTION_ENABLED = false;
// Owner-authorized exception: local-manual-v1/v2 manual actions from the PC-local app
// only, after the local bridge advertises the capability (see ./localmanual.js).

const statusCbs = new Set();
let sock = null;
let st = 'not_running'; // not_running | connecting | connected | error
let account = null;
let reqSeq = 1;
const pending = new Map();

const maskAccountId = (value) => {
  const text = String(value || '');
  if (/^[•*x]{3,}/i.test(text)) return text;
  return text.length > 4 ? '••••' + text.slice(-4) : '••••';
};

const localHostKind = (value) => {
  try {
    const host = new URL(value).hostname.toLowerCase();
    if (['localhost','::1','[::1]'].includes(host)) return 'loopback';
    if (host.endsWith('.local')) return 'private';
    if (!/^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$/.test(host)) return '';
    const parts=host.split('.').map(Number);
    if (parts.some(n=>n>255)) return '';
    if (parts[0]===127) return 'loopback';
    return parts[0]===10 || (parts[0]===192&&parts[1]===168) || (parts[0]===172&&parts[1]>=16&&parts[1]<=31) ? 'private' : '';
  } catch (_) {return '';}
};
const isLoopback = value => localHostKind(value)==='loopback';
const isLocalHost = value => !!localHostKind(value);
export function normalizeBridgeUrl(value) {
  const raw = String(value || '').trim();
  try {
    const u = new URL(raw);
    // Accept the common copy/paste mistake from the HTTP health-check URL,
    // but only rewrite private/local bridge hosts. A bridge still uses WS.
    if ((u.protocol === 'http:' || u.protocol === 'https:') && isLocalHost(raw)) {
      u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
      return u.href.replace(/\/$/, '');
    }
  } catch (e) { /* leave validation to assertBridgeSafety */ }
  return raw;
}
function assertBridgeSafety(url, token, requireToken=true) {
  let u; try { u = new URL(url); } catch (e) { throw new Error('Bridge URL is not valid; enter a local WebSocket URL without credentials.'); }
  if (u.username || u.password || u.search || u.hash) throw new Error('Bridge URL must not contain credentials, query strings or fragments.');
  if (u.protocol !== 'ws:' && u.protocol !== 'wss:') {
    throw new Error('Bridge URL must use WebSocket: ws://127.0.0.1:8787 on this PC (not http://).');
  }
  if (u.protocol === 'ws:' && !isLocalHost(url)) {
    throw new Error('Refusing unencrypted bridge to a public host (' + u.host + '). Use wss:// with TLS, or run the bridge on your home network (ws://<PC-IP>:8787 — the bridge window prints the address).');
  }
  if (!isLocalHost(url)) throw new Error('MT5 credentials may only be sent to your private/local bridge, never a public host.');
  if (requireToken && !isLoopback(url) && !token) {
    throw new Error('A bridge on another device (' + u.host + ') requires a shared bridge token — SETUP_AND_RUN.bat stores it locally in bridge_token.txt; copy it into the Bridge token field on that device.');
  }
}

/** When the app is served over HTTPS but the bridge is plain ws:// on this
    machine, Chrome/Edge treat it as mixed content and may block it SILENTLY —
    which looks exactly like "bridge not running". Tell the user how to tell
    the two cases apart and how to allow the local connection. */
export function sameOriginBridgeWs(pageUrl){
  try{
    const page=new URL(pageUrl);
    /* The local Python server intentionally serves the app, HTTP commands,
       and a WebSocket endpoint together on 8788. Using that same origin avoids
       Chrome's cross-origin/private-network checks against localhost:8787. */
    if(page.protocol==='http:'&&page.port==='8788'&&isLocalHost(page.origin)) return 'ws://'+page.host;
  }catch(e){}
  return '';
}
export function localBridgeWs(){
  try{
    const sameOrigin=sameOriginBridgeWs(location.href);
    if(sameOrigin) return sameOrigin;
    const h=location.hostname;
    if((h==='127.0.0.1'||h==='localhost')&&location.port==='8787') return 'ws://'+location.host;
    /* Hosted app / phone clients can still use the bridge's dedicated socket
       port on a private PC/LAN address. */
    if(h && h!=='127.0.0.1' && h!=='localhost' && isLocalHost('ws://'+h+':8787/')) return 'ws://'+h+':8787';
  }catch(e){}
  return 'ws://127.0.0.1:8787';
}
function publicUrl(value){try{const u=new URL(value);if(u.username||u.password||u.search||u.hash)return '[private bridge]';return u.origin;}catch{return '[private bridge]';}}
function unreachableMsg(url, how, token) {
  return 'No validated bridge response at '+publicUrl(url)+' ('+safeText(how,[token])+'). '+
    'Check the intended Shelricktech bridge console and port 8788; start START_ALL_LOCAL.bat from the matching installation. '+
    'A served page does not prove the trading socket is healthy, and this does not establish whether MT5 is online. '+
    'Browser local-network permission, an incorrect address, another process or mixed-content restrictions are possible causes, not proven. '+
    'Use http://127.0.0.1:8788/app on the trading PC to test. Do not disable browser security globally.';
}

/** Health preflight (audit Task 3.1): classifies unreachable vs running. */
function healthOnce(url, token) {
  return new Promise((resolve) => {
    let ws;
    try { ws = new WebSocket(url); } catch (e) { resolve({ ok: false, state: 'unreachable', message: unreachableMsg(url, e.message || 'invalid URL', token) }); return; }
    const done = (r) => { clearTimeout(t); try { ws.close(); } catch (e) {} resolve(r); };
    const t = setTimeout(() => done({ ok: false, state: 'unreachable', message: unreachableMsg(url, 'no answer in 4s', token) }), 4000);
    ws.onopen = () => { try { ws.send(JSON.stringify({ id: 'h1', type: 'ping' })); } catch (e) {} };
    ws.onmessage = (ev) => {
      let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
      if (m && m.id === 'h1') {
        if (m.type !== 'pong') done({ ok: false, state: 'protocol', message: 'Local service did not return a valid bridge health pong. ' + (m.type === 'error' ? safeText(m.message||'',[token]) : '') });
        else done({ ok: true, state: 'running', checked_at: new Date().toISOString(), message: 'Bridge running at ' + publicUrl(url) + '.' });
      }
    };
    ws.onclose = () => { clearTimeout(t); resolve({ ok: false, state: 'unreachable', message: unreachableMsg(url, 'connection closed before a reply', token) }); };
    ws.onerror = () => {};
  });
}
/** Health preflight with a localhost/127.0.0.1 twin retry: some proxy/AV
    setups route one of the two names around the loopback. Returns the URL
    that actually answered so connect uses the same one. */
export function healthBridge(url, token) {
  url = normalizeBridgeUrl(url);
  try { assertBridgeSafety(url,token,false); } catch(error) { return Promise.resolve({ok:false,state:'protocol',message:safeText(error?.message,[token]),diagnostic:diagnostic('INVALID_CONFIGURATION','browser')}); }
  let sameOrigin = '';
  try { sameOrigin = sameOriginBridgeWs(location.href); } catch (e) {}
  const cands = [...new Set([sameOrigin, url].filter(Boolean))];
  try {
    const u = new URL(url);
    if (u.hostname === '127.0.0.1') cands.push(url.replace('127.0.0.1', 'localhost'));
    else if (u.hostname === 'localhost') cands.push(url.replace('localhost', '127.0.0.1'));
  } catch (e) {}
  return (async () => {
    let last = null, protocolFailure = null;
    for (const cand of cands) {
      const r = await healthOnce(cand, token);
      if (r.ok) return Object.assign(r, { url: cand });
      last = r;if(r.state==='protocol')protocolFailure={...r,url:cand};
    }
    if (await httpHealthProbe(url)) {
      return { ok: true, state: 'running', transport: 'http', url, checked_at: new Date().toISOString(),
        message: 'Bridge answering over plain HTTP at ' + publicUrl(httpUrlFrom(url)) + ' — the WebSocket health check did not succeed; its cause is unverified. Account commands can use HTTP, but protected DEMO Sniper requires an authenticated persistent WebSocket.' };
    }
    const failure=protocolFailure||Object.assign(last||{ok:false,state:'unreachable',message:'Bridge not reachable.'},{url});
    return {...failure,diagnostic:diagnostic(failure.state==='protocol'?'INVALID_CONFIGURATION':'BRIDGE_OFFLINE','browser')};
  })();
}

function setStatus(s, detail) {
  st = s;
  statusCbs.forEach((cb) => { try { cb(s, Object.assign({ account }, detail ? { detail } : {})); } catch (e) { /* noop */ } });
}

/** Live ticks from the bridge (index CFDs have no Deriv feed): symbols are the
 * app's base names ('US30'); the bridge resolves broker variants itself. */
export function quoteBridge(symbols) {
  return frame({ type: 'quote', symbols });
}
/** Discover the broker's exact index symbol names (US30Cash, US30M, …). */
export function searchBridge(query) {
  return frame({ type: 'search', query });
}

export function bridgeStatus() {
  // A read older than 45 s is stale, not ended: the page re-reads on its next tick / when it is shown again.
  if(account){try{verifyExnessSnapshot(account,{expectedMode:account.environment,allowStale:true});}catch{disconnectBridge('Exness session expired or unverified. Authenticate again with fresh consent.');}}
  return {status:st,account};
}
export function onBridgeStatus(cb) { statusCbs.add(cb); cb(st, { account }); return () => statusCbs.delete(cb); }

/* ---- 20j: plain-HTTP command transport ----
   A VPN/proxy/antivirus can intercept browser websocket upgrades while plain
   HTTP to the same port works fine (the page itself loaded, after all).
   When that happens the same commands ride POST /bridge instead. */
let httpBase = null;
let httpSid = null;
let httpToken = '';
let diagnosticToken = ''; // In-memory only; cleared on disconnect/failure.
let diagnosticPassword = ''; // Login attempt only; never persisted or retained after completion.
function httpUrlFrom(wsUrl) { return String(wsUrl || '').replace(/^ws/i, 'http').replace(/\/$/, ''); }
/* IDENTITY_BOUND diagnostic: which bridge process answered the last Connect (masked, in memory only). */
let lastConnect = null;
export function lastConnectEvidence(){ return lastConnect ? { ...lastConnect } : null; }
function recordConnect(requestId, reply, outcome){
  const d = reply && typeof reply.diagnostics === 'object' && reply.diagnostics ? publicDiagnostics(reply.diagnostics) : {};
  lastConnect = { requestId, outcome, code: safeCode(reply?.code),
    process: sanitizeProcessIdentity(d.process), identityCheck: outcome === 'IDENTITY_BOUND' ? sanitizeIdentityCheck(d.binding) : null, at: Date.now() };
}
function newRequestId(){ const bytes=crypto.getRandomValues(new Uint8Array(8));return 'connect-'+Array.from(bytes,n=>n.toString(16).padStart(2,'0')).join(''); }
function newSid() { const bytes=crypto.getRandomValues(new Uint8Array(24));return 's'+Array.from(bytes,n=>n.toString(16).padStart(2,'0')).join(''); }
function safeCode(value){const known=['AUTHORIZATION_FAILED','BRIDGE_TOKEN_REJECTED','BRIDGE_TOKEN_REQUIRED','PASSWORD_REQUIRED','SESSION_AUTHENTICATION_REQUIRED','SESSION_CONSENT_REQUIRED','BRIDGE_AUTH_REQUIRED'];return typeof value==='string'&&/^[A-Za-z][A-Za-z0-9_]{1,63}$/.test(value)&&!(/^[a-f0-9]{24,64}$/i.test(value)||value.length>=24&&/\d/.test(value)&&!/_/.test(value))&&(known.includes(value)||!/(PASSWORD|TOKEN|SECRET|AUTHORIZATION|CREDENTIAL)/i.test(value))?value:null;}
function publicDiagnostics(value){return value&&typeof value==='object'&&!Array.isArray(value)?redact(value,[diagnosticToken,diagnosticPassword],{omitSecrets:true}):null;}
function publicDiagnosticFrame(value){
  if(!value||typeof value!=='object'||Array.isArray(value))return value;
  const out={type:value.type==='diagnostics'?'diagnostics':null};
  if(typeof value.id==='string'&&/^[A-Za-z0-9_.:-]{1,80}$/.test(value.id)&&!/(password|token|secret|authorization|cookie|credential)/i.test(value.id))out.id=value.id;
  else if(Number.isInteger(value.id)&&value.id>=0&&value.id<1000000)out.id=value.id;
  if(value.diagnostics&&typeof value.diagnostics==='object'&&!Array.isArray(value.diagnostics))out.diagnostics=publicDiagnostics(value.diagnostics);
  if(value.diagnostic&&typeof value.diagnostic==='object'&&!Array.isArray(value.diagnostic))out.diagnostic=sanitizeDiagnostic(value.diagnostic,value.diagnostic_code||value.code||'UNKNOWN_BRIDGE_ERROR','mt5-bridge',[diagnosticToken,diagnosticPassword]);
  const ref=typeof value.diagnostic_id==='string'?value.diagnostic_id:null;
  if(ref&&/^diag-(?:[a-f0-9]{24}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/.test(ref))out.diagnostic_id=ref;
  if(typeof value.diagnostic_code==='string'&&(value.diagnostic_code==='UNKNOWN_BRIDGE_ERROR'||canonicalCode(value.diagnostic_code)!=='UNKNOWN_BRIDGE_ERROR'))out.diagnostic_code=canonicalCode(value.diagnostic_code);
  return out;
}
function publicAccount(value){const clean=publicDiagnostics(value);if(clean&&value?.session&&typeof value.session==='object'){const s=value.session;const ref=typeof s.ref==='string'&&(/^[a-f0-9]{24}$/.test(s.ref)||/^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)+$/.test(s.ref)&&! /^(?:sk|pat|pplx|cfat|gh[pousr]|xox)[_-]/i.test(s.ref))&&![diagnosticToken,diagnosticPassword].some(v=>v&&s.ref.includes(v))?s.ref:null;clean.session={contract:s.contract,consent:s.consent,ref,environment:s.environment,currency:s.currency,started_at:s.started_at,verified_at:s.verified_at,expires_at:s.expires_at,persistent:s.persistent,ends_on:typeof s.ends_on==='string'?safeText(s.ends_on):null};}return clean;}
function responseError(m) {
  const raw=m&&typeof m==='object'?m:{};
  const error = new Error(safeText(raw.message||'bridge error',[diagnosticToken,diagnosticPassword]));
  error.bridgeResponse = true;
  const legacy=safeCode(raw.legacy_code), code=safeCode(raw.code);
  error.code=legacy||code||null;
  if(legacy)error.legacy_code=legacy;
  error.diagnostics=publicDiagnostics(raw.diagnostics);
  error.step=typeof raw.step==='string'?safeText(raw.step).slice(0,64):null;
  const suppliedRef=typeof raw.diagnostic_id==='string'?raw.diagnostic_id:null;
  error.diagnostic=raw.diagnostic?sanitizeDiagnostic({...raw.diagnostic,diagnostic_id:raw.diagnostic.diagnostic_id||suppliedRef},code||legacy||'UNKNOWN_BRIDGE_ERROR','mt5-bridge',[diagnosticToken,diagnosticPassword]):diagnostic(raw.diagnostic_code||code||legacy||'UNKNOWN_BRIDGE_ERROR','mt5-bridge',suppliedRef);error.diagnostic_id=error.diagnostic?.diagnostic_id;error.diagnostic_code=error.diagnostic?.code;
  if(/^SESSION_|^ACCOUNT_IDENTITY_/.test(error.code||''))disconnectBridge('Session invalid. Authenticate explicitly again.');
  return error;
}
const MT5_AUTH_RESPONSE_MS = 20000;
/* Mutating automation commands can legitimately take longer than a status read (bridge journal
   lock, MT5 account re-checks). They get the same 30 s budget as sniper_ frames on both the WS
   and HTTP transports; the desk waits 35 s, then refreshes the bridge snapshot rather than guessing. */
const MUTATING_AUTOTRADE_TYPES = new Set(['autotrade_enable', 'autotrade_disable', 'autotrade_settings']);
export function bridgeFrameTimeoutMs(type) {
  if (type === 'login') return MT5_AUTH_RESPONSE_MS;
  if (typeof type === 'string' && (type.startsWith('sniper_') || MUTATING_AUTOTRADE_TYPES.has(type))) return 30000;
  return 8000;
}
function httpFrame(msg) {
  const id = 'r' + reqSeq++;
  return (async () => {
    const ctl = (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) ? { signal: AbortSignal.timeout(bridgeFrameTimeoutMs(msg.type)) } : {};
    const r = await fetch(httpBase + '/bridge', Object.assign({
      method: 'POST', cache: 'no-store', redirect: 'error',
      headers: { 'content-type': 'application/json', 'x-aurum-session': httpSid },
      body: JSON.stringify(Object.assign({ id, _sid: httpSid, token:httpToken }, msg))
    }, ctl));
    const m = await r.json();
    if (m && m.type === 'error') throw responseError(m);
    return m;
  })();
}
function httpHealthProbe(url) {
  return (async () => {
    try {
      const ctl = (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) ? { signal: AbortSignal.timeout(4000) } : {};
      const r = await fetch(httpUrlFrom(url) + '/bridge', Object.assign({
        method: 'POST', cache: 'no-store', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: 'hp', _sid: 'probe', type: 'ping' })
      }, ctl));
      const m = await r.json();
      return !!(m && m.type === 'pong');
    } catch (e) { return false; }
  })();
}
/** Owner-authorized local manual frames (UX gate; the bridge re-checks everything). */
function localManualFrameAllowed(msg) {
  if (msg.net_target_usd != null || msg.direct === true || msg.demo_daily_loss_override === true) return false;
  if (Object.hasOwn(LOCAL_MANUAL_BRIDGE_COMMANDS, msg.type)) return localManualAvailable(LOCAL_MANUAL_BRIDGE_COMMANDS[msg.type], msg.environment);
  if (msg.type === 'management_preview' || msg.type === 'management_submit') {
    const action = Object.hasOwn(LOCAL_MANUAL_MANAGEMENT_ACTIONS, msg.action) ? LOCAL_MANUAL_MANAGEMENT_ACTIONS[msg.action] : null;
    return !!action && localManualAvailable(action, msg.environment);
  }
  return false;
}
function frame(msg) {
  return new Promise((resolve, reject) => {
    // Release gate first: mutating commands are refused by policy before any session or transport check.
    if (MUTATING_BRIDGE_COMMANDS.has(msg.type) && !localManualFrameAllowed(msg)) assertExecutionAvailable();
    if (msg.type==='sniper_auto_arm'||msg.type==='sniper_auto_cycle') {reject(Object.assign(new Error('Financial transactions are DISABLED.'),{code:'FINANCIAL_TRANSACTIONS_DISABLED'}));return;}
    if(!['login','auth','ping','diagnostics','emergency_stop','autotrade_disable','sniper_auto_disarm','sniper_disarm','sniper_target_clear','manual_revoke'].includes(msg.type)&&!bridgeStatus().account){reject(Object.assign(new Error('Fresh Exness authentication and consent required.'),{code:'SESSION_AUTHENTICATION_REQUIRED'}));return;}
    if (!sock || sock.readyState !== 1) { if (httpBase) { httpFrame(msg).then(resolve, reject); return; } reject(Object.assign(new Error('bridge not connected'),{code:'BRIDGE_TRANSPORT_UNAVAILABLE'})); return; }
    const id = 'r' + reqSeq++;
    pending.set(id, { resolve, reject, timer: setTimeout(() => { pending.delete(id); reject(Object.assign(new Error(msg.type==='login'?'MT5 authentication time-out; outcome unverified. Check the terminal before retrying.':'Bridge response timed out; outcome unverified.'),{code:msg.type==='login'?'AUTH_TIMEOUT':'BRIDGE_RESPONSE_TIMEOUT',step:msg.type==='login'?'login':'response'})); }, bridgeFrameTimeoutMs(msg.type)) });
    sock.send(JSON.stringify(Object.assign({ id }, msg)));
  });
}

/**
 * Connect + log in to the bridge.
 * @param {string} url e.g. ws://127.0.0.1:8787
 * @param {{login:string,password:string,server:string}} creds
 */
let connectGeneration = 0;
export function connectBridge(url, input) {
  url = normalizeBridgeUrl(url);
  disconnectBridge('switching');
  const generation = connectGeneration;
  let creds = { ...input };
  return new Promise((resolve, reject) => {
    try {
      if(creds.sessionConsent!==BROKER_SCOPE.sessionConsent||!['real','demo'].includes(creds.environment))throw Object.assign(new Error('Select REAL or DEMO and explicitly consent to this read-only session.'),{code:'SESSION_CONSENT_REQUIRED'});
      assertBridgeSafety(url, creds.token);
      if ((typeof creds.login === 'number' && !Number.isSafeInteger(creds.login)) || !/^[0-9]{1,20}$/.test(String(creds.login || '')) || BigInt(creds.login) <= 0n || BigInt(creds.login) > 9223372036854775807n)
        throw new Error('Verify the MT5 account number: digits only, no formatting.');
      if (typeof creds.password !== 'string' || !creds.password || !String(creds.server || '').trim())
        throw new Error('MT5 password and exact broker server are required.');
    } catch (e) { creds = null; setStatus('error', e.message); reject(e); return; }
    diagnosticToken = creds.token || '';
    diagnosticPassword = creds.password;
    setStatus('connecting');
    let usedHttp = false, loginSent = false, settled = false, t = null;
    const finishError = (error) => {
      if (settled) return;
      if(!error.diagnostic){error.diagnostic=diagnostic(error.code||'UNKNOWN_BRIDGE_ERROR','browser');error.diagnostic_id=error.diagnostic.diagnostic_id;error.diagnostic_code=error.diagnostic.code;}
      if (generation !== connectGeneration) {settled=true;clearTimeout(t);creds=null;diagnosticPassword='';reject(error);return;}
      settled = true;
      diagnosticPassword='';
      clearTimeout(t);
      creds = null;
      httpBase = null; httpSid = null;httpToken='';diagnosticToken='';
      const ws = sock; sock = null; account = null; setLocalManualCapability(null);
      if (ws) { ws.onclose = null; try { ws.close(); } catch (_) {} }
      setStatus('error', error.message);
      reject(error);
    };
    const fail = (error) => {
      if (settled) return;
      if (generation !== connectGeneration) { finishError(new Error('Connection attempt cancelled.')); return; }
      // Only transport setup can fall back. Never replay a credential submission,
      // broker rejection or uncertain login outcome over another transport.
      if (!usedHttp && !loginSent && !error.bridgeResponse) {
        const ws = sock; sock = null;
        if (ws) { ws.onclose = null; try { ws.close(); } catch (_) {} }
        usedHttp = true; httpBase = httpUrlFrom(url); httpSid = newSid();httpToken=creds.token || '';
        loginSeq(); return;
      }
      if(!error.code&&!error.bridgeResponse){error.code=loginSent?'LOGIN_OUTCOME_UNVERIFIED':'BRIDGE_TRANSPORT_UNAVAILABLE';error.step=loginSent?'login':'transport';}
      finishError(error);
    };
    const loginSeq = async () => {
      try {
        if (creds.token) await frame({type:'auth', token:creds.token}).catch(error=>{if(error.bridgeResponse&&!error.code)error.code='BRIDGE_TOKEN_REJECTED';throw error;});
        if (generation !== connectGeneration || settled) throw new Error('Connection attempt cancelled.');
        loginSent = true;
        const requestId = newRequestId();
        const res = await frame({type:'login', login:String(creds.login), password:creds.password,
          server:creds.server, environment:creds.environment, session_consent:creds.sessionConsent, token:creds.token || '', request_id:requestId})
          .catch(error=>{error.requestId=requestId;recordConnect(requestId,{code:error.code,diagnostics:error.diagnostics},error.code==='IDENTITY_BOUND'?'IDENTITY_BOUND':'ERROR');throw error;});
        recordConnect(requestId,res,res?.type==='logged'?'LOGGED':'ERROR');
        if (generation !== connectGeneration || settled) throw new Error('Connection attempt cancelled.');
        if (!res || res.type !== 'logged') throw responseError(res || {message:'MT5 did not confirm authentication.'});
        if (creds.environment && res.environment !== creds.environment)
          throw responseError({code:'MODE_MISMATCH',step:'verification',message:'Authenticated account mode does not match the selected REAL/DEMO mode.'});
        const verified=verifyExnessSnapshot(res,{expectedMode:creds.environment});
        account={...publicAccount(verified),login:verified.account,equity:res.equity,leverage:res.leverage || null,tradeMode:verified.trade_mode,readOnly:true,diagnostics:publicDiagnostics(res.diagnostics)};
        setLocalManualCapability(res.local_manual_execution);
        settled = true; clearTimeout(t); creds = null; diagnosticPassword='';
        setStatus('connected'); resolve(account);
      } catch (e) { fail(e instanceof Error ? e : new Error('MT5 authentication failed.')); }
    };
    t = setTimeout(() => finishError(Object.assign(new Error(loginSent?'MT5 authentication time-out; outcome unverified. Check the terminal before retrying.':'No verified trading connection was established; no MT5 login was submitted.'),{code:loginSent?'AUTH_TIMEOUT':'BRIDGE_TRANSPORT_UNAVAILABLE',step:loginSent?'login':'transport'})), 25000);
    if (creds.transport === 'http' || typeof WebSocket === 'undefined') {
      usedHttp = true; httpBase = httpUrlFrom(url); httpSid = newSid();httpToken=creds.token || ''; loginSeq(); return;
    }
    try { sock = new WebSocket(url); } catch (e) { fail(e); return; }
    const ws = sock;
    ws.onopen = () => { if (generation === connectGeneration) loginSeq(); };
    ws.onmessage = (ev) => {
      if (generation !== connectGeneration) return;
      let m; try { m = JSON.parse(ev.data); } catch (_) { return; }
      if (m && m.id && pending.has(m.id)) {
        const p = pending.get(m.id); pending.delete(m.id); clearTimeout(p.timer);
        if (m.type === 'error') p.reject(responseError(m)); else p.resolve(m);
      }
    };
    ws.onclose = () => {
      if (generation !== connectGeneration || sock !== ws) return;
      pending.forEach(p => {clearTimeout(p.timer); p.reject(new Error('bridge closed'));}); pending.clear();
      sock = null; account = null; diagnosticToken = ''; setLocalManualCapability(null);
      if (!settled) fail(new Error('Bridge connection closed during authentication.'));
      else setStatus('not_running', 'Connection lost. Trading disarmed; reconnect explicitly.');
    };
    ws.onerror = () => {};
  });
}

export function disconnectBridge(reason) {
  // Best-effort HTTP revocation; never retain/reuse this transport's SID.
  if(httpBase&&httpSid)httpFrame({type:'disconnect',token:httpToken}).catch(()=>{});
  diagnosticToken = ''; diagnosticPassword = '';
  connectGeneration++;
  pending.forEach((p) => { clearTimeout(p.timer); p.reject(new Error(reason || 'disconnected')); });
  pending.clear();
  httpBase = null; httpSid = null;httpToken='';diagnosticToken='';
  if (sock) { try { sock.close(); } catch (e) { /* noop */ } }
  sock = null;
  account = null;
  setLocalManualCapability(null);
  setStatus('not_running');
}

function verifiedOrderEnvironment(environment, action = 'order') {
  return (MT5_MANUAL_ORDER_EXECUTION_ENABLED || localManualAvailable(action, environment))
    && (environment === 'demo' || environment === 'real')
    && account
    && account.environment === environment
    && account.demo === (environment === 'demo');
}
export function previewBridgeOrder(o) {
  if (!verifiedOrderEnvironment(o?.environment)) return Promise.reject(new Error('MT5 account mode does not match the explicitly selected REAL or DEMO preview. Reconnect and verify the account; no order was sent.'));
  const payload = { type: 'preview_order', environment: o.environment, symbol: o.symbol, side: o.side, volume: o.volume, sl: o.sl, tp: o.tp };
  if (Number.isFinite(Number(o.lots)) && Number(o.lots) > 0) payload.lots = Number(o.lots);
  if (o.signalContext) payload.signal_context = o.signalContext;
  if (o.strictMinVolume) payload.strict_min_volume = true;
  if (o.environment === 'demo' && o.demoDailyLossOverride === true) payload.demo_daily_loss_override = true;
  return frame(payload);
}
export function placeBridgeOrder(o) {
  if (!verifiedOrderEnvironment(o?.environment)) return Promise.reject(new Error('MT5 account mode does not match the explicitly selected REAL or DEMO order. Reconnect and verify the account; no order was sent.'));
  const direct = o?.direct === true;
  if (o?.manualConfirmed !== true || !o.intentId || (!direct && !o.previewId)) return Promise.reject(new Error('A fresh mode-matched preview (or 1-click direct intent) and explicit per-order confirmation are required. No order was sent.'));
  const sl = Number.isFinite(Number(o.sl)) && Number(o.sl) > 0 ? Number(o.sl) : 0;
  const tp = Number.isFinite(Number(o.tp)) && Number(o.tp) > 0 ? Number(o.tp) : 0;
  const payload = { type: 'order', environment: o.environment, symbol: o.symbol, side: o.side, volume: o.volume, sl, tp,
    preview_id: o.previewId, direct, intent_id: o.intentId, confirmed: true };
  if (Number.isFinite(Number(o.lots)) && Number(o.lots) > 0) payload.lots = Number(o.lots);
  if (o.signalContext) payload.signal_context = o.signalContext;
  if (o.strictMinVolume) payload.strict_min_volume = true;
  if (Number.isFinite(Number(o.maxSlippagePoints)) && Number(o.maxSlippagePoints) > 0) payload.max_slippage_points = Math.round(Number(o.maxSlippagePoints));
  if (o.environment === 'demo' && o.demoDailyLossOverride === true) payload.demo_daily_loss_override = true;
  return frame(payload);
}
export function closeBridgeOrder(o) {
  const req = (o && typeof o === 'object') ? o : { ticket: o };
  if (!verifiedOrderEnvironment(req?.environment, 'close')) return Promise.reject(new Error('MT5 account mode does not match the explicitly selected REAL or DEMO close. Reconnect and verify the account; no close order was sent.'));
  const ticket = Number(req.ticket);
  if (req?.manualConfirmed !== true || !Number.isInteger(ticket) || ticket <= 0 || !req.intentId) {
    return Promise.reject(new Error('Explicit per-close confirmation, valid MT5 ticket, and unique intent id are required. No close order was sent.'));
  }
  const payload = { type: 'close', ticket, environment: req.environment, intent_id: req.intentId, confirmed: true };
  if (req.netTargetUsd != null) {
    const target = Number(req.netTargetUsd);
    if (!Number.isFinite(target) || target <= 0) return Promise.reject(new Error('Invalid net-profit target; no close order was sent.'));
    payload.net_target_usd = target;
  }
  return frame(payload);
}
export function bridgePositions() { return frame({ type: 'positions' }); }
export function bridgePendingOrders() { return frame({ type: 'pending_orders' }); }
function pendingPayload(o) {
  const sl = Number.isFinite(Number(o.sl)) && Number(o.sl) > 0 ? Number(o.sl) : 0;
  const tp = Number.isFinite(Number(o.tp)) && Number(o.tp) > 0 ? Number(o.tp) : 0;
  const payload = {
    environment: o.environment, symbol: o.symbol,
    order_type: o.orderType, entry_price: Number(o.entryPrice), volume: Number(o.volume || 0), sl, tp
  };
  if (Number.isFinite(Number(o.lots)) && Number(o.lots) > 0) payload.lots = Number(o.lots);
  if (o.signalContext) payload.signal_context = o.signalContext;
  if (o.strictMinVolume) payload.strict_min_volume = true;
  const expiry = Number(o.expiresAt);
  if (Number.isInteger(expiry) && expiry > 0) payload.expires_at = expiry;
  return payload;
}
/** Local manual (v2): 30-second no-send preview of one pending order. */
export function previewBridgePendingOrder(o) {
  if (!verifiedOrderEnvironment(o?.environment, 'pending')) return Promise.reject(new Error('MT5 account mode does not match the explicitly selected REAL or DEMO pending order. Reconnect and verify the account; no order was sent.'));
  return frame({ type: 'preview_pending', ...pendingPayload(o) });
}
export function placeBridgePendingOrder(o) {
  if (!verifiedOrderEnvironment(o?.environment, 'pending')) return Promise.reject(new Error('MT5 account mode does not match the explicitly selected REAL or DEMO pending order.'));
  if (o?.manualConfirmed !== true || !o.intentId) return Promise.reject(new Error('Explicit confirmation and unique intentId are required for pending orders.'));
  const payload = { type: 'place_pending', ...pendingPayload(o), intent_id: o.intentId, confirmed: true };
  if (o.previewId) payload.preview_id = o.previewId;
  return frame(payload);
}
export function cancelBridgePendingOrder(o) {
  if (!verifiedOrderEnvironment(o?.environment)) return Promise.reject(new Error('MT5 account mode does not match the explicitly selected REAL or DEMO pending cancellation.'));
  const ticket = Number(o?.ticket);
  if (o?.manualConfirmed !== true || !Number.isInteger(ticket) || ticket <= 0) return Promise.reject(new Error('Explicit confirmation and valid pending order ticket are required.'));
  return frame({ type: 'cancel_pending', ticket, environment: o.environment, confirmed: true });
}
export function bridgeDealsHistory(days = 30) { return frame({ type: 'deals_history', days }); }
/** Read-only: ended MT5 pending (limit/stop) orders with their broker state (cancelled / expired / rejected / filled / partial). */
export function bridgeOrdersHistory(days = 30) { return frame({ type: 'orders_history', days }); }
export async function bridgeAccount() {
  const previous=bridgeStatus().account;
  if(!previous)throw Object.assign(new Error('Fresh Exness authentication required.'),{code:'SESSION_AUTHENTICATION_REQUIRED'});
  try {
    const snapshot=await frame({type:'account'});
    account=publicAccount(verifyExnessSnapshot(snapshot,{previous,expectedMode:previous.environment}));
    setLocalManualCapability(snapshot.local_manual_execution);
    return account;
  } catch(error) {
    // End the session only when it is proven invalid (bridge refusal or failed verification). A time-out, a
    // dropped request or MT5_TERMINAL_RECONNECTING keeps it: the snapshot is marked failed (no execution
    // authority) and the next read decides.
    if(error?.bridgeResponse?/^SESSION_|^ACCOUNT_IDENTITY_/.test(error.code||''):/^SESSION_/.test(error?.code||''))disconnectBridge('Account/session changed or expired. Authenticate again with fresh consent.');
    throw error;
  }
}
export function bridgeSymbols() { return frame({ type: 'symbols' }); }
export function bridgeHistory(symbol, timeframe, count = 120) { return frame({ type: 'history', symbol, timeframe, count }); }

/* ================================================================
 * 20h — connection doctor: the in-app step-by-step walkthrough.
 * Runs the SAME sequence a human would, one link at a time, and
 * reports which link is broken with its exact fix. No guessing.
 * ================================================================ */
export async function diagnoseBridge(url, token, creds) {
  url = normalizeBridgeUrl(url);
  try { url = sameOriginBridgeWs(location.href) || url; } catch (e) {}
  const steps = [];
  try { assertBridgeSafety(url, token); } catch(e) {return [{name:'Bridge destination safety',ok:false,detail:safeText(e.message,[token,creds?.password])}];}
  const add = (name, ok, detail, diagnosticValue=null) => { const clean=safeText(detail,[token,creds?.password]);steps.push({ name, ok: ok === true ? true : ok === false ? false : null, detail: clean, ...(diagnosticValue?{diagnostic:diagnosticValue}:{} ) }); };
  let pageHttps = false;
  try { pageHttps = location.protocol === 'https:'; } catch (e) {}
  const loopback = isLoopback(url);
  add('Environment', !(pageHttps && loopback),
    pageHttps && loopback
      ? 'This page is HTTPS but the bridge is on this PC — browsers block that combination by design. Fix: run the app from http://127.0.0.1:8788/app (the desktop icon). Nothing else is broken.'
      : 'page ' + (typeof location !== 'undefined' ? publicUrl(location.origin) : '?') + ' \u2192 bridge ' + publicUrl(url));
  const httpBase = url.replace(/^ws/i, 'http').replace(/\/$/, '');
  try {
    const ctl = (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) ? { signal: AbortSignal.timeout(3000) } : {};
    const r = await fetch(httpBase + '/up', Object.assign({ method: 'GET', cache: 'no-store' }, ctl));
    const txt = await r.text();
    add('Bridge HTTP reachable', r.ok, r.ok ? String(txt).split('\n')[0] : 'HTTP ' + r.status);
  } catch (e) {
    add('Bridge HTTP reachable', false, String(e.message || e) + ' \u2014 if this page is HTTPS that is the browser blocking local traffic; if the page is local, the black bridge window is not running.');
  }
  const probe = (msg, waitMs) => new Promise((resolve) => {
    let ws; try { ws = new WebSocket(url); } catch (e) { resolve({ ok: false, message: String(e.message || e) }); return; }
    const t = setTimeout(() => { try { ws.close(); } catch (e) {} resolve({ ok: false, message: 'no answer in 4s' }); }, waitMs);
    ws.onopen = () => { try { ws.send(JSON.stringify(msg)); } catch (e) {} };
    ws.onmessage = (ev) => {
      let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
      if (!m || m.id !== msg.id) return;
      clearTimeout(t); try { ws.close(); } catch (e) {}
      resolve(m.type === 'error' ? { ok: false, message: safeText(m.message||'Bridge rejected the diagnostic.',[token,creds?.password]), diagnostic: sanitizeDiagnostic(m.diagnostic||{code:m.diagnostic_code||m.code,diagnostic_id:m.diagnostic_id},m.code,'mt5-bridge',[token,creds?.password]) } : { ok: true, message: m.type, m });
    };
    ws.onclose = () => { clearTimeout(t); resolve({ ok: false, message: 'connection closed before a reply \u2014 the bridge window log says why (incoming ws upgrade / rejecting origin)' }); };
    ws.onerror = () => {};
  });
  const r3 = await probe({ id: 'd3', type: 'ping' }, 4000);
  add('Trading socket', r3.ok, r3.ok
    ? 'socket answered \u00b7 bridge ' + (r3.m && typeof r3.m.bridge==='string'&&/^[A-Za-z0-9_.-]{1,64}$/.test(r3.m.bridge)&&!/(token|secret|password)/i.test(r3.m.bridge) ? r3.m.bridge : 'version unknown \u2014 re-extract the latest FREDRICK_EXNESS_BRIDGE.zip')
    : r3.message);
  let httpOk = false;
  try {
    const ctl2 = (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) ? { signal: AbortSignal.timeout(4000) } : {};
    const r = await fetch(httpUrlFrom(url) + '/bridge', Object.assign({
      method: 'POST', cache: 'no-store', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: 'd3b', _sid: 'probe', type: 'ping' })
    }, ctl2));
    const m = await r.json();
    httpOk = !!(m && m.type === 'pong');
    add('Bridge commands over HTTP', httpOk, httpOk
      ? 'HTTP transport works \u2014 if the socket step failed, a VPN/proxy/antivirus is intercepting websockets; commands ride HTTP automatically'
      : 'unexpected reply; no bridge health pong was returned.');
  } catch (e) {
    add('Bridge commands over HTTP', false, String(e.message || e) + ' \u2014 nothing answered on the bridge port; the black window must be running');
  }
  if (r3.ok || httpOk) {
    if (token) {
      const r4 = await probe({ id: 'd4', type: 'auth', token }, 6000);
      add('Bridge token', r4.ok, r4.ok ? 'token accepted' : (r4.message || 'rejected') + ' \u2014 copy the local secret from bridge_token.txt',r4.diagnostic);
      if (!r4.ok) { add('MT5 login', null, 'blocked until the token is accepted'); return steps; }
    } else {
      add('Bridge token', null, 'not filled \u2014 read it from the local bridge_token.txt file');
    }
    if (creds && creds.login && creds.password && creds.sessionConsent===BROKER_SCOPE.sessionConsent && ['real','demo'].includes(creds.environment)) {
      const r5 = await probe({ id: 'd5', type: 'login', login: creds.login, password: creds.password, server: creds.server || '', environment: creds.environment, session_consent:creds.sessionConsent, token: token || '' }, MT5_AUTH_RESPONSE_MS);
      add('MT5 login', r5.ok, r5.ok
        ? ('logged in \u00b7 ' + (r5.m && r5.m.balance != null ? ('balance ' + r5.m.balance + ' ' + (r5.m.currency || '')) : 'account ready'))
        : ((r5.message || 'rejected') + ' \u2014 enter the exact Exness server from the Personal Area; use the trading password for manual REAL/DEMO orders (investor/read-only is view-only)'),r5.diagnostic);
    } else {
      add('MT5 login', null, 'Select REAL/DEMO and explicitly consent before testing login; account, MT5 password and exact server are required. No credentials were sent.');
    }
  } else {
    add('Bridge token', null, 'blocked until the trading socket answers');
    add('MT5 login', null, 'blocked until the trading socket answers');
  }
  return steps;
}

/** Read-only: uses the existing authenticated transport; no login or order retry. */
export function bridgeDiagnostics() { return frame({ type: 'diagnostics', token: diagnosticToken }).then(publicDiagnosticFrame); }

/** Authenticated local DEMO coordinator. Never retries, heals auth or falls back after submission. */
export async function sniperCommand(stage, payload={}) {
  if(!['arm','disarm','scan','preview','execute','monitor','target','target_clear','history','analysis'].includes(stage))throw new Error('Unsupported Sniper stage.');
  const reply=await frame({...payload,type:'sniper_'+stage});
  if(reply?.type!=='sniper_result'||!reply.request_id)throw new Error('Uncorrelated Sniper backend response; outcome unverified. Inspect history, do not retry.');
  if(reply.ok!==true){const e=new Error((reply.code||'SNIPER_REJECTED')+': '+(reply.detail||reply.status)+' · request '+reply.request_id);e.code=reply.code;e.result=reply;throw e;}
  return reply;
}

export async function supervisorCommand(stage, payload = {}) {
  if (!['status','review','signoff','stop_review','stop_release'].includes(stage)) throw new Error('Unsupported supervisor stage.');
  const reply = await frame({ ...payload, type: 'supervisor_' + stage });
  if (reply?.type !== 'supervisor_result' || reply.ok !== true) {
    const error = new Error(reply?.code || 'SUPERVISOR_BACKEND_UNVERIFIED'); error.code = reply?.code; throw error;
  }
  return reply.data;
}
export function emergencyStopBridge(){return frame({type:'emergency_stop'});}

/** Exness MT5 automatic trading (bridge/autotrader.py, owner-authorised): status, journal,
 * switch ON (PC-local app only, typed confirmation; the bridge re-checks everything) and OFF.
 * Never retried: an unanswered request is reported as unverified. */
export async function autotradeCommand(stage, payload = {}) {
  if (!['status', 'log', 'enable', 'disable', 'settings'].includes(stage)) throw new Error('Unsupported automation stage.');
  const reply = await frame({ ...payload, type: 'autotrade_' + stage });
  if (!reply || !['autotrade', 'autotrade_log', 'autotrade_settings', 'error'].includes(reply.type)) {
    throw Object.assign(new Error('Uncorrelated automation reply; state unverified. Refresh the status.'), { code: 'AUTOTRADE_REPLY_UNVERIFIED' });
  }
  return reply;
}

/** Owner-set risk per trade (0.1-5%) and daily loss stop (1-80%), bridge/ownerlimits.py (owner decision
 * 18 Dec 2026). Read with no payload; change with {set:{field,value,confirm_phrase}}. Changes are accepted
 * only from the PC-local app; raising needs the exact typed phrase. Never retried. */
export async function riskLimitsCommand(payload = {}) {
  const reply = await frame({ ...payload, type: 'risk_limits' });
  if (!reply || !['risk_limits', 'error'].includes(reply.type)) {
    throw Object.assign(new Error('Uncorrelated risk-limit reply; state unverified. Refresh.'), { code: 'RISK_LIMITS_REPLY_UNVERIFIED' });
  }
  // The manual ticket's caps follow the limits now in force (the bridge re-checks every order anyway).
  if (reply.type === 'risk_limits' && reply.local_manual_execution) setLocalManualCapability(reply.local_manual_execution);
  return reply;
}

/** Round-trip trading cost per lot for the bound account, bridge/ownerfees.py (owner request 20 Dec 2026).
 * Read with no payload; save with {set:{value,confirm_phrase:'SET FEE <value>'}} from the PC-local app only.
 * Unknown stays unknown: the bridge never assumes zero. Never retried. */
export async function feeConfigCommand(payload = {}) {
  const reply = await frame({ ...payload, type: 'fee_config' });
  if (!reply || !['fee_config', 'error'].includes(reply.type)) {
    throw Object.assign(new Error('Uncorrelated trading-cost reply; state unverified. Refresh.'), { code: 'FEE_CONFIG_REPLY_UNVERIFIED' });
  }
  return reply;
}

/** Local manual (v2) SL/TP changes, partial closes and pending cancellations via the guarded
 * management preview/submit. The account must be verified in the explicitly selected mode. */
export async function localManagementCommand(stage, payload = {}) {
  if (stage !== 'preview' && stage !== 'submit') throw new Error('Unsupported management stage.');
  const action = Object.hasOwn(LOCAL_MANUAL_MANAGEMENT_ACTIONS, payload.action) ? LOCAL_MANUAL_MANAGEMENT_ACTIONS[payload.action] : null;
  if (!action || !verifiedOrderEnvironment(payload.environment, action)) {
    throw Object.assign(new Error('This change is available only in the PC-local app with a verified Exness account in the selected mode. Nothing was sent.'), { code: 'LOCAL_MANUAL_UNAVAILABLE' });
  }
  if (stage === 'submit' && (payload.confirmed !== true || typeof payload.intent_id !== 'string')) {
    throw Object.assign(new Error('A fresh preview and explicit confirmation are required. Nothing was sent.'), { code: 'MANUAL_CONFIRMATION_REQUIRED' });
  }
  return managementCommand(stage, payload);
}

/** Guarded DEMO amendments/exits. Preview is non-filling; submit is never retried. */
export async function managementCommand(stage, payload = {}) {
  if (!['preview', 'submit', 'history'].includes(stage)) throw new Error('Unsupported management stage.');
  const reply = await frame({ ...payload, type: 'management_' + stage });
  if (reply?.type !== 'management_result' || !reply.request_id || reply.ok !== true) {
    const error = new Error(reply?.code || 'MANAGEMENT_OUTCOME_UNVERIFIED_NO_RETRY');
    error.code = reply?.code; error.result = reply; throw error;
  }
  return reply;
}

/** Token-authenticated identity/permission inspection BEFORE broker login.
 * Isolated socket: never touches the account connection, sends credentials to MT5,
 * retries, falls back to HTTP, initializes a terminal, or changes a binding/STOP.
 */
export function inspectBridgeIdentity(url, token, { timeoutMs = 5000 } = {}) {
  const failure = code => Object.assign(new Error(code), { code });
  try {
    url = normalizeBridgeUrl(url);
    assertBridgeSafety(url, token);
    if (typeof location !== 'undefined' && !isLocalHost(location.origin)) throw failure('BRIDGE_DESTINATION_REJECTED');
    if (typeof token !== 'string' || !token.trim()) throw failure('BRIDGE_TOKEN_REQUIRED');
    token = token.trim();
    try { url = sameOriginBridgeWs(location.href) || url; } catch (_) {}
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > 5000) throw failure('BRIDGE_PROTOCOL_ERROR');
  } catch (error) {
    return Promise.reject(failure(['BRIDGE_TOKEN_REQUIRED','BRIDGE_PROTOCOL_ERROR'].includes(error.code) ? error.code : 'BRIDGE_DESTINATION_REJECTED'));
  }
  return new Promise((resolve, reject) => {
    let ws, done = false, stage = 'auth';
    const finish = (error, result) => {
      if (done) return; done = true; clearTimeout(timer); token = '';
      if (ws) { ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null; try { ws.close(); } catch (_) {} }
      error ? reject(failure(error)) : resolve(result);
    };
    const timer = setTimeout(() => finish('BRIDGE_DIAGNOSTIC_TIMEOUT'), timeoutMs);
    const send = () => {
      try { ws.send(JSON.stringify({ id: stage === 'auth' ? 'identity-auth' : 'identity-read', type: stage, token })); }
      catch (_) { finish('BRIDGE_TRANSPORT_UNAVAILABLE'); }
    };
    try { ws = new WebSocket(url); } catch (_) { finish('BRIDGE_TRANSPORT_UNAVAILABLE'); return; }
    ws.onopen = send;
    ws.onerror = () => finish('BRIDGE_TRANSPORT_UNAVAILABLE');
    ws.onclose = () => finish('BRIDGE_TRANSPORT_UNAVAILABLE');
    ws.onmessage = event => {
      let reply;
      try { reply = JSON.parse(event.data); } catch (_) { finish('BRIDGE_PROTOCOL_ERROR'); return; }
      if (!reply || reply.id !== (stage === 'auth' ? 'identity-auth' : 'identity-read')) return;
      if (reply.type === 'error') { finish(stage === 'auth' ? 'BRIDGE_TOKEN_REJECTED' : 'BRIDGE_DIAGNOSTICS_REJECTED'); return; }
      if (stage === 'auth' && reply.type === 'auth_ok') { stage = 'diagnostics'; send(); return; }
      if (stage === 'diagnostics' && reply.type === 'diagnostics' && reply.diagnostics && typeof reply.diagnostics === 'object' && !Array.isArray(reply.diagnostics)) {
        const b = reply.diagnostics.binding;
        const binding = b && typeof b === 'object' && !Array.isArray(b) ? {
          bound: typeof b.bound === 'boolean' ? b.bound : null,
          busy: b.busy === true,
          account_masked: typeof b.account_masked === 'string' && /^[•*x]{3,}\d{0,4}$/.test(b.account_masked) ? b.account_masked : null,
          server: safeServer(b.server),
        } : null;
        const d = reply.diagnostics;
        finish(null, { type: 'diagnostics', diagnostics: { binding, process: sanitizeProcessIdentity(d.process),
          last_identity_rejection: sanitizeIdentityCheck(d.last_identity_rejection) } }); return;
      }
      finish('BRIDGE_PROTOCOL_ERROR');
    };
  });
}

/** New local manual protocol, still disabled by immutable release scope.
 * No UI toggle, implicit grant, factor fallback, auto-confirmation or retries.
 */
export function manualExecutionStatus(){return frame({type:'manual_status'});}
export function manualExecutionCommand(stage,payload={}){
  const fields={grant:['consent','proof'],preview:['grant','request'],submit:['grant','preview_id','confirmed'],revoke:[]};
  if(!Object.hasOwn(fields,stage)||!payload||typeof payload!=='object'||Array.isArray(payload)
      ||Object.keys(payload).some(key=>!fields[stage].includes(key)))
    return Promise.reject(Object.assign(new Error('Unsupported manual action or payload.'),{code:'MANUAL_REQUEST_INVALID'}));
  if(stage!=='revoke'&&!BROKER_SCOPE.financialTransactions)
    return Promise.reject(Object.assign(new Error('Manual execution remains disabled; activation prerequisites are unverified.'),{code:'FINANCIAL_TRANSACTIONS_DISABLED'}));
  return frame({...payload,type:'manual_'+stage});
}
