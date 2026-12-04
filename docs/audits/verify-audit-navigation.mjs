// Offline built-page audit. No provider/bridge/API requests or execution controls.
// SHELRICKTECH_BROWSER_DEPS=/tmp/browser-check LD_LIBRARY_PATH=/tmp/al2023/lib node docs/audits/verify-audit-navigation.mjs
import {createRequire} from 'node:module';
import {resolve,join,dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {writeFile} from 'node:fs/promises';
const require=createRequire(join(resolve(process.env.SHELRICKTECH_BROWSER_DEPS||'.'),'package.json'));
const puppeteer=require('puppeteer-core');
const {default:chromium}=await import(pathToFileURL(resolve(dirname(require.resolve('@sparticuz/chromium')),'../esm/index.js')).href);
const base=process.env.SHELRICKTECH_BROWSER_URL||'http://127.0.0.1:4180/';
const report={scope:'Offline navigation/render checks, not broker/provider/embedded external chart acceptance. All API/socket/external requests blocked.',checks:[],errors:[]};
const browser=await puppeteer.launch({executablePath:await chromium.executablePath(),args:[...chromium.args,'--no-sandbox'],headless:true});
try{
 for(const width of [1440,390]){
  const page=await browser.newPage();await page.setViewport({width,height:1000});
  page.on('pageerror',e=>report.errors.push({width,error:e.message}));
  await page.setRequestInterception(true);page.on('request',r=>{
   const url=new URL(r.url());if(url.origin===new URL(base).origin&&!url.pathname.startsWith('/api')&&r.method()==='GET')return r.continue();return r.abort();
  });
  await page.evaluateOnNewDocument(()=>Object.defineProperty(window,'WebSocket',{value:undefined,configurable:true}));
  await page.goto(base,{waitUntil:'domcontentloaded'});await page.waitForFunction(()=>window.__aurumAppStarted===true,{timeout:20000});
  if(!await page.$eval('#appShell',n=>n.classList.contains('ready')))await page.$eval('#guestBtn',n=>n.click());
  const views=await page.$$eval('.nav-item[data-view]',ns=>ns.map(n=>n.dataset.view));
  for(const view of views){
   await page.$eval(`.nav-item[data-view="${view}"]`,n=>n.click());
   await page.waitForFunction(v=>document.getElementById('view-'+v)?.classList.contains('active'),{timeout:5000},view);
   report.checks.push(await page.evaluate(({width,view})=>{
    const panel=document.getElementById('view-'+view);
    return {width,view,exists:!!panel,visible:panel.getBoundingClientRect().width>0,
      hasContent:panel.textContent.trim().length>10,noPageOverflow:document.documentElement.scrollWidth<=innerWidth+2,
      executionLocked:document.getElementById('placeOrderBtn').disabled&&document.getElementById('sniperExecToggle').disabled};
   },{width,view}));
  }
  await page.close();
 }
}finally{await browser.close();}
report.failed=report.checks.filter(c=>Object.values(c).some(v=>v===false));
await writeFile('docs/audits/COMPLETE_AUDIT_BROWSER.json',JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({checks:report.checks.length,failed:report.failed,errors:report.errors},null,2));
if(report.failed.length||report.errors.length)process.exitCode=1;
