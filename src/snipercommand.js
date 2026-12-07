import {createOverviewRotation,overviewCandidates} from './sniperoverview.js';
import {mountPaperReplayPanel} from './paperreplaypanel.js';
import {mountSniperSignalPanel} from './snipersignalpanel.js';
import {createSniperAutoScan} from './sniperautoscan.js';
import {candleDiagnostic} from './candlehealth.js';
import {commandAssessment,commandChartEvidence,commandSystemModel,normalizeCommandWatchlist,COMMAND_DEFAULTS,COMMAND_TIMEFRAMES} from './snipercommandmodel.js';
import {renderAnnotatedCandlestickChart} from './annotatedchart.js';
const STORE='aurum_sniper_command_v1';
const fmt=v=>typeof v==='number'&&Number.isFinite(v)?v.toLocaleString('en-US',{maximumFractionDigits:5}):'—';
const stamp=v=>typeof v==='number'&&v>0&&v<8.64e12?new Date(v*1000).toISOString().replace('T',' ').replace('.000Z',' UTC'):'No successful update';
const TABS=['Technical indicators','Price action','Multi-timeframe','Support / resistance','News & calendar','Volatility'];
/** Composes the existing read-only scanner and candle renderer. It cannot submit broker commands. */
export function mountSniperCommand({view,select,analysis,getReadings,fetchCandles,getScope=()=>'',getCalendar=()=>null,scanSignals=null,onScanResult=()=>{},signalRequest=null,getHosted=()=>false,storage=globalThis.localStorage,now=Date.now,overviewTimers={}}){
 if(!view||!select||!analysis)return null;
 view.querySelector('#sniperCommandCentre')?.remove();
 const doc=view.ownerDocument,Observer=doc.defaultView?.MutationObserver||globalThis.MutationObserver,root=doc.createElement('section');root.id='sniperCommandCentre';root.setAttribute('aria-label','Sniper Command Centre');
 root.innerHTML=`<header class="cc-head"><div><div class="cc-eyebrow">Shelricktech / intelligence workspace</div><h1>Sniper Command Centre</h1><div class="cc-muted">Observe the market. Validate the evidence. Stay in control.</div></div><div class="cc-head-meta"><span class="cc-chip" data-cc="runtime">RUNTIME UNKNOWN</span><span class="cc-chip" data-cc="build">BUILD UNKNOWN</span><span class="cc-chip cc-policy">ANALYSIS ONLY</span><span class="cc-muted" data-cc="notifications" role="status">Evidence pending</span><div class="cc-shell-tools" data-cc="tools"></div></div></header>
 <div class="cc-strip" aria-label="Authoritative connection status"><span>Broker<b data-cc="broker">No verified broker</b></span><span>Account mode<b data-cc="mode">UNKNOWN</b></span><span>Authentication<b data-cc="authentication">UNVERIFIED</b></span><span>Bridge<b data-cc="bridge">UNKNOWN</b></span><span>API / runtime agreement<b data-cc="api">UNAVAILABLE / UNVERIFIED</b></span><span>Last verified account update<b data-cc="snapshot">No successful update</b></span></div>
 <section class="cc-scanner-runtime" aria-label="Scanner runtime and privacy"><div><h2 data-cc="scannerMode">Checking scanner mode</h2><p class="cc-muted" data-cc="scannerPrivacy"></p></div><span class="cc-chip cc-policy">SIGNALS ONLY</span></section>
 <section class="cc-paper-replay" data-cc="paperReplay" aria-label="Isolated synthetic paper replay"></section>
 <section class="cc-durable-signals" data-cc="durableSignals" aria-label="Continuous analytical signals"></section>
 <section class="cc-auto-scan" aria-label="Automatic signal scanner"><div><h2>Automatic market scanner <span class="cc-chip">THIS TAB ONLY</span></h2><p class="cc-muted">Automatically refreshes signals and multi-timeframe evidence. Market overview cycles through fresh BUY/SELL markets every 8 seconds. Two markets at a time; next cycle 30 seconds after completion. Stops when this tab is hidden or closed, or you leave Sniper Entry. Restart manually after returning. Analysis only, not automatic trading.</p><div class="cc-scan-scope" role="group" aria-label="Scanner scope"><label><input type="radio" name="ccScanScope" value="WATCHLIST" checked> My watchlist</label><label><input type="radio" name="ccScanScope" value="ALL_SUPPORTED"> All supported markets</label></div></div><div class="cc-scan-actions"><button type="button" data-cc="scanToggle" role="switch" aria-checked="false">Automatic scanner OFF</button><p class="cc-muted" data-cc="scanStatus" role="status" aria-live="polite">OFF · start to request fresh analysis.</p><p class="cc-muted">Automatic trading unavailable · DEMO and REAL execution locked.</p></div></section>
 <div class="cc-grid"><aside class="cc-scanner" aria-label="Market scanner" data-cc="scanner"><div class="cc-section-head"><h2>Watchlist</h2><button class="cc-drawer-close" type="button" data-cc="close" aria-label="Close scanner">Close</button><span class="cc-muted" data-cc="count"></span></div><label class="cc-muted" for="ccMarketSearch">Search your markets</label><input id="ccMarketSearch" type="search" placeholder="Symbol or market name" autocomplete="off"><div data-cc="markets"></div><p class="cc-muted" data-cc="emptySearch" hidden>No matching markets.</p><div class="cc-add"><label class="cc-muted" for="ccAddMarket">Add a supported market</label><select id="ccAddMarket"></select><button type="button" data-cc="add">+ Add to watchlist</button></div><p class="cc-muted">Rank = fresh evidence (30) + MTF alignment (0–40) + confluence (0–30). Unavailable markets are not ranked. Automatic scans update the chosen scope. Unavailable data is not a signal; no profit prediction.</p><p class="cc-muted" data-cc="storage"></p></aside>
 <section class="cc-chart" aria-label="Validated market chart"><div class="cc-section-head"><div><div class="cc-eyebrow">Market overview</div><div class="cc-instrument" data-cc="symbol"></div><div class="cc-muted" data-cc="instrument"></div></div><div><div class="cc-chart-price" data-cc="price">—</div><div class="cc-muted">Last closed candle</div></div></div><button type="button" class="cc-drawer-toggle" data-cc="open" aria-controls="ccMarketScanner" aria-expanded="false">☰ Markets</button><div class="cc-overview-follow" aria-label="Signal-driven market overview"><div><strong>Signal-by-signal overview</strong><p class="cc-muted" data-cc="overviewStatus" role="status" aria-live="polite">Waiting for automatic scanner signals.</p></div><div><button type="button" data-cc="overviewToggle" aria-pressed="true">Pause overview</button><button type="button" data-cc="overviewNext" disabled>Next signal →</button></div></div><div class="cc-toolbar"><div class="cc-timeframes" role="group" aria-label="Chart timeframe">${COMMAND_TIMEFRAMES.map(t=>`<button type="button" data-tf="${t}" aria-pressed="${t==='M5'}">${t}</button>`).join('')}</div><div class="cc-zoom" role="group" aria-label="Chart navigation"><button type="button" data-cc="older" aria-label="Pan to older candles">←</button><button type="button" data-cc="zoomout" aria-label="Zoom out">−</button><button type="button" data-cc="zoomin" aria-label="Zoom in">+</button><button type="button" data-cc="latest">Latest</button></div></div><div class="cc-overlays" role="group" aria-label="Chart overlays">${['EMA 20','EMA 50','EMA 200','SMA 50','Bollinger','S/R','Volume'].map((n,i)=>`<label><input type="checkbox" data-overlay="${n}" ${i<3||n==='S/R'?'checked':''}>${n}</label>`).join('')}</div><div class="cc-canvas-wrap"><canvas data-cc="canvas" data-height="360" role="img" aria-label="No verified candles loaded"></canvas><div class="cc-empty" data-cc="chartEmpty"><div><span class="cc-empty-icon">⌁</span><strong data-cc="chartState">Waiting for verified candles</strong><div class="cc-muted" data-cc="chartReason">Switch on automatic analysis or analyze this market to request provider evidence.</div></div></div></div><div class="cc-provenance"><span data-cc="source">Source unavailable · no price inferred</span><span data-cc="candleTime">Time unknown</span></div><p class="cc-muted" data-cc="chartDetail">Closed candles only. Chart context never overrides the shared M1 / M5 / H1 assessment.</p></section>
 <aside class="cc-assessment" aria-label="Consolidated market assessment"><header class="cc-section-head"><h2>Market assessment</h2><span class="cc-muted">M1 / M5 / H1</span></header><div class="cc-signal-block"><div class="cc-signal" data-cc="signal" data-signal="WAIT" role="status">WAIT</div><div class="cc-quality" data-cc="quality">DATA UNAVAILABLE</div><div class="cc-metrics"><div class="cc-metric"><small>Confluence</small><strong data-cc="confidence">—</strong></div><div class="cc-metric"><small>Analytical RR</small><strong data-cc="rr">—</strong></div></div><div class="cc-muted">Confluence is not a win probability.</div></div><div class="cc-kv"><span>Trend · M5</span><span data-cc="trend">UNAVAILABLE</span><span>Structure</span><span data-cc="structure">UNAVAILABLE</span><span>MTF alignment</span><span data-cc="confirmation">UNVERIFIED</span><span>Entry reference</span><span data-cc="entry">—</span><span>Stop reference</span><span data-cc="sl">—</span><span>Target reference</span><span data-cc="target">—</span></div><div><h3>Reasoning & conflicts</h3><p class="cc-muted" data-cc="reason"></p><div class="cc-note" data-cc="conflict"></div></div><div class="cc-action" data-cc="action"><div data-cc="runSlot"></div><p class="cc-muted" data-cc="analysisStatus" role="status" aria-live="polite">No verified evidence yet.</p><div class="cc-muted" data-cc="analysisAt">No successful analysis</div></div></aside></div>
 <section class="cc-intelligence" aria-label="Market intelligence"><div class="cc-tabs" role="tablist" aria-label="Market intelligence tabs">${TABS.map((n,i)=>`<button type="button" role="tab" id="cc-tab-${i}" aria-controls="cc-evidence-panel" aria-selected="${i===0}" tabindex="${i===0?0:-1}" data-tab="${i}">${n}</button>`).join('')}</div><div class="cc-panel" id="cc-evidence-panel" role="tabpanel" aria-labelledby="cc-tab-0" tabindex="0"></div></section>
 <details class="cc-diagnostics"><summary>Connection & runtime diagnostics <span class="cc-muted">· read-only · sensitive identifiers excluded</span></summary><p class="cc-muted">Local MT5 requires the Windows bridge. Cloudflare cannot attest to a terminal on this computer. Broker authentication is not execution authorization.</p><div data-cc="diagnostics"></div><p class="cc-muted" data-cc="runtimeDetail"></p></details><footer class="cc-foot"><span>Reference analysis, not an instruction to trade. Broker execution remains locked; synthetic replay is separate.</span><span>Provider evidence only · missing data fails closed</span></footer>`;
 view.prepend(root);view.classList.add('command-mounted');
 const q=k=>root.querySelector(`[data-cc="${k}"]`),text=(k,v)=>{q(k).textContent=v;};
 const shellTools=[doc.getElementById('hamburger'),doc.querySelector('.notif-bell-wrap'),doc.getElementById('themeBtn')].filter(Boolean).map(node=>{const placeholder=doc.createComment('Sniper shared header tool');node.before(placeholder);return {node,placeholder};});
 let overview=null,viewActive=false,backendOverview={signals:[],connected:false,enabled:false,symbols:[]};
 const setActive=active=>{viewActive=active===true;if(!active)autoScan.stop('VIEW_LEFT');for(const {node,placeholder}of shellTools)if(active)q('tools').append(node);else placeholder.after(node);overview?.sync();};
 const scanner=q('scanner');scanner.id='ccMarketScanner';
 // Retain legacy hooks in a hidden compatibility root; one visible selector/refresh/assessment only.
 const legacy=doc.getElementById('sniperReadOnlyAnalysis'),run=legacy?.querySelector('[data-analysis="run"]');
 if(legacy){
  legacy.classList.add('cc-compat');legacy.hidden=false;
  // Keep the original controller root/button relationship; hide all obsolete presentation.
  for(const child of [...legacy.children])child.hidden=true;
  q('runSlot').append(legacy);
 }
 if(run){legacy.append(run);run.hidden=false;run.className='cc-primary';run.textContent='Analyze selected market';}
 const diagnostic=doc.getElementById('sniperReadOnlyDiagnostics');if(diagnostic){q('diagnostics').append(diagnostic);diagnostic.className='';}
 let settings={};try{settings=JSON.parse(storage.getItem(STORE)||'{}')||{};}catch{}
 const supported=[...select.options].map(o=>o.value),names=new Map([...select.options].map(o=>[o.value,o.textContent]));
 let watchlist=normalizeCommandWatchlist(settings.watchlist,supported);
 if(!Array.isArray(settings.watchlist)&&!watchlist.length)watchlist=normalizeCommandWatchlist(COMMAND_DEFAULTS,supported);
 let symbol=supported.includes(settings.symbol)?settings.symbol:select.value,tf=COMMAND_TIMEFRAMES.includes(settings.timeframe)?settings.timeframe:'M5';
 if(!Array.isArray(settings.watchlist)&&!watchlist.includes(symbol))watchlist.unshift(symbol);
 let scope=getScope(),version=0,rows=[],evidence=null,source=null,loading=false,tab=0,limit=80,offset=0,lastSystem=null,lastVerifiedUpdateAt=null,disposed=false,readings=new Map();
 let scanScope='WATCHLIST';
 const persist=()=>{try{storage.setItem(STORE,JSON.stringify({watchlist,symbol,timeframe:tf}));text('storage','Watchlist saved on this device.');autoScan.checkContext();}catch{text('storage','Device storage unavailable; changes last this session only.');}};
 const autoScan=createSniperAutoScan({scan:async(symbols,context)=>{
   const results=await scanSignals(symbols,context);
   if(context.isCurrent()&&symbols.includes(symbol)&&!loading)await loadChart(context);
   return results;
  },getScope,
  getSymbols:()=>scanScope==='ALL_SUPPORTED'?supported:watchlist,
  onResult:reading=>{readings.set(reading.symbol,reading);onScanResult(reading);paintAssessment();paintMarkets();paintTab();overview?.sync();},
  onState:status=>{
   overview?.sync();
   const toggle=q('scanToggle');toggle.setAttribute('aria-checked',String(status.enabled));
   toggle.textContent=status.enabled?'Stop automatic scanner':'Automatic scanner OFF';
   const messages={ACCOUNT_CHANGED:'Account changed — switch on again after verification.',SCOPE_CHANGED:'Market scope changed — switch on again.',SCAN_TIMEOUT:'Read timed out; waiting for pending reads before restart.',SCAN_FAILED:'Provider scan failed; no data inferred.',NO_MARKETS:'No markets selected.',WAIT_FOR_PENDING_READS:'Waiting for previous read requests to settle.',VIEW_LEFT:'Stopped after leaving Sniper Entry.',PAGE_HIDDEN:'Stopped while this tab was hidden.'};
   text('scanStatus',`${status.phase} · ${status.completed}/${status.total} checked · ${messages[status.reason]||status.reason.replaceAll('_',' ')}${status.lastCompletedAt?' · Last cycle '+new Date(status.lastCompletedAt).toISOString().slice(11,19)+' UTC':''}`);
  }
 });
 q('scanToggle').disabled=typeof scanSignals!=='function';
 if(typeof scanSignals!=='function')text('scanStatus','Scanner service unavailable.');
 q('scanToggle').onclick=()=>{if(doc.hidden){autoScan.stop('PAGE_HIDDEN');return;}if(autoScan.status().enabled)autoScan.stop();else autoScan.start();};
 for(const radio of root.querySelectorAll('[name="ccScanScope"]'))radio.onchange=()=>{autoScan.stop('SCOPE_CHANGED');scanScope=radio.value;paintMarkets();};
 overview=createOverviewRotation({getCandidates:()=>overviewCandidates({symbols:backendOverview.connected?backendOverview.symbols.filter(s=>supported.includes(s)):scanScope==='ALL_SUPPORTED'?supported:watchlist,readings,signals:backendOverview.signals,backend:backendOverview.connected,now:now()}),
  getSelected:()=>symbol,isActive:()=>viewActive&&!doc.hidden&&(backendOverview.connected?backendOverview.enabled:autoScan.status().enabled),isBusy:()=>loading,
  onSelect:(candidate,context)=>choose(candidate.symbol,{automatic:true,...context}),now,...overviewTimers,
  onState:state=>{q('overviewToggle').textContent=state.following?'Pause overview':'Resume overview';q('overviewToggle').setAttribute('aria-pressed',String(state.following));q('overviewNext').disabled=!state.active||state.count<2||state.busy;
   const detail=state.current?`${state.index+1}/${state.count} · ${state.current.symbol} ${state.current.side} · ${state.current.timeframe} · ${state.current.source}. `:'';
   const message=!state.following?'Paused for manual inspection. Resume to follow signals.':!state.active?'Waiting for automatic scanner signals.':!state.count?'No fresh validated BUY/SELL signals. No market is inferred.':state.count===1?'Only one fresh signal; waiting for other markets.':'Cycles every 8 seconds through fresh signal markets.';
   text('overviewStatus',detail+message+' Analysis only; no order authorization.');}
 });
 q('overviewToggle').onclick=()=>{if(overview.status().following)overview.pause();else overview.resume();};
 q('overviewNext').onclick=()=>overview.next();
 let signalPanel=null,paperPanel=null,hostedRuntime=null,runtimeGeneration=0;
 function syncRuntime(){
  const hosted=getHosted()===true;if(hostedRuntime===hosted)return;
  hostedRuntime=hosted;const generation=++runtimeGeneration;
  signalPanel?.dispose();paperPanel?.dispose();signalPanel=null;paperPanel=null;
  backendOverview={signals:[],connected:false,enabled:false,symbols:[]};
  q('durableSignals').replaceChildren();q('paperReplay').replaceChildren();
  q('durableSignals').hidden=true;q('paperReplay').hidden=true;root.querySelector('.cc-auto-scan').hidden=false;
  text('scannerMode',hosted?'WEB · BROWSER-ONLY SCANNING':'LOCAL · CONTINUOUS SERVICE + PRIVATE HISTORY');
  text('scannerPrivacy',hosted?'Web analysis runs only while this tab is visible in Sniper Entry. No background cloud scanner or shared signal history. Your PC’s MT5 connection, credentials and local scanner database are not connected to this web page. Start the browser scanner below.':'Continuous scanning and durable signal history stay on this PC while its Node service runs. Closing this page does not stop that service. Browser fallback below, when available, runs only in this tab. Local history is not shared with the web.');
  if(!hosted&&typeof signalRequest==='function'){
   q('durableSignals').hidden=false;q('paperReplay').hidden=false;
   signalPanel=mountSniperSignalPanel({root:q('durableSignals'),request:signalRequest,now,
    onSignalsChanged:state=>{if(generation!==runtimeGeneration||disposed)return;backendOverview=state;overview.sync();},
    onAvailability:available=>{if(generation!==runtimeGeneration||disposed)return;root.querySelector('.cc-auto-scan').hidden=available;if(available)autoScan.stop('BACKEND_SCANNER_ACTIVE');}
   });
   paperPanel=mountPaperReplayPanel({root:q('paperReplay'),request:signalRequest,now});
  }
  overview.sync();
 }
 syncRuntime();
 const visibilityChanged=()=>{if(doc.hidden)autoScan.stop('PAGE_HIDDEN');overview?.sync();};doc.addEventListener('visibilitychange',visibilityChanged);
 function closeDrawer(){scanner.dataset.open='false';q('open').setAttribute('aria-expanded','false');}
 function paintMarkets(){
  const query=root.querySelector('#ccMarketSearch').value.toLowerCase(),box=q('markets'),focused=box.contains(doc.activeElement)?doc.activeElement.getAttribute('aria-label'):null;box.replaceChildren();
  const list=(scanScope==='ALL_SUPPORTED'?supported:watchlist).map(s=>({s,a:commandAssessment(readings.get(s),now())})).sort((a,b)=>(b.a.score??-1)-(a.a.score??-1));
  for(const {s,a} of list){if(!String(names.get(s)).toLowerCase().includes(query))continue;
   const row=doc.createElement('div');row.className='cc-market';row.dataset.selected=String(s===symbol);
   const b=doc.createElement('button');b.type='button';b.setAttribute('aria-pressed',String(s===symbol));b.setAttribute('aria-label','Select '+s);b.title=a.rankingReason;
   const strong=doc.createElement('strong');strong.textContent=s;const small=doc.createElement('small');
   const cached=s===symbol&&evidence?.status==='AVAILABLE'?evidence:null;
   const suppliedProof=a.available?a.reading?.indicator_proof?.timeframes?.find(p=>p.timeframe==='M5'&&p.status==='AVAILABLE'&&typeof p.latestClosedAt==='number'&&now()/1000>=p.latestClosedAt&&now()/1000-p.latestClosedAt<=660):null;
   small.textContent=`${a.available?a.signal+' · rank '+a.score+' · '+a.trend:'Data unavailable'}`;
   const detail=doc.createElement('small');detail.textContent=`Vol ${cached?cached.volatility+' ('+tf+')':suppliedProof?'ATR '+fmt(suppliedProof.indicators?.atr)+' (M5)':'—'} · ${a.at?new Date(a.at*1000).toISOString().slice(11,16)+' UTC':'not updated'}`;
   const provenance=doc.createElement('small');provenance.textContent=a.source;b.append(strong,small,detail,provenance);b.onclick=()=>choose(s);const remove=doc.createElement('button');remove.type='button';remove.className='cc-remove';remove.textContent='×';remove.setAttribute('aria-label','Remove '+s+' from watchlist');remove.onclick=()=>{watchlist=watchlist.filter(v=>v!==s);persist();paintMarkets();};row.append(b);if(scanScope==='WATCHLIST')row.append(remove);box.append(row);
  }
  if(focused)[...box.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')===focused)?.focus();
  q('emptySearch').hidden=box.children.length>0;text('count',(scanScope==='ALL_SUPPORTED'?supported.length:watchlist.length)+' markets');
  const add=root.querySelector('#ccAddMarket'),previous=add.value;add.replaceChildren();for(const s of supported.filter(s=>!watchlist.includes(s))){const o=doc.createElement('option');o.value=s;o.textContent=names.get(s);add.append(o);}if([...add.options].some(o=>o.value===previous))add.value=previous;
 }
 function draw(){
  const valid=evidence?.status==='AVAILABLE',canvas=q('canvas');
  const checks=new Set([...root.querySelectorAll('[data-overlay]:checked')].map(n=>n.dataset.overlay));
  const end=Math.max(1,rows.length-offset),visible=valid?rows.slice(Math.max(0,end-limit),end):[];
  const min=visible[0]?.time,max=visible.at(-1)?.time;
  const lines=valid?evidence.lines.filter(l=>checks.has(l.name)||(l.name.startsWith('BB ')&&checks.has('Bollinger'))).map(l=>({...l,points:l.points.filter(p=>p.time>=min&&p.time<=max)})):[];
  canvas.dataset.height=globalThis.innerWidth<=700?'310':'360';
  if(canvas.clientWidth>0)renderAnnotatedCandlestickChart(canvas,{candles:visible,lineSeries:lines,support_resistance:valid&&checks.has('S/R')?evidence.levels:{},supply_demand_zones:{supply:[],demand:[]},showVolume:checks.has('Volume'),volumeRows:visible},{symbol,timeframe:tf});
  canvas.setAttribute('aria-label',valid?`${symbol} ${tf}, ${visible.length} validated closed candles, ${source}, last close ${fmt(evidence.price)}. ${checks.has('Volume')?evidence.volume:''}`:`${symbol} ${tf}: verified candle data unavailable`);
  q('chartEmpty').hidden=valid;text('chartState',loading?'Reading provider candles…':'Verified candles unavailable');
  text('chartReason',loading?'The last values are hidden while this request is validated.':evidence?.reason||'Switch on automatic analysis or analyze this market to request current candle evidence.');
  text('price',valid?fmt(evidence.price):'—');text('source',source?source+(valid?'':' · no price inferred'):'Source unavailable · no price inferred');text('candleTime',valid?stamp(evidence.latestClosedAt):'Time unknown');
  text('chartDetail',valid?`${tf} · ${visible.length} / ${rows.length} closed candles · ${evidence.volume}. Pan / zoom changes only chart context.`:'Closed candles only. Chart context never overrides the shared M1 / M5 / H1 assessment.');
 }
 function appendEvidence(label,value){const tile=doc.createElement('div');tile.className='cc-evidence';const l=doc.createElement('span');l.className='cc-muted';l.textContent=label;const v=doc.createElement('b');v.textContent=value;tile.append(l,v);root.querySelector('#cc-evidence-panel .cc-evidence-grid').append(tile);}
 function paintTab(){
  const panel=root.querySelector('#cc-evidence-panel');panel.replaceChildren();panel.setAttribute('aria-labelledby','cc-tab-'+tab);
  const notice=doc.createElement('p');notice.className='cc-muted';notice.textContent=tab===2?'Supplemental M1/M5/M15/H1/H4 evidence; the shared M1/M5/H1 decision is unchanged.':`${symbol} / ${tf} · ${evidence?.status==='AVAILABLE'?source+' · '+stamp(evidence.latestClosedAt):'No validated current evidence'}`;panel.append(notice);
  const grid=doc.createElement('div');grid.className='cc-evidence-grid';panel.append(grid);
  const valid=evidence?.status==='AVAILABLE',a=commandAssessment(readings.get(symbol),now());
  if(tab===0){
   const indicators=valid?evidence.indicators:{};
   for(const key of ['rsi','macd','atr','ema20','ema50','ema200','sma50','sma200','bb']){
    const val=indicators[key];appendEvidence(key==='rsi'?'Wilder RSI (14)':key.toUpperCase(),val&&typeof val==='object'?Object.entries(val).filter(([,v])=>typeof v==='number'&&Number.isFinite(v)).map(([k,v])=>k+': '+fmt(v)).join(' · ')||'Unavailable':fmt(val));
   }
  }else if(tab===1){appendEvidence('Structure',valid?`Swing extrema over ${Math.min(50,rows.length)} closed candles (mechanical, not a break confirmation)`:'Unavailable');appendEvidence('Trend',valid?evidence.trend:'Unavailable');appendEvidence('Ranking rationale',a.rankingReason);appendEvidence('Candle context',valid?`Last closed O ${fmt(rows.at(-1).open)} / H ${fmt(rows.at(-1).high)} / L ${fmt(rows.at(-1).low)} / C ${fmt(rows.at(-1).close)}`:'Unavailable');}
  else if(tab===2){for(const t of COMMAND_TIMEFRAMES){const p=a.available?a.reading?.indicator_proof?.timeframes?.find(p=>p.timeframe===t&&typeof p.latestClosedAt==='number'&&now()/1000>=p.latestClosedAt&&now()/1000-p.latestClosedAt<=({M1:60,M5:300,M15:900,H1:3600,H4:14400}[t]*2+60)):null;appendEvidence(t,p?.status==='AVAILABLE'?`${p.trend} · score ${p.biasScore} · ${stamp(p.latestClosedAt)}`:'Unavailable');}}
  else if(tab===3){appendEvidence('Support',valid?evidence.levels.support.map(fmt).join(' / ')||'Unavailable':'Unavailable');appendEvidence('Resistance',valid?evidence.levels.resistance.map(fmt).join(' / ')||'Unavailable':'Unavailable');appendEvidence('Method','Shared swing-level calculation; not guaranteed reaction zones.');}
  else if(tab===4){const cal=getCalendar(),fresh=cal?.fetchedAt&&now()-cal.fetchedAt<15*60*1000&&now()>=cal.fetchedAt&&!cal.error;
   if(!fresh||!Array.isArray(cal.events)){appendEvidence('Calendar','Unavailable or stale. News risk is NOT cleared.');}else{appendEvidence('Calendar source',`${cal.source||'API calendar'} · fetched ${new Date(cal.fetchedAt).toISOString()}`);const events=cal.events.filter(e=>Number.isFinite(e.t)&&e.t>=now()).slice(0,8);for(const e of events)appendEvidence(typeof e.currency==='string'?e.currency:'Event',`${typeof e.title==='string'?e.title:typeof e.event==='string'?e.event:'Scheduled event'} · ${new Date(e.t).toISOString()}`);if(!events.length)appendEvidence('Upcoming','No upcoming entries supplied; this does not establish news clearance.');}appendEvidence('News feed','No independently validated news headlines supplied.');}
  else{appendEvidence('ATR',valid?fmt(evidence.indicators.atr):'Unavailable');appendEvidence('ATR / close',valid?fmt(evidence.atrPercent)+'%':'Unavailable');appendEvidence('Regime',valid?evidence.volatility:'Unavailable');appendEvidence('Provider volume',valid?evidence.volume:'Unavailable');appendEvidence('Thresholds','QUIET <0.1% · MODERATE <0.5% · ELEVATED ≥0.5% (timeframe dependent)');}
 }
 function paintAssessment(){
  const a=commandAssessment(readings.get(symbol),now());
  for(const key of ['signal','quality','trend','structure','confirmation','reason','conflict'])text(key,a[key]);q('signal').dataset.signal=a.signal;
  text('confidence',a.confidence===null?'—':a.confidence+'%');text('rr',a.rr===null?'—':a.rr.toFixed(2)+':1');
  for(const key of ['entry','sl','target'])text(key,fmt(a[key]));text('analysisAt',a.at?'Analysis candle · '+stamp(a.at):'No successful analysis');
 }
 async function loadChart({isCurrent=()=>true}={}){
  const id=++version,requestSymbol=symbol,requestTf=tf,requestScope=getScope();rows=[];evidence=null;source=null;loading=true;draw();paintTab();
  try{const result=await fetchCandles(requestSymbol,requestTf,260);if(disposed||id!==version||requestScope!==getScope()||!isCurrent())return;
   evidence=commandChartEvidence(requestSymbol,requestTf,result?.candles,now()/1000);if(evidence.status!=='AVAILABLE'&&evidence.code)evidence.reason=evidence.code+' · '+requestTf+' · '+evidence.reason;source=typeof result?.source==='string'?result.source:'Provider unspecified';rows=evidence.rows||[];
  }catch(error){if(disposed||id!==version||requestScope!==getScope()||!isCurrent())return;
   const health=candleDiagnostic(error,{source:error?.candleHealth?.source,timeframe:requestTf,requestedCount:260});
   source=health.source;evidence={status:'UNAVAILABLE',reason:`${health.code} · ${health.timeframe} · ${health.reason}`,health};
  }
  finally{if(!disposed&&id===version){loading=false;draw();paintTab();paintMarkets();}}
 }
 function choose(s,{automatic=false,isCurrent=()=>true}={}){if(!supported.includes(s))return;if(!automatic)overview?.pause();symbol=s;analysis.select(s);if(!automatic)persist();offset=0;text('symbol',s);text('instrument',names.get(s)?.split(' · ').slice(1).join(' · ')||'Supported market');paintAssessment();paintMarkets();closeDrawer();return loadChart({isCurrent});}
 for(const b of root.querySelectorAll('[data-tf]'))b.onclick=()=>{overview?.pause();tf=b.dataset.tf;for(const n of root.querySelectorAll('[data-tf]'))n.setAttribute('aria-pressed',String(n===b));offset=0;persist();void loadChart();};
 for(const b of root.querySelectorAll('[data-overlay]'))b.onchange=draw;
 const setTab=i=>{tab=i;for(const n of root.querySelectorAll('[data-tab]')){const active=Number(n.dataset.tab)===tab;n.setAttribute('aria-selected',String(active));n.tabIndex=active?0:-1;}paintTab();};
 for(const b of root.querySelectorAll('[data-tab]')){b.onclick=()=>setTab(Number(b.dataset.tab));b.onkeydown=e=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;e.preventDefault();setTab(e.key==='Home'?0:e.key==='End'?5:(tab+(e.key==='ArrowRight'?1:5))%6);root.querySelector(`[data-tab="${tab}"]`).focus();};}
 root.querySelector('#ccMarketSearch').oninput=paintMarkets;q('add').onclick=()=>{const s=root.querySelector('#ccAddMarket').value;if(supported.includes(s)&&!watchlist.includes(s)&&watchlist.length<30){watchlist.push(s);persist();paintMarkets();}};
 q('open').onclick=()=>{scanner.dataset.open='true';q('open').setAttribute('aria-expanded','true');q('close').focus();};q('close').onclick=()=>{closeDrawer();q('open').focus();};root.addEventListener('keydown',e=>{if(e.key==='Escape'&&scanner.dataset.open==='true'){closeDrawer();q('open').focus();}});
 q('zoomin').onclick=()=>{overview?.pause();limit=Math.max(20,limit-20);draw();};q('zoomout').onclick=()=>{overview?.pause();limit=Math.min(260,limit+20);draw();};q('older').onclick=()=>{overview?.pause();offset=Math.min(Math.max(0,rows.length-limit),offset+20);draw();};q('latest').onclick=()=>{overview?.pause();offset=0;draw();};
 const runObserver=run?new Observer(()=>{if(run.textContent==='Analyze selected market (read-only)')run.textContent='Analyze selected market';}):null;runObserver?.observe(run,{childList:true});
 const stateNode=legacy?.querySelector('[data-analysis="status"]');const statusObserver=stateNode?new Observer(()=>{text('analysisStatus',stateNode.textContent);if(!legacy.getAttribute('aria-busy')||legacy.getAttribute('aria-busy')==='false')sync();}):null;if(stateNode)statusObserver.observe(stateNode,{childList:true,subtree:true});
 run?.addEventListener('click',()=>{void loadChart();});
 function sync(){
  if(disposed)return;
  syncRuntime();autoScan.checkContext();
  if(scope!==getScope()){scope=getScope();lastVerifiedUpdateAt=null;version++;readings.clear();rows=[];evidence=null;source=null;loading=false;draw();paintTab();}
  const supplied=getReadings()||{};for(const [s,r]of Object.entries(supplied))if(supported.includes(s))readings.set(s,r);
  if(evidence?.status==='AVAILABLE'){
   const renewed=commandChartEvidence(symbol,tf,rows,now()/1000);if(renewed.status!=='AVAILABLE'){evidence=renewed;rows=[];draw();}
  }
  paintAssessment();paintMarkets();paintTab();overview?.sync();
 }
 const observer=typeof ResizeObserver==='function'?new ResizeObserver(()=>{if(root.offsetWidth)draw();}):null;observer?.observe(q('canvas').parentElement);
 const timer=setInterval(sync,5000);
 for(const n of root.querySelectorAll('[data-tf]'))n.setAttribute('aria-pressed',String(n.dataset.tf===tf));
 text('symbol',symbol);text('instrument',names.get(symbol)?.split(' · ').slice(1).join(' · ')||'Supported market');analysis.select(symbol);paintMarkets();paintAssessment();paintTab();draw();
 return {sync,setActive,autoScan,overview,select:choose,refresh:loadChart,updateSystem(input){sync();lastSystem=commandSystemModel(input);if(lastSystem.snapshotAt)lastVerifiedUpdateAt=lastSystem.snapshotAt;for(const k of ['runtime','broker','mode','authentication','bridge'])text(k,lastSystem[k]);text('build',lastSystem.build);text('api',lastSystem.api+' / '+lastSystem.agreement);text('snapshot',lastVerifiedUpdateAt?stamp(lastVerifiedUpdateAt)+(lastSystem.snapshotAt?'':' · not current'):'No successful update');text('notifications',lastSystem.agreement==='MISMATCH'?'⚠ Runtime / policy mismatch':lastSystem.authentication==='UNVERIFIED'?'Identity unverified':'Identity verified');text('runtimeDetail',`STOP ${lastSystem.stop} · Page/API agreement ${lastSystem.agreement}. Agreement is not deployment parity proof; API build attestation may be unavailable. Structure labels are swing-level context, not break confirmation.`);},dispose(){overview?.dispose();paperPanel?.dispose();signalPanel?.dispose();autoScan.dispose();doc.removeEventListener('visibilitychange',visibilityChanged);setActive(false);for(const {placeholder}of shellTools)placeholder.remove();disposed=true;version++;clearInterval(timer);observer?.disconnect();runObserver?.disconnect();statusObserver?.disconnect();}};
}
