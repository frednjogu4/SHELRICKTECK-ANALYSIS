import {RELEASE_POLICY} from './releasepolicy.js';

const ACTIONS = new Set(['MANUAL_PREVIEW','MANUAL_ENTRY','SNIPER_AUTHORIZE','SNIPER_ENTRY','TARGET_CLOSE']);
const BROKERS = new Set(['EXNESS_MT5','DERIV']);
const positiveTime = n => Number.isSafeInteger(n) && n > 0;
const identityKeys = ['broker','accountId','server','mode'];
const binding = value => value && !Array.isArray(value) && identityKeys.every(k =>
  typeof value[k] === 'string' && value[k].trim() === value[k] && value[k].length > 0 && value[k].length <= 128);

/** Backend-only mode prerequisite, NOT order/risk/close authorization.
 * Factories supply runtime, release and the authenticated broker adapter.
 * Never pass HTTP bodies/headers/storage flags as these dependencies.
 * The production factory currently has NO execution adapter: DEMO stays blocked.
 * A successful mode check still requires the separate quote/risk/idempotency and
 * broker reconciliation pipeline; it must not be interpreted as permission to send.
 */
export function createExecutionModeService({runtime='local', release=RELEASE_POLICY, readAccount=null,
  expectedIdentity=null, clock=Date.now, timeoutMs=2000}={}) {
  if(!['local','cloudflare-readonly','render-readonly','v2-research'].includes(runtime) ||
    !Number.isSafeInteger(timeoutMs) || timeoutMs<1 || timeoutMs>5000) throw Error('INVALID_EXECUTION_MODE_FACTORY');
  const policy=Object.freeze({...release});
  const expected=expectedIdentity ? Object.freeze({...expectedIdentity}) : null;
  function denied(code){return {schema:'demo-execution-mode-v1',modeEligible:false,executionAuthorized:false,
    state:'DEMO_BLOCKED',code,realReadOnly:true,cloudflareReadOnly:true};}
  function prerequisite(action){
    if(runtime!=='local')return denied('RUNTIME_READ_ONLY');
    if(!ACTIONS.has(action))return denied('UNSUPPORTED_DEMO_OPERATION');
    // Generic legacy executionAvailable/realExecution flags cannot open this gate.
    if(policy.mode!=='DEMO_ONLY' || policy.executionAvailable!==true || policy.demoExecution!==true)
      return denied('DEMO_RELEASE_UNVERIFIED');
    if(!binding(expected) || expected.mode!=='DEMO' || !BROKERS.has(expected.broker))return denied('EXACT_DEMO_BINDING_REQUIRED');
    if(typeof readAccount!=='function')return denied('DEMO_ADAPTER_UNAVAILABLE');
    return null;
  }
  return Object.freeze({
    status(){const blocked=prerequisite('MANUAL_PREVIEW');return blocked || denied('PER_REQUEST_BROKER_EVIDENCE_REQUIRED');},
    async verify(action){
      const block=prerequisite(action);if(block)return block;
      let timer,snapshot;
      try{
        snapshot=structuredClone(await Promise.race([
          Promise.resolve().then(()=>readAccount()),
          new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('TIMEOUT')),timeoutMs);})
        ]));
      }catch{return denied('BROKER_ACCOUNT_UNAVAILABLE');}finally{clearTimeout(timer);}
      const now=clock();
      if(!positiveTime(now) || !snapshot || snapshot.authenticated!==true || snapshot.connected!==true ||
        !positiveTime(snapshot.observedAt) || snapshot.observedAt>now || now-snapshot.observedAt>10000)
        return denied('FRESH_AUTHENTICATED_ACCOUNT_REQUIRED');
      if(!binding(snapshot.identity) || snapshot.identity.mode!=='DEMO' ||
        !identityKeys.every(k=>snapshot.identity[k]===expected[k]))return denied('ACCOUNT_IDENTITY_OR_MODE_MISMATCH');
      if(typeof snapshot.sessionId!=='string' || !snapshot.sessionId || snapshot.sessionId.length>256)
        return denied('AUTHENTICATED_SESSION_REQUIRED');
      // Never project the private account ID, server, session or credentials.
      return {schema:'demo-execution-mode-v1',modeEligible:true,executionAuthorized:false,
        state:'DEMO_MODE_VERIFIED',code:'ORDER_PIPELINE_VERIFICATION_STILL_REQUIRED',
        observedAt:snapshot.observedAt,realReadOnly:true,cloudflareReadOnly:true};
    }
  });
}
