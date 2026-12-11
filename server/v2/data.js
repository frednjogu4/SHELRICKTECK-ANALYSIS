import {PUBLIC_DATA_SCOPE} from '../lib/publicdatascope.js';
import WebSocket from 'ws';
import {config} from './config.js';
export const SYMBOLS=Object.freeze({XAUUSD:'frxXAUUSD',EURUSD:'frxEURUSD',GBPUSD:'frxGBPUSD',BTCUSD:'cryBTCUSD'});
export function validateCandles(rows,tf,now=Date.now()){
 const seconds=config.timeframes[tf];
 if(!seconds||!Array.isArray(rows)||rows.length<202)return {ok:false,reason:'INSUFFICIENT_CLOSED_CANDLES'};
 let last=-Infinity;
 for(const r of rows){
  if(!['time','open','high','low','close'].every(k=>Number.isFinite(r[k]))||r.time%seconds!==0||r.time<=last||r.time*1000+seconds*1000>now||Math.min(r.open,r.close,r.low)<=0||r.high<Math.max(r.open,r.close,r.low)||r.low>Math.min(r.open,r.close,r.high))return {ok:false,reason:'INVALID_OR_OPEN_CANDLE'};
  if(last!==-Infinity&&r.time-last!==seconds)return {ok:false,reason:'CANDLE_GAP'};
  last=r.time;
 }
 if(now-(last+seconds)*1000>seconds*1000+config.data.maximumQuoteAgeMs)return {ok:false,reason:'STALE_CANDLES'};
 return {ok:true};
}
export function quoteValid(q,now=Date.now()){
 return !!q&&Number.isFinite(q.at)&&q.at<=now&&now-q.at<=config.data.maximumQuoteAgeMs&&Number.isFinite(q.bid)&&Number.isFinite(q.ask)&&q.bid>0&&q.ask>=q.bid;
}
// Public, read-only Deriv classic feed. Never infers spread/volume from last price.
export class PublicFeed {
 constructor({journal,appId,Socket=WebSocket,clock=Date.now}){this.journal=journal;this.appId=appId;this.Socket=Socket;this.clock=clock;this.frames={};this.quotes={};this.pending=new Map();this.req=0;this.attempt=0;this.status='UNCONFIGURED';this.stopped=false;}
 start(){
  if(!/^\d{1,12}$/.test(this.appId||'')){this.status='UNCONFIGURED';return;}
  this.stopped=false;this.connect();
 }
 connect(){
  if(!PUBLIC_DATA_SCOPE.derivPublicData){this.status='DISABLED';return;}
  if(this.stopped)return;
  this.status='CONNECTING';
  const socket=this.socket=new this.Socket('wss://ws.derivws.com/websockets/v3?app_id='+this.appId);
  socket.on('open',()=>{this.status='CONNECTED';this.journal.append('FEED_CONNECTED',{source:'DERIV_PUBLIC',executionCapable:false});this.poll();this.pollTimer=setInterval(()=>this.poll(),60000);});
  socket.on('message',raw=>{try{this.receive(JSON.parse(raw.toString()));}catch{this.drop('INVALID_FEED_MESSAGE');}});
  socket.on('close',()=>this.drop('FEED_DISCONNECTED'));socket.on('error',()=>this.drop('FEED_ERROR'));
 }
 request(body,meta){const req_id=++this.req;this.pending.set(req_id,{...meta,at:this.clock()});this.socket.send(JSON.stringify({...body,req_id}));}
 poll(){
  if(this.socket?.readyState!==1)return;
  if([...this.pending.values()].some(p=>this.clock()-p.at>30000))return this.drop('FEED_TIMEOUT');
  // Only four symbols, bounded requests; no reconnect replays of execution.
  for(const [pair,symbol] of Object.entries(SYMBOLS)){
   this.request({ticks_history:symbol,style:'ticks',count:1,end:'latest'},{pair,kind:'quote'});
   for(const [tf,granularity] of Object.entries(config.timeframes))this.request({ticks_history:symbol,style:'candles',count:240,end:'latest',granularity},{pair,tf,kind:'candles'});
  }
 }
 receive(msg){
  const meta=this.pending.get(msg.req_id);if(!meta)return;this.pending.delete(msg.req_id);
  if(msg.error){this.status='DEGRADED';this.journal.append('FEED_REJECTED',{pair:meta.pair,timeframe:meta.tf||null,reason:'PROVIDER_REJECTED'});return;}
  if(meta.kind==='quote'){
   const price=Number(msg.history?.prices?.at(-1)),at=Number(msg.history?.times?.at(-1))*1000;
   if(!Number.isFinite(price)||price<=0||!Number.isFinite(at))throw Error('QUOTE');
   this.quotes[meta.pair]={last:price,at,bid:null,ask:null,volume:null,source:'DERIV_PUBLIC',synthetic:false};
  }else{
   if(!Array.isArray(msg.candles))throw Error('CANDLES');
   const seconds=config.timeframes[meta.tf];
   const rows=msg.candles.map(c=>({time:c.epoch,open:c.open,high:c.high,low:c.low,close:c.close,volume:null})).filter(c=>(c.time+seconds)*1000<=this.clock());
   const result=validateCandles(rows,meta.tf,this.clock());
   if(!result.ok){this.status='DEGRADED';this.journal.append('DATA_REJECTED',{pair:meta.pair,timeframe:meta.tf,reason:result.reason});return;}
   this.frames[meta.pair]??={};this.frames[meta.pair][meta.tf]=rows;
  }
 }
 drop(reason){
  if(this.dropping)return;this.dropping=true;
  clearInterval(this.pollTimer);this.socket?.removeAllListeners();this.socket?.terminate();this.pending.clear();this.quotes={};this.frames={};this.status='DISCONNECTED';
  this.journal.append('FEED_PAUSED',{reason});
  if(!this.stopped){const delay=Math.min(config.data.reconnectMaximumMs,1000*2**Math.min(this.attempt++,5));this.timer=setTimeout(()=>{this.dropping=false;this.connect();},delay);}
 }
 stop(){this.stopped=true;clearTimeout(this.timer);clearInterval(this.pollTimer);this.socket?.removeAllListeners();this.socket?.terminate();this.pending.clear();this.status='STOPPED';}
}
