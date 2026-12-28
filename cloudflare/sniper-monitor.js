import { createMonitor, monitorConfig } from '../server/lib/sniperintelligence/monitor.js';
import { INSTRUMENTS } from '../server/lib/symbols.js';

const CODE=new Map(INSTRUMENTS.filter(i=>i.deriv).map(i=>[i.s,i.deriv]));
const key='sniper-intelligence-monitor-v1';
const response=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-aurum-runtime':'cloudflare-readonly'}});

function publicRequest(payload,WebSocketImpl=globalThis.WebSocket){return new Promise((resolve,reject)=>{
  if(typeof WebSocketImpl!=='function')return reject(Error('PROVIDER_UNAVAILABLE'));
  const socket=new WebSocketImpl('wss://api.derivws.com/trading/v1/options/ws/public');let settled=false;
  const done=(error,value)=>{if(settled)return;settled=true;clearTimeout(timer);try{socket.close();}catch{}error?reject(error):resolve(value);};
  const timer=setTimeout(()=>done(Error('PROVIDER_TIMEOUT')),8000);
  socket.addEventListener('open',()=>{try{socket.send(JSON.stringify(payload));}catch{done(Error('PROVIDER_UNAVAILABLE'));}});
  socket.addEventListener('message',e=>{try{const data=JSON.parse(typeof e.data==='string'?e.data:new TextDecoder().decode(e.data));if(data.error)return done(Error('PROVIDER_UNAVAILABLE'));if(data.tick||data.candles)done(null,data.tick||data.candles);}catch{done(Error('PROVIDER_UNAVAILABLE'));}});
  socket.addEventListener('error',()=>done(Error('PROVIDER_UNAVAILABLE')));
});}

export class SniperMonitor {
  constructor(state,env={}){
    this.state=state;this.env=env;this.cfg=monitorConfig(env);this.started=false;
    const code=s=>CODE.get(String(s||'').toUpperCase())||null,request=env.SNIPER_TEST_REQUEST||publicRequest;
    const fetchQuote=env.SNIPER_TEST_QUOTE|| (async symbol=>{const c=code(symbol);if(!c)return null;const q=await request({ticks:c,req_id:1});return q?{price:q.quote,epoch:q.epoch,provider:'Deriv public',verified:true}:null;});
    const fetchCandles=env.SNIPER_TEST_CANDLES|| (async(symbol,tf)=>{const c=code(symbol);if(!c)return null;const rows=await request({ticks_history:c,count:120,end:'latest',style:'candles',granularity:tf==='M15'?900:900});return {candles:rows,source:'Deriv public candles',verified:true,fetchedAt:Date.now()};});
    this.monitor=createMonitor({symbols:this.cfg.symbols,intervalMs:this.cfg.intervalMs,staleMs:this.cfg.staleMs,storage:{get:()=>state.storage.get(key),put:(_k,v)=>state.storage.put(key,v)},fetchQuote,fetchCandles,fetchBook:env.SNIPER_TEST_BOOK||null,fetchDerivatives:env.SNIPER_TEST_DERIVATIVES||null,fetchNews:env.SNIPER_TEST_NEWS||null});
  }
  async fetch(request){const url=new URL(request.url);if(request.method!=='GET'&&request.method!=='POST')return response({error:'method_not_allowed'},405);if(url.pathname==='/wake'){if(request.method!=='POST')return response({error:'method_not_allowed'},405);await this.wake();return response({ok:true,scheduled:true,intervalMs:this.cfg.intervalMs});}if(request.method!=='GET')return response({error:'method_not_allowed'},405);const data=await this.monitor.load();if(!data)return response({schema:url.pathname==='/graph'?'sniper-signal-graph-v1':'sniper-monitor-v1',runtime:'cloudflare-durable-object',status:'NOT_STARTED',configured:this.cfg.symbols.length,configuredSources:0,activeSources:0,configuredRelationships:0,activeRelationships:0,intervalMs:this.cfg.intervalMs,rows:[],note:'Scheduled monitoring starts from the cron trigger; no dashboard process is required.'},503);return response(url.pathname==='/graph'?{...data.graph,runtime:'cloudflare-durable-object',storage:'durable-object'}:{...data,runtime:'cloudflare-durable-object',storage:'durable-object'});}
  async wake(){if(!this.cfg.enabled)return;const next=await this.state.storage.getAlarm();if(!next)await this.state.storage.setAlarm(Date.now()+1000);}
  async alarm(){if(!this.cfg.enabled)return;try{await this.monitor.load();await this.monitor.tick();}finally{await this.state.storage.setAlarm(Date.now()+this.cfg.intervalMs);}}
}
