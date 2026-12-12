import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {commandAssessment,commandChartEvidence,commandSystemModel,normalizeCommandWatchlist,COMMAND_DEFAULTS,COMMAND_TIMEFRAMES} from '../../src/snipercommandmodel.js';
import {mountSniperCommand} from '../../src/snipercommand.js';
import {mountSniperAnalysis} from '../../src/sniperanalysisui.js';
import {installReadOnlyControls} from '../../src/releasepolicy.js';
const NOW=1800000000000;
const reading=(more={})=>({symbol:'EUR/USD',signal:'BUY',confidence:80,entry:100,stop_loss:99,tp1:103,source:'Synthetic unit-test fixture, NOT live',latest_candle_time:NOW/1000-60,candle_current:true,mtf_signal:'BUY_CONFIRMED',...more});
const candles=(tf='M5')=>{const step={M1:60,M5:300,M15:900,H1:3600,H4:14400,D1:86400}[tf],end=Math.floor(NOW/1000/step)*step;return Array.from({length:260},(_,i)=>{const p=100+i*.02+Math.sin(i)*.1;return {time:end-(259-i)*step,open:p,high:p+.2,low:p-.2,close:p+.05,volume:i+1};});};
test('watchlist is supported-only, deduplicated, bounded and preserves intentional empty lists',()=>{
 assert.deepEqual(normalizeCommandWatchlist(['EUR/USD','unknown','EUR/USD'],COMMAND_DEFAULTS),['EUR/USD']);
 assert.deepEqual(normalizeCommandWatchlist([],COMMAND_DEFAULTS),[]);assert.deepEqual(normalizeCommandWatchlist(null,COMMAND_DEFAULTS),COMMAND_DEFAULTS);
});
for(const more of [{error:'NO_DATA'},{latest_candle_time:null},{latest_candle_time:NOW/1000-301},{latest_candle_time:NOW/1000+1},{model:'technical-daily',latest_candle_time:NOW/1000-86400}])test('absent, future or stale signals fail closed: '+JSON.stringify(more),()=>{
 const a=commandAssessment(reading(more),NOW);assert.equal(a.signal,'WAIT');assert.equal(a.available,false);assert.equal(a.entry,null);assert.equal(a.score,null);
});
test('assessment and ranking reuse the existing signal, do not override it with chart bias, require minimum RR',()=>{
 const a=commandAssessment(reading(),NOW);assert.equal(a.signal,'BUY');assert.equal(a.entry,100);assert.equal(a.rr,3);assert.equal(a.score,94);assert.match(a.rankingReason,/not a probability/);
 for(const more of [{signal:'WAIT'},{tp1:101},{stop_loss:102},{entry:'100'},{tp1:Infinity}])assert.equal(commandAssessment(reading(more),NOW).entry,null);
});
for(const tf of COMMAND_TIMEFRAMES)test(tf+' validated candles produce overlays and indicators, stale/corrupt evidence is withheld',()=>{
 const rows=candles(tf),e=commandChartEvidence('EUR/USD',tf,rows,NOW/1000);
 assert.equal(e.status,'AVAILABLE');assert.ok(e.rows.length>=259);assert.ok(e.rows.every(c=>c.time+({M1:60,M5:300,M15:900,H1:3600,H4:14400,D1:86400}[tf])<=NOW/1000));
 assert.ok(e.lines.some(l=>l.name==='EMA 200'));assert.ok(e.lines.some(l=>l.name==='SMA 50'));assert.ok(e.lines.some(l=>l.name==='BB upper'));assert.equal(typeof e.indicators.rsi,'number');
 assert.equal(commandChartEvidence('EUR/USD',tf,rows,NOW/1000+Math.max(50000,({M1:60,M5:300,M15:900,H1:3600,H4:14400,D1:86400}[tf])*3+61)).status,'UNAVAILABLE');
 assert.equal(commandChartEvidence('EUR/USD',tf,rows.map((c,i)=>i===5?{...c,high:0}:c),NOW/1000).status,'UNAVAILABLE');
});
for(const mode of ['real','demo',null])test('verified mode '+mode+' is independent from transport and cannot claim cloud MT5',()=>{
 const status={broker:'CONNECTED',mode,snapshotAt:NOW/1000,transport:'CONNECTED'};
 const model=commandSystemModel({status,now:NOW/1000});assert.equal(model.mode,mode?mode.toUpperCase():'UNKNOWN');
 assert.equal(commandSystemModel({status,hosted:true,now:NOW/1000}).mode,'UNKNOWN');
 assert.equal(commandSystemModel({status:{...status,snapshotAt:NOW/1000-46},now:NOW/1000}).mode,'UNKNOWN');
});
test('Deriv identity is explicit, fresh, allowlisted; runtime mismatch is not concealed',()=>{
 const input={hosted:true,now:NOW/1000,deriv:{authenticated:true,environment:'real',observedAt:NOW/1000,token:'SECRET'},apiRuntime:{ok:true,runtime:'local',analysisOnly:true}};
 const m=commandSystemModel(input);assert.equal(m.mode,'REAL');assert.equal(m.agreement,'MISMATCH');assert.ok(!JSON.stringify(m).includes('SECRET'));
 assert.equal(commandSystemModel({...input,deriv:{...input.deriv,environment:null}}).mode,'UNKNOWN');
 assert.equal(commandSystemModel({...input,deriv:{...input.deriv,observedAt:NOW/1000-46}}).mode,'UNKNOWN');
});
function fixture({stored={},forbidCanvas=false,denyStorage=false,scanSignals=null,signalRequest=null,getHosted=()=>false,overviewTimers={},fetchCandles=async(s,tf)=>({candles:candles(tf),source:'SYNTHETIC TEST FIXTURE — NOT LIVE'}),data={}}={}){
 const dom=new JSDOM(`<header class="topbar"><button id="hamburger"></button><div class="notif-bell-wrap"></div><button id="themeBtn"></button></header><section id="view-automation"><h1>Legacy duplicate</h1><section id="sniperReadOnlyAnalysis"><select id="sniperAnalysisSymbol">${COMMAND_DEFAULTS.map(s=>`<option>${s}</option>`).join('')}</select><button data-analysis="run"></button><span data-analysis="state"></span><p data-analysis="status"></p><div data-analysis="result"></div></section><div id="sniperReadOnlyDiagnostics"><pre data-readonly-diagnostics></pre></div><button id="sniperDemoExecute"></button><input id="sniperExecToggle" type="checkbox"></section>`,{url:'https://fixture.invalid'});
 const doc=dom.window.document;dom.window.HTMLCanvasElement.prototype.getContext=()=>{if(forbidCanvas)throw new Error('Hidden canvas must not render');return null;};
 const storage=dom.window.localStorage;storage.setItem('aurum_sniper_command_v1',JSON.stringify(stored));storage.setItem('aurum_sniper_v2',JSON.stringify({emergencyHalted:true,privateSetting:'preserve'}));
 const select=doc.getElementById('sniperAnalysisSymbol');let scope='one',time=NOW;
 const commandStorage=denyStorage?{getItem:storage.getItem.bind(storage),setItem(){throw new Error('Storage denied');}}:storage;
 const lock=installReadOnlyControls(doc);const legacy=mountSniperAnalysis({root:doc.getElementById('sniperReadOnlyAnalysis'),select,scan:async()=>[],now:()=>time});
 const controller=mountSniperCommand({view:doc.getElementById('view-automation'),select,analysis:legacy,getReadings:()=>data,scanSignals,signalRequest,getHosted,overviewTimers,onScanResult:r=>{data[r.symbol]=r;},fetchCandles,getScope:()=>scope,storage:commandStorage,now:()=>time});
 const q=k=>doc.querySelector(`[data-cc="${k}"]`);
 return {dom,doc,storage,select,controller,q,data,setScope:s=>scope=s,setTime:t=>time=t,close(){controller.dispose();legacy.dispose();lock();dom.window.close();}};
}
test('persisted market selection, timeframe, watchlist, and unrelated STOP/settings survive mount',async()=>{
 const calls=[],f=fixture({stored:{watchlist:['EUR/USD','US100'],symbol:'US100',timeframe:'H4'},fetchCandles:async(s,tf)=>{calls.push([s,tf]);return {candles:candles(tf),source:'SYNTHETIC fixture'};}});
 try{assert.equal(f.select.value,'US100');assert.equal(f.q('symbol').textContent,'US100');assert.equal(f.q('markets').children.length,2);await f.controller.refresh();assert.deepEqual(calls,[['US100','H4']]);assert.equal(f.storage.getItem('aurum_sniper_v2'),JSON.stringify({emergencyHalted:true,privateSetting:'preserve'}));assert.equal(f.doc.getElementById('sniperExecToggle').disabled,true,'automation arm stays locked');}finally{f.close();}
});
test('scanner selection, search, add/remove and tab keyboard navigation are functional',async()=>{
 const f=fixture();try{
 f.controller.select('EUR/USD');await Promise.resolve();assert.equal(f.select.value,'EUR/USD');assert.equal(f.q('symbol').textContent,'EUR/USD');
 const search=f.doc.getElementById('ccMarketSearch');search.value='US100';search.dispatchEvent(new f.dom.window.Event('input'));assert.equal(f.q('markets').children.length,1);
 f.q('markets').querySelector('.cc-remove').click();assert.ok(!JSON.parse(f.storage.getItem('aurum_sniper_command_v1')).watchlist.includes('US100'));
 f.doc.getElementById('ccAddMarket').value='US100';f.q('add').click();assert.ok(JSON.parse(f.storage.getItem('aurum_sniper_command_v1')).watchlist.includes('US100'));
 const tab=f.doc.querySelector('[data-tab="0"]');tab.dispatchEvent(new f.dom.window.KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));assert.equal(f.doc.querySelector('[data-tab="1"]').getAttribute('aria-selected'),'true');
 }finally{f.close();}
});
test('late chart data for a previous selection never overwrites selected chart or assessment',async()=>{
 let resolve;const f=fixture({fetchCandles:()=>new Promise(r=>resolve=r)});try{
 const first=f.controller.refresh();f.controller.select('EUR/USD');const lastResolve=resolve;
 f.controller.select('US100');lastResolve({candles:candles(),source:'old test response'});await Promise.resolve();await Promise.resolve();assert.equal(f.q('symbol').textContent,'US100');assert.equal(f.q('price').textContent,'—');
 resolve({candles:[],source:'test'});void first;
 }finally{f.close();}
});
test('missing data, stale transition and account scope changes keep the single assessment fail-closed',async()=>{
 const f=fixture({data:{'EUR/USD':reading()},stored:{symbol:'EUR/USD'}});try{
 f.controller.sync();assert.equal(f.q('signal').textContent,'BUY');await f.controller.refresh();assert.notEqual(f.q('price').textContent,'—');
 f.setTime(NOW+600000);f.controller.sync();assert.equal(f.q('signal').textContent,'WAIT');assert.equal(f.q('price').textContent,'—');assert.equal(f.q('entry').textContent,'—');
 delete f.data['EUR/USD'];f.setScope('two');f.controller.sync();assert.equal(f.q('signal').textContent,'WAIT');
 assert.equal(f.doc.querySelectorAll('#sniperCommandCentre .cc-assessment').length,1);assert.equal(f.doc.querySelectorAll('#sniperCommandCentre [data-analysis="run"]').length,1);assert.equal(f.doc.querySelectorAll('#sniperCommandCentre select').length,2);assert.ok(f.select.closest('[hidden]'));assert.equal(f.doc.getElementById('sniperReadOnlyAnalysis').querySelector('[data-analysis="run"]').hidden,false);assert.equal(f.doc.querySelectorAll('#sniperReadOnlyAnalysis > :not([hidden])').length,1);
 assert.equal(f.doc.querySelectorAll('#sniperCommandCentre [data-readonly-execution]').length,0);
 }finally{f.close();}
});
test('drawer is keyboard dismissible, diagnostics collapse by default, and shared header tools restore on navigation',()=>{
 const f=fixture();try{f.q('open').click();assert.equal(f.q('scanner').dataset.open,'true');f.q('close').dispatchEvent(new f.dom.window.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));assert.equal(f.q('scanner').dataset.open,'false');assert.equal(f.doc.querySelector('.cc-diagnostics').open,false);f.controller.setActive(true);assert.ok(f.q('tools').contains(f.doc.getElementById('hamburger')));f.controller.setActive(false);assert.ok(f.doc.querySelector('.topbar').contains(f.doc.getElementById('hamburger')));}finally{f.close();}
});
test('intentional empty watchlists survive reload and storage failure is explicit, not destructive',()=>{
 const f=fixture({stored:{watchlist:[]}});try{assert.equal(f.q('markets').children.length,0);f.storage.setItem('other','preserved');f.doc.getElementById('ccAddMarket').value='US100';f.q('add').click();assert.equal(f.storage.getItem('other'),'preserved');}finally{f.close();}
});

