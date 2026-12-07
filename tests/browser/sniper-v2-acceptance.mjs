// Real browser + new standalone API + disposable SQLite. Synthetic execution only.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {resolve,join,dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {mkdtempSync,rmSync,mkdirSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {EventJournal} from '../../server/v2/journal.js';
import {Runtime} from '../../server/v2/runtime.js';
import {createV2App} from '../../server/v2/server.js';
const require=createRequire(join(resolve(process.env.SHELRICKTECH_BROWSER_DEPS||'.'),'package.json'));
const puppeteer=require('puppeteer-core');
const {default:chromium}=await import(pathToFileURL(resolve(dirname(require.resolve('@sparticuz/chromium')),'../esm/index.js')).href);
const report={scope:'Standalone v2 desktop/mobile, real HTTP API and SQLite; SYNTHETIC only. No provider or owner Windows acceptance.',browserWebSecurityEnabled:true,checks:[],errors:[]};
mkdirSync('docs/verification',{recursive:true});
const browser=await puppeteer.launch({executablePath:await chromium.executablePath(),args:[...chromium.args.filter(a=>a!=='--disable-web-security'),'--no-sandbox'],headless:true});
try{
 for(const [width,height,label] of [[1440,1100,'desktop'],[390,844,'mobile']]){
  const dir=mkdtempSync(join(tmpdir(),'v2-browser-'));const runtime=new Runtime({journal:new EventJournal(join(dir,'events.sqlite')),isStopped:()=>false});
  const server=await new Promise(resolve=>{const s=createV2App(runtime).listen(0,'127.0.0.1',()=>resolve(s));});runtime.start();
  const base='http://127.0.0.1:'+server.address().port,page=await browser.newPage();
  try{
   await page.setViewport({width,height});page.on('pageerror',e=>report.errors.push(e.message));page.on('response',async response=>{if(response.status()>=400)console.log('HTTP_FAILURE',response.url(),response.status(),await response.text());});await page.setRequestInterception(true);page.on('request',r=>new URL(r.url()).origin===base?r.continue():r.abort());
   await page.goto(base+'/v2/',{waitUntil:'networkidle0'});await page.waitForFunction(()=>document.querySelector('#system-state').textContent==='STANDBY');
   assert.equal(await page.$eval('#authorize',n=>n.disabled),true);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
   await page.screenshot({path:'docs/verification/sniper-v2-'+label+'.png',fullPage:true});
   await page.deleteCookie(...await page.cookies());
   await page.click('#real-mode');assert.match(await page.$eval('#notice',n=>n.textContent),/REAL is locked/);
   await page.$eval('#authorize-check',n=>n.click());await page.$eval('#authorize',n=>n.click());
   try{await page.waitForFunction(()=>document.querySelector('#order-count').textContent==='1');}catch(e){report.failure={notice:await page.$eval('#notice',n=>n.textContent),events:runtime.journal.read(12),halted:runtime.execution.stopped()};throw e;}
   assert.equal(runtime.journal.all('ORDER_CONFIRMED').length,1);assert.equal(runtime.status().brokerDemoEnabled,false);assert.equal(runtime.status().realLocked,true);
   await page.reload({waitUntil:'networkidle0'});await page.waitForFunction(()=>document.querySelector('#order-count').textContent==='1');assert.equal(await page.$eval('#authorize-check',n=>n.checked),false);assert.equal(runtime.journal.all('ORDER_CONFIRMED').length,1);
   // Explicit close is separate from halt; keep simulation quote fresh.
   await runtime.tick();await page.$eval('#close-all',n=>n.click());await page.waitForSelector('#close-dialog[open]');assert.equal(runtime.journal.all('POSITION_CLOSED').length,0);
   await page.click('#confirm-close');await page.waitForFunction(()=>document.querySelector('#system-state').textContent==='HALTED');assert.equal(runtime.journal.all('POSITION_CLOSED').length,1);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
   report.checks.push({width,label,confirmationRequired:true,cookieFreeSessionVerified:true,automaticSignalRiskOrder:true,confirmedOrders:1,reloadNoReplay:true,realLocked:true,explicitCloseAndHalt:true,noDocumentOverflow:true});
  }finally{await page.close();await new Promise(resolve=>server.close(resolve));runtime.close();rmSync(dir,{recursive:true,force:true});}
 }
 assert.equal(report.errors.length,0);
}finally{await browser.close();writeFileSync('docs/verification/sniper-v2-browser.json',JSON.stringify(report,null,2)+'\n');}
console.log(JSON.stringify(report,null,2));
