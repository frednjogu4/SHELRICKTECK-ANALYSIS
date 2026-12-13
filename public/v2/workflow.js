// Read-only workflow projection. Account preference never changes a broker account
// or grants order authority. This runtime has no authenticated broker adapter.
export function renderWorkflow(doc,state,now=Date.now()){
 const set=(id,text)=>{const el=doc.getElementById(id);if(el)el.textContent=text;};
 const preference=doc.getElementById('account-preference')?.value==='REAL'?'REAL':'DEMO';
 const current=state&&Number.isSafeInteger(state.now)&&state.now<=now+1000&&now-state.now<=10000;
 set('account-verification',preference+' preference only · account number, exact server and broker mode UNVERIFIED');
 set('workflow-scope','RESEARCH + SYNTHETIC MODEL · BROKER EXECUTION UNAVAILABLE');
 set('workflow-runtime',current?'Local runtime responding · not a broker connection':'Runtime unavailable or stale · all commands disabled');
 const quotes=current?Object.values(state.feed?.quotes??{}):[];
 const freshPublic=quotes.some(q=>Number.isSafeInteger(q.at)&&q.at<=now&&now-q.at<=10000&&Number.isFinite(q.last));
 set('workflow-data',freshPublic?'Fresh public last price only · independent bid/ask unavailable':'No fresh verified quote · wait for data');
 set('workflow-confirmation',preference==='REAL'?'REAL blocked · no verified identity, per-order proof flow or native send adapter':'DEMO broker unavailable · synthetic model is separate, not DEMO');
 set('workflow-position',current?(state.reconciliationRequired?'Synthetic outcome uncertain · reconciliation required':state.position?'Synthetic model position only · no broker position verified':'No broker position verified · synthetic history is separate'):'Position outcome UNKNOWN · reconnect and reconcile; do not retry orders');
 const steps=doc.querySelectorAll('[data-workflow-step]');
 for(const step of steps){
  const index=Number(step.dataset.workflowStep),label=step.querySelector('[data-step-state]');
  const text=index===1?'UNVERIFIED':index===2?(current&&freshPublic?'PUBLIC DATA ONLY':'WAIT'):index===3?'RESEARCH ONLY':index<=6?'BROKER BLOCKED':'LOCAL EVENTS';
  if(label)label.textContent=text;
 }
}

export function withdrawDashboard(doc){
 const set=(id,text)=>{const el=doc.getElementById(id);if(el)el.textContent=text;};
 const chart=doc.getElementById('price-chart');if(chart){chart.replaceChildren();chart.hidden=true;}
 const empty=doc.getElementById('chart-empty');if(empty)empty.hidden=false;
 set('quote-detail','Quote unavailable. Previous prices withdrawn; no executable bid/ask.');
 const rows=doc.getElementById('signal-rows');if(rows){const tr=doc.createElement('tr'),td=doc.createElement('td');td.colSpan=6;td.textContent='Signals withdrawn: runtime unavailable or stale. NO-TRADE.';tr.append(td);rows.replaceChildren(tr);}
 for(const [id,text]of Object.entries({'feed-state':'UNKNOWN','daily-loss':'UNVERIFIED','positions':'UNKNOWN','loss-streak':'UNVERIFIED','session-state':'Authorization state unknown — reconnect; no automatic retry','latency':'—','order-count':'UNVERIFIED','position-detail':'Position outcome UNKNOWN. Reconnect and reconcile; do not submit again.','event-count':'JOURNAL UNAVAILABLE','event-list':'Reconnect to read the durable journal. No events inferred.'}))set(id,text);
 const progress=doc.getElementById('risk-progress');if(progress)progress.style.width='0%';
 for(const id of ['authorize','close-all','confirm-close','halt']){const button=doc.getElementById(id);if(button)button.disabled=true;}
 const check=doc.getElementById('authorize-check');if(check)check.checked=false;
 renderWorkflow(doc,null);
}