test('hidden or unmeasured chart does not access canvas during startup or asynchronous refresh',async()=>{
 const f=fixture({forbidCanvas:true});try{await f.controller.refresh();f.controller.sync();assert.notEqual(f.q('price').textContent,'—');}finally{f.close();}
});
test('storage denial is surfaced without changing STOP or other settings',()=>{
 const f=fixture({denyStorage:true});try{const before=f.storage.getItem('aurum_sniper_v2');f.doc.getElementById('ccAddMarket').value='US100';f.q('markets').querySelector('.cc-remove').click();assert.match(f.q('storage').textContent,/unavailable/);assert.equal(f.storage.getItem('aurum_sniper_v2'),before);}finally{f.close();}
});

test('assessment structure is supplied swing context only and expires with its timeframe proof',()=>{
 const proof={timeframes:[{timeframe:'M5',status:'AVAILABLE',latestClosedAt:NOW/1000-300,trend:'UPTREND',levels:{support:[99],resistance:[104]}}]};
 const a=commandAssessment(reading({indicator_proof:proof}),NOW);assert.equal(a.structure,'SWING LEVEL CONTEXT');assert.equal(a.trend,'UPTREND');
 proof.timeframes[0].latestClosedAt=NOW/1000-700;assert.equal(commandAssessment(reading({indicator_proof:proof}),NOW).structure,'UNAVAILABLE');
});
test('last successfully verified account update is retained as not current, and cleared on scope change',()=>{
 const f=fixture();try{f.controller.updateSystem({status:{broker:'CONNECTED',mode:'real',snapshotAt:NOW/1000},now:NOW/1000});assert.match(f.q('snapshot').textContent,/UTC/);
 f.controller.updateSystem({status:{broker:'STALE',mode:null,snapshotAt:NOW/1000},now:NOW/1000+46});assert.match(f.q('snapshot').textContent,/not current/);assert.equal(f.q('mode').textContent,'UNKNOWN');
 f.setScope('another account');f.controller.updateSystem({status:{},now:NOW/1000+47});assert.equal(f.q('snapshot').textContent,'No successful update');}finally{f.close();}
});

