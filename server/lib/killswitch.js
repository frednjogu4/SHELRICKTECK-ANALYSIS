/* Durable STOP is independent of release unavailability and connection state.
 * HTTP recovery needs a fresh, same-operator review; the diagnostics key is
 * additionally required when configured. Restarting never clears a saved STOP.
 */
import {readFileSync,writeFileSync,renameSync,mkdirSync} from 'node:fs';
import {dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomBytes} from 'node:crypto';

export function createKillSwitch({ storage = null, mirror = null, env = process.env } = {}) {
  const forced = String(env.AURUM_KILL_SWITCH || '') === '1';
  let enabled = forced;
  const read = path => {
    if (!path) return false;
    try {
      const state=JSON.parse(readFileSync(path,'utf8'));
      if (state?.schema !== 'aurum-stop-v1') return true;
      const values=['enabled','latched'].filter(key => Object.hasOwn(state,key)).map(key => state[key]);
      return !values.length || values.some(value => typeof value !== 'boolean' || value === true);
    } catch (e) { return e?.code !== 'ENOENT'; }
  };
  if (storage) enabled = enabled || read(storage);
  let generation = 0;
  const recoveries = new Map();
  const isTradingKilled=()=>forced || enabled || read(storage) || read(mirror);
  function reviewStopRecovery(operator, now = Date.now()) {
    if (typeof operator !== 'string' || !operator) return {ok:false,code:'OPERATOR_REQUIRED'};
    recoveries.clear();
    const reviewId = randomBytes(32).toString('hex');
    recoveries.set(reviewId, {operator, generation, at:now});
    return {ok:true,reviewId,expiresAt:now+30_000,enabled:isTradingKilled()};
  }
  function releaseStopRecovery({operator,reviewId,confirmed,diagKey,now=Date.now()} = {}) {
    const proof = recoveries.get(reviewId); recoveries.delete(reviewId);
    if (confirmed !== true || !proof || proof.operator !== operator || proof.generation !== generation || now < proof.at || now-proof.at > 30_000)
      return {ok:false,enabled:isTradingKilled(),code:'FRESH_STOP_RELEASE_CONFIRMATION_REQUIRED'};
    return applyTradingKilled(false,diagKey,true);
  }
  function setTradingKilled(on,diagKey) { return applyTradingKilled(on,diagKey,false); }
  function applyTradingKilled(on,diagKey,reviewed) {
    if (!on) {
      if(forced)return {ok:false,enabled:true,code:'ENVIRONMENT_STOP_ACTIVE',detail:'The installation environment has a forced STOP; remove it through the local service configuration.'};
      const need=String(env.AURUM_DIAG_KEY||'');
      if(!need&&isTradingKilled()&&!reviewed)return {ok:false,enabled:isTradingKilled(),code:'FRESH_STOP_RELEASE_CONFIRMATION_REQUIRED'};
      if(need&&String(diagKey||'')!==need)return {ok:false,enabled:isTradingKilled(),detail:'Re-enabling trading requires the diagnostics key (AURUM_DIAG_KEY). Disabling is always allowed.'};
      if(read(mirror))return {ok:false,enabled:true,code:'BRIDGE_STOP_ACTIVE',detail:'The bridge has its own durable STOP; recover it through the bridge supervisor first.'};
    }
    // Latch memory before disk I/O. A failed write can never authorize trading.
    if(on){enabled=true;generation++;recoveries.clear();}
    if(storage){
      try{
        mkdirSync(dirname(storage),{recursive:true});
        writeFileSync(storage+'.tmp',JSON.stringify({schema:'aurum-stop-v1',enabled:!!on}),{mode:0o600});
        renameSync(storage+'.tmp',storage);
      }catch{enabled=true;return {ok:false,enabled:true,detail:'STOP state persistence failed; execution remains halted.'};}
    }
    enabled=!!on;return {ok:true,enabled};
  }
  const requireTrading=(_req,res,next)=>{
    if(isTradingKilled())return res.status(503).json({error:'kill_switch',detail:'Trading is disabled by the emergency stop. Explicit owner recovery is required; restart does not clear it.'});
    next();
  };
  return {isTradingKilled,setTradingKilled,requireTrading,reviewStopRecovery,releaseStopRecovery};
}
const production=createKillSwitch({storage:process.env.AURUM_NODE_STOP_FILE || fileURLToPath(new URL('../data/emergency-stop.json',import.meta.url)),mirror:process.env.AURUM_BRIDGE_STOP_FILE || fileURLToPath(new URL('../../bridge/emergency_stop.json',import.meta.url))});
export const {isTradingKilled,setTradingKilled,requireTrading,reviewStopRecovery,releaseStopRecovery}=production;
