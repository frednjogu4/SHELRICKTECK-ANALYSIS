/* Connection error presentation only: no networking, credentials or retries. */
export function describeMt5ConnectionError(error={}) {
  const raw=String(error?.message||error||'MT5 connection failed.');
  if(error?.code==='untrusted_host_or_origin')return {kind:'origin',title:'Local service rejected this host/origin',message:'The service answered, but did not accept the browser request context.',help:'Type http://127.0.0.1:8788/app directly into a new tab on the trading PC. Keep origin and authentication checks enabled. If rejection persists, share only the error code and requested host.'};
  if(error?.bridgeResponse===true){
    return {kind:'bridge_reply',title:({IDENTITY_BOUND:'Account identity mismatch — bridge binding retained',SERVER_MISMATCH:'Wrong MT5 server — account not verified',AUTHORIZATION_FAILED:'MT5 authentication rejected'})[error.code]||'Bridge replied — MT5/authentication request not accepted',
      message:raw,help:'The bridge answered this request; this is not proof that the broker account is connected. Review the specific error and redacted diagnostics. For account binding, compare the masked identity and exact server locally. Keep passwords and the bridge token private. No automatic login or order retry.'};
  }
  if(error?.loginSubmitted===true){
    return {kind:'auth_outcome_unknown',title:'MT5 authentication outcome is unverified',
      message:'The connection ended or timed out after a login request was submitted. This does not prove a wrong password, a stopped bridge or successful login.',
      help:'Inspect the local MT5 terminal and bridge status before any explicit reconnect. Credentials were not automatically resubmitted. Do not submit an order to test connectivity.'};
  }
  if(error?.connectionStage==='health'&&error?.bridgeHealthState==='protocol'){
    return {kind:'protocol',title:'Local service answered, but bridge protocol was not verified',
      message:'A reply was received, but it was not the expected bridge health response.',
      help:'Confirm the app and bridge are from the same extracted package. A port answering HTTP does not prove MT5 authentication. Review the startup window; do not disable authentication or origin restrictions.'};
  }
  const transport=error?.connectionStage==='health'&&error?.bridgeHealthState==='unreachable'
    || /^(bridge not reachable|bridge not connected|bridge timeout|bridge closed|bridge connection closed)/i.test(raw);
  if(transport){
    return {kind:'transport',title:'Local bridge connection could not be verified',
      message:'The browser did not obtain a valid bridge health/connection response. The cause on this PC is not yet known.',
      help:'Extract the entire ZIP first. On the trading PC, inspect existing positions in MT5, disconnect app clients and stop the old bridge before starting bridge\\START_MT5_AUTH_TEST.bat from the updated folder. Keep its window open. Open http://127.0.0.1:8788/app (not app.html or the hosted site), then use Test connection only. On that local page use the same-origin bridge on port 8788; dedicated WebSocket port 8787 is separate. If startup fails, share only the first redacted error line. Do not change firewall, antivirus, browser security or broker restrictions merely to clear this warning.'};
  }
  return {kind:'request',title:'MT5 connection request stopped',message:raw,
    help:'Review the specific validation or configuration message. No evidence establishes a network failure or wrong password. Authenticate explicitly only on the owner PC; no automatic retry.'};
}
export function formatMt5ConnectionError(error){
  const d=describeMt5ConnectionError(error);
  return [d.title,d.message,d.help,'No order was sent by this connection check. App automated entries and auto-close remain disabled.'].join('\n\n');
}
