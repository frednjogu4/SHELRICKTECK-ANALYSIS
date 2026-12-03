import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { buildPreNewsAdvisories, selectPreNewsUpdates, preNewsText, localNewsTime, newsCountdown, renderPreNews, NEWS_MAX_AGE_MS } from '../../src/prenews.js';
import { notify, pushNotificationItem, listNotifications, unreadNotificationCount, markNotificationRead } from '../../src/notify.js';
import { notificationSignalCandidates } from '../../src/notificationsignals.js';
const now=Date.parse('2026-11-23T10:00:00Z');
const event={t:now+20*60000,country:'USD',event:'CPI m/m',impact:'High',forecast:'0.3%',previous:'0.2%'};
const config={entries:[event],fetchedAtMs:now,source:'ForexFactory public weekly calendar',nowMs:now,timeZone:'Africa/Nairobi'};
const reading={symbol:'XAU/USD',signal:'SELL',confidence:87,entry:2500,stop_loss:2510,tp1:2480,ts:now,tf:'5m',source:'Exness MT5'};

test('pre-news reports exact local release time, affected gold/FX/indices, risk, unknown probability and conditional scenarios',()=>{
 const {items:[item]}=buildPreNewsAdvisories({...config,readings:[reading]});
 assert.match(item.localTime,/13:20:00/);assert.match(item.localTime,/Africa\/Nairobi/);
 assert.equal(item.countdown,'In 00:20:00');assert.equal(item.direction,'WAIT');assert.equal(item.directionConfidencePct,null);
 for(const market of ['XAU/USD','EUR/USD','USD/JPY','NAS100'])assert.ok(item.markets.includes(market));
 assert.equal(item.risk,'HIGH');assert.equal(item.avoid,true);assert.match(item.advisor,/avoid new entries/);
 assert.deepEqual(item.technical[0],{symbol:'XAU/USD',direction:'SELL',score:87,source:'Exness MT5',generatedAtMs:now,status:'ACTIVE'});
 const text=preNewsText(item);assert.match(text,/IF.*XAU\/USD SELL/);assert.match(text,/IF.*XAU\/USD BUY/);assert.match(text,/NOT predictions/);assert.match(text,/uncalibrated/);
 assert.equal(item.actual,'Not verified by this feed');assert.equal(item.forecast,'0.3%');
});
test('missing, stale, future or failed schedule cannot produce an automated alert',()=>{
 for(const patch of [{entries:null},{fetchedAtMs:null},{fetchedAtMs:now-NEWS_MAX_AGE_MS-1},{fetchedAtMs:now+1},{source:''}]){
  const model=buildPreNewsAdvisories({...config,...patch});assert.notEqual(model.sourceStatus,'CURRENT SCHEDULE');
  assert.deepEqual(selectPreNewsUpdates(model.items,{},now),[]);
  for(const item of model.items)assert.match(item.advisor,/WAIT/);
 }
 const empty=buildPreNewsAdvisories({...config,entries:[]});assert.equal(empty.sourceStatus,'CURRENT SCHEDULE');assert.equal(empty.items.length,0);
});
test('no timed claims for all-day/malformed/unsupported releases; low impact is displayed but not pushed',()=>{
 const model=buildPreNewsAdvisories({...config,entries:[null,{...event,t:null},{...event,t:NaN},{...event,country:'CNY'},{...event,impact:'Holiday'},{...event,impact:'Low'}]});
 assert.equal(model.items.length,1);assert.equal(model.items[0].impact,'Low');assert.deepEqual(selectPreNewsUpdates(model.items,{},now),[]);
});
test('actual release, consensus and technical direction are not fabricated; stale/daily/reversed data becomes unknown',()=>{
 for(const patch of [{ts:now-300000},{ts:now+1},{source:'Yahoo Finance'},{signal:'WAIT'},{entry:0}]){
  const item=buildPreNewsAdvisories({...config,readings:[{...reading,...patch}]}).items[0];assert.equal(item.technical[0].direction,'UNKNOWN');assert.equal(item.technical[0].score,null);
 }
 const model=buildPreNewsAdvisories({...config,entries:[{...event,forecast:'',previous:''}],readings:[reading,{...reading,signal:'WAIT',ts:now+1}]});
 assert.equal(model.items[0].forecast,'Unavailable');assert.equal(model.items[0].technical[0].direction,'UNKNOWN','do not fall back to an older attractive direction');
 const foreign=buildPreNewsAdvisories({...config,entries:[{...event,country:'GBP'}]}).items[0];assert.match(foreign.scenarios[0],/No calibrated/);
 const fomc=buildPreNewsAdvisories({...config,entries:[{...event,event:'FOMC Interest Rate Decision'}]}).items[0];assert.match(fomc.scenarios[0],/hawkish/);assert.match(fomc.scenarios[1],/dovish/);
});
test('30/15/5-minute catch-up alerts, revisions, reload dedupe and throttle preserve history without clock spam',()=>{
 const state={},model=buildPreNewsAdvisories(config);
 assert.equal(selectPreNewsUpdates(model.items,state,now)[0].milestone,30);
 const persisted=JSON.parse(JSON.stringify(state));assert.equal(selectPreNewsUpdates(model.items,persisted,now+1000).length,0);
 const five=buildPreNewsAdvisories({...config,nowMs:now+16*60000});assert.equal(selectPreNewsUpdates(five.items,state,now+16*60000)[0].milestone,5,'catch up even after a suspended tab missed 15-minute milestone');
 const revised=buildPreNewsAdvisories({...config,entries:[{...event,forecast:'0.4%'}],nowMs:now+16*60000});
 assert.equal(selectPreNewsUpdates(revised.items,state,now+16*60000).length,0);
 assert.equal(selectPreNewsUpdates(revised.items,state,now+17*60000)[0].updated,true);
 assert.equal(selectPreNewsUpdates(revised.items,state,now+17*60000+1000).length,0);
 const released=buildPreNewsAdvisories({...config,nowMs:event.t+1000});assert.equal(released.items[0].phase,'POST-RELEASE');assert.equal(selectPreNewsUpdates(released.items,state,event.t+1000).length,0);
});
test('rescheduled release and technical reversal create new revision but never a trade payload',()=>{
 const first=buildPreNewsAdvisories({...config,readings:[reading]}).items[0];
 const reverse=buildPreNewsAdvisories({...config,readings:[{...reading,signal:'BUY',stop_loss:2490,tp1:2520}]}).items[0];assert.notEqual(first.revision,reverse.revision);assert.equal(reverse.direction,'WAIT');
 const shifted=buildPreNewsAdvisories({...config,entries:[{...event,t:event.t+60000}]}).items[0];assert.equal(first.id,shifted.id);assert.notEqual(first.revision,shifted.revision);
 const news=pushNotificationItem({dedupeKey:'pre-news-test-1',signalType:'NEWS_ALERT',symbol:'XAU/USD',direction:'WAIT',newsEvent:{id:first.id,revision:first.revision,releaseAtMs:event.t,sourceFetchedAtMs:now},expiresAtMs:Date.now()+10000});
 assert.equal(news.strength,null,'no null -> 0 confidence fabrication');
 const before=unreadNotificationCount();markNotificationRead(news.id);assert.equal(unreadNotificationCount(),before-1);
 pushNotificationItem({dedupeKey:'pre-news-test-2',signalType:'NEWS_ALERT',direction:'WAIT',newsEvent:{id:first.id,revision:reverse.revision,releaseAtMs:event.t}});
 assert.equal(news.status,'SUPERSEDED');assert.equal(news.newsEvent.revision,first.revision);assert.ok(listNotifications().some(n=>n.id===news.id));
 assert.equal(notificationSignalCandidates(listNotifications(),{broker:'mt5',environment:'demo',knownSymbols:new Set(['XAU/USD'])}).length,0);
});
test('rendered advisor is safe text, preserves open details and reports unknown schedule honestly',()=>{
 const dom=new JSDOM('<div id="panel"></div>'),panel=dom.window.document.getElementById('panel');
 const model=buildPreNewsAdvisories({...config,entries:[{...event,event:'<img src=x onerror=alert(1)>'}]});renderPreNews(panel,model,{goldOnly:true});assert.equal(panel.querySelector('img'),null);
 assert.match(panel.textContent,/13:20:00/);panel.querySelector('details').open=true;renderPreNews(panel,model);assert.equal(panel.querySelector('details').open,true);
 renderPreNews(panel,buildPreNewsAdvisories({entries:null}));assert.match(panel.textContent,/unknown/);assert.doesNotMatch(panel.textContent,/No timed matching/);
 assert.match(localNewsTime(event.t,'bad-timezone'),/UTC/);assert.equal(newsCountdown(now,now),'Release now 00:00:00');assert.equal(newsCountdown(now,now+1000),'Released 00:00:01 ago');dom.window.close();
});
test('actual app notification dispatcher issues typed read-only news records and persists revision dedupe',()=>{
 const source=readFileSync(new URL('../../src/main.js',import.meta.url),'utf8');
 const fn=source.slice(source.indexOf('function checkScheduledNewsAlerts(now='),source.indexOf('\nasync function renderNewsCal()'));
 const calls=[],saved=new Map(),ctx={newsAlertCheckAt:0,preNewsRevisionState:null,PRE_NEWS_STATE_KEY:'test-revisions',currentPreNewsModel:()=>buildPreNewsAdvisories(config),selectPreNewsUpdates,preNewsText,
  localStorage:{getItem:k=>saved.get(k)||null,setItem:(k,v)=>saved.set(k,v)},notify:(...args)=>calls.push(args),pushWA:()=>{}};
 vm.createContext(ctx);vm.runInContext(fn+';this.check=checkScheduledNewsAlerts',ctx);ctx.check(now);assert.equal(calls.length,1);assert.equal(calls[0][2].signalType,'NEWS_ALERT');assert.equal(calls[0][2].direction,'WAIT');assert.equal(calls[0][2].expiresAtMs,event.t);
 ctx.check(now+16000);assert.equal(calls.length,1);assert.ok(saved.has('test-revisions'));
 ctx.currentPreNewsModel=()=>buildPreNewsAdvisories({...config,fetchedAtMs:now-NEWS_MAX_AGE_MS-1});ctx.check(now+32000);assert.equal(calls.length,1);
});

test('generic success notifications cannot fabricate a BUY direction or zero-percent confidence',()=>{
 notify('Generic success audit fixture','Not a signal',{tag:'news-success-fixture',kind:'ok'});
 const record=listNotifications().find(n=>n.title==='Generic success audit fixture');
 assert.equal(record.direction,'INFO');assert.equal(record.strength,null);assert.equal(record.signalType,'INFO');
});

test('separate same-name releases on one day are not collapsed, but identical duplicate rows are',()=>{
 const model=buildPreNewsAdvisories({...config,entries:[event,event,{...event,t:event.t+3600000}]});
 assert.equal(model.items.length,2);assert.notEqual(model.items[0].id,model.items[1].id);
});
