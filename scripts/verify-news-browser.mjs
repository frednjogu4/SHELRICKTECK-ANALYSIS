#!/usr/bin/env node
// Optional offline Chromium acceptance harness. Requires puppeteer-core and
// @sparticuz/chromium in SHELRICKTECH_BROWSER_DEPS (or the local project).
// Every API response is unavailable except the explicitly labelled calendar
// fixture. No broker, upstream feed or real account is contacted.
import { createRequire } from 'node:module';
import { resolve, join, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { mkdir, writeFile } from 'node:fs/promises';
const require=createRequire(join(resolve(process.env.SHELRICKTECH_BROWSER_DEPS||'.'),'package.json'));
const puppeteer=require('puppeteer-core');
// Use Chromium's ESM build: version 138's CJS bundle references a missing helper.js.
const {default:chromium}=await import(pathToFileURL(resolve(dirname(require.resolve('@sparticuz/chromium')),'../esm/index.js')).href);
const output=resolve('docs/screenshots/pre-news-audit');await mkdir(output,{recursive:true});
const browser=await puppeteer.launch({executablePath:await chromium.executablePath(),args:[...chromium.args,'--no-sandbox'],headless:true});
const report={scope:'Offline Chromium only. Calendar responses explicitly labelled TEST FIXTURE, not live news. Every broker/provider request blocked. No actual orders.',checks:[],errors:[]};
const base=process.env.SHELRICKTECH_BROWSER_URL||'http://127.0.0.1:4180/';
try {
 for(const [name,width,height,fixture] of [['desktop-fixture',1440,1000,true],['mobile-fixture',390,844,true],['mobile-unavailable',390,844,false]]){
  const page=await browser.newPage();await page.setViewport({width,height});page.on('pageerror',e=>report.errors.push({name,error:e.message}));
  const release=Date.now()+20*60000;
  await page.setRequestInterception(true);page.on('request',r=>{
   const url=new URL(r.url());
   if(url.origin===new URL(base).origin&&!url.pathname.startsWith('/api'))return r.continue();
   if(fixture&&url.pathname==='/api/news/calendar')return r.respond({status:200,contentType:'application/json',body:JSON.stringify({source:'TEST FIXTURE · ForexFactory-shaped schedule · NOT LIVE',fetched_at:Date.now(),day:new Date(release).toISOString().slice(0,10),week:[{event:'TEST FIXTURE · CPI m/m · not a live release',country:'USD',impact:'High',forecast:'0.3%',previous:'0.2%',t:release,day:new Date(release).toISOString().slice(0,10),time_utc:new Date(release).toISOString().slice(11,16)}]})});
   return r.abort();
  });
  await page.evaluateOnNewDocument(()=>Object.defineProperty(window,'WebSocket',{value:undefined,configurable:true}));
  await page.goto(base,{waitUntil:'domcontentloaded'});await page.waitForFunction(()=>window.__aurumAppStarted===true,{timeout:15000});
  if(!await page.$eval('#appShell',n=>n.classList.contains('ready')))await page.$eval('#guestBtn',n=>n.click());
  await page.evaluate(()=>{const b=document.createElement('div');b.textContent='BROWSER TEST · FIXTURE / OFFLINE · NOT LIVE NEWS · NO ORDERS';b.style.cssText='position:fixed;bottom:0;left:0;right:0;padding:8px;background:#382800;color:#ffe099;font-size:11px;z-index:9999;text-align:center;';document.body.append(b);});
  for(const [view,panel] of [['overview','dashboardPreNews'],['news','newsPreNews'],['gold','goldPreNews']]){
   await page.$eval(`[data-view="${view}"]`,n=>n.click());
   await page.waitForFunction(({panel,fixture})=>{const text=document.getElementById(panel)?.textContent||'';return fixture?text.includes('TEST FIXTURE · CPI'):text.includes('unknown');},{timeout:15000},{panel,fixture});
   const check=await page.evaluate(({name,view,panel,fixture})=>{const el=document.getElementById(panel);return {name,view,panel,visible:el.getBoundingClientRect().width>0,overflow:document.documentElement.scrollWidth>innerWidth+2,wait:!fixture||el.textContent.includes('WAIT'),unknownProbability:!fixture||el.textContent.includes('uncalibrated'),ordersDisabled:document.getElementById('placeOrderBtn').disabled};},{name,view,panel,fixture});report.checks.push(check);
   if(fixture){await page.$eval('#'+panel+' details',n=>{n.open=true;});await new Promise(r=>setTimeout(r,1100));report.checks.push({name,view,detailsRemainOpen:await page.$eval('#'+panel+' details',n=>n.open)});}
   await page.$eval('#'+panel,n=>n.scrollIntoView({block:'center'}));await page.screenshot({path:join(output,name+'-'+view+'.png')});
  }
  if(name==='desktop-fixture'){
   await page.waitForFunction(()=>JSON.parse(localStorage.getItem('aurum_notifications_v2')||'[]').some(n=>n.signalType==='NEWS_ALERT'&&n.newsEvent),{timeout:22000});
   await page.$eval('#notifBellBtn',n=>n.click());await new Promise(r=>setTimeout(r,200));
   report.checks.push(await page.evaluate(()=>{const items=JSON.parse(localStorage.getItem('aurum_notifications_v2')||'[]').filter(n=>n.newsEvent);return {name:'desktop-fixture',view:'bell',newsHistory:items.length>0,allReadOnly:items.every(n=>n.signalType==='NEWS_ALERT'&&n.direction==='WAIT'),fullEntryTime:/Entry Time: \d{4}-\d{2}-\d{2}/.test(document.getElementById('notifDrawer').textContent)};}));
  }
  await page.close();
 }
}finally{await browser.close();}
const failed=report.checks.filter(c=>Object.entries(c).some(([k,v])=>k==='overflow'?v===true:typeof v==='boolean'&&v===false));
await writeFile(join(output,'verification.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({checks:report.checks.length,failed,errors:report.errors},null,2));
if(failed.length||report.errors.length)process.exitCode=1;
