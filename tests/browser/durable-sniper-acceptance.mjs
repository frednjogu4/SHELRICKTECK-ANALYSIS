// Built dashboard + real Node/SQLite/SSE integration. Synthetic market data only.
// Optional Chromium dependencies live outside production package dependencies.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {resolve,join,dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {mkdtempSync,rmSync,mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import express from 'express';
import {createApp,configFromEnv} from '../../server/app.js';
import {createStore} from '../../server/lib/store.js';
import {createSniperSignalStore} from '../../server/lib/snipersignalstore.js';
import {createSniperSignalWorker} from '../../server/lib/snipersignalworker.js';
const require=createRequire(join(resolve(process.env.SHELRICKTECH_BROWSER_DEPS||'.'),'package.json'));
const puppeteer=require('puppeteer-core');
const {default:chromium}=await import(pathToFileURL(resolve(dirname(require.resolve('@sparticuz/chromium')),'../esm/index.js')).href);
const dir=mkdtempSync(join(tmpdir(),'sniper-browser-fixture-')),database=join(dir,'synthetic.sqlite');
const report={scope:'Built UI + Node worker + SQLite + SSE; all market data SYNTHETIC TEST FIXTURE, not live broker acceptance or owner Windows installation.',build:JSON.parse(readFileSync('dist/build.json','utf8')).id,checks:[],errors:[]};
let marketNow=Date.now(),reads=0;
const catalog=['EUR/USD','GBP/USD'].map(symbol=>({symbol,supported:true,source:'SYNTHETIC BROWSER FIXTURE — NOT LIVE'}));
const defaults={enabled:false,symbols:catalog.map(c=>c.symbol),timeframes:['M1','M5'],intervalMs:10000};
const service={};
function openService(){
 service.store=createSniperSignalStore(database,{defaults,now:()=>marketNow});
 service.worker=createSniperSignalWorker({store:service.store,catalog,now:()=>marketNow,fetchHistory:async(symbol,tf)=>{
  reads++;const step={M1:60,M5:300}[tf],end=Math.floor(marketNow/1000/step)*step;
  return {source:'SYNTHETIC BROWSER FIXTURE — NOT LIVE',candles:Array.from({length:260},(_,i)=>{const p=100+i*.1+i*i*.001+Math.sin(i/4)*.01;return {time:end-(259-i)*step,open:p-.04,high:p+.08,low:p-.08,close:p+.04,volume:0};})};
 }});service.worker.start();
}
openService();
const app=createApp({store:createStore(join(dir,'legacy.json')),config:configFromEnv({}),signalService:service});
app.use(express.static(resolve('dist')));app.get('/app',(_req,res)=>res.sendFile(resolve('dist/index.html')));
const server=await new Promise(r=>{const s=app.listen(0,'127.0.0.1',()=>r(s));});
const sockets=new Set();server.on('connection',socket=>{sockets.add(socket);socket.on('close',()=>sockets.delete(socket));});
const base='http://127.0.0.1:'+server.address().port;
const browser=await puppeteer.launch({executablePath:await chromium.executablePath(),args:[...chromium.args,'--no-sandbox'],headless:true});
async function pageFor(width,height){
 const page=await browser.newPage();await page.setViewport({width,height});page.on('pageerror',e=>report.errors.push(e.message));
 await page.setRequestInterception(true);page.on('request',r=>{
  const u=new URL(r.url());if(u.origin!==base)return r.abort();
  if(u.pathname.startsWith('/api/')&&!['/api/local-session','/api/release-policy','/api/health'].includes(u.pathname)&&!u.pathname.startsWith('/api/sniper/signals'))return r.respond({status:503,contentType:'application/json',body:'{"error":"SYNTHETIC_TEST_OTHER_APIS_BLOCKED"}'});
  return r.continue();
 });
 await page.evaluateOnNewDocument(()=>Object.defineProperty(window,'WebSocket',{value:undefined,configurable:true}));
 await page.goto(base+'/app',{waitUntil:'domcontentloaded'});await page.waitForFunction(()=>window.__aurumAppStarted===true);
 if(!await page.$eval('#appShell',n=>n.classList.contains('ready')))await page.$eval('#guestBtn',n=>n.click());
 await page.$eval('[data-view="automation"]',n=>n.click());await page.waitForFunction(()=>document.querySelector('[data-signals="connection"]').textContent.includes('Stream connected'));
 return page;
}
try{
 const desktop=await pageFor(1440,1000);await desktop.$eval('[data-signals="toggle"]',n=>n.click());
 await desktop.waitForFunction(()=>document.querySelectorAll('[data-signals="rows"] tr').length===4,{timeout:15000});
 assert.equal(await desktop.$eval('.cc-auto-scan',n=>n.hidden),true);
 assert.ok(await desktop.$eval('[data-signals="rows"]',n=>n.textContent.includes('SYNTHETIC BROWSER FIXTURE')));
 assert.equal(await desktop.$('#sniperDemoExecute'),null,'the old execution deck is gone');
 report.checks.push({name:'automatic publication without Analyze/refresh',signals:4,executionLocked:true});
 const initialEvents=service.store.watermark();await service.worker.tick();assert.equal(service.store.watermark(),initialEvents);assert.equal(service.store.history().length,4);
 report.checks.push({name:'automatic repeat cycle is deduplicated',signals:4});
 for(const socket of sockets)socket.destroy();marketNow+=60000;await service.worker.tick();
 const afterDisconnect=service.store.history().length;assert.ok(afterDisconnect>4);
 await desktop.waitForFunction(count=>document.querySelectorAll('[data-signals="rows"] tr').length===count,{timeout:20000},afterDisconnect);
 report.checks.push({name:'SSE reconnect replays missed signals without refresh',signals:afterDisconnect});
 marketNow+=240000;await service.worker.tick();
 await desktop.waitForFunction(()=>document.querySelector('[data-signals="rows"]').textContent.includes('EXPIRED'),{timeout:10000});
 report.checks.push({name:'status lifecycle is persisted and pushed via SSE',status:'EXPIRED — no trade outcome inferred'});
 await desktop.close();const before=service.store.history().length;
 await service.worker.close();service.store.close();openService();marketNow+=60000;await service.worker.tick();
 assert.ok(service.store.history().length>before);
 report.checks.push({name:'worker/database restart resumes saved configuration and scans with no browser',historyPreserved:true,signals:service.store.history().length});
 const mobile=await pageFor(390,844);
 await mobile.waitForFunction(count=>document.querySelectorAll('[data-signals="rows"] tr').length===count,{},service.store.history().length);
 const noOverflow=await mobile.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2);assert.equal(noOverflow,true);
 assert.ok(await mobile.$eval('[data-signals="rows"]',n=>n.textContent.includes('EXPIRED')));
 report.checks.push({name:'mobile reload restores multiple signals/history and saved running scope',noPageOverflow:true,signals:service.store.history().length});
 await mobile.$eval('[data-signals="toggle"]',n=>n.click());await mobile.waitForFunction(()=>document.querySelector('[data-signals="toggle"]').textContent.includes('Resume'));
 assert.equal(service.store.settings().enabled,false);assert.ok(service.store.history().length>4);
 report.checks.push({name:'pause is scanner-only and preserves all signal history',mode:'SIGNALS_ONLY'});
 await mobile.close();assert.deepEqual(report.errors,[]);report.readOnlyMarketRequests=reads;
}finally{
 await browser.close();await service.worker.close();service.store.close();server.closeAllConnections();await new Promise(r=>server.close(r));rmSync(dir,{recursive:true,force:true});
 mkdirSync('docs/verification',{recursive:true});writeFileSync('docs/verification/durable-sniper-browser.json',JSON.stringify(report,null,2)+'\n');
}
console.log(JSON.stringify(report,null,2));
