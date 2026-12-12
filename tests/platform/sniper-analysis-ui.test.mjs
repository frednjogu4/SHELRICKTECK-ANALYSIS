import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { mountSniperAnalysis } from '../../src/sniperanalysisui.js';
import { installReadOnlyControls } from '../../src/releasepolicy.js';

function fixture(scan,options={}) {
  const dom=new JSDOM(`<section id="analysis"><span data-analysis="state"></span><select id="symbol"><option>EUR/USD</option><option>BTC/USD</option></select><button data-analysis="run"></button><p data-analysis="status"></p><div data-analysis="result"></div></section><button id="legacy" disabled></button><input id="sniperExecToggle" type="checkbox"><button id="sniperDemoExecute"></button>`);
  const doc=dom.window.document,results=[];
  const removeLock=installReadOnlyControls(doc);
  const root=doc.getElementById('analysis'),select=doc.getElementById('symbol'),legacy=doc.getElementById('legacy');
  const controller=mountSniperAnalysis({root,select,buttons:[legacy],scan,onResult:r=>results.push(r),timeoutMs:50,...options});
  return {doc,root,select,legacy,controller,results,state:()=>root.querySelector('[data-analysis="state"]').textContent,
    close(){controller.dispose();removeLock();dom.window.close();}};
}
const reading=(symbol='EUR/USD')=>({symbol,signal:'WAIT',wait_detail:'M1 and H1 disagree. Wait for alignment.',source:'Deriv public candles',latest_candle_time:Math.floor(Date.now()/1000),candle_current:true,candle_close:Math.floor(Date.now()/300000)*300});

test('public analysis controls remain usable and independent of the automation lock',async()=>{
  const calls=[];const f=fixture(async symbols=>{calls.push(symbols);return [reading()];});
  try{
    assert.equal(f.legacy.disabled,false);
    // Analysis is read-only chrome: it must work whether or not execution is
    // authorised. The AUTOMATION arm switch stays locked in every state.
    assert.equal(f.doc.getElementById('sniperExecToggle').disabled,true);
    // The manual DEMO execute button is a real control now, so it is only
    // disabled while there is no reviewed, armed intent -- not by the release.
    assert.equal(f.doc.getElementById('sniperDemoExecute').handlerLocked,undefined);
    await f.controller.run();assert.equal(f.state(),'WAIT');assert.deepEqual(calls,[['EUR/USD']]);
    assert.match(f.root.textContent,/M1 and H1 disagree/);assert.match(f.root.textContent,/Deriv public candles/);
    assert.equal(f.root.getAttribute('aria-busy'),'false');assert.equal(f.legacy.disabled,false);
    assert.equal(f.root.querySelector('[data-analysis="run"]').disabled,false,'analysis stays usable');
  }finally{f.close();}
});

test('hung analysis times out and can be retried, without automatic retry or late-result overwrite',async()=>{
  let resolve,calls=0;
  const f=fixture(async()=>{calls++;return calls===1?new Promise(r=>resolve=r):[reading()];},{timeoutMs:15});
  try{
    await f.controller.run();assert.equal(f.state(),'UNAVAILABLE');assert.match(f.root.textContent,/timed out/);
    assert.equal(calls,1);assert.equal(f.legacy.disabled,false);
    await f.controller.run();assert.equal(f.state(),'WAIT');
    resolve([{...reading(),signal:'BUY'}]);await new Promise(r=>setTimeout(r,0));
    assert.equal(f.state(),'WAIT');assert.equal(calls,2);assert.equal(f.results.length,2);
  }finally{f.close();}
});

test('changing the market invalidates in-flight results and prevents wrong-symbol presentation',async()=>{
  let resolve;
  const f=fixture(()=>new Promise(r=>resolve=r));
  try{
    const pending=f.controller.run();await Promise.resolve();
    f.controller.select('BTC/USD');await pending;
    assert.equal(f.state(),'READY');assert.equal(f.legacy.disabled,false);
    resolve([reading('EUR/USD')]);await new Promise(r=>setTimeout(r,0));
    assert.equal(f.results.length,0);assert.match(f.root.textContent,/BTC\/USD selected/);
  }finally{f.close();}
});

test('failures, stale data and empty answers are unavailable; UI text cannot inject markup or secrets from thrown errors',async()=>{
  for(const scan of [async()=>{throw new Error('SECRET_TOKEN_VALUE');},async()=>[],async()=>[{...reading(),latest_candle_time:1}]]){
    const f=fixture(scan);
    try{await f.controller.run();assert.equal(f.state(),'UNAVAILABLE');assert.equal(f.legacy.disabled,false);assert.doesNotMatch(f.root.textContent,/SECRET_TOKEN_VALUE/);}finally{f.close();}
  }
  const f=fixture(async()=>[{...reading(),wait_detail:'<img src=x onerror=alert(1)>'}]);
  try{await f.controller.run();assert.equal(f.root.querySelector('img'),null);assert.match(f.root.textContent,/<img/);}finally{f.close();}
});

test('WAIT never renders placeholder entry/SL/TP as a trade setup; duplicate clicks share one busy operation',async()=>{
  let resolve,calls=0;const f=fixture(()=>{calls++;return new Promise(r=>resolve=r);});
  try{
    const pending=f.controller.run();await Promise.resolve();await f.controller.run();
    assert.equal(calls,1);assert.equal(f.legacy.disabled,true);
    resolve([{...reading(),entry:100,stop_loss:90,tp1:120}]);await pending;
    assert.doesNotMatch(f.root.textContent,/Entry reference|SL reference|TP1 reference/);
  }finally{f.close();}
});

test('the original lower-page analysis trigger brings result feedback into view',async()=>{
  let scrolled=0,resolve;const f=fixture(()=>new Promise(r=>resolve=r));
  try{
    f.root.scrollIntoView=options=>{assert.equal(options.block,'start');scrolled++;};
    f.legacy.click();await Promise.resolve();assert.equal(scrolled,1);assert.equal(f.state(),'LOADING');
    resolve([reading()]);await new Promise(r=>setTimeout(r,0));assert.equal(f.state(),'WAIT');
  }finally{f.close();}
});
