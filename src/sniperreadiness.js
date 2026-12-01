import {inspectMt5Quote,checkMt5OrderSize} from './mt5sizing.js';
import {sniperSignalEvidence} from './moduleevidence.js';
/* Entry PREPARATION only. Never arms, persists authorization or submits orders. */
const ageMs=(timestamp,now)=>{
  if(typeof timestamp!=='number'||!Number.isFinite(timestamp)||timestamp<=0)return null;
  const age=now-(timestamp>1e12?timestamp:timestamp*1000);
  return age>=0?age:null;
};
export function sniperEntryReadiness({identity={},local=false,repairLocked=true,snapshot={},permissions=null,
  account={},signal=null,calendar=null,quoteResult=null,quoteError=null,symbol=null,size={},now=Date.now()}={}) {
  const checks=[];
  const add=(name,status,reason)=>checks.push({name,status,reason});
  add('Execution release',repairLocked?'BLOCKED':'UNKNOWN',repairLocked
    ?'Automatic entries and position management are disabled by application policy. Trusted server-side news verification is also missing. This check cannot arm or authorize an order.'
    :'Independent broker-side automated-entry release has not been verified.');
  add('Local app',local?'PASS':'BLOCKED',local?'Local app context.':'Hosted mode cannot authorize local automated execution.');
  const connected=identity.connected===true&&!!identity.authKey&&['demo','real'].includes(identity.environment);
  add('Account scope',connected?'PASS':'BLOCKED',connected
    ?String(identity.brokerLabel||identity.broker||'Broker')+' · '+identity.environment.toUpperCase()+' · session-bound; no account switch authorized.'
    :'Explicitly authenticate a broker account and select DEMO or REAL. A sidebar label alone is not verification.');
  const snapAge=ageMs(snapshot.at,now),brokerAge=ageMs(identity.syncTsSec,now);
  const complete=connected&&snapshot.failed===false&&Array.isArray(snapshot.positions)&&snapAge!==null&&snapAge<=45000&&brokerAge!==null&&brokerAge<=45000&&Number.isInteger(account.pending_orders_count)&&account.pending_orders_count>=0&&Array.isArray(snapshot.pendingOrders)&&snapshot.pendingOrders.length===account.pending_orders_count;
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
  for(const [field,expected] of Object.entries(permissionFields)){
    const current=permissionAge!==null&&permissionAge<=45000&&permissions?.freshness==='CURRENT';
    add('Permission: '+field,!current||typeof permissions?.[field]!=='boolean'?'UNKNOWN':permissions[field]===expected?'PASS':'BLOCKED',
      !current?'Missing, future, stale or failed permission snapshot.':typeof permissions?.[field]!=='boolean'?'Flag unavailable.':permissions[field]===expected?'Observed flag permits; not order authorization.':'Observed restriction; no setting was changed.');
  }
  const validated=sniperSignalEvidence(signal,{now});
  const expectedSource=identity.broker==='mt5'?'Exness MT5 local candles':identity.broker==='deriv'?'Deriv public candles':null;
  const source=String(signal?.source||signal?.data_source||'');
  const sigOk=validated.ok&&expectedSource&&(source===expectedSource||source.startsWith(expectedSource+' · '));
  add('Broker-matched signal',sigOk?'PASS':'UNKNOWN',sigOk?validated.reason:validated.ok?'Source does not match the connected broker.':validated.reason);
  add('Broker binding',connected&&permissionsOk&&!!account.journal_account_key?'PASS':'UNKNOWN','Requires authenticated mode, independent verified identity and current opaque account binding.');
  const quote=inspectMt5Quote(quoteResult,{symbol,nowMs:now});
  const q=quote.ok?quote.quote:null;
  add('Quote freshness',quote.ok?'PASS':'UNKNOWN',quote.ok?'Verified broker tick within protected 60s limit.':quoteError||quote.reason);
  const spec=q&&[q.contract_size,q.volume_min,q.volume_step,q.volume_max,q.point].every(v=>typeof v==='number'&&Number.isFinite(v)&&v>0)&&q.volume_min<=q.volume_max;
  add('Symbol specifications',spec?'PASS':'UNKNOWN','Need current broker contract size, min/max lots, step and point; display quotes are insufficient.');
  const stop=sigOk&&q?Math.abs(Number(signal.entry)-Number(signal.stop_loss)):0;
  const spread=stop>0?(q.ask-q.bid)/stop:null;
  add('Spread / stop distance',spread===null?'UNKNOWN':spread<=0.20?'PASS':'BLOCKED',spread===null?'Fresh matched quote and validated stop required.':'Spread/stop ratio '+spread.toFixed(4)+'; protected maximum 0.20.');
  const sizing=spec&&sigOk?checkMt5OrderSize({quote:q,side:signal.signal,...size}):null;
  add('Broker volume sizing',sizing?.ok?'PASS':'UNKNOWN',sizing?.reason||(!sizing?'Verified signal, quote, specs and explicit size required.':'Broker volume minimum/maximum/step pass; no order requested.'));
  const numeric=typeof account.equity==='number'&&account.equity>0&&typeof account.margin_free==='number'&&Number.isFinite(account.margin_free)&&account.margin_free>0;
  add('Account equity / free margin',complete&&numeric?'PASS':'UNKNOWN','Current finite positive broker equity and free margin required.');
  add('Order-specific margin','UNKNOWN','No broker order_calc_margin result for this exact size. Protected maximum is 80% of free margin; no margin is assumed.');
  const daily=typeof account.daily_realized_pl==='number'&&Number.isFinite(account.daily_realized_pl)&&numeric;
  add('Daily loss',!daily?'UNKNOWN':account.daily_realized_pl<=-account.equity*0.01?'BLOCKED':'PASS','Protected daily loss cap is 1% of equity. Missing realized P/L cannot pass.');
  add('Account-wide exposure',!complete?'UNKNOWN':snapshot.positions.length||snapshot.pendingOrders.length?'BLOCKED':'PASS','Protected policy permits one account-wide position or pending entry; unknown exposure cannot pass.');
  add('Monetary stop risk / net reward','UNKNOWN','Broker monetary loss/reward, fees and slippage reserves for the exact size are not verified here. Limits stay 0.25% risk, net RR >= 1.5, drift <= 0.25R. No preview/order request is sent.');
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
