import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
import {signalNotificationFields} from '../../src/notificationsignals.js';
import {pushNotificationItem,listNotifications,markNotificationRead,clearResolvedNotifications,refreshExpiredNotifications} from '../../src/notify.js';
import {derivSnapshotIdentity} from '../../src/readonlydiagnostics.js';
import {mountChart} from '../../src/tradingview.js';
import {initSettingsPanels} from '../../src/tradingcommand.js';
const now=1800000000000;
const reading={symbol:'AUD/USD',signal:'BUY',confidence:81,strength:63,entry:1,stop_loss:.9,tp1:1.2,tf:'5m',source:'Synthetic test provider',generatedAtMs:now-100000};

test('notification generation/expiry uses original evidence, never delivery-clock renewal',()=>{
 const fields=signalNotificationFields(reading,{},now);
 assert.equal(fields.generatedAtMs,reading.generatedAtMs);assert.equal(fields.expiresAtMs,reading.generatedAtMs+180000);
 assert.equal(fields.strength,63);assert.equal(fields.confidence,81);assert.equal(fields.status,'ACTIVE');
 assert.equal(signalNotificationFields({...reading,expiresAtMs:now+3000},{},now).expiresAtMs,now+3000);
 assert.equal(signalNotificationFields({...reading,generatedAtMs:now-180000},{},now).status,'EXPIRED');
 assert.equal(signalNotificationFields({...reading,generatedAtMs:now+1},{},now).status,'WAIT');
 const missing=signalNotificationFields({...reading,generatedAtMs:undefined},{},now);
 assert.equal(missing.generatedAtMs,null);assert.equal(missing.expiresAtMs,null);assert.equal(missing.status,'WAIT');
 assert.equal(signalNotificationFields({...reading,strength:undefined},{},now).strength,null);
});

test('same-direction versions supersede, late older delivery cannot invalidate current, reversal is audited',()=>{
 const base={signalType:'ENTRY_SIGNAL',symbol:'REAUDIT_VERSION',timeframe:'5m',broker:'MT5',accountMode:'DEMO',direction:'BUY',expiresAtMs:Date.now()+60000};
 const old=pushNotificationItem({...base,id:'reaudit-old',generatedAtMs:1000,dedupeKey:'reaudit-old'});
 const current=pushNotificationItem({...base,id:'reaudit-current',generatedAtMs:2000,dedupeKey:'reaudit-current'});
 assert.equal(old.status,'INVALIDATED');assert.match(old.events.at(-1).reason,/Superseded/);
 const delayed=pushNotificationItem({...base,id:'reaudit-delay',generatedAtMs:1500,dedupeKey:'reaudit-delay'});
 assert.equal(delayed.status,'INVALIDATED');assert.equal(current.status,'ACTIVE');
 const otherAccount=pushNotificationItem({...base,accountMode:'REAL',id:'reaudit-real',direction:'SELL',generatedAtMs:2500,dedupeKey:'reaudit-real'});
 assert.equal(current.status,'ACTIVE');assert.equal(otherAccount.status,'ACTIVE');
 pushNotificationItem({...base,id:'reaudit-reversal',direction:'SELL',generatedAtMs:3000,dedupeKey:'reaudit-reversal'});
 assert.equal(current.status,'INVALIDATED');assert.match(current.events.at(-1).reason,/Direction changed/);
 assert.equal(listNotifications({symbol:base.symbol,status:'ACTIVE',accountMode:'DEMO'}).length,1);
});

test('expiry event records observation and effective time; archive preserves searchable history',()=>{
 const created=Date.now();
 const record=pushNotificationItem({id:'reaudit-expiry',symbol:'REAUDIT_ARCHIVE',title:'unique searchable signal',status:'ACTIVE',expiresAtMs:created+100,dedupeKey:'reaudit-expiry'});
 refreshExpiredNotifications(created+200);assert.equal(record.status,'EXPIRED');
 assert.equal(record.events.at(-1).effectiveAtMs,created+100);assert.equal(record.events.at(-1).atMs,created+200);
 markNotificationRead(record.id);clearResolvedNotifications();assert.ok(record.archivedAtMs);
 assert.ok(listNotifications({query:'unique searchable',includeArchived:true}).some(n=>n.id===record.id));
 assert.equal(listNotifications({query:'unique searchable',includeArchived:false}).length,0);
});

