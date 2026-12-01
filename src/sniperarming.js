/* Session authorization only. No broker calls, order submission or news fabrication. */
export function checkSniperArming({local=false,identity={},account={},permissions=null,snapshot={},now=Date.now()}={}) {
  const fail=reason=>({ok:false,reason});
  const fresh=t=>typeof t==='number'&&Number.isFinite(t)&&t>0&&now-(t>1e12?t:t*1000)>=0&&now-(t>1e12?t:t*1000)<=45000;
  if(!local)return fail('Use the local trading app; hosted mode cannot arm Sniper.');
  if(identity.connected!==true||!identity.authKey||!['demo','real'].includes(identity.environment))return fail('Authenticate and verify the selected DEMO or REAL account first.');
  if(identity.environment!=='demo')return fail('REAL automation is disabled. Review each REAL setup manually; session arming is DEMO-only.');
  if(identity.broker!=='mt5')return fail('Deriv automated-entry permission evidence is not implemented; monitoring remains available.');
  if(account.sniper_arming_supported!==true||account.sniper_entry_contract!=='guarded-sniper-v1')return fail('Updated normal bridge required. Auth-test mode intentionally cannot arm; do not enable trading just to fix connectivity.');
  if(typeof account.journal_account_key!=='string'||!account.journal_account_key)return fail('Missing verified broker account binding.');
  if(snapshot.failed!==false||!Array.isArray(snapshot.positions)||!fresh(snapshot.at)||!fresh(identity.syncTsSec)||!Number.isInteger(account.pending_orders_count)||account.pending_orders_count<0)return fail('Refresh a complete account-wide snapshot; failed, stale or unknown exposure cannot arm.');
  const flags={terminal_connected:true,identity_verified:true,terminal_trade_allowed:true,terminal_tradeapi_disabled:false,account_trade_allowed:true,account_trade_expert:true};
  if(permissions?.schema!=='mt5-permissions-v1'||permissions.freshness!=='CURRENT'||!fresh(permissions.observed_at)||!Object.entries(flags).every(([k,v])=>permissions[k]===v))return fail('Refresh MT5 permission diagnostics; terminal, API, identity and account permissions must all pass.');
  if(account.entry_quality_policy!=='protected-entry-v1'||account.entry_fee_configured!==true)return fail('Protected entry policy and verified round-trip fee configuration are required.');
  if(![account.equity,account.margin_free,account.daily_realized_pl].every(v=>typeof v==='number'&&Number.isFinite(v))||account.equity<=0||account.margin_free<=0)return fail('Fresh broker equity, free margin and daily realized P/L are required.');
  if(account.daily_realized_pl<=-account.equity*0.01)return fail('Protected 1% daily-loss cap reached; no arming.');
  return {ok:true,scope:identity.authKey+'|'+account.journal_account_key,reason:'Verified DEMO account may be armed for this tab only. Every entry still needs fresh broker signal, trusted news and protected risk approval. Updated backend contract required to execute; provider evidence is verified per intent and cannot be cleared by browser flags.'};
}

/* Async confirmation is invalidated by disarm/STOP, account changes or a newer request. */
export function createSniperArmSession(){
  let generation=0,scope=null;
  return {
    disarm(){generation++;scope=null;},
    matches(check){return check.ok===true&&scope!==null&&scope===check.scope;},
    async request(checkNow,confirm){
      const version=++generation;
      scope=null;
      const before=checkNow();
      if(!before.ok)return before;
      if(!await confirm())return {ok:false,reason:'Arming cancelled.'};
      const after=checkNow();
      if(version!==generation||!after.ok||before.scope!==after.scope)return {ok:false,reason:'Account, permissions or session changed during confirmation. Sniper remains OFF.'};
      scope=after.scope;
      return after;
    }
  };
}
