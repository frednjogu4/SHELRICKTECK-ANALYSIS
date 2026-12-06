#!/usr/bin/env node
// Offline Chromium only. Every real API/provider request is blocked and every
// WebSocket is a local JS mock; no terminal, broker login, binding or STOP mutation.
import { createRequire } from 'node:module';
import { resolve, join, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { mkdir, writeFile } from 'node:fs/promises';
const require=createRequire(join(resolve(process.env.SHELRICKTECH_BROWSER_DEPS||'.'),'package.json'));
const puppeteer=require('puppeteer-core');
const {default:chromium}=await import(pathToFileURL(resolve(dirname(require.resolve('@sparticuz/chromium')),'../esm/index.js')).href);
const base=process.env.SHELRICKTECH_BROWSER_URL||'http://127.0.0.1:4180/';
const output=resolve('docs/screenshots/mt5-identity');await mkdir(output,{recursive:true});
const report={scope:'Offline mocked binding diagnostics only. No real API/socket/MT5 connection, account login, restart, rebind, order or STOP change.',checks:[],errors:[]};
const browser=await puppeteer.launch({executablePath:await chromium.executablePath(),args:[...chromium.args,'--no-sandbox'],headless:true});
try{
 for(const [name,width,height,rejected]of[['desktop',1440,1000,false],['mobile',390,844,false],['mobile-token-rejected',390,844,true]]){
  const page=await browser.newPage();await page.setViewport({width,height});page.on('pageerror',e=>report.errors.push({name,error:e.message}));
  await page.setRequestInterception(true);page.on('request',r=>{
   const url=new URL(r.url());if(url.origin===new URL(base).origin&&!url.pathname.startsWith('/api')&&!url.pathname.startsWith('/local-config'))return r.continue();return r.abort();
  });
  await page.evaluateOnNewDocument(({rejected})=>{
   window.__identityMockFrames=[];
   class MockSocket{
    static OPEN=1;static CLOSED=3;
    constructor(url){this.url=String(url);this.readyState=0;if(/^ws:\/\/(127\.0\.0\.1|localhost):/.test(this.url))setTimeout(()=>{this.readyState=1;this.onopen?.();},0);}
    addEventListener(type,fn){this['on'+type]=fn;}removeEventListener(type){this['on'+type]=null;}
    send(raw){const m=JSON.parse(raw);window.__identityMockFrames.push({type:m.type,hasLogin:'login'in m,hasPassword:'password'in m,hasToken:'token'in m});
     const reply=m.type==='auth'?(rejected?{type:'error',message:'Mock token rejected'}:{type:'auth_ok'}):m.type==='diagnostics'
      ?{type:'diagnostics',diagnostics:{binding:{bound:true,account_masked:'••••4321',server:'Exness-MOCK-READONLY'},execution_enabled:false}}
      :{type:'error',message:'Unexpected mock command'};
     setTimeout(()=>this.onmessage?.({data:JSON.stringify({id:m.id,...reply})}),0);
    }
    close(){this.readyState=3;this.onclose?.();}
   }
   Object.defineProperty(window,'WebSocket',{value:MockSocket,configurable:true});
  },{rejected});
  await page.goto(base,{waitUntil:'domcontentloaded'});await page.waitForFunction(()=>window.__aurumAppStarted===true,{timeout:15000});
  await page.$eval('#authTabMt5',n=>n.click());
  await page.evaluate(()=>{document.getElementById('mt5Url').value='ws://127.0.0.1:8788';document.getElementById('exnessAccountMode').value='real';
   document.getElementById('mt5AuthBridgeToken').value='OFFLINE_MOCK_TOKEN';document.getElementById('exnessPass').value='MOCK_PASSWORD_NOT_SENT';
   const n=document.createElement('p');n.textContent='OFFLINE MOCK CHECK — NOT YOUR ACCOUNT OR A REAL CONNECTION';n.style.color='#e7c66f';document.getElementById('mt5IdentityInspector').prepend(n);});
  await page.$eval('#mt5IdentityInspector [data-identity="inspect"]',n=>n.click());
  await page.waitForFunction(rejected=>{const t=document.querySelector('#mt5IdentityInspector [data-identity="result"]').textContent;return rejected?t.includes('BRIDGE_TOKEN_REJECTED'):t.includes('Exness-MOCK-READONLY');},{timeout:10000},rejected);
  report.checks.push(await page.evaluate(({name,rejected})=>{
   const root=document.getElementById('mt5IdentityInspector'),text=root.querySelector('[data-identity="result"]').textContent,frames=window.__identityMockFrames;
   const types=frames.map(f=>f.type);
   return{name,noOverflow:document.documentElement.scrollWidth<=innerWidth+2,
    onlyReadOnlyFrames:JSON.stringify(types)===JSON.stringify(rejected?['auth']:['auth','diagnostics']),
    noBrokerCredentials:frames.every(f=>!f.hasLogin&&!f.hasPassword),
    passwordUnchanged:document.getElementById('exnessPass').value==='MOCK_PASSWORD_NOT_SENT',
    remainsUnauthenticated:!document.getElementById('appShell').classList.contains('ready'),
    resultExplicit:rejected?text.includes('Identity could not be inspected'):text.includes('NOT account authentication')&&text.includes('••••4321'),
    tokenNotInOutput:!text.includes('OFFLINE_MOCK_TOKEN'),retryEnabled:!root.querySelector('button').disabled,
    executionLocked:document.getElementById('sniperExecToggle').disabled&&document.getElementById('sniperDemoExecute').disabled};
  },{name,rejected}));
  await page.$eval('#mt5IdentityInspector',n=>n.scrollIntoView({block:'center'}));
  await (await page.$('#mt5IdentityInspector')).screenshot({path:join(output,name+'.png')});await page.close();
 }
}finally{await browser.close();}
const failed=report.checks.filter(c=>Object.values(c).some(v=>v===false));
await writeFile(join(output,'verification.json'),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({checks:report.checks.length,failed,errors:report.errors},null,2));if(failed.length||report.errors.length)process.exitCode=1;