test('existing analysis root/button selector stays functional without a proxy or duplicate action',async()=>{
 const f=fixture();try{const button=f.doc.querySelector('#sniperReadOnlyAnalysis [data-analysis="run"]');assert.ok(button);assert.ok(f.q('runSlot').contains(button));assert.equal(f.doc.querySelectorAll('[data-analysis="run"]').length,1);button.click();await new Promise(r=>setTimeout(r,5));assert.equal(f.doc.querySelector('[data-analysis="state"]').textContent,'UNAVAILABLE');assert.equal(button.disabled,false);}finally{f.close();}
});

test('automatic all-supported scanner publishes source-labelled signals while trading stays locked',async()=>{
 const calls=[],f=fixture({stored:{watchlist:['EUR/USD']},scanSignals:async ss=>{calls.push(...ss);return ss.map(symbol=>reading({symbol,source:'Synthetic scanner fixture — NOT LIVE'}));}});
 try{
  Object.defineProperty(f.doc,'hidden',{value:false,configurable:true});
  assert.equal(f.q('scanToggle').getAttribute('aria-checked'),'false');assert.equal(calls.length,0);
  const all=f.doc.querySelector('[name="ccScanScope"][value="ALL_SUPPORTED"]');all.checked=true;all.dispatchEvent(new f.dom.window.Event('change'));
  f.q('scanToggle').click();for(let i=0;i<100;i++)await Promise.resolve();
  assert.deepEqual(new Set(calls),new Set(COMMAND_DEFAULTS));assert.equal(f.q('markets').children.length,COMMAND_DEFAULTS.length);
  assert.equal(f.q('scanToggle').getAttribute('aria-checked'),'true');assert.match(f.q('markets').textContent,/Synthetic scanner fixture/);
  // The scanner is analysis: it publishes and never arms. What must stay locked is
  // the automation arm/loop, and the controller must record itself halted.
  assert.equal(f.doc.getElementById('sniperExecToggle').disabled,true);
  assert.equal(JSON.parse(f.storage.getItem('aurum_sniper_v2')).emergencyHalted,true);
  f.setTime(NOW+600000);f.controller.sync();assert.equal(f.q('signal').textContent,'WAIT');
  f.controller.setActive(false);assert.equal(f.q('scanToggle').getAttribute('aria-checked'),'false');
 }finally{f.close();}
});
test('automatic scanner is OFF after remount and stops when the document is hidden',async()=>{
 const f=fixture({scanSignals:async ss=>ss.map(symbol=>reading({symbol}))});try{
  Object.defineProperty(f.doc,'hidden',{value:false,configurable:true});f.q('scanToggle').click();for(let i=0;i<80;i++)await Promise.resolve();
  Object.defineProperty(f.doc,'hidden',{value:true,configurable:true});f.doc.dispatchEvent(new f.dom.window.Event('visibilitychange'));
  assert.equal(f.controller.autoScan.status().enabled,false);assert.equal(f.controller.autoScan.status().reason,'PAGE_HIDDEN');
  f.q('scanToggle').click();assert.equal(f.controller.autoScan.status().enabled,false);
  assert.equal(JSON.parse(f.storage.getItem('aurum_sniper_command_v1')).autoScan,undefined);
 }finally{f.close();}
});
test('automatic analysis refreshes the selected chart without clicking Analyze',async()=>{
 const charts=[],f=fixture({stored:{watchlist:['EUR/USD'],symbol:'EUR/USD'},scanSignals:async ss=>ss.map(symbol=>reading({symbol,indicator_proof:{notice:'SYNTHETIC automatic proof',timeframes:[]}})),fetchCandles:async(s,tf)=>{charts.push([s,tf]);return {candles:candles(tf),source:'SYNTHETIC AUTOMATIC CHART'};}});
 try{
  Object.defineProperty(f.doc,'hidden',{value:false,configurable:true});f.q('scanToggle').click();
  for(let i=0;i<150;i++)await Promise.resolve();
  assert.deepEqual(charts,[['EUR/USD','M5']]);assert.match(f.q('canvas').getAttribute('aria-label'),/validated closed candles/);
  assert.match(f.q('source').textContent,/SYNTHETIC AUTOMATIC CHART/);assert.ok(f.data['EUR/USD'].indicator_proof);
  assert.equal(f.doc.getElementById('sniperExecToggle').disabled,true,'automation arm stays locked');
 }finally{f.close();}
});
test('stop during automatic chart request discards both the late chart and scan publication',async()=>{
 let resolve;const f=fixture({stored:{watchlist:['EUR/USD'],symbol:'EUR/USD'},scanSignals:async ss=>ss.map(symbol=>reading({symbol})),fetchCandles:()=>new Promise(r=>resolve=r)});
 try{
  Object.defineProperty(f.doc,'hidden',{value:false,configurable:true});f.q('scanToggle').click();
  for(let i=0;i<100;i++)await Promise.resolve();assert.equal(typeof resolve,'function');
  f.q('scanToggle').click();assert.equal(f.controller.autoScan.status().enabled,false);assert.equal(f.controller.autoScan.start(),false);
  resolve({candles:candles(),source:'SYNTHETIC LATE CHART'});for(let i=0;i<100;i++)await Promise.resolve();
  assert.doesNotMatch(f.q('canvas').getAttribute('aria-label'),/validated closed candles/);assert.equal(f.data['EUR/USD'],undefined);
  assert.equal(f.controller.autoScan.status().inFlight,0);
 }finally{f.close();}
});
test('stopping before signal completion prevents the automatic chart stage from starting',async()=>{
 let resolve;let charts=0;const f=fixture({stored:{watchlist:['EUR/USD'],symbol:'EUR/USD'},scanSignals:()=>new Promise(r=>resolve=r),fetchCandles:async()=>{charts++;return {};}});
 try{
  Object.defineProperty(f.doc,'hidden',{value:false,configurable:true});f.q('scanToggle').click();for(let i=0;i<50;i++)await Promise.resolve();
  f.controller.autoScan.stop();resolve([reading()]);for(let i=0;i<100;i++)await Promise.resolve();assert.equal(charts,0);assert.equal(f.data['EUR/USD'],undefined);
 }finally{f.close();}
});

