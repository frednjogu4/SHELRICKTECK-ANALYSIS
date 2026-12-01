import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {readFileSync,writeFileSync,mkdtempSync,rmSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp,configFromEnv} from '../server/app.js';
import {createStore} from '../server/lib/store.js';
mkdirSync('.arena',{recursive:true});
const evidenceDir=process.env.AUDIT_EVIDENCE_DIR||'docs/verification/module-repair';
mkdirSync(evidenceDir,{recursive:true});
const tmp=mkdtempSync(join(tmpdir(),'aurum-visual-'));
const app=createApp({store:createStore(join(tmp,'store.json')),config:configFromEnv({}),feed:{symbols:{},fetchCandles:async()=>{throw new Error('Offline QA: no provider access');}}});
app.get('*',(req,res)=>{const path=req.path==='/build.json'?'dist/build.json':'dist/index.html';res.type(path.endsWith('.json')?'json':'html').send(readFileSync(path));});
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
 await send('Page.navigate',{url:'http://127.0.0.1:'+port+'/'},session);
 await evaluate(`new Promise(r=>{const deadline=Date.now()+15000;const t=setInterval(()=>{if(window.__aurumAppStarted||Date.now()>deadline){clearInterval(t);r(Boolean(window.__aurumAppStarted));}},100);})`);
 await evaluate(`document.querySelector('#guestBtn')?.click()`);
 await evaluate(`new Promise(r=>setTimeout(r,1200))`);
 const results=[],permissionResults=[],sniperPreparationResults=[];
 for(const width of [1440,768,390,320]){
  await send('Emulation.setDeviceMetricsOverride',{width,height:1000,deviceScaleFactor:1,mobile:width<768},session);
  await evaluate(`document.querySelector('.nav-item[data-view="overview"]')?.click()`);
  await evaluate(`new Promise(r=>setTimeout(r,300))`);
  const row=await evaluate(`({width:innerWidth,scrollWidth:document.documentElement.scrollWidth,view:document.querySelector('.view.active')?.id,nav:document.querySelectorAll('.nav-item').length,centres:document.querySelectorAll('#commandTitle').length,armingControlAvailable:!document.getElementById('sniperExecToggle')?.disabled,autoCloseLocked:document.getElementById('autoProfitCloseChk')?.disabled,localStorageContainsAiKeys:localStorage.getItem('aurum_aikeys')!==null})`);
  assert.equal(row.view,'view-overview');assert.equal(row.centres,1);assert.equal(row.armingControlAvailable,false);assert.equal(row.autoCloseLocked,true);assert.ok(row.scrollWidth<=width);assert.equal(row.localStorageContainsAiKeys,false);
  results.push(row);
  const shot=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false},session);writeFileSync('.arena/dashboard-'+width+'.png',Buffer.from(shot.data,'base64'));
  await evaluate(`document.querySelector('.nav-item[data-view="automation"]')?.click()`);
  const before=bridgeRequests.length;
  await evaluate(`document.querySelector('#mt5PermissionRefresh')?.click()`);
  await evaluate(`new Promise(r=>setTimeout(r,150))`);
  const permissionRow=await evaluate(`({width:innerWidth,scrollWidth:document.documentElement.scrollWidth,view:document.querySelector('.view.active')?.id,status:document.querySelector('#mt5PermissionStatus')?.textContent,panels:document.querySelectorAll('#mt5PermissionStatus').length})`);
  assert.equal(permissionRow.view,'view-automation');assert.equal(permissionRow.panels,1);
  assert.match(permissionRow.status,/NOT CONNECTED/);assert.match(permissionRow.status,/UNKNOWN/);
  assert.ok(permissionRow.scrollWidth<=width);assert.equal(bridgeRequests.length,before,'Disconnected permission refresh must not submit a bridge request');
  permissionResults.push(permissionRow);
  const preparationBefore=bridgeRequests.length;
  await evaluate(`document.querySelector('#sniperEntryCheckBtn')?.click()`);
  const preparation=await evaluate(`({width:innerWidth,scrollWidth:document.documentElement.scrollWidth,text:document.querySelector('#sniperEntryReadiness')?.textContent,entryDisabled:document.querySelector('#sniperExecToggle')?.disabled,entryChecked:document.querySelector('#sniperExecToggle')?.checked,closeDisabled:document.querySelector('#autoProfitCloseChk')?.disabled,closeChecked:document.querySelector('#autoProfitCloseChk')?.checked,msnHref:document.querySelector('#msnContextLink')?.href,msnTarget:document.querySelector('#msnContextLink')?.target})`);
  assert.match(preparation.text,/BLOCKED — NOT ARMED/);assert.match(preparation.text,/Account scope/);assert.match(preparation.text,/Trusted news validation/);
  assert.equal(preparation.entryDisabled,true);assert.equal(preparation.entryChecked,false);assert.equal(preparation.closeDisabled,true);assert.equal(preparation.closeChecked,false);
  assert.equal(preparation.msnHref,'https://www.msn.com/en-us/money/watchlist?id=a6qja2');assert.equal(preparation.msnTarget,'_blank');
  assert.ok(preparation.scrollWidth<=width);assert.equal(bridgeRequests.length,preparationBefore,'Entry preparation must not submit any bridge command');
  await evaluate(`document.querySelector('#sniperExecToggle')?.click()`);
  await evaluate(`new Promise(r=>setTimeout(r,100))`);
  assert.equal(await evaluate(`document.querySelector('#sniperExecToggle')?.checked`),false,'Disconnected click must not arm');
  assert.equal(await evaluate(`document.querySelector('#sniperExecToggle')?.disabled`),true,'Automation must remain disabled');
  assert.equal(bridgeRequests.length,preparationBefore,'Arming without a broker must not send bridge commands');
  if(width===1440){const shot=await send('Page.captureScreenshot',{format:'png'},session);writeFileSync(evidenceDir+'/responsive-broker.png',Buffer.from(shot.data,'base64'));}
  await evaluate(`document.querySelector('#sniperOpenMonitoringBtn')?.click()`);
  assert.equal(await evaluate(`document.querySelector('.view.active')?.id`),'view-sniper');
  assert.equal(await evaluate(`document.querySelector('#sniperMonitorToggle')?.textContent`),'Start monitoring');
  if(width===1440){const shot=await send('Page.captureScreenshot',{format:'png'},session);writeFileSync(evidenceDir+'/responsive-sniper.png',Buffer.from(shot.data,'base64'));}
  sniperPreparationResults.push(preparation);
 }
 assert.equal(errors.length,0,errors.join('\n'));
 writeFileSync('.arena/sniper-preparation-results.json',JSON.stringify({sniperPreparationResults,errors},null,2));
 writeFileSync('.arena/permission-visual-results.json',JSON.stringify({permissionResults,errors},null,2));
 writeFileSync('.arena/visual-results.json',JSON.stringify({results,errors},null,2));console.log(JSON.stringify({results,errors},null,2));
}finally{if(child.exitCode===null&&child.signalCode===null){const exited=new Promise(r=>child.once('exit',r));child.kill('SIGKILL');await exited;}server.closeAllConnections();await new Promise(r=>server.close(r));rmSync(tmp,{recursive:true,force:true,maxRetries:3,retryDelay:100});}
