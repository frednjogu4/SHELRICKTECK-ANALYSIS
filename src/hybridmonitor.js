import {validSessionForMonitoring} from './cloud.js';
export function initHybridMonitor(doc=document){
 if(!doc.querySelector('meta[name="shelrickteck-cloud"]'))return null;
 const host=doc.getElementById('view-overview');if(!host||doc.getElementById('hybrid-monitor'))return null;
 const root=doc.createElement('section');root.id='hybrid-monitor';root.className='platform-ops';
 const node=(tag,text)=>{const n=doc.createElement(tag);n.textContent=text;return n;};
 const heading=node('h2','Windows account monitor — READ ONLY'),state=node('p','Sign in using the existing Cloud Sync settings. No account state inferred.'),details=node('pre',''),pair=node('button','Pair read-only Windows agent'),revoke=node('button','Revoke monitoring'),code=node('p','');
 details.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere;font-size:12px';state.setAttribute('role','status');pair.type=revoke.type='button';pair.style.minHeight=revoke.style.minHeight='44px';
 const notice=node('p','REAL: read-only. DEMO: educational/paper only. Current-market paper automation unavailable and OFF. Agent-reported values are not independently verified broker statements. Deriv private account status: UNVERIFIED (separate connection). Pairing codes are secrets; never share or screenshot them.');
 root.append(heading,state,details,notice,pair,revoke,code);host.prepend(root);let disposed=false,busy=false,codeTimer;
 async function request(path,body){const token=await validSessionForMonitoring();const r=await fetch('/api/hybrid/'+path,{method:body?'POST':'GET',headers:{authorization:'Bearer '+token,...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(8000)});if(!r.ok)throw Error('MONITOR_UNAVAILABLE');return r.json();}
 async function refresh(){if(disposed||busy)return;busy=true;try{const b=await request('status');if(disposed)return;const m=b.monitor,a=m.account;
  state.textContent=`Agent: ${m.agentOnline?'HEARTBEAT CURRENT':'OFFLINE / UNVERIFIED'} · Exness terminal: ${m.brokerStatus} · last sync: ${m.lastSynchronization?new Date(m.lastSynchronization).toISOString():'none'}`;
  details.textContent=a?`${a.broker} · ${a.mode.toUpperCase()} · ${a.maskedId} · ${a.server}\nBalance ${a.balance??'unavailable'} ${a.currency} · equity ${a.equity??'unavailable'} · free margin ${a.freeMargin??'unavailable'}\nOpen positions: ${a.positions?.length??'unavailable'}\nBackground analysis: ${b.worker.state}`:'No current authenticated account snapshot. Previous metrics withdrawn.';
  pair.disabled=revoke.disabled=b.role!=='owner';
 }catch{if(!disposed){state.textContent='Cloud authentication, membership or monitoring unavailable. No broker connection inferred.';details.textContent='';}}finally{busy=false;}}
 pair.onclick=async()=>{if(!confirm('Create a one-use five-minute read-only pairing secret? The Windows agent cannot send orders.'))return;
  try{const b=await request('pairings',{confirmed:'PAIR_READ_ONLY_WINDOWS_AGENT'});if(disposed)return;code.textContent='Private pairing code: '+b.code;clearTimeout(codeTimer);codeTimer=setTimeout(()=>code.textContent='',Math.max(0,b.expiresAt-Date.now()));}catch{code.textContent='Pairing unavailable; owner role and active sign-in required.';}};
 revoke.onclick=async()=>{if(!confirm('Revoke cloud monitoring only? This does not close broker positions.'))return;try{await request('revoke',{confirmed:'REVOKE_MONITORING_ONLY'});code.textContent='Monitoring revoked.';void refresh();}catch{code.textContent='Revocation not confirmed. Retry when authenticated.';}};
 const timer=setInterval(()=>{if(!doc.hidden)void refresh();},10000);const expiry=setInterval(()=>{if(doc.hidden){details.textContent='';state.textContent='Monitoring hidden; refresh required before relying on current data.';}},1000);
 const dispose=()=>{disposed=true;clearInterval(timer);clearInterval(expiry);clearTimeout(codeTimer);code.textContent='';};doc.defaultView?.addEventListener('pagehide',dispose,{once:true});void refresh();return {refresh,dispose};
}
