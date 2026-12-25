import { mkdirSync, chmodSync } from 'node:fs';
import { dirname } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

const digest=(previous,event)=>createHash('sha256').update(previous+'\n'+JSON.stringify(event)).digest('hex');
const serial=value=>JSON.parse(JSON.stringify(value??null));
export function createMemoryIntelligenceJournal(){
  const events=[],intents=new Map();let previous='0'.repeat(64);
  return {kind:'memory',append(event){const value={...serial(event),id:randomUUID(),previousHash:previous};value.hash=digest(previous,value);previous=value.hash;events.push(value);return value;},list({decisionId=null,limit=100}={}){return events.filter(e=>!decisionId||e.decisionId===decisionId).slice(-Math.max(1,Math.min(500,Number(limit)||100))).reverse().map(serial);},
    reserve(key,decisionId,payload){if(intents.has(key))return {created:false,intent:serial(intents.get(key))};const intent={key,decisionId,status:'INTENT',payload:serial(payload),at:Date.now()};intents.set(key,intent);return {created:true,intent:serial(intent)};},intent(key){return intents.has(key)?serial(intents.get(key)):null;},updateIntent(key,patch){const old=intents.get(key);if(!old)throw Error('INTENT_NOT_FOUND');const value={...old,...serial(patch)};intents.set(key,value);return serial(value);},close(){}};
}
export function openIntelligenceJournal(path){
  const DatabaseSync=process.getBuiltinModule?.('node:sqlite')?.DatabaseSync;if(!DatabaseSync)throw Error('SQLITE_UNAVAILABLE');
  mkdirSync(dirname(path),{recursive:true});const db=new DatabaseSync(path);try{chmodSync(path,0o600);}catch{}
  db.exec('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS intelligence_events(seq INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT UNIQUE,decision_id TEXT,type TEXT,at INTEGER,previous_hash TEXT,hash TEXT,payload TEXT NOT NULL); CREATE TABLE IF NOT EXISTS intelligence_intents(key TEXT PRIMARY KEY,decision_id TEXT NOT NULL,status TEXT NOT NULL,payload TEXT NOT NULL,at INTEGER NOT NULL);');
  const last=()=>db.prepare('SELECT hash FROM intelligence_events ORDER BY seq DESC LIMIT 1').get()?.hash||'0'.repeat(64);
  return {kind:'sqlite',append(event){const previous=last(),value={...serial(event),id:randomUUID(),previousHash:previous};value.hash=digest(previous,value);db.prepare('INSERT INTO intelligence_events(id,decision_id,type,at,previous_hash,hash,payload) VALUES(?,?,?,?,?,?,?)').run(value.id,value.decisionId||null,value.type||'EVENT',value.at||Date.now(),previous,value.hash,JSON.stringify(value));return value;},
    list({decisionId=null,limit=100}={}){const n=Math.max(1,Math.min(500,Number(limit)||100));const rows=decisionId?db.prepare('SELECT payload FROM intelligence_events WHERE decision_id=? ORDER BY seq DESC LIMIT ?').all(decisionId,n):db.prepare('SELECT payload FROM intelligence_events ORDER BY seq DESC LIMIT ?').all(n);return rows.map(r=>JSON.parse(r.payload));},
    reserve(key,decisionId,payload){const at=Date.now(),row={key,decisionId,status:'INTENT',payload:serial(payload),at};const r=db.prepare('INSERT OR IGNORE INTO intelligence_intents(key,decision_id,status,payload,at) VALUES(?,?,?,?,?)').run(key,decisionId,'INTENT',JSON.stringify(row),at);return {created:Number(r.changes)===1,intent:this.intent(key)};},
    intent(key){const r=db.prepare('SELECT payload FROM intelligence_intents WHERE key=?').get(key);return r?JSON.parse(r.payload):null;},
    updateIntent(key,patch){const old=this.intent(key);if(!old)throw Error('INTENT_NOT_FOUND');const value={...old,...serial(patch)};db.prepare('UPDATE intelligence_intents SET status=?,payload=? WHERE key=?').run(value.status,JSON.stringify(value),key);return value;},close(){db.close();}};
}
