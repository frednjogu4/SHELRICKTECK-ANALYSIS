/* Entry PREPARATION only. Never arms, persists authorization or submits orders. */
const ageMs=(timestamp,now)=>{
  if(typeof timestamp!=='number'||!Number.isFinite(timestamp)||timestamp<=0)return null;
  const age=now-(timestamp>1e12?timestamp:timestamp*1000);
  return age>=0?age:null;
};
export function sniperEntryReadiness({identity={},local=false,repairLocked=true,snapshot={},permissions=null,
  account={},signal=null,calendar=null,now=Date.now()}={}) {
  const checks=[];
  const add=(name,status,reason)=>checks.push({name,status,reason});
  add('Execution release',repairLocked?'BLOCKED':'UNKNOWN',repairLocked
    ?'Automated order release is blocked by missing trusted server-side news verification. Session arming is separate; this check cannot authorize an order.'
    :'Independent broker-side automated-entry release has not been verified.');
  add('Local app',local?'PASS':'BLOCKED',local?'Local app context.':'Hosted mode cannot authorize local automated execution.');
  const connected=identity.connected===true&&!!identity.authKey&&['demo','real'].includes(identity.environment);
  add('Account scope',connected?'PASS':'BLOCKED',connected
    ?String(identity.brokerLabel||identity.broker||'Broker')+' · '+identity.environment.toUpperCase()+' · session-bound; no account switch authorized.'
    :'Explicitly authenticate a broker account and select DEMO or REAL. A sidebar label alone is not verification.');
  const snapAge=ageMs(snapshot.at,now),brokerAge=ageMs(identity.syncTsSec,now);
  const complete=connected&&snapshot.failed===false&&Array.isArray(snapshot.positions)&&snapAge!==null&&snapAge<=45000&&brokerAge!==null&&brokerAge<=45000&&Number.isInteger(account.pending_orders_count)&&account.pending_orders_count>=0;
  add('Account-wide snapshot',complete?'PASS':'UNKNOWN',complete?'Fresh complete snapshot observed.':'Fresh account-wide positions, pending orders and reconciliation must be verified; cached/failed data cannot authorize entries.');
  const permissionAge=ageMs(permissions?.observed_at,now);
  const permissionFields={terminal_connected:true,identity_verified:true,terminal_trade_allowed:true,terminal_tradeapi_disabled:false,account_trade_allowed:true,account_trade_expert:true};
  const permissionsOk=permissions?.schema==='mt5-permissions-v1'&&permissions.freshness==='CURRENT'&&permissionAge!==null&&permissionAge<=45000&&Object.entries(permissionFields).every(([key,value])=>permissions[key]===value);
  add('MT5 permissions',identity.broker!=='mt5'?'UNKNOWN':permissionsOk?'PASS':'BLOCKED',identity.broker!=='mt5'
    ?'MT5 permission evidence does not verify Deriv permissions; broker-specific authorization is still required.'
    :permissionsOk?'Terminal, external Python API and account flags permit; these flags do not arm the app.'
    :'Refresh read-only MT5 diagnostics. Missing, stale, restricted or failed terminal/API/account evidence blocks preparation.');
  add('Protected risk policy',account.entry_quality_policy==='protected-entry-v1'&&account.entry_fee_configured===true?'PASS':'UNKNOWN',
    'Protected-entry-v1 and verified round-trip fees are required; sizing, spread, margin, daily loss and exposure must still pass independently before every order.');
  const signalAge=ageMs(signal?.latest_candle_time,now);
  const expectedSource=identity.broker==='mt5'?'Exness MT5 local candles':identity.broker==='deriv'?'Deriv public candles':null;
  const source=String(signal?.data_source||signal?.source||'');
  const sigOk=expectedSource&&source===expectedSource&&!signal?.fallback&&!signal?.error&&signalAge!==null&&signalAge<=300000&&['BUY','SELL'].includes(signal?.signal)&&signal?.mtf_signal===signal.signal+'_CONFIRMED';
  add('Broker-matched signal',sigOk?'PASS':'UNKNOWN',sigOk?'Recent confirmed broker-source analysis observed; freshness is not an execution authorization.':'Need timestamped confirmed analysis from the connected broker source. TradingView display, MSN and fallback context do not qualify.');
  add('Trusted news validation','UNKNOWN',Array.isArray(calendar)
    ?'Calendar rows alone do not establish trusted, fresh, instrument-matched pre-order news authorization.'
    :'No verified economic-calendar evidence. No data is not proof of no high-impact news.');
  return {status:'BLOCKED',ready:false,entryAuthorized:false,autoCloseAuthorized:false,
    requestedEnvironment:connected?identity.environment:null,checkedAt:now,checks,
    note:'Preparation only. No login, account switch, arming, scan timer, terminal setting change or order was requested. Auto-close remains disabled.'};
}
export function formatSniperEntryReadiness(report){
  if(!report)return 'Per-order readiness: NOT CHECKED. Session arming is separate; auto-close stays OFF. Use Check entry readiness to see blockers; use read-only monitoring for signals without orders.';
  return ['Per-order readiness: '+report.status+' — NOT ARMED BY THIS CHECK',
    'Checked: '+new Date(report.checkedAt).toISOString()+' (snapshot only; not a continuing authorization)',
    ...report.checks.map(c=>c.status+' · '+c.name+': '+c.reason),report.note].join('\n');
}
