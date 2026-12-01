import {build} from 'esbuild';
import {JSDOM,VirtualConsole} from 'jsdom';
import {readFileSync} from 'node:fs';
let bundle;
export async function bootModuleApp({hosted=false}={}){
  bundle||=(await build({stdin:{contents:readFileSync('src/main.js','utf8')+`\nwindow.moduleQA={state,patCall,triggerEmergencyStopAll,connectMt5,clearMt5AuthView,refreshMt5Snapshot,refreshMt5Permissions,syncSniperUiControls,renderSniperSelectedDetail,paintSniperRuntimeStatus,getActiveBrokerIdentity,bridge,executeSupervisedSniperEntry,runDynamicProfitTargetWatcher,setSymbol:s=>sniperSelectedSymbol=s,setPermissions:p=>mt5PermissionReport=p,setSnapshotFailed:v=>state.mt5SnapshotFailed=v,preparation:()=>sniperEntryPreparation};`,resolveDir:process.cwd()+'/src',sourcefile:'module-test-main.js'},bundle:true,write:false,format:'iife',define:{'import.meta.env':'{}'},logLevel:'silent'})).outputFiles[0].text;
  const errors=[],frames=[],held=[],requests=[],now=()=>Date.now()/1000;
  const permissions=()=>({schema:'mt5-permissions-v1',observed_at:now(),freshness:'CURRENT',terminal_connected:true,identity_verified:true,terminal_trade_allowed:true,terminal_tradeapi_disabled:false,account_trade_allowed:true,account_trade_expert:true});
  let responder=m=>{
    if(m.type==='ping')return {type:'pong'};
    if(m.type==='auth')return {type:'auth_ok'};
    if(m.type==='login')return {type:'logged',account:'••••1234',server:'Exness-Mock',environment:'demo',read_only:false,diagnostics:{permissions:permissions()}};
    if(m.type==='account')return {type:'account',terminal_connected:true,identity_verified:true,server:'Exness-Mock',currency:'USD',verified_at:now(),environment:'demo',balance:1000,equity:1000,margin_free:900,daily_realized_pl:0,ts:now(),pending_orders_count:0,open_positions_count:0,entry_quality_policy:'protected-entry-v1',entry_fee_configured:true,journal_account_key:'mock-binding'};
    if(m.type==='positions'||m.type==='pending_orders')return {type:m.type,list:[],ts:now()};
    if(m.type==='diagnostics')return {type:'diagnostics',diagnostics:{permissions:permissions(),binding:{bound:true,account_masked:'••••1234'}}};
    if(m.type==='quote')return {type:'quotes',server_time_ms:Date.now(),quotes:[{symbol:'EURUSD',requested_symbol:m.symbols[0],bid:1.1,ask:1.1001,time:now(),contract_size:100000,volume_min:0.01,volume_max:100,volume_step:0.01,point:0.00001}]};
    return {type:'error',message:'Mock has no data for '+m.type};
  };
  const vc=new VirtualConsole();vc.on('jsdomError',e=>errors.push(e.message));vc.on('error',(...a)=>errors.push(a.join(' ')));
  let closing=false;
  const dom=new JSDOM(readFileSync('index.html','utf8').replace('<script type="module" src="/src/main.js"></script>',()=>'<script>'+bundle+'</script>'),{url:hosted?'https://module-test.workers.dev/':'http://127.0.0.1:8788/app',runScripts:'dangerously',pretendToBeVisual:true,virtualConsole:vc,beforeParse(w){
    w.matchMedia=()=>({matches:false,addEventListener(){},removeEventListener(){}});w.scrollTo=()=>{};w.Element.prototype.scrollIntoView=()=>{};
    w.fetch=async(path,init={})=>{requests.push({path:String(path),method:init.method||'GET',body:init.body});if(closing)return new Promise(()=>{});return new Response(JSON.stringify({error:'offline QA provider'}),{status:503,headers:{'content-type':'application/json'}});};
    w.WebSocket=class{
      constructor(){this.readyState=0;queueMicrotask(()=>{if(!closing){this.readyState=1;this.onopen?.();}});}
      send(raw){const m=JSON.parse(raw);frames.push(m);const reply=responder(m);if(!reply)held.push({socket:this,message:m});if(reply)queueMicrotask(()=>{if(!closing)this.onmessage?.({data:JSON.stringify({id:m.id,...reply})});});}
      close(){this.readyState=3;queueMicrotask(()=>{if(!closing)this.onclose?.();});}addEventListener(){}removeEventListener(){}
    };
  }});
  const w=dom.window,d=w.document;await new Promise(r=>setTimeout(r,30));d.getElementById('guestBtn').click();
  const flush=()=>new Promise(r=>setTimeout(r,20));
  return {w,d,qa:w.moduleQA,errors,frames,requests,permissions,flush,replyLater(type,reply){const index=held.findIndex(x=>x.message.type===type);if(index<0)throw Error('No held request '+type);const item=held.splice(index,1)[0];item.socket.onmessage?.({data:JSON.stringify({id:item.message.id,...reply})});},setResponder:fn=>{const old=responder;responder=m=>fn(m,old);},
    async connect(){const account=await w.moduleQA.bridge.connectBridge('ws://127.0.0.1:8788',{login:'1234',password:'MOCK-PASSWORD-ONLY',server:'Exness-Mock',environment:'demo',token:'MOCK-TOKEN-ONLY'});w.moduleQA.state.broker={type:'mt5',account};await w.moduleQA.refreshMt5Snapshot();await w.moduleQA.refreshMt5Permissions();w.moduleQA.syncSniperUiControls();},
    close(){closing=true;w.moduleQA.bridge.disconnectBridge('QA teardown');dom.window.close();}};
}
