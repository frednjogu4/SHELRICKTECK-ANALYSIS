#!/usr/bin/env node
// Offline build/UI checks only. No terminal, broker, credentials, orders or STOP mutation.
import { createRequire } from 'node:module';
import { resolve, join, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { mkdir, writeFile } from 'node:fs/promises';
const require=createRequire(join(resolve(process.env.SHELRICKTECH_BROWSER_DEPS||'.'),'package.json'));
const puppeteer=require('puppeteer-core');
const {default:chromium}=await import(pathToFileURL(resolve(dirname(require.resolve('@sparticuz/chromium')),'../esm/index.js')).href);
const base=process.env.SHELRICKTECH_BROWSER_URL||'http://127.0.0.1:4180/';
const output=resolve('docs/screenshots/supervisor-gate');await mkdir(output,{recursive:true});
const report={scope:'Offline Chromium, disconnected terminal. All provider/broker/API/socket traffic blocked. No actual execution, login or STOP release.',checks:[],errors:[]};
const browser=await puppeteer.launch({executablePath:await chromium.executablePath(),args:[...chromium.args,'--no-sandbox'],headless:true});
try{
 for(const [name,width,height,browserPaused]of[['desktop-fresh',1440,1000,false],['mobile-fresh',390,844,false],['mobile-browser-pause',390,844,true]]){
  const page=await browser.newPage();await page.setViewport({width,height});page.on('pageerror',e=>report.errors.push({name,error:e.message}));
  await page.setRequestInterception(true);page.on('request',r=>{
   const url=new URL(r.url());if(url.origin===new URL(base).origin&&!url.pathname.startsWith('/api'))return r.continue();return r.abort();
  });
  await page.evaluateOnNewDocument(({paused,origin})=>{
   Object.defineProperty(window,'WebSocket',{value:undefined,configurable:true});
   if(paused&&location.origin===origin)localStorage.setItem('aurum_sniper_v2',JSON.stringify({emergencyHalted:true,execEnabled:false}));
  },{paused:browserPaused,origin:new URL(base).origin});
  await page.goto(base,{waitUntil:'domcontentloaded'});await page.waitForFunction(()=>window.__aurumAppStarted===true,{timeout:15000});
  if(!await page.$eval('#appShell',n=>n.classList.contains('ready')))await page.$eval('#guestBtn',n=>n.click());
  await page.$eval('[data-view="automation"]',n=>n.click());
  await page.waitForFunction(()=>document.querySelector('#supervisorGatePanel [data-supervisor="state"]')?.textContent==='READ-ONLY',{timeout:10000});
  await page.evaluate(()=>{const n=document.createElement('div');n.textContent='OFFLINE UI CHECK — NO TERMINAL / ORDERS / STOP RELEASE';n.style.cssText='position:fixed;bottom:0;left:0;right:0;padding:8px;background:#382800;color:#ffe099;font-size:11px;z-index:9999;text-align:center';document.body.append(n);});
  report.checks.push(await page.evaluate(({name,browserPaused})=>{
   const root=document.getElementById('supervisorGatePanel'),text=k=>root.querySelector(`[data-supervisor="${k}"]`).textContent;
   const hidden=id=>{const n=document.getElementById(id);return !n||getComputedStyle(n).display==='none';};
   return{name,noOverflow:document.documentElement.scrollWidth<=innerWidth+2,visible:root.getBoundingClientRect().width>0,
    stateReadOnlyNotEmergency:text('state')==='READ-ONLY',connectionExplicit:text('connection')==='Exness MT5: DISCONNECTED',
    reasonNamed:browserPaused?text('reason').includes('BROWSER_AUTOMATION_PAUSED'):text('reason').includes('MT5_DISCONNECTED'),
    noFalseRecovery:root.querySelector('[data-supervisor="release"]').hidden,
    noDisconnectedValidation:root.querySelector('[data-supervisor="review"]').disabled,
    redundantBadgesHidden:hidden('sniperAuthBadge')&&hidden('sniperSupBadge')&&hidden('sniperSupDetail'),
    liveExecutionLocked:document.getElementById('sniperExecToggle').disabled&&document.getElementById('placeOrderBtn').disabled};
  },{name,browserPaused}));
  await page.$eval('#supervisorGatePanel',n=>n.scrollIntoView({block:'center'}));await page.screenshot({path:join(output,name+'.png')});await page.close();
 }
}finally{await browser.close();}
const failed=report.checks.filter(c=>Object.values(c).some(v=>v===false));await writeFile(join(output,'verification.json'),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({checks:report.checks.length,failed,errors:report.errors},null,2));if(failed.length||report.errors.length)process.exitCode=1;
