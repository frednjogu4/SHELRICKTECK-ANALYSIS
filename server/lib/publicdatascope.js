/** Public/read-only analysis scope. Does not grant account or transaction authority. */
export const PUBLIC_DATA_SCOPE = Object.freeze({derivPublicData:true});
export function assertDerivPublicConnectivity(){
  if(!PUBLIC_DATA_SCOPE.derivPublicData)throw Object.assign(new Error('Public market data disabled.'),{code:'PUBLIC_DATA_DISABLED'});
}
/** The public socket must never become an authorize/buy/sell/proposal tunnel. */
export function assertDerivPublicRequest(payload){
  assertDerivPublicConnectivity();
  const allowed=new Set(['ping','active_symbols','ticks','ticks_history','style','count','start','end','granularity','adjust_start_time','subscribe','req_id','passthrough','forget','forget_all']);
  if(!payload||typeof payload!=='object'||Array.isArray(payload)||Object.keys(payload).some(k=>!allowed.has(k))
    ||!['ping','active_symbols','ticks','ticks_history','forget','forget_all'].some(k=>Object.hasOwn(payload,k)))
    throw Object.assign(new Error('Only allowlisted public data requests are supported.'),{code:'PUBLIC_DATA_REQUEST_DENIED'});
}
