#!/usr/bin/env node
// Explicitly offline browser acceptance. Synthetic candles, when enabled, are visibly watermarked.
import {createRequire} from 'node:module';
import {resolve,join,dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
const require=createRequire(join(resolve(process.env.SHELRICKTECH_BROWSER_DEPS||'.'),'package.json'));
const puppeteer=require('puppeteer-core');
const {default:chromium}=await import(pathToFileURL(resolve(dirname(require.resolve('@sparticuz/chromium')),'../esm/index.js')).href);
const base=process.env.SHELRICKTECH_BROWSER_URL||'http://127.0.0.1:4181/';
const out=resolve('docs/screenshots/sniper-command-centre');await mkdir(out,{recursive:true});
const html=await readFile(resolve('dist/index.html'),'utf8');
const report={scope:'Offline Chromium. API requests blocked; no broker credentials, terminal connection or mutation. Candle fixture is synthetic and watermarked. Not Windows or deployed Cloudflare acceptance.',checks:[],errors:[]};
const browser=await puppeteer.launch({executablePath:await chromium.executablePath(),args:[...chromium.args,'--no-sandbox'],headless:true});
try{
 for(const [name,width,height,cloud,synthetic]of[['desktop-local',1600,1200,false,false],['tablet-local',1024,1100,false,false],['mobile-local',390,844,false,false],['desktop-cloud-offline',1600,1200,true,false],['desktop-synthetic-fixture',1600,1200,false,true]]){
  const page=await browser.newPage();await page.setViewport({width,height});page.on('pageerror',e=>report.errors.push({name,error:e.message}));
  const target=cloud?'https://cloudflare-staging.frednjogu4.workers.dev/app':base,mutations=[];
  await page.setRequestInterception(true);page.on('request',r=>{
   const u=new URL(r.url());if(r.isNavigationRequest()&&u.href===target)return r.respond({status:200,contentType:'text/html',body:html});
   if(!cloud&&u.origin===new URL(base).origin&&!u.pathname.startsWith('/api')&&!u.pathname.includes('update-check'))return r.continue();
   if(!['GET','HEAD','OPTIONS'].includes(r.method()))mutations.push({method:r.method(),path:u.pathname});return r.abort();
  });
  await page.evaluateOnNewDocument(({synthetic})=>{
   if(window!==window.top||location.origin==='null')return;
   localStorage.setItem('aurum_session',JSON.stringify({name:'Offline QA',mode:'live'}));
   localStorage.setItem('aurum_sniper_v2',JSON.stringify({emergencyHalted:true,execEnabled:false,maxDailyLossUsd:42}));
   localStorage.setItem('aurum_sniper_command_v1',JSON.stringify({watchlist:['XAU/USD','EUR/USD','GBP/USD','USD/JPY','US100','US30','GER40'],symbol:'EUR/USD',timeframe:'M5'}));
   if(!synthetic){Object.defineProperty(window,'WebSocket',{value:undefined,configurable:true});return;}
   class SyntheticSocket{
    constructor(){this.readyState=0;setTimeout(()=>{this.readyState=1;this.onopen?.();},5);}
    close(){this.readyState=3;}
    send(raw){const m=JSON.parse(raw);if(m.style!=='candles')return;
     const step=m.granularity,end=Math.floor(Date.now()/1000/step)*step;
     const rows=Array.from({length:m.count},(_,i)=>{const p=1.08+i*.000015+Math.sin(i/5)*.0003+Math.sin(i)*.00008;return{epoch:end-(m.count-1-i)*step,open:p,high:p+.00017,low:p-.00016,close:p+Math.sin(i*.8)*.0001,volume:100+(i%35)*9};});
     setTimeout(()=>this.onmessage?.({data:JSON.stringify({req_id:m.req_id,candles:rows})}),8);
    }
   }
   Object.defineProperty(window,'WebSocket',{value:SyntheticSocket,configurable:true});
  },{synthetic});
  await page.goto(target,{waitUntil:'domcontentloaded'});await page.waitForFunction(()=>window.__aurumAppStarted===true,{timeout:20000});
  if(!await page.$eval('#appShell',n=>n.classList.contains('ready')))await page.$eval('#guestBtn',n=>n.click());
  await page.$eval('[data-view="automation"]',n=>n.click());
  await page.waitForSelector('#sniperCommandCentre');
  await page.$eval('#toast',n=>n.remove()).catch(()=>{});
  if(synthetic){await page.evaluate(()=>{const b=document.createElement('div');b.textContent='SYNTHETIC UI TEST FIXTURE — NOT LIVE MARKET DATA';b.style.cssText='position:fixed;top:0;left:0;right:0;z-index:99999;background:#65420a;color:#fff;text-align:center;padding:9px;font:700 13px system-ui';document.body.append(b);});}
  await page.click('#sniperCommandCentre [data-analysis="run"]');
  await page.waitForFunction(()=>document.getElementById('sniperReadOnlyAnalysis').getAttribute('aria-busy')==='false',{timeout:40000});
  if(synthetic)await page.waitForFunction(()=>document.querySelector('[data-cc="price"]').textContent!=='—',{timeout:15000});
  const check=await page.evaluate(({cloud,synthetic})=>{
   const root=document.getElementById('sniperCommandCentre'),visible=n=>!!n&&!!(n.offsetWidth||n.offsetHeight||n.getClientRects().length)&&getComputedStyle(n).visibility!=='hidden';
   return {runtimeCorrect:root.querySelector('[data-cc="runtime"]').textContent===(cloud?'CLOUDFLARE':'LOCAL'),oneAssessment:root.querySelectorAll('.cc-assessment').length===1,oneAnalysisButton:[...document.querySelectorAll('[data-analysis="run"],#sniperDemoReview')].filter(visible).length===1,
    onePolicyBadge:[...root.querySelectorAll('.cc-policy')].filter(visible).length===1,noDuplicateGlobalStatus:!visible(document.getElementById('sharedSystemStatus'))&&!visible(document.getElementById('accountTopBar')),
    oneHeader:!visible(document.querySelector('.main>.topbar')),noExecutionControls:[...document.querySelectorAll('[data-readonly-execution],#sniperDemoExecute,#sniperExecToggle,#autoProfitCloseChk,#mobOrderBtn,[data-goto="trade"]')].every(n=>!visible(n)&&n.disabled!==false),
    diagnosticsCollapsed:!root.querySelector('.cc-diagnostics').open,unknownIdentity:root.querySelector('[data-cc="mode"]').textContent==='UNKNOWN',noOverflow:document.documentElement.scrollWidth<=innerWidth+2,
    dataStateExplicit:synthetic?root.querySelector('[data-cc="price"]').textContent!=='—':root.querySelector('[data-cc="signal"]').textContent==='WAIT'&&root.querySelector('[data-cc="price"]').textContent==='—',
    stopAndBudgetPreserved:JSON.stringify(JSON.parse(localStorage.getItem('aurum_sniper_v2')))==JSON.stringify({emergencyHalted:true,execEnabled:false,maxDailyLossUsd:42}),
    noCloudMt5Claim:!cloud||root.querySelector('[data-cc="bridge"]').textContent==='LOCAL ONLY'};
  },{cloud,synthetic});
  const root=await page.$('#sniperCommandCentre');await root.screenshot({path:join(out,name+'.png')});
  if(width<700){
   await page.$eval('[data-cc="open"]',n=>n.click());const drawer=await page.$eval('[data-cc="scanner"]',n=>n.dataset.open==='true'&&getComputedStyle(n).display!=='none');
   await page.screenshot({path:join(out,'mobile-scanner-drawer.png')});await page.keyboard.press('Escape');check.mobileDrawerWorks=drawer&&await page.$eval('[data-cc="open"]',n=>n.getAttribute('aria-expanded')==='false');
  }
  if(!cloud&&!synthetic&&width===1600){await page.click('.cc-diagnostics summary');await page.$eval('.cc-diagnostics',n=>n.scrollIntoView({block:'center'}));await page.screenshot({path:join(out,'diagnostics-local.png')});}
  if(synthetic){for(const tf of ['M1','M15','H1','H4','M5']){await page.click(`[data-tf="${tf}"]`);await page.waitForFunction(t=>document.querySelector('[data-cc="canvas"]').getAttribute('aria-label').includes(' '+t+',')&&document.querySelector('[data-cc="price"]').textContent!=='—',{timeout:15000},tf);}check.allChartTimeframesLoad=true;
   await page.click('[data-tab="5"]');check.volumeEvidenceExplicit=await page.$eval('#cc-evidence-panel',n=>n.textContent.includes('Provider volume'));
  }
  // Actual navigation preserves shared notification/menu controls instead of duplicating listeners.
  await page.$eval('[data-view="markets"]',n=>n.click());check.headerToolsRestore=await page.$eval('.main>.topbar',n=>!!n.querySelector('#notifBellBtn'));
  report.checks.push({name,...check,noBrokerMutationRequests:mutations.every(r=>r.method==='POST'&&['/api/local-session','/api/signals/scan'].includes(r.path)),blockedNonGetRequests:mutations});await page.close();
 }
}finally{await browser.close();}
const failed=report.checks.filter(c=>Object.values(c).some(v=>v===false));await writeFile(join(out,'verification.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({checks:report.checks.length,failed,errors:report.errors},null,2));if(failed.length||report.errors.length)process.exitCode=1;