// Synthetic display integration only: no provider/broker or financial writes.
const flushOverview=async()=>{for(let i=0;i<150;i++)await Promise.resolve();};
const overviewTimers=()=>{let id=0;const timers=new Map();return {timers,setTimeoutImpl:(fn,ms)=>{timers.set(++id,{fn,ms});return id;},clearTimeoutImpl:key=>timers.delete(key)};};
test('automatic scanner rotates actual overview, chart and assessment through ranked fresh signals; manual inspection pauses',async()=>{
 const clock=overviewTimers(),calls=[],f=fixture({overviewTimers:clock,stored:{symbol:'XAU/USD',watchlist:['EUR/USD','US100','GBP/USD']},scanSignals:async ss=>ss.map(symbol=>reading({symbol,signal:symbol==='GBP/USD'?'WAIT':'BUY',confidence:symbol==='US100'?90:80})),fetchCandles:async(s,tf)=>{calls.push(s);return {candles:candles(tf),source:'SYNTHETIC ROTATION TEST'};}});
 try{
  Object.defineProperty(f.doc,'hidden',{value:false,configurable:true});f.controller.setActive(true);f.q('scanToggle').click();await flushOverview();
  assert.ok(['EUR/USD','US100'].includes(f.q('symbol').textContent));const first=f.q('symbol').textContent;
  f.setTime(NOW+8000);f.controller.sync();await flushOverview();assert.notEqual(f.q('symbol').textContent,first);assert.notEqual(f.q('symbol').textContent,'GBP/USD');
  assert.match(f.q('canvas').getAttribute('aria-label'),new RegExp(f.q('symbol').textContent));assert.match(f.q('overviewStatus').textContent,/2 · .*BUY/);assert.equal(f.q('signal').textContent,'BUY');
  assert.ok(calls.includes('EUR/USD')&&calls.includes('US100'));assert.equal(JSON.parse(f.storage.getItem('aurum_sniper_command_v1')).symbol,'XAU/USD');
  await f.controller.select('GBP/USD');assert.equal(f.q('overviewToggle').textContent,'Resume overview');f.setTime(NOW+16000);f.controller.sync();assert.equal(f.q('symbol').textContent,'GBP/USD');
  f.q('overviewToggle').click();await flushOverview();assert.notEqual(f.q('symbol').textContent,'GBP/USD');f.q('overviewNext').click();await flushOverview();
  f.setTime(NOW+600000);f.controller.sync();await flushOverview();assert.match(f.q('overviewStatus').textContent,/No fresh validated/);assert.equal(f.q('signal').textContent,'WAIT');assert.equal(clock.timers.size,0);
  assert.equal(f.doc.getElementById('sniperExecToggle').disabled,true,'automation arm stays locked');assert.equal(JSON.parse(f.storage.getItem('aurum_sniper_v2')).emergencyHalted,true);
 }finally{f.close();assert.equal(clock.timers.size,0);}
});
test('leaving or hiding view during automatic overview chart request rejects late candle publication',async()=>{
 for(const reason of ['hidden','navigation','stop']){
  let resolve;const clock=overviewTimers(),f=fixture({overviewTimers:clock,stored:{symbol:'XAU/USD',watchlist:['EUR/USD']},scanSignals:async ss=>ss.map(symbol=>reading({symbol})),fetchCandles:()=>new Promise(r=>resolve=r)});
  try{Object.defineProperty(f.doc,'hidden',{value:false,configurable:true});f.controller.setActive(true);f.q('scanToggle').click();await flushOverview();assert.equal(f.q('symbol').textContent,'EUR/USD');assert.equal(typeof resolve,'function');
   if(reason==='hidden'){Object.defineProperty(f.doc,'hidden',{value:true,configurable:true});f.doc.dispatchEvent(new f.dom.window.Event('visibilitychange'));}else if(reason==='navigation')f.controller.setActive(false);else f.q('scanToggle').click();
   resolve({candles:candles(),source:'SYNTHETIC LATE OVERVIEW'});await flushOverview();assert.equal(f.q('price').textContent,'—');assert.equal(clock.timers.size,0);
  }finally{f.close();}
 }
});
test('continuous backend signals drive overview rotation without becoming canonical assessment or execution candidates',async()=>{
 let stream;const clock=overviewTimers(),calls=[];
 const config={enabled:true,revision:1,symbols:['EUR/USD','US100'],timeframes:['M1'],intervalMs:30000};
 const signals=['EUR/USD','US100'].map((symbol,i)=>({id:'synthetic-'+i,revision:1,symbol,timeframe:'M1',side:'BUY',status:'ACTIVE',mode:'SIGNALS_ONLY',executionEligible:false,source:'SYNTHETIC BACKEND DISPLAY TEST',entry:100,stop_loss:99,tp1:102.1,tp2:103,rr:2.1,candleCloseAt:NOW-30000,lastEvaluatedAt:NOW-30000,expiresAt:NOW+150000}));
 const f=fixture({overviewTimers:clock,stored:{symbol:'XAU/USD'},signalRequest:async path=>path.endsWith('/snapshot')?Response.json({cursor:2,signals,active:signals,config}):new Response(new ReadableStream({start(c){stream=c;}}),{headers:{'content-type':'text/event-stream'}}),fetchCandles:async(s,tf)=>{calls.push(s);return {candles:candles(tf),source:'SYNTHETIC BACKEND CHART'};}});
 try{Object.defineProperty(f.doc,'hidden',{value:false,configurable:true});f.controller.setActive(true);await flushOverview();
  // Stream CONNECTED is established by first event, not a successful snapshot alone.
  stream.enqueue(new TextEncoder().encode('event: heartbeat\ndata: {}\n\n'));await flushOverview();assert.equal(f.q('symbol').textContent,'EUR/USD');
  assert.equal(f.q('signal').textContent,'WAIT');assert.deepEqual(f.data,{});assert.match(f.q('overviewStatus').textContent,/Continuous signal service/);
  f.setTime(NOW+8000);f.controller.sync();await flushOverview();assert.equal(f.q('symbol').textContent,'US100');assert.deepEqual(calls,['EUR/USD','US100']);
  stream.enqueue(new TextEncoder().encode('id: 3\nevent: configuration\ndata: '+JSON.stringify({...config,revision:2,enabled:false})+'\n\n'));await flushOverview();assert.equal(clock.timers.size,0);assert.match(f.q('overviewStatus').textContent,/Waiting/);
  assert.equal(f.doc.getElementById('sniperExecToggle').disabled,true,'automation arm stays locked');
 }finally{f.close();}
});

