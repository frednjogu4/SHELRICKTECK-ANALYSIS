// Offline Chromium integration against the real built UI. No broker/API access.
// Run with SHELRICKTECH_BROWSER_DEPS pointing to a disposable puppeteer-core +
// @sparticuz/chromium installation; optional SHELRICKTECH_BROWSER_URL defaults below.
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
const report={scope:'Offline Chromium, synthetic device settings and unavailable providers. Not Windows, broker or execution acceptance.',checks:[],errors:[]};
try{
 for(const [name,width,height]of [['desktop',1440,1000],['mobile',390,844]]){
  const page=await browser.newPage();await page.setViewport({width,height});
  page.on('pageerror',e=>report.errors.push({name,message:e.message}));
  await page.setRequestInterception(true);
  page.on('request',r=>{
   const u=new URL(r.url());
   if(u.origin===new URL(base).origin&&!u.pathname.startsWith('/api/'))return r.continue();
   return r.abort();
  });
  await page.evaluateOnNewDocument(()=>{Object.defineProperty(window,'WebSocket',{value:undefined,configurable:true});});
  await page.goto(base,{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>window.__aurumAppStarted===true);
  await page.evaluate(()=>{
   localStorage.setItem('repair_preservation_fixture','SYNTHETIC preserved preference');
   localStorage.setItem('aurum_sniper_v2',JSON.stringify({emergencyHalted:true,execEnabled:false}));
  });
  let expectedBuild;
  for(let reload=0;reload<3;reload++){
   if(reload){await page.reload({waitUntil:'domcontentloaded'});await page.waitForFunction(()=>window.__aurumAppStarted===true);}
   if(!await page.$eval('#appShell',n=>n.classList.contains('ready')))await page.$eval('#guestBtn',n=>n.click());
   await page.$eval('[data-view="automation"]',n=>n.click());
   await page.waitForSelector('#sniperCommandCentre');
   const state=await page.evaluate(()=>({
    build:document.querySelector('meta[name="aurum-build"]').content,
    centres:document.querySelectorAll('#sniperCommandCentre').length,
    visible:!!document.querySelector('#sniperCommandCentre').getBoundingClientRect().width,
    executionLocked:document.getElementById('sniperDemoExecute').disabled,
    stop:JSON.parse(localStorage.getItem('aurum_sniper_v2')).emergencyHalted,
    preserved:localStorage.getItem('repair_preservation_fixture'),
    noOverflow:document.documentElement.scrollWidth<=innerWidth+2,
    d1:!!document.querySelector('[data-tf="D1"]')
   }));
   expectedBuild??=state.build;
   assert.equal(state.build,expectedBuild);assert.equal(state.centres,1);assert.equal(state.visible,true);
   assert.equal(state.executionLocked,true);assert.equal(state.stop,true);assert.equal(state.noOverflow,true);assert.equal(state.d1,true);
   assert.equal(state.preserved,'SYNTHETIC preserved preference');
   await page.$eval('[data-tf="H4"]',n=>n.click());
   await page.waitForFunction(()=>document.querySelector('[data-cc="chartReason"]').textContent.includes('CANDLE_TRANSPORT_UNAVAILABLE'));
   const reason=await page.$eval('[data-cc="chartReason"]',n=>n.textContent);
   assert.match(reason,/H4/);assert.match(reason,/No fallback prices/);
   report.checks.push({name,reload,...state,h4FailureExplicit:true});
  }
  await page.close();
 }
 assert.deepEqual(report.errors,[]);
}finally{
 await browser.close();await mkdir('docs/verification',{recursive:true});
 await writeFile('docs/verification/sniper-reload-repair-browser.json',JSON.stringify(report,null,2)+'\n');
}
console.log(JSON.stringify({checks:report.checks.length,errors:report.errors},null,2));
