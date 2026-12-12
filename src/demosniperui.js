/** Protected DEMO workflow for the restored controls. No credentials or authority persisted.
 * The backend owns signals, risk/news decisions, execution and owned-ticket targets.
 * Analysis timers cannot call execute; every entry requires its own confirmation.
 */
export function createDemoSniperUI({context,command,confirm,render,now=()=>Date.now()/1000}) {
  let arm=null,preview=null,positions=[],selectedTicket=null,busy=false,version=0,lastScope=null;
  let last={status:'DISARMED',detail:'Connect and refresh a local DEMO MT5 account. No order requested.'};
  const fresh=t=>typeof t==='number'&&Number.isFinite(t)&&now()-t>=0&&now()-t<=45;
  function check({execution=false,allowStopped=false}={}) {
    const c=context();
    const fail=reason=>({ok:false,reason,context:c});
    if(c.hosted)return fail('HOSTED_READ_ONLY: Windows MT5 execution is local only.');
    if(!c.connected)return fail('BROKER_NOT_VERIFIED: authenticate and refresh the local broker snapshot.');
    if(c.broker!=='mt5')return fail('MT5_DEMO_REQUIRED: Deriv automated execution is not supported.');
    if(execution&&c.environment!=='demo')return fail('REAL_EXECUTION_DISABLED: REAL accounts are read-only.');
    if(c.account?.sniper_backend_contract!=='demo-sniper-v1'||!c.binding)return fail('UPDATED_BRIDGE_REQUIRED: stop the old bridge/API and start the matching local package.');
    if(!allowStopped&&c.stopped)return fail('EMERGENCY_STOP: owner restart required; a toggle cannot clear the backend halt.');
    if(execution){
      if(c.executionAvailable!==true)return fail('RELEASE_EXECUTION_UNAVAILABLE: execution is unavailable pending independent authorization and verification.');
      if(!fresh(c.snapshotAt)||c.snapshotFailed||!Array.isArray(c.positions)||!Number.isInteger(c.account.pending_orders_count))return fail('SNAPSHOT_STALE_OR_INCOMPLETE: refresh account, positions and pending orders.');
      const p=c.permissions;
      const flags={terminal_connected:true,identity_verified:true,terminal_trade_allowed:true,terminal_tradeapi_disabled:false,account_trade_allowed:true,account_trade_expert:true};
      if(c.permissionFailed||p?.freshness!=='CURRENT'||!fresh(p?.observed_at)||!Object.entries(flags).every(([k,v])=>p[k]===v))return fail('MT5_PERMISSION_UNVERIFIED: refresh MT5 permissions; no terminal setting is changed by the app.');
      if(c.account.entry_quality_policy!=='protected-entry-v1'||c.account.entry_fee_configured!==true)return fail('COSTS_UNVERIFIED: configure verified round-trip fees privately in the bridge.');
      if(![c.account.equity,c.account.margin_free,c.account.daily_realized_pl].every(Number.isFinite)||c.account.equity<=0||c.account.margin_free<=0)return fail('ACCOUNT_RISK_EVIDENCE_UNAVAILABLE');
      if(c.account.daily_realized_pl<=-c.account.equity*.01)return fail('DAILY_LOSS_LIMIT: protected 1% daily loss cap reached.');
    }
    return {ok:true,context:c,scope:c.binding};
  }
  function isArmed(){const g=check({execution:true});return !!(g.ok&&arm&&arm.binding===g.scope&&now()<arm.expires_at);}
  function publish(){
    const g=check({execution:true}),c=g.context;
    const position=positions.find(p=>p.ticket===selectedTicket);
    render({armed:isArmed(),busy,canArm:g.ok,reason:g.ok?'DEMO may be armed; every entry needs fresh backend approval and confirmation.':g.reason,
      connected:c.connected,environment:c.environment,broker:c.broker,stopped:c.stopped,
      canReview:c.executionAvailable===true?g.ok:check({allowStopped:true}).ok,canExecute:!!preview&&isArmed()&&now()-preview.at<=30&&preview.selectionKey===c.selectionKey,canRead:check({allowStopped:true}).ok,
      targetEnabled:isArmed()&&Number(position?.target_usd)>0,canTarget:isArmed()&&!!position,
      positions,selectedTicket,last,preview});
  }
  function revokeLocal(detail){version++;arm=null;preview=null;positions=[];selectedTicket=null;last={status:'DISARMED',detail};}
  async function call(stage,payload={},lease=arm){
    const g=check({execution:['arm','preview','execute','target'].includes(stage),allowStopped:['disarm','history','target_clear','analysis','positions'].includes(stage)});
    if(!g.ok)throw new Error(g.reason);
    const result=await command(stage,{...payload,binding:g.scope,...lease?{arm_id:lease.arm_id}:{}});
    // Even a well-formed protocol response must not claim execution on a reject/unknown status.
    if(result.ok!==true||['REJECTED','OUTCOME_UNKNOWN'].includes(result.status))throw Object.assign(new Error(result.code||result.status),{result});
    return result;
  }
  async function action(fn){
    if(busy)return;
    busy=true;publish();
    try{await fn();}
    catch(error){last=error.result||{status:'REJECTED',detail:error.message};}
    finally{busy=false;publish();}
  }
  function refresh(){
    const g=check({execution:true});
    if(arm&&(!g.ok||arm.binding!==g.scope||now()>=arm.expires_at)){
      const old=arm;revokeLocal(g.reason||'DEMO authorization expired; explicitly re-arm.');
      // Revoke only, never reconnect, heal or replay an execution request.
      void command('disarm',{binding:old.binding}).catch(()=>{});
    }
    if(lastScope&&lastScope!==g.context.binding){preview=null;positions=[];selectedTicket=null;}
    lastScope=g.context.binding;publish();
  }
  async function toggleArm(on){
    if(!on){
      const old=arm;revokeLocal('Disarmed locally; no new entries or target closures authorized.');publish();
      try{last=await command('disarm',{binding:old?.binding||context().binding});}catch(e){last={status:'DISARMED_LOCAL',detail:'Backend reply unavailable; disconnect the bridge/STOP to ensure backend revocation. '+e.message};}
      publish();return;
    }
    await action(async()=>{
      const before=check({execution:true});if(!before.ok)throw new Error(before.reason);
      const generation=++version;
      if(!await confirm('Arm DEMO Sniper?',`Authorize this verified DEMO account for up to 30 minutes. Each entry still requires its own approved backend preview and confirmation. Owned-ticket net targets need separate authorization. REAL stays read-only.`,'Arm DEMO'))return;
      const after=check({execution:true});
      if(generation!==version||!after.ok||after.scope!==before.scope)throw new Error('AUTHORIZATION_CHANGED: account, permissions or STOP changed during confirmation.');
      const result=await call('arm',{confirmed_demo:true},null);
      const current=check({execution:true});
      if(generation!==version||!current.ok||current.scope!==before.scope){void command('disarm',{binding:before.scope}).catch(()=>{});throw new Error('AUTHORIZATION_CHANGED: no entry authorized.');}
      arm=result.data;preview=null;last=result;
    });
  }
  async function review(){
    await action(async()=>{
      preview=null;
      if(context().executionAvailable!==true){
        const g=check({allowStopped:true});if(!g.ok)throw new Error(g.reason);
        if(!g.context.symbolAllowed)throw new Error('MARKET_SCOPE_EXCLUDED');
        last=await call('analysis',{symbols:[g.context.symbol]});return;
      }
      const before=check({execution:true});if(!before.ok)throw new Error(before.reason);
      const generation=version,symbol=before.context.symbol;
      if(!before.context.symbolAllowed)throw new Error('MARKET_SCOPE_EXCLUDED: choose a market in your saved Sniper scope.');
      const scan=await call('scan',{symbols:[symbol]});
      const candidate=scan.data.candidates.find(c=>c.ok);
      if(!candidate)throw Object.assign(new Error(scan.data.candidates[0]?.detail||'NO_CONFIRMED_SETUP'),{result:{...scan,ok:false,status:'REJECTED',code:scan.data.candidates[0]?.code||'NO_CONFIRMED_SETUP'}});
      const result=await call('preview',{candidate_id:candidate.candidate_id,volume:before.context.usd,lots:before.context.lots});
      const current=check({execution:true});
      if(generation!==version||!current.ok||before.scope!==current.scope||before.context.selectionKey!==current.context.selectionKey)throw new Error('CONTEXT_CHANGED: review again for the current account/market.');
      preview={...result.data,scope:before.scope,selectionKey:before.context.selectionKey,at:now()};last=result;
    });
  }
  async function execute(){
    await action(async()=>{
      const p=preview;preview=null;
      if(!p||!isArmed()||now()-p.at>30||context().selectionKey!==p.selectionKey)throw new Error('FRESH_PREVIEW_AND_DEMO_ARM_REQUIRED');
      const generation=version;
      const c=context();
      const detail=`${p.preview.symbol} ${p.preview.side} · ORDER TYPE MARKET · ${p.preview.lots} lots · SL ${p.preview.sl} / TP ${p.preview.tp} · estimated stop risk ${p.preview.risk_amount} ${p.preview.currency} · broker ${c.broker?String(c.broker).toUpperCase():'UNKNOWN'} · account mode ${c.environment?String(c.environment).toUpperCase():'UNKNOWN'}. Backend rechecks news, identity, quote and risk. Unknown outcomes must never be retried.`;
      if(!await confirm('Execute ONE approved DEMO entry?',detail, 'Execute DEMO'))return;
      /* Re-read the context AFTER the human confirmation: the account binding and
         the selected market may have changed while the dialog was open, and the
         second read is the one that decides. This is deliberately a separate
         binding from line 109's `c` (the pre-confirmation read used to build the
         dialog text) — redeclaring `c` in this block is a SyntaxError, which made
         the whole module fail to parse. */
      const after=context();
      if(generation!==version||!isArmed()||now()-p.at>30||after.binding!==p.scope||after.selectionKey!==p.selectionKey)throw new Error('AUTHORIZATION_CHANGED: no entry submitted.');
      try{last=await call('execute',{intent_id:p.intent_id,confirmed_demo:true});}
      catch(error){if(!error.result)error.result={status:'OUTCOME_UNVERIFIED',intent_id:p.intent_id,detail:'No automatic retry. Inspect backend history and MT5 before another action. '+error.message};throw error;}
    });
  }
  async function refreshPositions(){
    await action(async()=>{
      const scope=context().binding;
      const result=await call(context().executionAvailable===true?'monitor':'positions');
      if(context().binding!==scope)throw new Error('ACCOUNT_BINDING_CHANGED');
      positions=result.data.positions;
      if(!positions.some(p=>p.ticket===selectedTicket))selectedTicket=positions[0]?.ticket||null;
      last=result;
    });
  }
  async function target(on){
    await action(async()=>{
      const c=context(),ticket=selectedTicket,generation=version;
      if(!ticket)throw new Error('OWNED_DEMO_TICKET_REQUIRED: refresh owned positions and select a ticket.');
      if(!on){last=await call('target_clear',{ticket});const p=positions.find(p=>p.ticket===ticket);if(p)p.target_usd=null;return;}
      if(!isArmed())throw new Error('DEMO_AUTHORIZATION_REQUIRED');
      const amount=Number(c.targetUsd);
      if(!Number.isFinite(amount)||amount<=0)throw new Error('VALID_NET_TARGET_REQUIRED');
      if(!await confirm('Authorize DEMO target close?',`Owned DEMO ticket ${ticket} at USD ${amount} NET after verified accrued costs and remaining exit-fee reserve. Broker SL/TP stays intact. Final fills/net can differ. Backend monitors while this authenticated socket and arm remain valid.`, 'Authorize DEMO target'))return;
      if(generation!==version||!isArmed()||context().binding!==c.binding||selectedTicket!==ticket||Number(context().targetUsd)!==amount)throw new Error('AUTHORIZATION_CHANGED: confirm the current ticket/target again.');
      last=await call('target',{ticket,target_usd:amount,confirmed_demo:true});
      const p=positions.find(p=>p.ticket===ticket);if(p)p.target_usd=amount;
    });
  }
  async function history(){await action(async()=>{last=await call('history');});}
  function selectTicket(value){selectedTicket=Number(value)||null;publish();}
  function stop(){
    revokeLocal('EMERGENCY_STOP: backend halt requested; no toggle can clear it.');publish();
    void command('disarm',{binding:context().binding}).catch(()=>{});
  }
  return {toggleArm,review,execute,refreshPositions,target,history,selectTicket,refresh,paint:publish,isArmed,stop};
}
