/** Synthetic replay UI. Never accepts an account, credentials, executable signal or endpoint. */
export function mountPaperReplayPanel({root,request,now=Date.now,uuid=()=>globalThis.crypto.randomUUID()}){
 const doc=root.ownerDocument;let proof=null,busy=false,disposed=false,available=false;
 root.innerHTML=`<details><summary>PAPER TRADE · Replay Lab <span class="cc-chip">SYNTHETIC ONLY</span></summary><p data-paper="status" role="status">Checking local replay service…</p><p class="cc-muted">BROKER DEMO: OFF · REAL: OFF. This runs a fixed synthetic scenario through the execution coordinator. It does not use live quotes, a broker account or real money. Scripted results are not a forecast or backtest.</p><div class="cc-paper-grid"><label>Scenario<select data-paper="scenario" aria-label="Paper replay scenario"></select></label><label>Target preset<select data-paper="preset" aria-label="Synthetic profit target preset">${[2,3,4,5,10].map(n=>`<option value="${n}">$${n}</option>`).join('')}<option value="custom">Custom</option></select></label><label>Custom target (USD)<input data-paper="custom" aria-label="Custom synthetic target" type="number" min="0.01" max="100" step="0.01" value="3" disabled></label></div><p data-paper="risk" class="cc-muted"></p><div class="cc-signal-actions"><button type="button" data-paper="review" disabled>Review one synthetic replay</button><button type="button" data-paper="history">Refresh paper history</button><button type="button" data-paper="stop" disabled>Latch paper STOP</button></div><fieldset data-paper="confirmBox" hidden><legend>Explicit replay authorization</legend><p data-paper="countdown"></p><label><input type="checkbox" data-paper="confirm"> I authorize one synthetic replay only—not broker DEMO or REAL orders.</label><button type="button" data-paper="execute" disabled>Run confirmed synthetic replay</button></fieldset><p data-paper="result" role="status" aria-live="polite"></p><div class="cc-signal-table"><table aria-label="Synthetic paper replay history"><thead><tr><th>Run / state</th><th>Scenario</th><th>Trigger target</th><th>Scripted result</th><th>Simulated net (not actual P&amp;L)</th></tr></thead><tbody data-paper="rows"></tbody></table></div><p class="cc-muted">A target triggers a simulated close request; it does not set the scripted outcome. Pending/unknown outcomes are never retried automatically. Paper STOP has no clear/reset button.</p></details>`;
 const q=k=>root.querySelector(`[data-paper="${k}"]`);
 function revoke(){proof=null;q('confirmBox').hidden=true;q('confirm').checked=false;q('execute').disabled=true;}
 async function json(path,options){const r=await request('/api/paper-replay'+path,options);const data=await r.json();if(!r.ok)throw Error(/^[A-Z_]+$/.test(data.error||'')?data.error:'PAPER_REQUEST_UNAVAILABLE');return data;}
 async function history(){try{const data=await json('/history');if(disposed)return;q('rows').replaceChildren();for(const run of data.runs){
  const tr=doc.createElement('tr');for(const text of ['PAPER TRADE · '+run.id.slice(0,8)+' · '+run.state,run.report?.scenario||'Interrupted before report',run.report?'$'+run.report.targetUsd:'Unknown',run.report?.result||'No result inferred',run.report?.simulatedCycles?String(run.report.scriptedNetUsd):'Not settled']){const td=doc.createElement('td');td.textContent=text;tr.append(td);}q('rows').append(tr);
 }}catch{if(!disposed)q('result').textContent='Paper history unavailable; no result inferred. Do not retry an uncertain run automatically.';}}
 async function status(){try{const s=await json('/status');if(disposed)return;available=s.available&&!s.stopped;
  q('status').textContent=s.stopped?'PAPER STOPPED · broker DEMO and REAL remain OFF':s.available?'PAPER REPLAY AVAILABLE · not live-market or broker DEMO':s.blockedReason==='PAPER_RECONCILIATION_REQUIRED'?'PAPER RECONCILIATION REQUIRED · no replay or automatic restart':'Paper replay unavailable';
  q('risk').textContent=`Synthetic risk limit ${s.limits.maxRiskPct}% · daily ${s.limits.maxDailyLossPct}% · minimum net RR ${s.limits.minNetRR}:1 · one exposure · 20 replays per 24 hours. Assumed equity $1,000; scripted bid/ask and costs.`;
  q('scenario').replaceChildren();for(const name of s.scenarios){const o=doc.createElement('option');o.value=name;o.textContent=name.replaceAll('_',' ');q('scenario').append(o);}
  q('review').disabled=!available;q('stop').disabled=s.stopped;
 }catch{if(!disposed){available=false;q('status').textContent='PAPER REPLAY UNAVAILABLE on this runtime. No broker execution enabled.';q('review').disabled=true;}}}
 const config=()=>({scenario:q('scenario').value,targetUsd:Number(q('preset').value==='custom'?q('custom').value:q('preset').value)});
 for(const key of ['scenario','preset','custom'])q(key).onchange=()=>{revoke();q('custom').disabled=q('preset').value!=='custom';};
 q('confirm').onchange=()=>{q('execute').disabled=busy||!q('confirm').checked||!proof||now()>=proof.expiresAt;};
 q('review').onclick=async()=>{if(busy||!available)return;revoke();busy=true;q('review').disabled=true;try{
  const next=await json('/review',{method:'POST',body:config()});if(disposed)return;proof={...next,requestId:uuid()};q('confirmBox').hidden=false;q('result').textContent='Review the fixed synthetic scenario and limits. No replay has run yet.';
 }catch(e){if(!disposed)q('result').textContent=e.message;}finally{busy=false;if(!disposed)q('review').disabled=!available;}};
 q('execute').onclick=async()=>{if(busy||!proof||!q('confirm').checked||now()>=proof.expiresAt)return;const authorized=proof;revoke();busy=true;q('review').disabled=true;
  try{const data=await json('/execute',{method:'POST',body:{...authorized.command,reviewId:authorized.reviewId,requestId:authorized.requestId,confirmed:authorized.confirmation}});
   if(!disposed)q('result').textContent=`SYNTHETIC ONLY · ${data.run.report?.result||data.run.state} · broker DEMO OFF · REAL OFF`;
  }catch{if(!disposed)q('result').textContent='Replay result unavailable or denied. Do not resubmit automatically; refresh paper history to inspect the durable result.';}
  finally{busy=false;if(!disposed){q('review').disabled=!available;await status();await history();}}
 };
 q('history').onclick=()=>void history();
 q('stop').onclick=async()=>{revoke();available=false;q('review').disabled=true;try{await json('/stop',{method:'POST',body:{}});if(!disposed)q('status').textContent='PAPER STOP LATCHED · no broker positions closed or STOP reset';}catch{if(!disposed)q('status').textContent='Paper STOP delivery unverified; do not assume it was persisted.';}};
 const timer=setInterval(()=>{if(disposed||!proof)return;const remaining=Math.ceil((proof.expiresAt-now())/1000);q('countdown').textContent=remaining>0?`Authorization expires in ${remaining}s`:'Authorization expired; review again';if(remaining<=0)revoke();},1000);
 timer.unref?.();
 void status().then(()=>{if(available)void history();});
 return {dispose(){disposed=true;revoke();clearInterval(timer);}};
}
