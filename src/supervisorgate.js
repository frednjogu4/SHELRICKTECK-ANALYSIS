/** Single status line for independent release, STOP and broker verification evidence.
 * No connected badge or operator sign-off grants execution authority.
 */
export function supervisorState({ report = null, apiStopped = null, connected = false, browserPaused = false, now = Date.now()/1000 } = {}) {
  const valid = report?.schema === 'supervisor-gate-v1' && Number.isFinite(report.observed_at)
    && now >= report.observed_at && now - report.observed_at <= 45;
  const stopped = apiStopped === true || valid && report.stop_latched === true;
  return { state: stopped ? 'EMERGENCY STOP' : 'READ-ONLY',
    connection: connected && valid && report.connection === 'CONNECTED' ? 'CONNECTED' : connected ? 'VERIFYING' : 'DISCONNECTED',
    code: stopped ? 'EMERGENCY_STOP' : browserPaused ? 'BROWSER_AUTOMATION_PAUSED' : !connected ? 'MT5_DISCONNECTED' : !valid ? 'VERIFICATION_REQUIRED'
      : typeof apiStopped !== 'boolean' ? 'API_STOP_STATE_UNVERIFIED' : report.code,
    checks: valid && Array.isArray(report.checks) ? report.checks : [],
    canRelease: connected && valid && typeof apiStopped === 'boolean' && (stopped || browserPaused),
    // Not EXECUTING merely because permissions/validation passed. That requires a broker send/ack state.
    executionAuthorized: false };
}

