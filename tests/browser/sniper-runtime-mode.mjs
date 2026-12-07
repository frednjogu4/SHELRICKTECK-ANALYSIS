// Built HTML in real Chromium; every response is intercepted and synthetic.
// No local installation, broker, provider or deployed URL is contacted.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve,join,dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
const require=createRequire(join(resolve(process.env.SHELRICKTECH_BROWSER_DEPS||'.'),'package.json'));
const puppeteer=require('puppeteer-core');
const {default:chromium}=await import(pathToFileURL(resolve(dirname(require.resolve('@sparticuz/chromium')),'../esm/index.js')).href);
const html=await readFile('dist/index.html','utf8'),build=JSON.parse(await readFile('dist/build.json','utf8'));
const report={scope:'Built UI with intercepted synthetic LOCAL and CLOUDFLARE origins; no provider/broker/deployed-site/owner-Windows access. Local history here is a synthetic response, not an empirical database result.',build:build.id,checks:[],errors:[]};
const browser=await puppeteer.launch({executablePath:await chromium.executablePath(),args:[...chromium.args,'--no-sandbox'],headless:true});
try{
 for(const [mode,base]of [['web','https://runtime-fixture.workers.dev'],['local','http://127.0.0.1:8788']])for(const [screen,width,height]of [['desktop',1440,1000],['mobile',390,844]]){
  const page=await browser.newPage();await page.setViewport({width,height});await page.bringToFront();const paths=[],writes=[],nonlocal=[];
  page.on('pageerror',e=>report.errors.push({mode,screen,message:e.message}));await page.setRequestInterception(true);
  page.on('request',r=>{
   const u=new URL(r.url());if(u.origin!==base){nonlocal.push(u.origin);return r.abort();}
   paths.push(u.pathname);if(!['GET','HEAD','OPTIONS'].includes(r.method()))writes.push(u.pathname);
   const json=(body,status=200)=>r.respond({status,contentType:'application/json',body:JSON.stringify(body)});
   if(u.pathname==='/app'||u.pathname==='/')return r.respond({status:200,contentType:'text/html',body:html});
   if(u.pathname==='/api/health')return json({ok:true,runtime:mode==='web'?'cloudflare-readonly':'local',release_policy:{mode:'ANALYSIS_ONLY',executionAvailable:false},engines:{},available_now:[]});
   if(u.pathname==='/build.json')return json({...build,runtime:mode==='web'?'cloudflare-readonly':'local'});
   if(u.pathname==='/local-config')return json({});
   if(mode==='local'&&u.pathname==='/api/sniper/signals/snapshot')return json({cursor:1,active:[],signals:[{id:'synthetic-local-only',revision:1,symbol:'EUR/USD',side:'BUY',timeframe:'M1',strategy:'SYNTHETIC RUNTIME UI FIXTURE',status:'ACTIVE',entry:100,stop_loss:99,tp1:102.1,tp2:103,rr:2.1,candleCloseAt:Date.now()-60000,expiresAt:Date.now()+120000,source:'SYNTHETIC LOCAL HISTORY — NOT LIVE'}],config:{revision:1,enabled:true,symbols:['EUR/USD'],timeframes:['M1'],intervalMs:30000}});
   if(mode==='local'&&u.pathname==='/api/sniper/signals/events')return r.respond({status:200,contentType:'text/event-stream',body:'event: heartbeat\ndata: {}\n\n'});
   return json({error:'SYNTHETIC_UNAVAILABLE'},501);
  });
  await page.evaluateOnNewDocument(()=>{Object.defineProperty(window,'WebSocket',{value:undefined,configurable:true});});
  await page.goto(base+'/app',{waitUntil:'domcontentloaded'});await page.waitForFunction(()=>window.__aurumAppStarted===true);
  if(!await page.$eval('#appShell',n=>n.classList.contains('ready')))await page.$eval('#guestBtn',n=>n.click());
  await page.$eval('[data-view="automation"]',n=>n.click());
  await page.waitForFunction(mode=>document.querySelector('[data-cc="scannerMode"]').textContent.startsWith(mode==='web'?'WEB':'LOCAL'),{},mode);
  const state=await page.evaluate(()=>({title:document.querySelector('[data-cc="scannerMode"]').textContent,privacy:document.querySelector('[data-cc="scannerPrivacy"]').textContent,durableHidden:document.querySelector('[data-cc="durableSignals"]').hidden,paperHidden:document.querySelector('[data-cc="paperReplay"]').hidden,browserHidden:document.querySelector('.cc-auto-scan').hidden,executionLocked:document.getElementById('sniperDemoExecute').disabled,noOverflow:document.documentElement.scrollWidth<=innerWidth+2}));
  assert.equal(state.executionLocked,true);assert.equal(state.noOverflow,true);
  if(mode==='web'){
   assert.equal(state.durableHidden,true);assert.equal(state.paperHidden,true);assert.equal(state.browserHidden,false);assert.match(state.privacy,/No background cloud scanner or shared signal history/);
   assert.equal(paths.some(p=>p.startsWith('/api/sniper/signals')||p.startsWith('/api/paper-replay')),false);
   await page.$eval('[data-cc="scanToggle"]',n=>n.click());await page.waitForFunction(()=>document.querySelector('[data-cc="scanToggle"]').getAttribute('aria-checked')==='true');
   await page.waitForFunction(()=>document.querySelector('[data-cc="scanStatus"]').textContent.includes('WAITING NEXT CYCLE'),{timeout:45000});
   await page.$eval('[data-view="overview"]',n=>n.click());assert.equal(await page.$eval('[data-cc="scanToggle"]',n=>n.getAttribute('aria-checked')),'false');
   await page.$eval('[data-view="automation"]',n=>n.click());assert.equal(await page.$eval('[data-cc="scanToggle"]',n=>n.getAttribute('aria-checked')),'false');
  }else{
   await page.waitForFunction(()=>document.querySelector('[data-cc="durableSignals"]').textContent.includes('SYNTHETIC LOCAL HISTORY'));
   assert.equal(state.durableHidden,false);assert.match(state.privacy,/history stay on this PC/);assert.ok(paths.includes('/api/sniper/signals/snapshot'));
  }
  assert.deepEqual(writes.filter(p=>!['/api/local-session','/api/signals/scan'].includes(p)),[]);
  await page.screenshot({path:`docs/verification/sniper-runtime-${mode}-${screen}.png`,fullPage:true});
  report.checks.push({mode,screen,...state,noDurableOrReplayRequests:mode==='web'?paths.every(p=>!p.startsWith('/api/sniper/signals')&&!p.startsWith('/api/paper-replay')):null,browserStartStopOnNavigation:mode==='web',noFinancialWrites:true,syntheticLocalHistoryRendered:mode==='local',nonlocalRequestsBlocked:nonlocal.length});
  await page.close();
 }
 assert.deepEqual(report.errors,[]);
}finally{await browser.close();await mkdir('docs/verification',{recursive:true});await writeFile('docs/verification/sniper-runtime-browser.json',JSON.stringify(report,null,2)+'\n');}
console.log(JSON.stringify({build:build.id,checks:report.checks.length,errors:report.errors},null,2));
