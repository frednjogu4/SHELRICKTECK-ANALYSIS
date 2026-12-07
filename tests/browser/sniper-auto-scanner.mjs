// Built-UI integration with all broker/provider/API requests blocked.
// No live data or execution is claimed. Optional dependencies remain outside app dependencies.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {resolve,join,dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {mkdir,writeFile} from 'node:fs/promises';
const require=createRequire(join(resolve(process.env.SHELRICKTECH_BROWSER_DEPS||'.'),'package.json'));
const puppeteer=require('puppeteer-core');
const {default:chromium}=await import(pathToFileURL(resolve(dirname(require.resolve('@sparticuz/chromium')),'../esm/index.js')).href);
const base=process.env.SHELRICKTECH_BROWSER_URL||'http://127.0.0.1:4182/app';
const browser=await puppeteer.launch({executablePath:await chromium.executablePath(),args:[...chromium.args,'--no-sandbox'],headless:true});
const report={scope:'Offline built UI with providers and broker transports unavailable; not owner Windows or live broker acceptance.',checks:[],errors:[]};
try{
 for(const [name,width,height]of [['desktop',1440,1000],['mobile',390,844]]){
  const page=await browser.newPage();await page.setViewport({width,height});await page.bringToFront();
  const writes=[];page.on('pageerror',e=>report.errors.push({name,message:e.message}));
  await page.setRequestInterception(true);page.on('request',r=>{
   const u=new URL(r.url());
   if(u.origin===new URL(base).origin&&!u.pathname.startsWith('/api/'))return r.continue();
   if(!['GET','HEAD','OPTIONS'].includes(r.method()))writes.push(u.pathname);
   return r.abort();
  });
  await page.evaluateOnNewDocument(()=>{Object.defineProperty(window,'WebSocket',{value:undefined,configurable:true});});
  async function enter(){
   await page.waitForFunction(()=>window.__aurumAppStarted===true);
   if(!await page.$eval('#appShell',n=>n.classList.contains('ready')))await page.$eval('#guestBtn',n=>n.click());
   await page.$eval('[data-view="automation"]',n=>n.click());
  }
  await page.goto(base,{waitUntil:'domcontentloaded'});await enter();
  assert.equal(await page.$eval('[data-cc="scanToggle"]',n=>n.getAttribute('aria-checked')),'false');
  await page.evaluate(()=>localStorage.setItem('auto_scan_preservation_fixture','SYNTHETIC setting'));
  await page.$eval('[name="ccScanScope"][value="ALL_SUPPORTED"]',n=>n.click());
  await page.$eval('[data-cc="scanToggle"]',n=>n.click());
  await page.waitForFunction(()=>document.querySelector('[data-cc="scanToggle"]').getAttribute('aria-checked')==='true');
  await page.waitForFunction(()=>document.querySelector('[data-cc="scanStatus"]').textContent.includes('WAITING NEXT CYCLE'),{timeout:45000});
  const state=await page.evaluate(()=>({
   build:document.querySelector('meta[name="aurum-build"]').content,
   status:document.querySelector('[data-cc="scanStatus"]').textContent,
   supported:document.getElementById('sniperAnalysisSymbol').options.length,
   rendered:document.querySelector('[data-cc="markets"]').children.length,
   executionLocked:document.getElementById('sniperDemoExecute').disabled,
   noOverflow:document.documentElement.scrollWidth<=innerWidth+2,
   unavailableExplicit:document.querySelector('[data-cc="markets"]').textContent.includes('Data unavailable')
  }));
  assert.equal(state.rendered,state.supported);assert.ok(state.supported>1);assert.equal(state.executionLocked,true);assert.equal(state.noOverflow,true);assert.equal(state.unavailableExplicit,true);
  await page.$eval('[data-cc="scanToggle"]',n=>n.click());
  assert.equal(await page.$eval('[data-cc="scanToggle"]',n=>n.getAttribute('aria-checked')),'false');
  await page.reload({waitUntil:'domcontentloaded'});await enter();
  assert.equal(await page.$eval('[data-cc="scanToggle"]',n=>n.getAttribute('aria-checked')),'false');
  assert.equal(await page.evaluate(()=>localStorage.getItem('auto_scan_preservation_fixture')),'SYNTHETIC setting');
  const allowed=new Set(['/api/local-session','/api/signals/scan']);assert.deepEqual(writes.filter(p=>!allowed.has(p)),[]);
  report.checks.push({name,...state,offAfterStopAndReload:true,settingsPreserved:true,noFinancialWriteRequests:true});await page.close();
 }
 assert.deepEqual(report.errors,[]);
}finally{
 await browser.close();await mkdir('docs/verification',{recursive:true});
 await writeFile('docs/verification/sniper-auto-scanner-browser.json',JSON.stringify(report,null,2)+'\n');
}
console.log(JSON.stringify({checks:report.checks.length,errors:report.errors},null,2));