test('web runtime shows browser-only scanning without probing local durable or paper services',async()=>{
 const calls=[],f=fixture({getHosted:()=>true,signalRequest:async(path)=>{calls.push(path);return new Response('{}',{status:501});},scanSignals:async ss=>ss.map(symbol=>reading({symbol}))});
 try{await flushOverview();assert.deepEqual(calls,[]);assert.equal(f.q('durableSignals').hidden,true);assert.equal(f.q('paperReplay').hidden,true);assert.equal(f.doc.querySelector('.cc-auto-scan').hidden,false);
  assert.match(f.q('scannerMode').textContent,/WEB · BROWSER-ONLY/);assert.match(f.q('scannerPrivacy').textContent,/No background cloud scanner or shared signal history/);assert.match(f.q('scannerPrivacy').textContent,/credentials and local scanner database are not connected/);
  Object.defineProperty(f.doc,'hidden',{value:false,configurable:true});f.controller.setActive(true);f.q('scanToggle').click();await flushOverview();assert.equal(f.controller.autoScan.status().enabled,true);
  Object.defineProperty(f.doc,'hidden',{value:true,configurable:true});f.doc.dispatchEvent(new f.dom.window.Event('visibilitychange'));assert.equal(f.controller.autoScan.status().enabled,false);assert.equal(f.controller.autoScan.status().reason,'PAGE_HIDDEN');
  Object.defineProperty(f.doc,'hidden',{value:false,configurable:true});f.doc.dispatchEvent(new f.dom.window.Event('visibilitychange'));assert.equal(f.controller.autoScan.status().enabled,false);assert.deepEqual(calls,[]);
 }finally{f.close();}
});
test('local runtime retains private continuous signal UI and actual unavailable-service feedback',async()=>{
 const calls=[],f=fixture({signalRequest:async(path)=>{calls.push(path);return new Response('{}',{status:503});}});
 try{await flushOverview();assert.match(f.q('scannerMode').textContent,/LOCAL · CONTINUOUS/);assert.match(f.q('scannerPrivacy').textContent,/history stay on this PC/);assert.match(f.q('durableSignals').textContent,/Durable scanner unavailable/);assert.ok(calls.includes('/api/sniper/signals/snapshot'));assert.equal(f.q('durableSignals').hidden,false);assert.equal(f.doc.querySelector('.cc-auto-scan').hidden,false);}finally{f.close();}
});
test('late local snapshot cannot hide browser scanner after hosted runtime detection',async()=>{
 let hosted=false,resolveSnapshot;const calls=[],f=fixture({getHosted:()=>hosted,signalRequest:async path=>{calls.push(path);if(path.endsWith('/snapshot'))return new Promise(r=>resolveSnapshot=r);return new Response('{}',{status:503});}});
 try{await flushOverview();assert.equal(typeof resolveSnapshot,'function');hosted=true;f.controller.sync();assert.match(f.q('scannerMode').textContent,/WEB · BROWSER-ONLY/);assert.equal(f.q('durableSignals').hidden,true);
  resolveSnapshot(Response.json({cursor:0,signals:[],active:[],config:{enabled:true,revision:1,symbols:['EUR/USD'],timeframes:['M1'],intervalMs:30000}}));await flushOverview();assert.equal(f.doc.querySelector('.cc-auto-scan').hidden,false);assert.equal(f.q('durableSignals').children.length,0);assert.ok(!calls.some(p=>p.includes('/events')));
 }finally{f.close();}
});