export function mountSupervisorGate({ readOnly = false, root, context, command, api, confirm, onStopReleased = () => {}, now = () => Date.now()/1000 }) {
  if (!root) return { refresh: async () => {}, paint() {}, dispose() {} };
  const doc = root.ownerDocument; let disposed = false, busy = false, report = null, apiStopped = null, revision = 0, scope = null;
  const mounted = () => !disposed && root.isConnected && doc.getElementById(root.id) === root;
  const el = name => root.querySelector(`[data-supervisor="${name}"]`);
  const text = (name, value) => { const n = el(name); if (n) n.textContent = value; };
  function paint() {
    if (!mounted()) return;
    const c = context();
    if (scope !== c.binding || !c.connected) { report = null; apiStopped = null; scope = c.binding; }
    const view = supervisorState({ report, apiStopped, connected:c.connected, browserPaused:c.browserPaused===true, now:now() });
    text('state', view.state); text('connection', 'Exness MT5: ' + view.connection);
    text('reason', view.code + ' · ' + (readOnly ? 'REAL and DEMO accounts are read-only in this release. Diagnostics do not release STOP or authorize execution.' : (view.state === 'EMERGENCY STOP' ? 'Inspect broker positions/history, then explicitly Release Stop. This never arms trading.' : 'Run verification to inspect each independent blocker. Resume cannot bypass release/capability restrictions.')));
    el('state')?.setAttribute('class', 'badge ' + (view.state === 'EMERGENCY STOP' ? 'sell' : 'wait'));
    const checks = el('checks');
    if (checks) { checks.replaceChildren(); for (const row of view.checks) { const li=doc.createElement('li'); li.textContent=`${row.name}: ${row.status}${row.status === 'PASSED' ? '' : ' · '+row.code+' · '+row.action}`; checks.append(li); } }
    if(readOnly && el('review')){el('review').hidden=true;el('review').disabled=true;}
    for (const name of (readOnly ? ['verify'] : ['verify','review'])) if (el(name)) el(name).disabled = busy || !c.connected;
    if (el('release')) { el('release').textContent=view.state==='EMERGENCY STOP'?'Release Stop':'Review & clear browser pause'; el('release').hidden = readOnly || !view.canRelease; el('release').disabled = readOnly || busy; }
  }
  async function fetchStatus() {
    const c = context(), binding=c.binding;
    if (!c.connected) throw new Error('MT5_DISCONNECTED');
    const [next, control] = await Promise.all([command('status'), api('/api/ctl/killswitch')]);
    if (!mounted() || !context().connected || context().binding !== binding) throw new Error('ACCOUNT_CHANGED_DURING_REVIEW');
    report=next; apiStopped=typeof control?.enabled==='boolean'?control.enabled:null; scope=binding;
  }
  async function action(fn) {
    if (busy || !mounted()) return;
    busy=true;const version=++revision;paint();
    try { await fn(() => mounted() && version===revision); }
    catch(error) { if (mounted()) text('result', readOnly ? 'DIAGNOSTIC_UNAVAILABLE — no STOP, account or execution setting was changed.' : String(error.code || error.message || 'VERIFICATION_FAILED')); }
    finally { busy=false;paint(); }
  }
  const refresh = () => action(async live => { await fetchStatus(); if(live()) text('result','Diagnostics refreshed. No login, settings change, order or execution authorization.'); });
  const review = () => { if(readOnly)return Promise.resolve();return action(async live => {
    const c=context(),binding=c.binding, plan=c.plan;
    if (!c.connected || !plan) throw new Error('VALIDATION_PLAN_REQUIRED: select a fresh complete BUY/SELL analysis with exact MT5 symbol and explicit lots.');
    const proof=await command('review',plan);
    if(!live()||!context().connected||context().binding!==binding)throw new Error('ACCOUNT_CHANGED_DURING_REVIEW');
    const v=proof.validation;
    if(!await confirm('Record DEMO validation sign-off?', `${v.symbol} ${v.side} · ${v.volume} lots · order_check retcode ${v.retcode}. No order was sent. This records diagnostic evidence only; release restrictions and missing execution capabilities remain blockers.`, 'Record sign-off'))return;
    if(!live()||!context().connected||context().binding!==binding)throw new Error('ACCOUNT_CHANGED_DURING_CONFIRMATION');
    const result=await command('signoff',{review_id:proof.review_id,confirmed:true});
    if(live()){text('result',result.code+' · '+new Date(result.at*1000).toISOString());await fetchStatus();}
  });};
  const release = () => { if(readOnly)return Promise.resolve();return action(async live => {
    const c=context(), binding=c.binding;
    if(!c.connected)throw new Error('MT5_DISCONNECTED');
    const [bridgeProof, apiProof] = await Promise.all([command('stop_review'),api('/api/ctl/killswitch/review-release',{method:'POST',body:{}})]);
    if(apiProof?.ok!==true)throw new Error('API_STOP_REVIEW_FAILED');
    if(!live()||!context().connected||context().binding!==binding)throw new Error('ACCOUNT_CHANGED_DURING_REVIEW');
    if(!await confirm('Release emergency STOP?', 'Confirm you inspected broker positions, pending orders and execution history. The bridge requires a verified flat account and no uncertain outcome. Release affects this bridge and local API only; it never arms or resumes trading. A new STOP invalidates this review.', 'Release Stop'))return;
    if(!live()||!context().connected||context().binding!==binding)throw new Error('ACCOUNT_CHANGED_DURING_CONFIRMATION');
    const bridgeResult=await command('stop_release',{review_id:bridgeProof.review_id,confirmed:true});
    if(bridgeResult?.bridge_released!==true && (bridgeResult?.bridge_released!==undefined || bridgeResult?.stop_latched!==false))throw new Error('BRIDGE_STOP_RELEASE_UNCONFIRMED');
    // A bridge-local release may still report effective STOP while Node is latched.
    // Independent API STOP release can fail (e.g. diagnostics key policy). Never claim both clear on a partial result.
    const control=await api('/api/ctl/killswitch/release',{method:'POST',body:{reviewId:apiProof.reviewId,confirmed:true}});
    if(control?.ok!==true||control.enabled!==false)throw new Error('API_STOP_RELEASE_UNCONFIRMED: bridge may be clear; API remains blocked.');
    await fetchStatus();
    if(!live()||report.stop_latched!==false||apiStopped!==false)throw new Error('STOP_STILL_ACTIVE');
    onStopReleased();text('result','STOP_RELEASED_NOT_ARMED · No orders submitted or retried. Run verification again.');
  });};
  const listeners = [['verify',refresh],['review',review],['release',release]];
  for(const [name,fn] of listeners)el(name)?.addEventListener('click',fn);paint();
  return {refresh,paint,dispose(){disposed=true;revision++;for(const[name,fn]of listeners)el(name)?.removeEventListener('click',fn);}};
}
