// Real Chromium presentation check, synthetic signals/candles only; all non-local requests blocked.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve,join,dirname,extname} from 'node:path';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
const root=resolve('.'),require=createRequire(join(resolve(process.env.SHELRICKTECH_BROWSER_DEPS||'.'),'package.json'));
const puppeteer=require('puppeteer-core');
const {default:chromium}=await import(pathToFileURL(resolve(dirname(require.resolve('@sparticuz/chromium')),'../esm/index.js')).href);
const server=createServer(async(req,res)=>{
 try{
  const path=new URL(req.url,'http://fixture.invalid').pathname;
  if(path==='/'){res.setHeader('content-type','text/html');res.end('<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/src/snipercommand.css"></head><body style="margin:0;background:#0a0e16"><section id="view-automation"><div id="sniperReadOnlyAnalysis"><select id="sniperAnalysisSymbol"><option>XAU/USD</option><option>EUR/USD</option><option>US100</option><option>GBP/USD</option></select><button data-analysis="run"></button></div></section></body></html>');return;}
  const file=resolve(root,'.'+path);if(!file.startsWith(root+'/src/')&&!file.startsWith(root+'/server/lib/')){res.writeHead(404);res.end();return;}
  if(!['.js','.css'].includes(extname(file))){res.writeHead(404);res.end();return;}
  res.setHeader('content-type',file.endsWith('.css')?'text/css':'text/javascript');res.end(await readFile(file));
 }catch{res.writeHead(404);res.end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
let browser;const report={scope:'Chromium source-module UI with explicitly SYNTHETIC signals and candles, no broker/provider access or execution authority; not an owner installation test.',checks:[],errors:[]};
try{
 browser=await puppeteer.launch({executablePath:await chromium.executablePath(),args:[...chromium.args,'--no-sandbox'],headless:true});
 for(const [name,width,height]of [['desktop',1440,1000],['mobile',390,844]]){
  const page=await browser.newPage();await page.setViewport({width,height});await page.bringToFront();const blocked=[];
  page.on('pageerror',e=>report.errors.push({name,message:e.message}));await page.setRequestInterception(true);
  page.on('request',r=>{if(new URL(r.url()).origin===base&&r.method()==='GET')return r.continue();blocked.push(r.url());return r.abort();});
  await page.goto(base,{waitUntil:'networkidle0'});
  await page.evaluate(async()=>{
   const {mountSniperCommand}=await import('/src/snipercommand.js');const now=Date.now(),step=300,end=Math.floor(now/1000/step)*step;
   const data={},select=document.getElementById('sniperAnalysisSymbol');window.fixtureCalls=[];
   localStorage.setItem('aurum_sniper_command_v1',JSON.stringify({symbol:'XAU/USD',watchlist:['EUR/USD','US100','GBP/USD']}));
   window.fixture=mountSniperCommand({view:document.getElementById('view-automation'),select,analysis:{select:s=>select.value=s},getReadings:()=>data,
    scanSignals:async ss=>ss.map(symbol=>({symbol,signal:symbol==='GBP/USD'?'WAIT':'BUY',confidence:80,mtf_signal:'BUY_CONFIRMED',latest_candle_time:Date.now()/1000-60,candle_current:true,entry:100,stop_loss:99,tp1:103,source:'SYNTHETIC CHROMIUM SIGNAL — NOT LIVE'})),onScanResult:r=>data[r.symbol]=r,
    fetchCandles:async symbol=>{window.fixtureCalls.push(symbol);return {source:'SYNTHETIC CHROMIUM CANDLES — NOT LIVE',candles:Array.from({length:260},(_,i)=>({time:end-(259-i)*step,open:100+i*.02,high:101+i*.02,low:99+i*.02,close:100.1+i*.02,volume:1}))};}});
   window.fixture.setActive(true);document.querySelector('[data-cc="scanToggle"]').click();
  });
  await page.waitForFunction(()=>['EUR/USD','US100'].includes(document.querySelector('[data-cc="symbol"]').textContent)&&document.querySelector('[data-cc="price"]').textContent!=='—');
  const first=await page.$eval('[data-cc="symbol"]',n=>n.textContent);
  await page.waitForFunction(first=>document.querySelector('[data-cc="symbol"]').textContent!==first&&document.querySelector('[data-cc="price"]').textContent!=='—',{timeout:16000},first);
  const second=await page.$eval('[data-cc="symbol"]',n=>n.textContent);assert.ok(['EUR/USD','US100'].includes(second));
  assert.ok((await page.$eval('[data-cc="canvas"]',n=>n.getAttribute('aria-label'))).includes(second));
  await page.$eval('[data-cc="overviewToggle"]',n=>n.click());assert.equal(await page.$eval('[data-cc="overviewToggle"]',n=>n.textContent),'Resume overview');
  await page.evaluate(()=>window.fixture.select('GBP/USD'));assert.equal(await page.$eval('[data-cc="symbol"]',n=>n.textContent),'GBP/USD');
  await page.$eval('[data-cc="overviewToggle"]',n=>n.click());await page.waitForFunction(()=>document.querySelector('[data-cc="symbol"]').textContent!=='GBP/USD');
  await page.waitForFunction(()=>!document.querySelector('[data-cc="overviewNext"]').disabled);
  const before=await page.$eval('[data-cc="symbol"]',n=>n.textContent);await page.$eval('[data-cc="overviewNext"]',n=>n.click());
  await page.waitForFunction(before=>document.querySelector('[data-cc="symbol"]').textContent!==before,{},before);
  const noOverflow=await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2);assert.equal(noOverflow,true);
  await page.evaluate(()=>window.fixture.setActive(false));assert.equal(await page.$eval('[data-cc="scanToggle"]',n=>n.getAttribute('aria-checked')),'false');
  assert.equal(blocked.length,0);report.checks.push({name,first,second,automaticEightSecondRotation:true,manualPauseResume:true,nextSignal:true,stopsOnNavigation:true,noOverflow,noNonlocalOrWriteRequests:true});
  await page.screenshot({path:`docs/verification/sniper-overview-${name}.png`,fullPage:true});await page.evaluate(()=>window.fixture.dispose());await page.close();
 }
 assert.deepEqual(report.errors,[]);
}finally{
 await browser?.close();await new Promise(r=>server.close(r));await mkdir('docs/verification',{recursive:true});await writeFile('docs/verification/sniper-overview-browser.json',JSON.stringify(report,null,2)+'\n');
}
console.log(JSON.stringify(report,null,2));
