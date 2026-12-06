/* Presentation only. Never authorizes execution or alters settings. */
const FIELDS = [
  ['terminal_connected', 'Terminal broker connection', true],
  ['identity_verified', 'Bound Exness identity', true],
  ['terminal_trade_allowed', 'Terminal Algo Trading / programmatic permission', true],
  ['terminal_tradeapi_disabled', 'External Python trading API restriction', false],
  ['account_trade_allowed', 'Account trading permission', true],
  ['account_trade_expert', 'Account programmatic / EA permission', true]
];
export function formatMt5Permissions(report, {now=Date.now(), connected=false, refreshFailed=false, runtimeState=null}={}) {
  const r=report?.schema==='mt5-permissions-v1'?report:null;
  const observed=typeof r?.observed_at==='number'&&Number.isFinite(r.observed_at)&&r.observed_at>0?r.observed_at*1000:null;
  const age=observed===null?null:now-observed;
  const freshness=!connected?'NOT CONNECTED':refreshFailed?'REFRESH FAILED':!r?'UNKNOWN':
    !['CURRENT','STALE','BUSY','REFRESH_FAILED','UNKNOWN'].includes(r.freshness)?'UNKNOWN':
    r.freshness!=='CURRENT'?r.freshness:age===null||age< -5000?'UNKNOWN':age>45000?'STALE':'CURRENT';
  const current=freshness==='CURRENT';
  const lines=['MT5 permission diagnostics — '+freshness,
    'Observed: '+(observed===null?'UNKNOWN':new Date(observed).toISOString())];
  for(const [key,label,allowed] of FIELDS){
    const value=r?.[key];
    const evidence=typeof value==='boolean'?(value?'ON':'OFF'):'UNKNOWN';
    lines.push(label+': '+(!current?'UNKNOWN (last observation: '+evidence+')':evidence+(typeof value==='boolean'?(value===allowed?' — flag permits':' — RESTRICTED'):'')));
  }
  const allOn=current&&FIELDS.every(([key,,allowed])=>r?.[key]===allowed);
  const restricted=current&&FIELDS.some(([key,,allowed])=>typeof r?.[key]==='boolean'&&r[key]!==allowed);
  lines.push('Permission assessment: '+(allOn?'flags ON — NOT execution authorization':restricted?'BLOCKED by observed restriction':'UNKNOWN — do not infer permission'));
  lines.push('App automated entries: '+(r?.app_automated_entries==='UNAVAILABLE_RELEASE_POLICY'?'UNAVAILABLE — analysis-only release; independent authorization required':r?.app_automated_entries==='DEMO_BACKEND_GATED'?'DEMO backend gated — separate arm and entry confirmation required; REAL disabled':r?.app_automated_entries==='DISABLED_DURING_REPAIR'?'DISABLED during repair':'NOT VERIFIED (no authorization)'));
  lines.push('App automatic position management: '+(r?.app_automatic_position_management==='UNAVAILABLE_RELEASE_POLICY'?'UNAVAILABLE — automatic closures disabled by release policy':r?.app_automatic_position_management==='DEMO_OWNED_TICKET_GATED'?'DEMO owned tickets only — separate target authorization required; REAL disabled':r?.app_automatic_position_management==='DISABLED_DURING_REPAIR'?'DISABLED during repair':'NOT VERIFIED (no authorization)'));
  lines.push(formatMt5ReadOnlyState(runtimeState,{now,connected,refreshFailed}));
  lines.push('Read-only diagnostic. No setting changed; no order sent, queued or retried. Terminal permission is not application automation permission.');
  return lines.join('\n');
}


/** Display only. A raw connected socket or an older contradictory login reply
 * cannot grant execution permission. Missing/stale diagnostic records stay unknown.
 */
export function mt5ReadOnlyState(state, {now=Date.now(), connected=false, refreshFailed=false}={}) {
  const stamp=state?.observed_at;
  const current=connected===true && !refreshFailed && state?.schema==='mt5-readonly-state-v1'
    && typeof stamp==='number' && Number.isFinite(stamp) && stamp>0 && now>=stamp*1000 && now-stamp*1000<=45000;
  const stop=current && state.stop_latched===true;
  return {state:stop?'EMERGENCY_STOP':'READ_ONLY',read_only:true,execution_enabled:false,entry_authorized:false,
    authentication:current&&['VERIFIED','DENIED','UNVERIFIED'].includes(state.authentication)?state.authentication:'UNVERIFIED',
    connection:current&&['CONNECTED','DISCONNECTED','VERIFYING'].includes(state.connection)?state.connection:'VERIFYING',
    code:current&&typeof state.code==='string'?state.code:'DIAGNOSTIC_STATE_UNVERIFIED'};
}
export function formatMt5ReadOnlyState(state, options={}) {
  const view=mt5ReadOnlyState(state,options);
  return `Application state: ${view.state} — ${view.code}\nAuthentication evidence: ${view.authentication} · Broker observation: ${view.connection}\nApplication execution: DISABLED (permission flags are not authorization)`;
}
