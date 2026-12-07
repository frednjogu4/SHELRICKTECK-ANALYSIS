// Built UI + real authenticated Node API + durable synthetic PAPER replay. No broker traffic.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {resolve,join,dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {mkdtempSync,rmSync,readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import express from 'express';
import {createApp,configFromEnv} from '../../server/app.js';
import {createStore} from '../../server/lib/store.js';
import {createPaperReplayStore} from '../../server/lib/paperreplaystore.js';
import {createPaperReplayService} from '../../server/lib/paperreplay.js';
const require=createRequire(join(resolve(process.env.SHELRICKTECH_BROWSER_DEPS||'.'),'package.json'));
const puppeteer=require('puppeteer-core');
const {default:chromium}=await import(pathToFileURL(resolve(dirname(require.resolve('@sparticuz/chromium')),'../esm/index.js')).href);
const dir=mkdtempSync(join(tmpdir(),'paper-browser-'));const service=createPaperReplayService({store:createPaperReplayStore(join(dir,'paper.sqlite')),isStopped:()=>false});
const legacy=createStore(join(dir,'legacy.json'));const app=createApp({store:legacy,config:configFromEnv({}),paperService:service});app.use(express.static(resolve('dist')));app.get('/app',(_q,r)=>r.sendFile(resolve('dist/index.html')));
const server=await new Promise(r=>{const s=app.listen(0,'127.0.0.1',()=>r(s));});const base='http://127.0.0.1:'+server.address().port;
const report={scope:'Built desktop/mobile UI + real API + private SQLite, fixed SYNTHETIC replay only. No Windows, live-market or broker DEMO acceptance.',build:JSON.parse(readFileSync('dist/build.json')).id,checks:[],errors:[]};
const browser=await puppeteer.launch({executablePath:await chromium.executablePath(),args:[...chromium.args,'--no-sandbox'],headless:true});
try{
 for(const [width,height] of [[1440,1000],[390,844]]){
  const page=await browser.newPage();await page.setViewport({width,height});page.on('pageerror',e=>report.errors.push(e.message));await page.setRequestInterception(true);
  page.on('request',r=>{const u=new URL(r.url());if(u.origin!==base)return r.abort();if(u.pathname.startsWith('/api/')&&!u.pathname.startsWith('/api/paper-replay')&&!['/api/local-session','/api/health','/api/release-policy'].includes(u.pathname))return r.respond({status:503,contentType:'application/json',body:'{"error":"OTHER_TEST_APIS_BLOCKED"}'});return r.continue();});
  await page.evaluateOnNewDocument(()=>Object.defineProperty(window,'WebSocket',{value:undefined,configurable:true}));
  await page.goto(base+'/app',{waitUntil:'domcontentloaded'});await page.waitForFunction(()=>window.__aurumAppStarted===true);
  if(!await page.$eval('#appShell',n=>n.classList.contains('ready')))await page.$eval('#guestBtn',n=>n.click());
  await page.$eval('[data-view="automation"]',n=>n.click());await page.waitForFunction(()=>document.querySelector('[data-paper="status"]').textContent.includes('AVAILABLE'));
  await page.$eval('.cc-paper-replay details',n=>n.open=true);assert.ok(await page.$eval('.cc-paper-replay',n=>n.textContent.includes('BROKER DEMO: OFF')));
  const before=service.history('local').runs.length;
  await page.$eval('[data-paper="review"]',n=>n.click());await page.waitForFunction(()=>!document.querySelector('[data-paper="confirmBox"]').hidden);
  assert.equal(service.history('local').runs.length,before);assert.equal(await page.$eval('[data-paper="execute"]',n=>n.disabled),true);
  await page.$eval('[data-paper="confirm"]',n=>n.click());await page.$eval('[data-paper="execute"]',n=>n.click());
  await page.waitForFunction(()=>document.querySelector('[data-paper="result"]').textContent.includes('SYNTHETIC_CYCLE_COMPLETED'));
  await page.waitForFunction(n=>document.querySelectorAll('[data-paper="rows"] tr').length===n,{},before+1);
  assert.equal(service.history('local').runs.length,before+1);assert.equal(await page.$eval('#sniperDemoExecute',n=>n.disabled),true);
  const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth+1);assert.equal(overflow,false,'no horizontal document overflow');
  report.checks.push({name:'Explicit one-run synthetic replay with durable history and broker execution still disabled',width,runs:before+1,noDocumentOverflow:true});
  await page.reload({waitUntil:'domcontentloaded'});await page.waitForFunction(()=>window.__aurumAppStarted===true);await page.$eval('[data-view="automation"]',n=>n.click());
  await page.waitForFunction(n=>document.querySelectorAll('[data-paper="rows"] tr').length===n,{},before+1);assert.equal(service.history('local').runs.length,before+1);
  report.checks.push({name:'Reload restores history without replay or broker activation',width});await page.close();
 }
 assert.equal(report.errors.length,0,JSON.stringify(report.errors));
}finally{await browser.close();await new Promise(r=>server.close(r));service.close();legacy.flush();rmSync(dir,{recursive:true,force:true});mkdirSync('docs/verification',{recursive:true});writeFileSync('docs/verification/paper-replay-browser.json',JSON.stringify(report,null,2)+'\n');}
console.log(JSON.stringify(report,null,2));
