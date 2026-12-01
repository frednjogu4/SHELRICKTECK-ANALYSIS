/* Shared read-only evidence projection. Never authenticates, changes permissions or trades. */
export const maskBrokerAccount=value=>{
  const s=String(value||'');
  if(/^[•*x]{3,}\d{0,4}$/.test(s))return s;
  return s?'••••'+s.replace(/\D/g,'').slice(-4):'UNKNOWN';
};
export function sniperSignalEvidence(signal,{now=Date.now(),timeframe='ALL'}={}){
  const fail=(status,reason,ageSec=null)=>({ok:false,status,reason,ageSec});
  if(!signal||signal.error||signal.data_ok===false)return fail('UNKNOWN',signal?.detail||'No verified source result.');
  const n=signal.latest_candle_time;
  const ms=typeof n==='number'&&Number.isFinite(n)&&n>0?(n>1e12?n:n*1000):null;
  const age=ms===null?null:(now-ms)/1000;
  if(age===null||age<0)return fail('UNKNOWN','Missing or future-dated candle timestamp.',age);
  if(age>300)return fail('WAIT','Stale signal: candle age exceeds the protected 300s limit.',age);
  if(timeframe!=='ALL'&&signal.tf!==timeframe)return fail('WAIT','Analysis timeframe does not match the selected filter.',age);
  if(!['BUY','SELL'].includes(signal.signal))return fail('WAIT','No directional setup.',age);
  if(signal.mtf_signal!==signal.signal+'_CONFIRMED')return fail('WAIT','Multi-timeframe direction is unconfirmed.',age);
  const source=String(signal.source||signal.data_source||'');
  if(signal.fallback||!['Exness MT5 local candles','Deriv public candles'].some(s=>source===s||source.startsWith(s+' · ')))return fail('BLOCKED','Fallback, display-only or unknown source cannot validate a setup.',age);
  const {entry:e,stop_loss:sl,tp1:tp}=signal;
  if(![e,sl,tp].every(v=>typeof v==='number'&&Number.isFinite(v)&&v>0)||!(signal.signal==='BUY'?sl<e&&tp>e:sl>e&&tp<e))return fail('BLOCKED','Missing, invalid or direction-mismatched entry / SL / TP1.',age);
  return {ok:true,status:'VERIFIED',reason:'Fresh confirmed source analysis; not order authorization.',ageSec:age};
}
export function brokerConnectionView({broker=null,transport='not_running',snapshotFailed=false,permissions=null}={}){
  const mt5=broker?.type==='mt5';
  const authenticated=mt5&&transport==='connected'&&['demo','real'].includes(broker.account?.environment);
  return {authenticated,transport,
    mt5Label:transport==='connecting'?'Bridge connecting — MT5 authentication not verified':!authenticated
      ?'MT5 NOT AUTHENTICATED · transport '+transport
      :'MT5 authenticated · '+broker.account.environment.toUpperCase()+' · '+maskBrokerAccount(broker.account.login)+(snapshotFailed?' · ACCOUNT DATA UNAVAILABLE':'')+' · permissions assessed independently',
    derivLabel:broker?.type==='deriv'?'Deriv session · '+maskBrokerAccount(broker.account?.loginid||broker.account?.account_id||broker.accountId)+' · permissions assessed independently':'Deriv not authenticated',
    permissions};
}

export function safeBrokerDiagnostics(value){
  // Render only documented diagnostic primitives. Never dump a connector object.
  const out={};
  for(const key of ['status','step','last_error_code','last_success','package_available','package_version','terminal_path_configured','configured_terminal_exists','terminal_initialized','terminal_connected','account_available','environment','auth_test_mode','execution_enabled']){
    const v=value?.[key];if(v===null||typeof v==='boolean'||typeof v==='number')out[key]=v;
    else if(typeof v==='string'&&/^[a-zA-Z0-9_. -]{1,80}$/.test(v))out[key]=v;
  }
  if(value?.binding)out.binding={bound:value.binding.bound===true,account_masked:maskBrokerAccount(value.binding.account_masked),requested_account_matches:value.binding.requested_account_matches,requested_server_matches:value.binding.requested_server_matches};
  // Permission values are individually rendered by formatMt5Permissions, not dumped here.
  return out;
}

/** Bounded error text only; never stringify broker payloads or diagnostics. */
export function safeBrokerError(error,{secrets=[]}={}){
  let text=String(error?.message||'Read-only broker request failed.');
  for(const secret of secrets.filter(Boolean).map(String).sort((a,b)=>b.length-a.length))text=text.split(secret).join('[redacted]');
  return text.replace(/((?:password|token|authorization|secret)\s*[:=]\s*)(?:"[^"]*"|'[^']*'|\S+)/gi,'$1[redacted]')
    .replace(/\b\d{5,}\b/g,value=>maskBrokerAccount(value)).slice(0,400);
}
