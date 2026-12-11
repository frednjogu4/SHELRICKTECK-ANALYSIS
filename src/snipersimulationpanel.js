/** Existing Sniper view extension. Server telemetry only; no cached broker identity. */
export function mountSniperSimulationPanel({root,request,now=Date.now,schedule=setInterval,unschedule=clearInterval}) {
 const doc=root.ownerDocument;let disposed=false,busy=false,revision=0,last=null,received=0;
 root.innerHTML=`<h3>Sniper · SIMULATION</h3><p data-sim="status" role="status">Backend status unavailable · broker UNVERIFIED · account UNKNOWN</p><p data-sim="times"></p><p data-sim="trade"></p><p data-sim="result"></p><p data-sim="notice">Public-market inputs only. Modelled sizing, spread, slippage and P&amp;L are not broker fills. Live-money and automatic REAL execution remain disabled.</p><label><input type="checkbox" data-sim="consent"> I authorize SIMULATION only. No broker DEMO or REAL orders.</label><div><button type="button" data-sim="start" disabled>Start / resume simulation</button><button type="button" data-sim="stop">Stop simulation</button><button type="button" data-sim="refresh">Refresh status</button></div>`;
 const q=k=>root.querySelector(`[data-sim="${k}"]`);
 const valid=s=>s?.contract==='sniper-simulation-v1'&&s.executionMode==='SIMULATION'&&s.brokerVerification==='UNVERIFIED'&&s.accountMode==='UNKNOWN'&&s.liveExecutionAvailable===false&&typeof s.enabled==='boolean';
 const stamp=x=>Number.isFinite(x)?new Date(x).toISOString():'unavailable';
 function paint(){
  if(disposed)return;
  const current=last&&now()>=received&&now()-received<=10000;
  q('status').textContent=current?`EXECUTION MODE SIMULATION · market ${last.market} · engine ${last.engine} · scanner ${last.scanner} · broker UNVERIFIED · account UNKNOWN · ${last.phase}${last.reason?' · '+last.reason:''}`:'Backend status unavailable/stale · market DISCONNECTED · engine INACTIVE (unverified) · scanner INACTIVE (unverified) · broker UNVERIFIED · account UNKNOWN';
  q('times').textContent=current?`Last market: ${stamp(last.lastMarketAt)} · signal: ${stamp(last.lastSignalAt)} · simulated transaction: ${stamp(last.lastTransactionAt)}`:'No current backend evidence. Browser cache never verifies an account.';
  q('trade').textContent=current&&last.active?`SIMULATED ${last.active.direction} ${last.active.symbol} · entry ${last.active.entryPrice} · stop reference ${last.active.stopLoss} · target reference ${last.active.takeProfit}`:'No currently verified simulation position status';
  q('result').textContent=current?`${last.completedCycles} simulated settlements · modelled net USD reference ${Number(last.sessionProfitUsd).toFixed(2)} (not broker P&L)`:'Simulation results unavailable';
  q('start').disabled=busy||!current||!last.available||last.enabled||!q('consent').checked;
 }
 async function json(path,options){const r=await request('/api/sniper/simulation'+path,options);const s=await r.json();if(!r.ok)throw Error('SIMULATION_API_UNAVAILABLE');return s;}
 async function refresh(){if(busy||disposed)return;busy=true;const v=revision;try{const s=await json('');if(disposed||v!==revision)return;if(!valid(s))throw Error('UNVERIFIED_STATUS');last=s;received=now();}catch{if(v===revision){last=null;received=0;}}finally{busy=false;paint();}}
 async function action(kind){
  if(disposed || (kind==='start'&&(busy||!q('consent').checked)))return;
  const v=++revision;busy=true;paint();q('consent').checked=false;
  try{const r=await json('/'+kind,{method:'POST',body:kind==='start'?{consent:'SIMULATION_ONLY'}:{}});if(disposed||v!==revision)return;if(!r.ok||!valid(r.data)||kind==='stop'&&r.data.enabled)throw Error('NOT_CONFIRMED');last=r.data;received=now();}
  catch{if(v===revision){last=null;received=0;q('notice').textContent='Request not confirmed. Refresh backend status; do not assume OFF or resubmit a start automatically. Broker execution remains disabled.';}}
  finally{busy=false;paint();}
 }
 q('consent').onchange=paint;q('start').onclick=()=>void action('start');q('stop').onclick=()=>void action('stop');q('refresh').onclick=()=>void refresh();
 const timer=schedule(()=>{paint();void refresh();},5000);timer?.unref?.();void refresh();
 return {refresh,paint,dispose(){disposed=true;revision++;unschedule(timer);for(const k of ['start','stop','refresh'])q(k).onclick=null;q('consent').onchange=null;}};
}