test('full notification history is no longer silently truncated to 120 records',()=>{
 for(let i=0;i<125;i++)pushNotificationItem({id:'reaudit-retain-'+i,symbol:'REAUDIT_RETAIN',title:'retain fixture '+i,dedupeKey:'reaudit-retain-'+i});
 assert.equal(listNotifications({symbol:'REAUDIT_RETAIN'}).length,125);
});

test('Deriv identity requires explicit consistent mode and received snapshot, masks ID and withholds absent metrics',()=>{
 const account={loginid:'VR12345678',currency:'USD',balance:100,is_virtual:1};
 const opts={observedAtMs:now,nowMs:now};const identity=derivSnapshotIdentity(account,opts);
 assert.equal(identity.connected,true);assert.equal(identity.accountId,'••••5678');assert.equal(identity.environment,'demo');
 assert.equal(identity.equity,null);assert.equal(identity.freeMargin,null);assert.equal(identity.syncTsSec,now/1000);
 for(const options of [{...opts,observedAtMs:undefined},{...opts,nowMs:now+45001},{...opts,observedAtMs:now+1},{...opts,environment:'real'}])assert.equal(derivSnapshotIdentity(account,options).connected,false);
 assert.equal(derivSnapshotIdentity({...account,is_virtual:undefined},opts).connected,false);
 assert.equal(derivSnapshotIdentity({...account,balance:'100'},opts).balance,null);
});

test('TradingView offline→online retries existing official URL but never attests external data; disposal removes retry',async t=>{
 const dom=new JSDOM('<section id="chart"></section>');const oldDoc=globalThis.document,oldNav=Object.getOwnPropertyDescriptor(globalThis,'navigator');
 globalThis.document=dom.window.document;const nav={onLine:true};Object.defineProperty(globalThis,'navigator',{value:nav,configurable:true});
 t.after(()=>{dom.window.close();globalThis.document=oldDoc;if(oldNav)Object.defineProperty(globalThis,'navigator',oldNav);else delete globalThis.navigator;});
 const root=dom.window.document.querySelector('#chart');await mountChart(root,'EUR/USD');const frame=root.querySelector('iframe');
 frame.dispatchEvent(new dom.window.Event('load'));assert.equal(frame.dataset.dataState,'UNKNOWN');
 nav.onLine=false;dom.window.dispatchEvent(new dom.window.Event('offline'));assert.equal(frame.dataset.dataState,'UNAVAILABLE');
 const url=frame.src;nav.onLine=true;dom.window.dispatchEvent(new dom.window.Event('online'));
 assert.equal(frame.src,url);assert.equal(frame.dataset.dataState,'CONNECTING');
 frame.dispatchEvent(new dom.window.Event('load'));assert.equal(frame.dataset.dataState,'UNKNOWN');assert.match(root.textContent,/UNVERIFIED/);
 dom.window.dispatchEvent(new dom.window.Event('pagehide'));dom.window.dispatchEvent(new dom.window.Event('online'));assert.equal(frame.dataset.dataState,'UNKNOWN');
});

test('real settings markup uses existing panel selector without losing cards',()=>{
 const dom=new JSDOM(readFileSync(new URL('../../index.html',import.meta.url),'utf8'));
 try{const doc=dom.window.document,original=doc.querySelectorAll('#view-settings .card').length;const panels=initSettingsPanels(doc);
 assert.ok(panels);assert.equal(panels.select('settingsBrandCard'),true);assert.equal(doc.querySelector('#settingsBrandCard').hidden,false);
 assert.equal(doc.querySelector('#settingsConnections').hidden,true);assert.equal(panels.select('settingsConnections'),true);
 assert.equal(doc.querySelectorAll('#view-settings .card').length,original+1);assert.ok(doc.querySelector('#settingsAutomationCard'));assert.equal(panels.select('nonexistent'),false);
 }finally{dom.window.close();}
});

test('primary default metadata corrected without rewriting compatibility storage names or opening release',()=>{
 const main=readFileSync(new URL('../../src/main.js',import.meta.url),'utf8');
 const manifest=JSON.parse(readFileSync(new URL('../../public/manifest.webmanifest',import.meta.url),'utf8'));
 assert.match(main,/name:'Shelricktech',tag:/);assert.equal(manifest.short_name,'Shelricktech');
 assert.match(readFileSync(new URL('../../src/notify.js',import.meta.url),'utf8'),/aurum_notifications_v2/);
 const policy=JSON.parse(readFileSync(new URL('../../server/lib/release_policy.json',import.meta.url),'utf8'));
 assert.equal(policy.executionAvailable,false);assert.equal(policy.realExecution,false);
});
