/** Bounded read-only signal polling. Deliberately has no execution/authorization API. */
export function createSniperAutoScan({scan,getSymbols,getScope,onResult,onState=()=>{},
 intervalMs=30000,timeoutMs=30000,concurrency=2,now=Date.now,
 setTimeoutImpl=setTimeout,clearTimeoutImpl=clearTimeout}={}){
 if(![scan,getSymbols,getScope,onResult,onState].every(f=>typeof f==='function')
  ||!Number.isFinite(intervalMs)||intervalMs<30000||!Number.isFinite(timeoutMs)||timeoutMs<1000
  ||!Number.isInteger(concurrency)||concurrency<1||concurrency>2)throw Error('INVALID_SCAN_CONFIGURATION');
 let enabled=false,disposed=false,generation=0,timer=null,binding=null,universe='',cycle=0,completed=0,total=0,lastCompletedAt=null,reason='OFF';
 const pending=new Set();
 const symbols=()=>[...new Set((getSymbols()||[]).filter(s=>typeof s==='string'&&s.length>0))].slice(0,500);
 const state=()=>({enabled,busy:pending.size>0,inFlight:pending.size,phase:enabled?(pending.size?'SCANNING':'WAITING'):pending.size?'DRAINING':'OFF',cycle,completed,total,lastCompletedAt,reason});
 const notify=()=>{if(!disposed)onState(state());};
 function stop(why='OWNER_STOP'){
  enabled=false;generation++;if(timer!==null)clearTimeoutImpl(timer);timer=null;reason=why;notify();
 }
 function valid(g){
  if(disposed||!enabled||g!==generation)return false;
  if(binding!==getScope()){stop('ACCOUNT_CHANGED');return false;}
  if(universe!==JSON.stringify(symbols())){stop('SCOPE_CHANGED');return false;}
  return true;
 }
 async function read(symbol,g){
  // Retain the real provider promise until it settles. Timeout/stop never frees
  // its slot for another read, so repeated toggles cannot multiply connections.
  let deadline;
  const request=Promise.resolve().then(()=>valid(g)?scan([symbol],{isCurrent:()=>valid(g)}):[]);
  pending.add(request);notify();
  request.finally(()=>{pending.delete(request);notify();}).catch(()=>{});
  try{
   const results=await Promise.race([request,new Promise((_,reject)=>{
    deadline=setTimeoutImpl(()=>reject(Error('SCAN_TIMEOUT')),timeoutMs);
   })]);
   if(!valid(g))return;
   const reading=Array.isArray(results)?results.find(r=>r?.symbol===symbol):null;
   onResult(reading||{symbol,error:'SCAN_NO_DATA',source:'unavailable'});
   completed++;notify();
  }catch(error){
   if(!valid(g))return;
   onResult({symbol,error:'SCAN_UNAVAILABLE',source:'unavailable'});
   completed++;stop(error?.message==='SCAN_TIMEOUT'?'SCAN_TIMEOUT':'SCAN_FAILED');
  }finally{if(deadline!==undefined)clearTimeoutImpl(deadline);}
 }
 async function run(g){
  try{
   if(!valid(g))return;
   const list=symbols();completed=0;total=list.length;cycle++;notify();let cursor=0;
   await Promise.all(Array.from({length:Math.min(concurrency,list.length)},async()=>{
    while(valid(g)&&cursor<list.length){const symbol=list[cursor++];await read(symbol,g);}
   }));
   if(!valid(g))return;
   lastCompletedAt=now();reason='WAITING_NEXT_CYCLE';notify();
   timer=setTimeoutImpl(()=>{timer=null;void run(g);},intervalMs);
  }catch{if(valid(g))stop('SCAN_FAILED');}
 }
 return {
  start(){
   if(disposed)return false;
   if(enabled)return true;
   if(pending.size){reason='WAIT_FOR_PENDING_READS';notify();return false;}
   if(!symbols().length){reason='NO_MARKETS';notify();return false;}
   binding=getScope();universe=JSON.stringify(symbols());enabled=true;reason='STARTED';const g=++generation;
   void run(g);return true;
  },
  stop,checkContext(){if(enabled)valid(generation);},status:state,
  dispose(){stop('DISPOSED');disposed=true;}
 };
}
