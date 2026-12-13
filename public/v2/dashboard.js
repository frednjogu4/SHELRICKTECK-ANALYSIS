import {renderWorkflow,withdrawDashboard} from './workflow.js';
import {renderMarketEvidence} from './evidence-panel.js';
const $=s=>document.querySelector(s);
const capability=document.querySelector('meta[name="v2-session"]')?.content;
const authHeaders=()=>capability?{'X-V2-Session':capability}:{};
let csrf=null,state=null,refreshing=false,selectedTf='M1';
const number=n=>Number.isFinite(n)?n.toLocaleString('en-US',{maximumFractionDigits:4}):'—';
const money=n=>Number.isFinite(n)?n.toLocaleString('en-US',{style:'currency',currency:'USD'}):'—';
const node=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
function notice(text,error=false){$('#notice').textContent=text;$('#notice').classList.toggle('error',error);}
async function command(path,body){
 if(!csrf)throw Error('Runtime unavailable; no command sent.');
 const response=await fetch('/api/v2/'+path,{method:'POST',headers:{...authHeaders(),'Content-Type':'application/json','X-V2-CSRF':csrf},body:JSON.stringify(body),signal:AbortSignal.timeout(8000)}).catch(()=>{throw Error('Command outcome unverified. Reconnect and reconcile; do not retry automatically.');});
 if(!response.ok)throw Error(`Command denied (HTTP ${response.status}). Inspect the event journal; no automatic retry.`);
 const result=await response.json();if(result.ok===false)throw Error(result.reason||'Action not confirmed.');
 await refresh();return result;
}
function render(s){
 state=s;csrf=s.csrf;
 renderWorkflow(document,s);
 $('#halt').disabled=false;$('#confirm-close').disabled=!s.position;
 renderMarketEvidence(document,s.marketAnalysis,$('#market-evidence-tf').value,s.now);
 const release=s.release;$('#release-identity').textContent=release?.status==='AVAILABLE'?`V2 RESEARCH · v${release.version} · ${release.id} · source ${release.git} · release timestamp ${release.builtAt} (source commit time)`:'V2 RESEARCH · release metadata unavailable';
 $('#risk-rate').replaceChildren(document.createTextNode(number(s.config.risk.riskPerTradePercent)),node('span','%'));
 $('#risk-limits').textContent=number(s.config.risk.dailyLossPercent)+'% daily loss · one position maximum';
 $('#demo-count').replaceChildren(document.createTextNode(String(s.gates.brokerDemoDaysVerified)+' '),node('span','/ '+s.gates.requiredDemoDays));$('#connection').textContent='Local durable runtime connected';$('#connection-dot').style.background='var(--green)';
 $('#system-state').textContent=s.reconciliationRequired?'RECONCILE':s.halted?'HALTED':s.session&&s.session.until>s.now?'SIMULATING':'STANDBY';
 $('#system-state').style.color=s.halted?'var(--red)':'var(--gold)';$('#session-state').textContent=s.session&&s.session.until>s.now?`Session: ${Math.max(0,Math.ceil((s.session.until-s.now)/1000))}s · ${s.session.count}/1 orders`:'No automation authorized';
 $('#feed-state').textContent=s.feed.status;$('#daily-loss').textContent=money(s.account.dailyLoss)+' / '+money(s.account.dayStartEquity*s.config.risk.dailyLossPercent/100);
 $('#risk-progress').style.width=Math.min(100,100*s.account.dailyLoss/(s.account.dayStartEquity*s.config.risk.dailyLossPercent/100))+'%';$('#positions').textContent=s.account.positions+' / 1';$('#loss-streak').textContent=s.account.consecutiveLosses+' / 3';
 $('#authorize').disabled=!$('#authorize-check').checked||s.halted||s.analysisPaused||!!s.session;
 $('#close-all').disabled=!s.position;
 $('#order-count').textContent=s.gates.syntheticOrders;
 const confirmed=[...s.events].reverse().find(e=>e.type==='ORDER_CONFIRMED');$('#latency').textContent=confirmed?confirmed.body.elapsedMs+' ms':'—';
 const rows=s.signals.filter(signal=>{const q=s.feed.quotes[signal.pair];return signal.timeframe===selectedTf&&(signal.stream==='SIMULATION'||q&&Number.isFinite(q.last)&&Number.isSafeInteger(q.at)&&q.at<=s.now&&s.now-q.at<=10000);});
 $('#signal-rows').replaceChildren(...(rows.length?rows.map(signal=>{
  const tr=node('tr'),pair=node('td',signal.pair);pair.append(node('small',signal.stream==='SIMULATION'?'SYNTHETIC FIXTURE':'LIVE PUBLIC · '+signal.timeframe));
  const dir=node('td');dir.append(node('span',signal.direction,'direction '+signal.direction));
  const entry=node('td',number(signal.entry));entry.append(node('small',number(signal.sl)));
  const tp=node('td',number(signal.tp1));tp.append(node('small',number(signal.tp2)));
  const conf=node('td',signal.confidence+'/10');conf.append(node('small',signal.confirmations.length+' confirmations'));
  const reason=node('td',signal.reason.replaceAll('_',' '));reason.append(node('small',signal.candleTime?new Date(signal.candleTime*1000).toISOString():new Date(signal.timestamp).toISOString()));
  tr.append(pair,dir,entry,tp,conf,reason);return tr;
 }):[(()=>{const tr=node('tr'),td=node('td','No evaluated '+selectedTf+' signal yet. Missing or unverified data means NO-TRADE.','empty');td.colSpan=6;tr.append(td);return tr;})()]));
 const p=s.position;
 if(p){$('#position-detail').replaceChildren(node('span','▤'),node('h3',p.pair+' '+p.direction+' · '+p.status+' · SYNTHETIC'),node('p',`${number(p.units)} modeled units · Entry ${number(p.entry)}\nSL ${number(p.sl)} / TP1 ${number(p.tp1)} / TP2 ${number(p.tp2)}`));}
 else $('#position-detail').replaceChildren(node('span','▤'),node('h3','No active synthetic order'),node('p','No fabricated fills, balances from brokers, or win rates.'));
 $('#event-count').textContent=s.events.length+' RECENT EVENTS';
 $('#event-list').replaceChildren(...[...s.events].reverse().slice(0,40).map(e=>{
  const row=node('div',undefined,'event');row.append(node('time',new Date(e.at).toISOString().slice(11,19)),node('strong',e.type));
  const body=e.body;const summary=body.reason||body.stream||body.pair||body.version||'';
  row.append(node('span',`#${e.seq} ${summary}${body.synthetic?' · SYNTHETIC':''}${body.elapsedMs!==undefined?' · '+body.elapsedMs+'ms':''}`));return row;
 }));
 renderChart();
}
function renderChart(){
 if(!state)return;let rows=state.feed.candles?.[selectedTf]||[];
 const q=state.feed.quotes.XAUUSD;
 if(!q||!Number.isFinite(q.last)||!Number.isSafeInteger(q.at)||q.at>state.now||state.now-q.at>10000)rows=[];
 const chart=$('#price-chart');chart.replaceChildren();$('#chart-empty').hidden=rows.length===0?false:true;chart.hidden=rows.length===0;
 if(q&&rows.length)$('#quote-detail').textContent=`Public last: ${number(q.last)} · ${new Date(q.at).toISOString()} · bid/ask and volume unavailable`;
 if(!rows.length){$('#quote-detail').textContent='Fresh public quote/candles unavailable. Previous chart withdrawn; no inferred prices.';return;}
 const min=Math.min(...rows.map(r=>r.low)),max=Math.max(...rows.map(r=>r.high)),span=max-min||1;
 const y=v=>190-(v-min)/span*170;const width=720/rows.length;
 for(const [i,r] of rows.entries()){
  const x=20+i*width,color=r.close>=r.open?'#68c6a4':'#ec8790';
  const line=document.createElementNS('http://www.w3.org/2000/svg','line');
  for(const [k,v] of Object.entries({x1:x,x2:x,y1:y(r.high),y2:y(r.low),stroke:color}))line.setAttribute(k,v);chart.append(line);
  const rect=document.createElementNS('http://www.w3.org/2000/svg','rect');
  for(const [k,v] of Object.entries({x:x-width*.3,y:Math.min(y(r.open),y(r.close)),width:width*.6,height:Math.max(1,Math.abs(y(r.close)-y(r.open))),fill:color}))rect.setAttribute(k,v);chart.append(rect);
 }
}
async function refresh(){
 if(refreshing)return;refreshing=true;
 try{const response=await fetch('/api/v2/status',{cache:'no-store',headers:authHeaders(),signal:AbortSignal.timeout(8000)});if(!response.ok)throw Error();const next=await response.json();if(!Number.isSafeInteger(next.now)||next.now>Date.now()+1000||Date.now()-next.now>10000)throw Error('STALE_RUNTIME');render(next);}
 catch{csrf=null;state=null;renderMarketEvidence(document,null,$('#market-evidence-tf').value);withdrawDashboard(document);$('#connection').textContent='Runtime unavailable';$('#connection-dot').style.background='var(--red)';$('#system-state').textContent='UNKNOWN';$('#authorize').disabled=true;notice('Connection lost. No new command will be sent. Check the local runtime; do not retry uncertain orders.',true);}
 finally{refreshing=false;}
}
$('#authorize-check').addEventListener('change',()=>{$('#authorize').disabled=!$('#authorize-check').checked||!csrf||state?.halted||state?.analysisPaused||!!state?.session;});
$('#authorize').addEventListener('click',async()=>{
 $('#authorize').disabled=true;
 try{await command('simulation',{confirmation:'AUTHORIZE SYNTHETIC AUTOMATION'});$('#authorize-check').checked=false;notice('One synthetic session authorized for 60 seconds. Broker DEMO and REAL remain OFF.');}
 catch(e){notice(e.message,true);}finally{await refresh();}
});
$('#halt').addEventListener('click',async()=>{try{await command('halt',{});notice('Durable halt recorded. No automatic liquidation. No reset endpoint.');}catch(e){notice(e.message,true);}});
$('#account-preference').addEventListener('change',()=>renderWorkflow(document,state));
$('#real-mode').addEventListener('click',()=>notice('REAL remains read-only. DEMO acceptance never unlocks REAL execution. No REAL adapter exists.',true));
$('#sim-mode').addEventListener('click',()=>notice('SIMULATION uses built-in fixtures. It is not broker DEMO and does not count toward the seven-day gate.'));
$('#close-all').addEventListener('click',()=>$('#close-dialog').showModal());$('#cancel-close').addEventListener('click',()=>$('#close-dialog').close());
$('#confirm-close').addEventListener('click',async()=>{try{await command('close-all',{confirmation:'CLOSE ALL SYNTHETIC POSITIONS'});notice('Synthetic close confirmed and durable halt recorded. No broker action.');}catch(e){notice(e.message,true);}finally{$('#close-dialog').close();}});
for(const button of document.querySelectorAll('[data-tf]'))button.addEventListener('click',()=>{selectedTf=button.dataset.tf;for(const b of document.querySelectorAll('[data-tf]'))b.classList.toggle('active',b===button);if(state)render(state);});
setInterval(()=>{$('#clock').textContent=new Date().toISOString().slice(11,19)+' UTC';},1000);
await refresh();setInterval(refresh,1500);

$('#market-evidence-tf').addEventListener('change',()=>renderMarketEvidence(document,state?.marketAnalysis,$('#market-evidence-tf').value,state?.now??Date.now()));
