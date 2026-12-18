import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
import {notify,pushNotificationItem,listNotifications,LEVEL_GUIDE} from '../../src/notify.js';

const now=Date.now(),id='re-audit-fixture-'+now;
test('generic success and string severity compatibility never manufacture signal direction or missing confidence',()=>{
 for(const [n,options] of [['object',{kind:'ok'}],['string','ok'],['null',null]]){
  const title=id+n;notify(title,'Informational fixture only',options);
  const record=listNotifications().find(n=>n.title===title);
  assert.equal(record.direction,'INFO');assert.equal(record.signalType,'INFO');assert.equal(record.strength,null);
 }
});
test('absent, null, boolean, blank and nonfinite confidence remain unknown rather than Number(null)=0',()=>{
 for(const [i,strength] of [undefined,null,false,'',NaN,Infinity].entries()){
  const record=pushNotificationItem({dedupeKey:id+'unknown'+i,strength});assert.equal(record.strength,null);
 }
 assert.equal(pushNotificationItem({dedupeKey:id+'explicit-zero',strength:0}).strength,0);
});
test('typed news revision preserves history, scopes supersession and projects only known metadata',()=>{
 const newsEvent={id,revision:'one',releaseAtMs:now+60000,sourceFetchedAtMs:now,apiToken:'synthetic-must-not-project'};
 const previous=pushNotificationItem({dedupeKey:id+'first',signalType:'NEWS_ALERT',direction:'WAIT',newsEvent,broker:'MT5',accountMode:'DEMO'});
 pushNotificationItem({dedupeKey:id+'other-mode',signalType:'NEWS_ALERT',newsEvent:{...newsEvent,revision:'other-mode'},broker:'MT5',accountMode:'REAL'});
 assert.equal(previous.status,'ACTIVE');
 const next=pushNotificationItem({dedupeKey:id+'second',signalType:'NEWS_ALERT',direction:'WAIT',newsEvent:{...newsEvent,revision:'two'},broker:'MT5',accountMode:'DEMO'});
 assert.equal(previous.status,'SUPERSEDED');assert.equal(previous.newsEvent.revision,'one');assert.equal(next.newsEvent.revision,'two');
 assert.ok(listNotifications().includes(previous));assert.doesNotMatch(JSON.stringify(next),/synthetic-must-not-project|apiToken/);
 assert.equal(next.entry,null);assert.equal(next.stopLoss,null);assert.equal(next.takeProfit,null);
});
test('stop-level guidance cannot claim a broker close or fill from a crossed price alone',()=>{
 const message=LEVEL_GUIDE.sl('EUR/USD','BUY',1.1);assert.match(message,/status is unverified/);assert.doesNotMatch(message,/position closed|order filled/);
});
test('credential forms distinguish password-manager fields from bridge token and accurately label account restrictions',()=>{
 const dom=new JSDOM(readFileSync('index.html','utf8'));
 try{
  const doc=dom.window.document;
  for(const prefix of ['exness','mt5']){
   const input=doc.getElementById(prefix+'Pass');assert.equal(input.value,'');assert.match(input.placeholder,prefix==='exness'?/investor is view-only/:/DEMO and REAL remain read-only/); /* sign-in form: 18 Dec redesign wording */
   assert.match(input.autocomplete,/ current-password$/);assert.equal(input.type,'password');
  }
  assert.equal(doc.getElementById('mt5Token').autocomplete,'off');assert.match(doc.getElementById('derivLoginBtn').textContent,/read-only/);
 }finally{dom.window.close();}
});

test('freshness projection rejects invalid clocks and typed timestamps without mutating historical plans',async()=>{
 const {currentFallbackReading}=await import('../../src/hostedscan.js');
 const at=1800000000000;
 for(const stamp of [null,undefined,false,true,'1800000000','',NaN,Infinity,at/1000+1,at/1000-301]){
  const reading={symbol:'EUR/USD',signal:'BUY',entry:1,stop_loss:.9,tp1:1.3,latest_candle_time:stamp};
  const before={...reading},out=currentFallbackReading(reading,at);
  assert.equal(out.error,'STALE_DATA');assert.equal(out.signal,undefined);assert.equal(out.entry,undefined);assert.deepEqual(reading,before);
 }
 for(const clock of [NaN,Infinity])assert.equal(currentFallbackReading({latest_candle_time:at/1000},clock).error,'STALE_DATA');
 const failed={symbol:'EUR/USD',error:'FEED_ERROR',detail:'Unavailable'};
 assert.equal(currentFallbackReading(failed,at),failed);
});
test('actual browser history boundary rejects every corrupt full series and permits a clean uncached retry',async()=>{
 const {createCandleClient}=await import('../../src/derivhistory.js');
 const {derivCandleRows,fakeSocketClass}=await import('./helpers/market-fixtures.mjs');
 for(const mutate of [rows=>rows[20].close=true,rows=>rows[20].close=[1],rows=>rows[20].close=' ',rows=>delete rows[20].open,
  rows=>rows[20].epoch=rows[19].epoch,rows=>[rows[19],rows[20]]=[rows[20],rows[19]],rows=>rows[20].high=0]){
  let invalid=true,calls=0;
  const {FakeSocket}=fakeSocketClass({onRequest:(socket,message)=>{
   calls++;const rows=derivCandleRows({count:120});if(invalid)mutate(rows);
   setTimeout(()=>socket.reply({msg_type:'candles',req_id:message.req_id,candles:rows}),0);
  }});
  const client=createCandleClient({WebSocketImpl:FakeSocket,lingerMs:5});
  try{await assert.rejects(client.fetchCandles('EUR/USD',60,120));invalid=false;
   assert.equal((await client.fetchCandles('EUR/USD',60,120)).length,120);assert.equal(calls,2);
  }finally{client.close();}
 }
});
