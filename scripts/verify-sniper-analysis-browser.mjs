#!/usr/bin/env node
// Offline UI regression only: no external network, terminal, order, auth or STOP mutation.
import { createRequire } from 'node:module';
import { resolve, join, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { mkdir, writeFile } from 'node:fs/promises';
const require=createRequire(join(resolve(process.env.SHELRICKTECH_BROWSER_DEPS||'.'),'package.json'));
const puppeteer=require('puppeteer-core');
const {default:chromium}=await import(pathToFileURL(resolve(dirname(require.resolve('@sparticuz/chromium')),'../esm/index.js')).href);
const base=process.env.SHELRICKTECH_BROWSER_URL||'http://127.0.0.1:4180/';
const output=resolve('docs/screenshots/sniper-analysis');await mkdir(output,{recursive:true});
const report={scope:'Offline Chromium with every API/provider/socket request blocked. Read-only UI tests, not live provider or Windows acceptance.',checks:[],errors:[]};
const browser=await puppeteer.launch({executablePath:await chromium.executablePath(),args:[...chromium.args,'--no-sandbox'],headless:true});
try{
 for(const [name,width,height,paused]of[['desktop',1440,1000,false],['mobile',390,844,false],['mobile-stop',390,844,true]]){
  const page=await browser.newPage();await page.setViewport({width,height});page.on('pageerror',e=>report.errors.push({name,error:e.message}));
  const mutations=[];
  await page.setRequestInterception(true);page.on('request',r=>{
   const url=new URL(r.url());if(url.origin===new URL(base).origin&&!url.pathname.startsWith('/api'))return r.continue();
   if(!['GET','HEAD','OPTIONS'].includes(r.method()))mutations.push({path:url.pathname,method:r.method()});return r.abort();
  });
  await page.evaluateOnNewDocument(({paused,origin})=>{
   Object.defineProperty(window,'WebSocket',{value:undefined,configurable:true});
   if(paused&&location.origin===origin)localStorage.setItem('aurum_sniper_v2',JSON.stringify({emergencyHalted:true,execEnabled:false}));
  },{paused,origin:new URL(base).origin});
  await page.goto(base,{waitUntil:'domcontentloaded'});await page.waitForFunction(()=>window.__aurumAppStarted===true,{timeout:15000});
  if(!await page.$eval('#appShell',n=>n.classList.contains('ready')))await page.$eval('#guestBtn',n=>n.click());
  await page.$eval('[data-view="automation"]',n=>n.click());
  const controls=await page.evaluate(()=>({analysisEnabled:!document.getElementById('sniperDemoReview').disabled,
   marketCount:document.getElementById('sniperAnalysisSymbol').options.length,
   executionLocked:document.getElementById('sniperExecToggle').disabled&&document.getElementById('sniperDemoExecute').disabled,
   closureLocked:document.getElementById('autoProfitCloseChk').disabled}));
  await page.$eval('#sniperDemoReview',n=>n.click());
  await page.waitForFunction(()=>document.querySelector('#sniperReadOnlyAnalysis [data-analysis="state"]').textContent==='UNAVAILABLE',{timeout:35000});
  const result=await page.evaluate(()=>({unavailableExplicit:document.querySelector('#sniperReadOnlyAnalysis [data-analysis="result"]').textContent.includes('Execution: Disabled'),
   retryEnabled:!document.getElementById('sniperDemoReview').disabled,
   noOverflow:document.documentElement.scrollWidth<=innerWidth+2,
   stillLocked:document.getElementById('sniperDemoExecute').disabled}));
  report.checks.push({name,...controls,...result,noBrokerMutationRequests:mutations.every(r=>r.method==='POST'&&['/api/local-session','/api/signals/scan'].includes(r.path)),blockedNonGetRequests:mutations});
  await page.$eval('#sniperReadOnlyAnalysis',n=>n.scrollIntoView({block:'start'}));await page.screenshot({path:join(output,name+'.png')});await page.close();
 }
}finally{await browser.close();}
const failed=report.checks.filter(c=>Object.values(c).some(v=>v===false)||c.marketCount<1);
await writeFile(join(output,'verification.json'),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({checks:report.checks.length,failed,errors:report.errors},null,2));if(failed.length||report.errors.length)process.exitCode=1;
