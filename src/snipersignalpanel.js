import {createSignalSubscription} from './snipersignalstream.js';
const time=v=>Number.isFinite(v)&&v>0?new Date(v).toISOString().replace('T',' ').replace('.000Z',' UTC'):'Unknown';
const price=v=>Number.isFinite(v)?String(Number(v.toPrecision(8))):'Unavailable';
/** Durable analytical signals are not copied into execution candidates/canonical MTF state. */
export function mountSniperSignalPanel({root,request,onAvailability=()=>{},onSignalsChanged=()=>{},now=Date.now}){
 const doc=root.ownerDocument;root.innerHTML=`<header><h2>Continuous signal service <span class="cc-chip">SIGNALS ONLY</span></h2><p class="cc-muted">Backend worker · durable history · model-projected targets · no broker execution. Scanning continues after signals and while this page is closed, while the Node service remains running.</p><p class="cc-warn" role="status" style="color:#b45309;font-weight:600">INFORMATIONAL SIGNAL — NOT AN ORDER OR TRADE AUTHORIZATION.</p></header><p data-signals="connection" role="status" aria-live="polite">Connecting to durable signal service…</p><p data-signals="worker" class="cc-muted"></p><div class="cc-signal-actions"><button type="button" data-signals="toggle" disabled>Scanner unavailable</button><details><summary>Enabled instruments & timeframes</summary><p class="cc-muted">Unsupported server instruments cannot be enabled. History is preserved when scope changes.</p><div data-signals="instruments" class="cc-signal-options"></div><div data-signals="timeframes" class="cc-signal-options"></div><button type="button" data-signals="apply" disabled>Save scanner scope</button></details></div><p data-signals="coverage" class="cc-muted"></p><p class="cc-muted">TP/stop observations are closed-candle reference touches, NOT fills or realised profit. Unknown news, spread and account risk do not grant execution approval.</p><div class="cc-signal-table"><table aria-label="Persistent analytical signal history"><thead><tr>${['Market / timeframe','Setup','Entry / SL','TP1 / TP2','RR','Status','Candle close / source'].map(t=>'<th>'+t+'</th>').join('')}</tr></thead><tbody data-signals="rows"></tbody></table></div><p data-signals="empty">No validated signals received. WAIT is not a signal.</p><button type="button" data-signals="older" disabled>Load older history</button>`;
 const q=k=>root.querySelector(`[data-signals="${k}"]`);let config=null,catalog=[],disposed=false,nextBefore=null,scopeBuilt=false,connected=false,displayedRevision=null;const records=new Map();
 function upsert(row){
  if(!row||typeof row.id!=='string'||!['BUY','SELL'].includes(row.side)||!Number.isSafeInteger(row.revision))throw Error('INVALID_SIGNAL_RECORD');
  const old=records.get(row.id);if(!old||row.revision>old.revision)records.set(row.id,row);
  if(records.size>2000){const oldest=[...records.values()].filter(s=>!['ACTIVE','TP1_OBSERVED'].includes(s.status)).sort((a,b)=>a.candleCloseAt-b.candleCloseAt)[0];if(oldest)records.delete(oldest.id);}
 }
 function notifyOverview(){if(!disposed)onSignalsChanged({signals:[...records.values()],connected,enabled:config?.enabled===true,symbols:config?.symbols||[]});}
 function render(){
  const rows=[...records.values()].sort((a,b)=>b.candleCloseAt-a.candleCloseAt||a.id.localeCompare(b.id));q('rows').replaceChildren();
  for(const row of rows){
   const tr=doc.createElement('tr');tr.dataset.signalId=row.id;
   const state=now()>=row.expiresAt&&['ACTIVE','TP1_OBSERVED'].includes(row.status)?row.status+' · lifetime elapsed; awaiting server reconciliation':row.status;
   for(const value of [row.symbol+' / '+row.timeframe,row.side+' · '+row.strategy,price(row.entry)+' / '+price(row.stop_loss),price(row.tp1)+' / '+price(row.tp2),Number.isFinite(row.rr)?row.rr.toFixed(2)+':1':'Unavailable',state+(connected?'':' · stream not current'),time(row.candleCloseAt)+' · '+row.source]){
    const td=doc.createElement('td');td.textContent=value;tr.append(td);
   }
   q('rows').append(tr);
  }
  q('empty').hidden=rows.length>0;
  notifyOverview();
  q('older').disabled=!nextBefore||records.size>=2000;
  if(records.size>=2000)q('older').textContent='2,000 displayed — full history remains available via API';
 }
 function paintConfig(){
  if(!config)return;
  q('toggle').textContent=config.enabled?'Pause backend scanning':'Resume backend scanning';q('toggle').disabled=!connected;
  q('apply').disabled=!connected;notifyOverview();
  if(scopeBuilt&&displayedRevision!==config.revision){displayedRevision=config.revision;for(const node of q('instruments').querySelectorAll('input'))node.checked=config.symbols.includes(node.value);for(const node of q('timeframes').querySelectorAll('input'))node.checked=config.timeframes.includes(node.value);}
 }
 function snapshot(data){
  records.clear();for(const row of [...data.signals,...data.active])upsert(row);
  config=data.config;nextBefore=data.signals.at(-1)?.historyCursor||null;paintConfig();render();onAvailability(true);
 }
 function worker(data){
  config=data.config;catalog=data.catalog||[];
  q('worker').textContent=`${data.phase}${data.reason?' · '+data.reason:''} · cycle ${data.cycle} · ${data.inFlight} reads · last completed ${time(data.lastCycleCompletedAt)}`;
  const jobs=data.jobs||[],unavailable=jobs.filter(j=>!j.available);
  q('coverage').textContent=`${config.symbols.length} enabled instruments × ${config.timeframes.length} timeframes · ${jobs.length} checked scopes · ${unavailable.length} unavailable. `+unavailable.slice(0,6).map(j=>`${j.symbol}/${j.timeframe}: ${j.code}`).join(' · ');
  if(!scopeBuilt){
   for(const [box,list,selected]of [[q('instruments'),catalog.map(i=>({value:i.symbol,label:i.symbol+(i.supported?'':' · server feed unavailable'),disabled:!i.supported})),config.symbols],[q('timeframes'),Object.keys(data.timeframes).map(value=>({value,label:value})),config.timeframes]]){
    for(const item of list){const label=doc.createElement('label'),input=doc.createElement('input');input.type='checkbox';input.value=item.value;input.checked=selected.includes(item.value);input.disabled=!!item.disabled;label.append(input,doc.createTextNode(item.label));box.append(label);}
   }scopeBuilt=true;
  }
  paintConfig();
 }
 const sub=createSignalSubscription({request,onSnapshot:snapshot,onEvent:event=>{
  if(['signal.created','signal.updated'].includes(event.type)){upsert(event.data);render();}
  if(event.type==='configuration'){config=event.data;paintConfig();}
  if(event.type==='scanner')worker(event.data);
 },onStatus:state=>{
  connected=state==='CONNECTED';q('connection').textContent=connected?'Stream connected · automatic updates':state==='RECONNECTING'?'Reconnecting · displayed history retained; current status unverified':'Durable scanner unavailable on this runtime · no continuous-backend claim. Browser analysis, if used below, stops when its tab closes.';
  if(state==='SERVICE_UNAVAILABLE')onAvailability(false);paintConfig();render();
 }});
 async function save(value){
  if(disposed)return;
  q('toggle').disabled=true;q('apply').disabled=true;
  try{const response=await request('/api/sniper/signals/config',{method:'POST',headers:{'if-match':String(config.revision)},body:value});
   if(!response.ok)throw Error('CONFIGURATION_NOT_SAVED');const saved=await response.json();if(disposed)return;config=saved.config;paintConfig();
  }catch{if(!disposed)q('connection').textContent='Scanner configuration not saved. Reconnect/reload to read current server settings; no change assumed.';}
 }
 q('toggle').onclick=()=>{if(config)void save({enabled:!config.enabled,symbols:config.symbols,timeframes:config.timeframes,intervalMs:config.intervalMs});};
 q('apply').onclick=()=>{if(config)void save({enabled:config.enabled,symbols:[...q('instruments').querySelectorAll('input:checked')].map(n=>n.value),timeframes:[...q('timeframes').querySelectorAll('input:checked')].map(n=>n.value),intervalMs:config.intervalMs});};
 q('older').onclick=async()=>{if(!nextBefore||disposed)return;q('older').disabled=true;
  try{const response=await request('/api/sniper/signals/history?before='+nextBefore+'&limit=100');if(!response.ok)throw Error('HISTORY_UNAVAILABLE');
   const data=await response.json();if(disposed)return;for(const row of data.signals)upsert(row);nextBefore=data.nextBefore;render();
  }catch{if(!disposed){q('connection').textContent='Older history unavailable; displayed records retained.';q('older').disabled=false;}}
 };
 sub.start();return {dispose(){disposed=true;sub.dispose();},records:()=>[...records.values()]};
}
