/** Presentation only. A message keyword is not evidence of transport failure.
 * Keep broker/bridge rejections intact; never retry login or relax execution gates.
 */
export function formatMt5ConnectionError(error, {hostname='', protocol=''}={}) {
  const code=typeof error?.code==='string'?error.code:'';
  const step=typeof error?.step==='string'?error.step:'';
  const message=String(error?.message||error||'No verified error detail was returned.').slice(0,2000);
  const local=['localhost','127.0.0.1','[::1]','::1'].includes(hostname);
  let category='unverified',title='MT5 connection was not verified',help;
  if(code==='MODE_MISMATCH') {
    category='mode';title='Selected account mode does not match MT5';
    help='Select the mode of the account actually logged into MT5. For protected Sniper use DEMO. REAL accounts remain read-only; a mode selection cannot convert an account.';
  } else if(code==='IDENTITY_BOUND'||code==='SERVER_MISMATCH'||code==='BROKER_MISMATCH') {
    category='identity';title='MT5 identity verification rejected';
    help='Use Inspect bound identity (no MT5 login) on this sign-in page. Compare the masked account and exact server locally with Exness Personal Area and the selected MT5 installation. If they match, select REAL or DEMO explicitly and Connect yourself. A different binding is not cleared by browser disconnect: inspect existing positions and account state before any owner-managed bridge restart. No automatic rebind or login retry is performed.';
  } else if(code==='SESSION_CONSENT_REQUIRED') {
    /* Not a failure at all: the operator simply has not ticked the read-only consent
       box. Say where it is and what it does, and keep the "nothing was sent" fact. */
    category='consent';title='Read-only session consent not given yet';
    help='Tick "I consent to a read-only MT5 session" on the Exness form, then press Connect again. Nothing was sent to MT5 — no login was attempted, because consent is checked before any credential leaves this page. The session is read-only: it reads balance, positions and history to verify the connection and places no order.';
  } else if(code==='AUTHORIZATION_FAILED') {
    category='authentication';title='MT5 rejected account authentication';
    help='Check the selected REAL/DEMO mode, exact Exness server and password locally. Confirm the terminal is online. Do not share passwords or bridge tokens.';
  } else if(code==='AUTH_TIMEOUT'||code==='LOGIN_OUTCOME_UNVERIFIED') {
    category='uncertain';title='MT5 login outcome is unverified';
    help='The login request may have reached MT5. Inspect the terminal and wait for its result before explicitly trying again. No automatic login replay or order was requested.';
  } else if(code==='AUTH_BUSY') {
    category='busy';title='MT5 is busy; connection is paused';
    help='Let the existing terminal operation finish, then explicitly reconnect. The app will not restart MT5 or replay credentials.';
  } else if(code==='BRIDGE_TOKEN_REJECTED') {
    category='token';title='Local bridge token rejected';
    help='Use the token from this running installation’s bridge_token.txt locally. No broker password needs to be shared.';
  } else if(code==='BRIDGE_PROTOCOL_ERROR') {
    category='protocol';title='Local service answered, but not with a valid bridge reply';
    help='Check which installation owns port 8788 and start the matching complete package with START_ALL_LOCAL.bat. A running web page alone does not prove the trading socket is healthy.';
  } else if(['BRIDGE_UNREACHABLE','BRIDGE_TRANSPORT_CLOSED','BRIDGE_TRANSPORT_UNAVAILABLE'].includes(code)&&!error?.bridgeResponse) {
    category='transport';title='Local trading connection unavailable';
    help=local
      ? 'This page is already on the PC. Check the Shelricktech bridge console and its port 8788 trading socket; start the intended installation with START_ALL_LOCAL.bat. Do not launch a second conflicting copy. Check /build.json to identify the installation being served.'
      : 'On the trading PC start the intended installation with START_ALL_LOCAL.bat and open http://127.0.0.1:8788/app there. On another device, loopback points to that device, not the trading PC.';
    if(protocol==='https:')help+=' Browser local-network or mixed-content restrictions are possible, not proven. Use the PC-local HTTP page to test; do not disable browser security globally.';
  } else {
    help=error?.bridgeResponse
      ? 'The bridge returned this rejection. Follow its specific MT5 diagnostic; do not treat it as proof the bridge is down.'
      : 'Check the terminal and local bridge diagnostics before explicitly reconnecting. This error alone does not establish whether the bridge or MT5 failed.';
  }
  return {category,code,step,text:[title+(code?' ['+code+']':''),message,help,'REAL execution remains disabled. Authentication is not Sniper authorization.'].join('\n\n')};
}
