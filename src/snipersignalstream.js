/** Fetch-based SSE supports the existing private token header (never tokens in URLs). */
export async function consumeSignalEvents(response,onEvent,{signal,maxBuffer=2_000_000}={}){
 if(!response.ok||!response.headers.get('content-type')?.includes('text/event-stream')||!response.body?.getReader)throw Error('SIGNAL_STREAM_UNAVAILABLE');
 const reader=response.body.getReader(),decoder=new TextDecoder();let buffer='';
 const abort=()=>{void reader.cancel().catch(()=>{});};signal?.addEventListener('abort',abort,{once:true});
 try{
  while(!signal?.aborted){
   const {done,value}=await reader.read();if(done)break;
   buffer=(buffer+decoder.decode(value,{stream:true})).replace(/\r\n/g,'\n');
   if(buffer.length>maxBuffer)throw Error('SIGNAL_STREAM_TOO_LARGE');
   let end;
   while((end=buffer.indexOf('\n\n'))!==-1){
    const block=buffer.slice(0,end);buffer=buffer.slice(end+2);let type='message',id=null;const data=[];
    for(const line of block.split('\n')){
     if(line.startsWith('event:'))type=line.slice(6).trim();
     if(line.startsWith('id:'))id=line.slice(3).trim();
     if(line.startsWith('data:'))data.push(line.slice(5).trimStart());
    }
    if(data.length){
     if(id!==null&&!/^\d{1,16}$/.test(id))throw Error('INVALID_SIGNAL_EVENT_CURSOR');
     const seq=id===null?null:Number(id);if(seq!==null&&!Number.isSafeInteger(seq))throw Error('INVALID_SIGNAL_EVENT_CURSOR');
     await onEvent({type,seq,data:JSON.parse(data.join('\n'))});
    }
   }
  }
 }finally{signal?.removeEventListener('abort',abort);await reader.cancel().catch(()=>{});reader.releaseLock();}
}

/** Resumable, at-least-once consumer. Cursor advances only after successful application. */
export function createSignalSubscription({request,onSnapshot,onEvent,onStatus,setTimeoutImpl=setTimeout,clearTimeoutImpl=clearTimeout}){
 let disposed=false,cursor=null,controller=null,timer=null,watchdog=null,delay=1000;
 const status=value=>{if(!disposed)onStatus(value);};
 const retry=()=>{if(disposed)return;timer=setTimeoutImpl(()=>{timer=null;void connect();},delay);delay=Math.min(30000,delay*2);};
 async function connect(){
  if(disposed)return;controller=new AbortController();const signal=controller.signal;
  const arm=()=>{if(watchdog!==null)clearTimeoutImpl(watchdog);watchdog=setTimeoutImpl(()=>controller?.abort(),20000);};arm();
  try{
   if(cursor===null){
    const response=await request('/api/sniper/signals/snapshot',{signal});if(!response.ok)throw Error('DURABLE_SCANNER_UNAVAILABLE');
    const snapshot=await response.json();if(disposed)return;
    if(!Number.isSafeInteger(snapshot.cursor)||snapshot.cursor<0||!Array.isArray(snapshot.signals)||!Array.isArray(snapshot.active))throw Error('INVALID_SNAPSHOT');
    onSnapshot(snapshot);cursor=snapshot.cursor;
   }
   const response=await request('/api/sniper/signals/events?after='+cursor,{signal});
   await consumeSignalEvents(response,async event=>{
    if(disposed)return;arm();
    if(event.type==='unavailable')throw Error('SIGNAL_STREAM_UNAVAILABLE');
    if(event.type==='reset'){
     if(!Number.isSafeInteger(event.data.cursor)||event.data.cursor<0||!Array.isArray(event.data.signals)||!Array.isArray(event.data.active))throw Error('INVALID_SNAPSHOT');
     onSnapshot(event.data);cursor=event.data.cursor;
    }else if(event.seq===null||event.seq>cursor){onEvent(event);if(event.seq!==null)cursor=event.seq;}
    delay=1000;status('CONNECTED');
   },{signal});
   if(!disposed){status('RECONNECTING');retry();}
  }catch{if(!disposed){status(cursor===null?'SERVICE_UNAVAILABLE':'RECONNECTING');retry();}}
  finally{if(watchdog!==null)clearTimeoutImpl(watchdog);watchdog=null;}
 }
 return {start(){if(!disposed&&!controller&&!timer)void connect();},cursor:()=>cursor,dispose(){disposed=true;controller?.abort();if(watchdog!==null)clearTimeoutImpl(watchdog);if(timer!==null)clearTimeoutImpl(timer);}};
}
