/* Durable STOP is independent of release unavailability and connection state.
 * Explicit keyed recovery is retained; restarting never clears a saved STOP.
 */
import {existsSync,readFileSync,writeFileSync,renameSync,mkdirSync} from 'node:fs';
import {dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

export function createKillSwitch({ storage = null, env = process.env } = {}) {
  let enabled = String(env.AURUM_KILL_SWITCH || '') === '1';
  if (storage) {
    try {
      if (existsSync(storage)) {
        const state=JSON.parse(readFileSync(storage,'utf8'));
        enabled = enabled || state?.schema !== 'aurum-stop-v1' || state?.enabled !== false;
      }
    } catch { enabled=true; }
  }
  const isTradingKilled=()=>enabled;
  function setTradingKilled(on,diagKey) {
    if (!on) {
      const need=String(env.AURUM_DIAG_KEY||'');
      if(need&&String(diagKey||'')!==need)return {ok:false,enabled,detail:'Re-enabling trading requires the diagnostics key (AURUM_DIAG_KEY). Disabling is always allowed.'};
    }
    // Latch memory before disk I/O. A failed write can never authorize trading.
    if(on)enabled=true;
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
    if(enabled)return res.status(503).json({error:'kill_switch',detail:'Trading is disabled by the emergency stop. Explicit owner recovery is required; restart does not clear it.'});
    next();
  };
  return {isTradingKilled,setTradingKilled,requireTrading};
}
const production=createKillSwitch({storage:fileURLToPath(new URL('../data/emergency-stop.json',import.meta.url))});
export const {isTradingKilled,setTradingKilled,requireTrading}=production;
