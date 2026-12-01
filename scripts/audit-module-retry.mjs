import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {readFileSync,writeFileSync,mkdtempSync,rmSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {build} from 'esbuild';
import {createApp,configFromEnv} from '../server/app.js';
import {createStore} from '../server/lib/store.js';
mkdirSync('.arena',{recursive:true});
const evidenceDir=process.env.AUDIT_EVIDENCE_DIR||'docs/verification/module-retry';
mkdirSync(evidenceDir,{recursive:true});
const phase=process.argv.includes('--before')?'before':'after';
const bundle=(await build({stdin:{contents:readFileSync('src/main.js','utf8')+'\nwindow.moduleQA={state,clearMt5AuthView,renderSniperSelectedDetail,renderSniperSignalAlerts,setSymbol:s=>sniperSelectedSymbol=s};',resolveDir:process.cwd()+'/src',sourcefile:'retry-qa-main.js'},bundle:true,write:false,format:'iife',define:{'import.meta.env':'{}'},logLevel:'silent'})).outputFiles[0].text;
const qaPage=readFileSync('index.html','utf8').replace('<script type="module" src="/src/main.js"></script>',()=>'<script>'+bundle+'</script>');
const tmp=mkdtempSync(join(tmpdir(),'aurum-visual-'));
const app=createApp({store:createStore(join(tmp,'store.json')),config:configFromEnv({}),feed:{symbols:{},fetchCandles:async()=>{throw new Error('Offline QA: no provider access');}}});
app.get('*',(req,res)=>{if(req.path==='/build.json')res.json(JSON.parse(readFileSync('dist/build.json','utf8')));else res.type('html').send(qaPage);});
const server=createServer(app);await new Promise(r=>server.listen(0,'127.0.0.1',r));
const port=server.address().port;
const child=spawn(process.env.CHROMIUM_PATH || 'chromium',['--headless','--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--remote-debugging-pipe','--disable-background-networking','--no-first-run','--user-data-dir='+join(tmp,'browser')],{env:process.env,stdio:['ignore','ignore','pipe','pipe','pipe']});
child.on('error',error=>{console.error('Chromium audit could not start:',error.code);process.exitCode=1;server.close();});
let seq=0,buffer='',session;const pending=new Map(),errors=[],bridgeRequests=[];
function send(method,params={},sessionId){return new Promise((resolve,reject)=>{const id=++seq;pending.set(id,{resolve,reject});child.stdio[3].write(JSON.stringify({id,method,params,...sessionId?{sessionId}:{}})+'\0');});}
child.stdio[4].on('data',chunk=>{buffer+=chunk.toString();let end;while((end=buffer.indexOf('\0'))>=0){const msg=JSON.parse(buffer.slice(0,end));buffer=buffer.slice(end+1);if(msg.id){const p=pending.get(msg.id);pending.delete(msg.id);msg.error?p?.reject(new Error(JSON.stringify(msg.error))):p?.resolve(msg.result);}else if(msg.method==='Fetch.requestPaused'){
 if(/\/bridge(?:[?#]|$)/.test(msg.params.request.url))bridgeRequests.push(msg.params.request.url);
 const local=msg.params.request.url.startsWith('http://127.0.0.1:'+port+'/');
 send(local?'Fetch.continueRequest':'Fetch.failRequest',{requestId:msg.params.requestId,...!local?{errorReason:'BlockedByClient'}:{}},msg.sessionId).catch(()=>{});
}else if(msg.method==='Runtime.exceptionThrown')errors.push(msg.params.exceptionDetails.text+': '+(msg.params.exceptionDetails.exception?.description||''));}});
const evaluate=async(expression)=> (await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true},session)).result?.value;
try{
 const {targetId}=await send('Target.createTarget',{url:'about:blank'});
 session=(await send('Target.attachToTarget',{targetId,flatten:true})).sessionId;
 await send('Runtime.enable',{},session);await send('Page.enable',{},session);
 await send('Fetch.enable',{patterns:[{urlPattern:'*'}]},session);
 await send('Page.addScriptToEvaluateOnNewDocument',{source:`
 window.WebSocket=class {
  constructor(url){this.readyState=0;queueMicrotask(()=>{this.readyState=1;this.onopen?.();});}
  close(){this.readyState=3;queueMicrotask(()=>this.onclose?.());}addEventListener(){}removeEventListener(){}
  send(raw){const m=JSON.parse(raw);const now=Date.now()/1000;let r;
   if(m.type==='ping')r={type:'pong'};
   else if(m.type==='auth')r={type:'auth_ok'};
   else if(m.type==='login')r={type:'logged',account:'••••1234',environment:'demo',server:'Exness-Mock',read_only:false};
   else if(m.type==='account')r={type:'account',terminal_connected:true,identity_verified:true,server:'Exness-Mock',currency:'USD',verified_at:now,equity:1000,balance:1000,margin_free:900,environment:'demo',pending_orders_count:0,open_positions_count:0,ts:now};
   else if(m.type==='positions'||m.type==='pending_orders')r={type:m.type,list:[]};
   else r={type:'error',message:'Offline QA: no market provider'};
   queueMicrotask(()=>this.onmessage?.({data:JSON.stringify({id:m.id,...r})}));
  }
 };`},session);
 await send('Page.navigate',{url:'http://127.0.0.1:'+port+'/'},session);
 await evaluate(`new Promise(r=>{const t=setInterval(()=>{if(window.moduleQA){clearInterval(t);r(true);}},50);})`);
 await evaluate(`document.querySelector('#guestBtn').click();document.querySelector('[data-view="automation"]').click();
 for(const id of ['mt5AccountMode','exnessAccountMode'])document.getElementById(id).value='demo';
 for(const [id,value] of Object.entries({mt5Url:'ws://127.0.0.1:8788',mt5Login:'1234',mt5Pass:'MOCK-PASSWORD-ONLY',mt5Server:'Exness-Mock',mt5Token:'MOCK-TOKEN-ONLY'}))document.getElementById(id).value=value;
 document.querySelector('.conn-btn[data-conn="mt5"]').click();`);
 await evaluate(`new Promise(r=>{const t=setInterval(()=>{if(!document.querySelector('.conn-btn[data-conn="mt5"]').disabled){clearInterval(t);r(true);}},50);})`);
 await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1100,deviceScaleFactor:1,mobile:false},session);
 await evaluate(`document.querySelector('#mt5Status').scrollIntoView({block:'center'});`);
 const broker=await evaluate(`({status:document.querySelector('#mt5Status').textContent,button:document.querySelector('.conn-btn[data-conn="mt5"]').textContent})`);
 let shot=await send('Page.captureScreenshot',{format:'png'},session);writeFileSync(evidenceDir+'/'+phase+'-broker-status.png',Buffer.from(shot.data,'base64'));
 await evaluate(`document.querySelector('.conn-btn[data-conn="mt5"]').scrollIntoView({block:'center'});`);
 shot=await send('Page.captureScreenshot',{format:'png'},session);writeFileSync(evidenceDir+'/'+phase+'-broker.png',Buffer.from(shot.data,'base64'));
 await evaluate(`document.querySelector('[data-view="sniper"]').click();document.getElementById('sniperPickerToggle').click();`);
 await evaluate(`new Promise(r=>setTimeout(r,500))`);
 await evaluate(`moduleQA.state.mktScan['EUR/USD']={symbol:'EUR/USD',source:'Exness MT5 local candles',signal:'BUY',mtf_signal:'BUY_CONFIRMED',entry:1.1,stop_loss:1.09,tp1:1.12,tf:'MTF 1m/5m/1h',latest_candle_time:Date.now()/1000-10};
 document.querySelector('[data-sniper-watch="EUR/USD"]').click();document.querySelector('[data-sniper-view="EUR/USD"]').click();
 const fixedNow=Date.now();Date.now=()=>fixedNow+301000;`);
 await evaluate(`new Promise(r=>setTimeout(r,2300))`);
 const stale=await evaluate(`({hasLevels:document.querySelector('#sniperSelectedDetail').textContent.includes('ENTRY REFERENCE'),hasSetups:!!document.querySelector('#sniperSignalList table'),text:document.querySelector('#sniperSelectedDetail').textContent})`);
 await evaluate(`document.querySelector('#sniperSelectedDetail').scrollIntoView({block:'center'});`);
 shot=await send('Page.captureScreenshot',{format:'png'},session);writeFileSync(evidenceDir+'/'+phase+'-sniper.png',Buffer.from(shot.data,'base64'));
 await evaluate(`moduleQA.clearMt5AuthView();`);
 const disconnect=await evaluate(`({hasSetups:!!document.querySelector('#sniperSignalList table'),detail:document.querySelector('#sniperSelectedDetail').textContent})`);
 assert.equal(errors.length,0,errors.join('\n'));
 if(phase==='after'){assert.equal(broker.button,'Disconnect');assert.equal(stale.hasLevels,false);assert.equal(stale.hasSetups,false);assert.equal(disconnect.hasSetups,false);}
 const result={phase,mode:'Real source app in Chromium; test-only state fixture and mock WebSocket; external network blocked',broker,stale,disconnect,errors};
 writeFileSync(evidenceDir+'/'+phase+'-browser.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
}finally{if(child.exitCode===null&&child.signalCode===null){const exited=new Promise(r=>child.once('exit',r));child.kill('SIGKILL');await exited;}server.closeAllConnections();await new Promise(r=>server.close(r));rmSync(tmp,{recursive:true,force:true,maxRetries:3,retryDelay:100});}
