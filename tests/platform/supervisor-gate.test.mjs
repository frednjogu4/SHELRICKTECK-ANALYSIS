import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { supervisorState, mountSupervisorGate } from '../../src/supervisorgate.js';
const report = () => ({schema:'supervisor-gate-v1',observed_at:1000,state:'READ_ONLY',connection:'CONNECTED',stop_latched:false,
  code:'RELEASE_EXECUTION_UNAVAILABLE',checks:[{name:'release',status:'FAILED',code:'RELEASE_EXECUTION_UNAVAILABLE',action:'Complete independent verification.'}]});
function fixture({ command: customCommand, api: customApi, confirm: customConfirm }={}) {
  const dom=new JSDOM(`<div id="gate">${['state','connection','reason','result'].map(k=>`<div data-supervisor="${k}"></div>`).join('')}<ul data-supervisor="checks"></ul>${['verify','review','release'].map(k=>`<button data-supervisor="${k}">${k}</button>`).join('')}</div>`);
  const root=dom.window.document.getElementById('gate'), calls=[], c={connected:true,binding:'account-one',browserPaused:false,plan:{symbol:'US30Cash',side:'SELL',lots:.01,sl:101,tp:97}};
  let time=1000, r=report(), apiStopped=false, released=0;
  const command=async(stage,payload)=>{calls.push(['bridge',stage,payload]);
    if(customCommand)return customCommand(stage,payload);
    if(stage==='status')return structuredClone(r);
    if(stage==='review')return{review_id:'diagnostic-proof',validation:{symbol:'US30Cash',side:'SELL',volume:.01,retcode:0}};
    if(stage==='signoff')return{code:'SIGNOFF_RECORDED_NOT_EXECUTION_AUTHORITY',at:1000};
    if(stage==='stop_review')return{review_id:'stop-proof'};
    if(stage==='stop_release'){r.stop_latched=false;return{stop_latched:false};}
    throw new Error('UNEXPECTED_COMMAND');
  };
  const api=async(path,options)=>{calls.push(['api',path,options]);if(customApi)return customApi(path,options);
    if(path==='/api/ctl/killswitch')return{enabled:apiStopped};
    if(path.endsWith('review-release'))return{ok:true,reviewId:'api-proof'};
    if(path.endsWith('/release')){apiStopped=false;return{ok:true,enabled:false};}
    throw new Error('UNEXPECTED_API');
  };
  const panel=mountSupervisorGate({root,context:()=>c,command,api,confirm:customConfirm||(async()=>true),onStopReleased:()=>released++,now:()=>time});
  return{panel,root,dom,c,calls,get released(){return released;},setReport:patch=>Object.assign(r,patch),setApiStop:v=>{apiStopped=v;},advance:seconds=>{time+=seconds;},text:k=>root.querySelector(`[data-supervisor="${k}"]`).textContent,click:k=>root.querySelector(`[data-supervisor="${k}"]`).click()};
}
const turns=()=>new Promise(r=>setImmediate(r));
test('fresh read-only release is not STOP or EXECUTING; disconnected/stale/unknown are named',()=>{
  let s=supervisorState({report:report(),apiStopped:false,connected:true,now:1000});assert.equal(s.state,'READ-ONLY');assert.equal(s.code,'RELEASE_EXECUTION_UNAVAILABLE');assert.equal(s.canRelease,false);assert.equal(s.executionAuthorized,false);
  assert.equal(supervisorState({report:report(),apiStopped:true,connected:true,now:1000}).state,'EMERGENCY STOP');
  assert.equal(supervisorState({report:report(),apiStopped:false,connected:true,now:1100}).code,'VERIFICATION_REQUIRED');
  assert.equal(supervisorState({report:report(),connected:true,now:1000}).code,'API_STOP_STATE_UNVERIFIED');
  assert.equal(supervisorState({}).connection,'DISCONNECTED');
  assert.equal(supervisorState({report:report(),apiStopped:false,connected:true,browserPaused:true,now:1000}).state,'READ-ONLY');
});
test('Resume checks both backend STOP and bridge readiness, never sends execution or changes a flag',async()=>{
  const f=fixture();await f.panel.refresh();assert.equal(f.text('state'),'READ-ONLY');assert.equal(f.text('connection'),'Exness MT5: CONNECTED');
  assert.match(f.text('reason'),/RELEASE_EXECUTION_UNAVAILABLE/);assert.equal(f.calls.length,2);
  assert.deepEqual(f.calls.map(c=>c[1]).sort(),['/api/ctl/killswitch','status']);
  assert.equal(f.root.querySelector('[data-supervisor="release"]').hidden,true);f.dom.window.close();
});
test('DEMO validation and explicit timestamped sign-off do not arm or claim EXECUTING',async()=>{
  const f=fixture();f.click('review');await turns();assert.match(f.text('result'),/SIGNOFF_RECORDED_NOT_EXECUTION_AUTHORITY/);
  assert.equal(f.text('state'),'READ-ONLY');assert.deepEqual(f.calls.filter(c=>c[0]==='bridge').map(c=>c[1]),['review','signoff','status']);
  assert.equal(f.released,0);f.dom.window.close();
});
test('cancelling sign-off and changing account during confirmation prevent sign-off',async()=>{
  for(const mode of ['cancel','account']){
    let f;f=fixture({confirm:async()=>{if(mode==='account')f.c.binding='account-two';return mode!=='cancel';}});
    f.click('review');await turns();assert.equal(f.calls.some(c=>c[1]==='signoff'),false);f.dom.window.close();
  }
});
test('release requires reviews and confirmation, clears both independent stops, never arms',async()=>{
  const f=fixture();f.setReport({stop_latched:true});f.setApiStop(true);await f.panel.refresh();assert.equal(f.text('state'),'EMERGENCY STOP');
  f.click('release');await turns();assert.equal(f.released,1);assert.equal(f.text('state'),'READ-ONLY');assert.match(f.text('result'),/STOP_RELEASED_NOT_ARMED/);
  assert.deepEqual(f.calls.filter(c=>c[0]==='bridge').map(c=>c[1]),['status','stop_review','stop_release','status']);
  assert.equal(f.calls.some(c=>['execute','arm','order'].includes(c[1])),false);f.dom.window.close();
});
test('bridge-local confirmation advances explicit Node recovery without clearing the effective STOP early',async()=>{
  let node=true, bridge=true; const sequence=[];
  const f=fixture({
    command:async stage=>{
      sequence.push(stage);
      if(stage==='status')return {...report(),stop_latched:node||bridge};
      if(stage==='stop_review')return {review_id:'bridge-proof'};
      if(stage==='stop_release'){bridge=false;return {bridge_released:true,node_stop_active:node,stop_latched:node};}
      throw Error(stage);
    },
    api:async path=>{
      sequence.push(path);
      if(path==='/api/ctl/killswitch')return {enabled:node};
      if(path.endsWith('review-release'))return {ok:true,reviewId:'node-proof'};
      if(path.endsWith('/release')){assert.equal(bridge,false);node=false;return {ok:true,enabled:false};}
      throw Error(path);
    }
  });
  await f.panel.refresh();assert.equal(f.text('state'),'EMERGENCY STOP');f.click('release');await turns();
  assert.equal(f.released,1);assert.equal(f.text('state'),'READ-ONLY');assert.match(f.text('result'),/STOP_RELEASED_NOT_ARMED/);
  assert.ok(sequence.indexOf('stop_release')<sequence.indexOf('/api/ctl/killswitch/release'));f.dom.window.close();
});
test('cancelled recovery sends neither release; partial API recovery never claims complete success',async()=>{
  const f=fixture({confirm:async()=>false});f.setReport({stop_latched:true});await f.panel.refresh();f.click('release');await turns();
  assert.equal(f.calls.some(c=>c[1]==='stop_release'),false);assert.equal(f.released,0);f.dom.window.close();
  const g=fixture({api:async path=>path.endsWith('review-release')?{ok:true,reviewId:'proof'}:path.endsWith('/release')?{ok:false,enabled:true}:{enabled:true}});
  g.setReport({stop_latched:true});await g.panel.refresh();g.click('release');await turns();assert.equal(g.released,0);assert.match(g.text('result'),/API_STOP_RELEASE_UNCONFIRMED/);g.dom.window.close();
});
test('stale browser pause is not presented as backend emergency STOP',async()=>{
  const f=fixture();f.c.browserPaused=true;await f.panel.refresh();assert.equal(f.text('state'),'READ-ONLY');assert.match(f.text('reason'),/BROWSER_AUTOMATION_PAUSED/);
  assert.equal(f.root.querySelector('[data-supervisor="release"]').textContent,'Review & clear browser pause');f.dom.window.close();
});
test('late disposed/replacement view response cannot repaint; backend text is not HTML',async()=>{
  let resolve;const f=fixture({command:()=>new Promise(r=>{resolve=r;})});const refresh=f.panel.refresh();
  const replacement=f.root.cloneNode(true);f.root.replaceWith(replacement);resolve(report());await refresh;assert.equal(replacement.querySelector('[data-supervisor="connection"]').textContent,'Exness MT5: VERIFYING');f.dom.window.close();
  const g=fixture();g.setReport({code:'<img src=x onerror=alert(1)>'});await g.panel.refresh();assert.equal(g.root.querySelector('img'),null);assert.match(g.text('reason'),/<img/);g.dom.window.close();
});
