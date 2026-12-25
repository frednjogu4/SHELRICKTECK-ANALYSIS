import {mkdirSync,chmodSync} from 'node:fs';
import {dirname} from 'node:path';
import {createHash} from 'node:crypto';
import {OPEN_SIGNAL_STATUSES} from './snipersignalstrategy.js';

export const signalId=s=>createHash('sha256').update(JSON.stringify([s.strategy,s.source,s.symbol,s.timeframe,s.candleCloseAt,s.side])).digest('hex');
const parse=row=>row?JSON.parse(row.payload):null;
/** Separate private SQLite database; never edits the legacy store, execution journal or STOP.
 * WAL + FULL synchronous transactions atomically couple signals and replay events.
 * Lease epoch + configuration revision fence old workers after takeover/reconfiguration.
 */
export function createSniperSignalStore(path,{defaults,now=Date.now}={}) {
 // Lazy built-in capability probing keeps legacy diagnostics available on older Node.
 // No external SQLite package, dynamic package name, or in-memory fallback is used.
 const DatabaseSync=process.getBuiltinModule?.('node:sqlite')?.DatabaseSync;
 if(!DatabaseSync)throw Error('SIGNAL_SQLITE_RUNTIME_UNAVAILABLE');
 if(path!==':memory:')mkdirSync(dirname(path),{recursive:true,mode:0o700});
 const db=new DatabaseSync(path);
 if(path!==':memory:')chmodSync(path,0o600);
 db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;');
 if(db.prepare('PRAGMA quick_check').get().quick_check!=='ok'){db.close();throw Error('SIGNAL_DATABASE_INTEGRITY_FAILED');}
 const version=Number(db.prepare('PRAGMA user_version').get().user_version);
 if(version>1){db.close();throw Error('SIGNAL_DATABASE_VERSION_UNSUPPORTED');}
 db.exec(`BEGIN IMMEDIATE;
 CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, payload TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS lease (id INTEGER PRIMARY KEY CHECK(id=1), owner TEXT NOT NULL, epoch INTEGER NOT NULL, expires INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS signals (id TEXT PRIMARY KEY, symbol TEXT NOT NULL, timeframe TEXT NOT NULL, open INTEGER NOT NULL, created_seq INTEGER NOT NULL, payload TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS signals_open ON signals(open,symbol,timeframe);
 CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, payload TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS jobs (key TEXT PRIMARY KEY, payload TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS events_signal_id ON events(json_extract(payload,'$.id')) WHERE type IN ('signal.created','signal.updated');
 PRAGMA user_version=1; COMMIT;`);
 if(!db.prepare('SELECT 1 FROM settings WHERE id=1').get())db.prepare('INSERT OR IGNORE INTO settings VALUES(1,1,?)').run(JSON.stringify(defaults));
 const transaction=fn=>{db.exec('BEGIN IMMEDIATE');try{const v=fn();db.exec('COMMIT');return v;}catch(e){db.exec('ROLLBACK');throw e;}};
 const append=(type,payload)=>Number(db.prepare('INSERT INTO events(type,payload) VALUES(?,?)').run(type,JSON.stringify(payload)).lastInsertRowid);
 const settings=()=>{const row=db.prepare('SELECT revision,payload FROM settings WHERE id=1').get();return {revision:row.revision,...parse(row)};};
 const watermark=()=>Number(db.prepare('SELECT COALESCE(MAX(seq),0) AS seq FROM events').get().seq);
 function checkFence(owner,epoch,revision){
  const lease=db.prepare('SELECT * FROM lease WHERE id=1').get();
  if(!lease||lease.owner!==owner||lease.epoch!==epoch||lease.expires<=now())throw Error('SIGNAL_LEASE_LOST');
  const config=settings();if(config.revision!==revision||!config.enabled)throw Error('SIGNAL_CONFIGURATION_CHANGED');
 }
 function putSignal(signal){
  const id=signal.id||signalId(signal),previous=db.prepare('SELECT * FROM signals WHERE id=?').get(id);
  if(previous&&!signal.id)return false; // restart/cycle deduplication is database-enforced
  const row={...signal,id,revision:previous?parse(previous).revision+1:1,updatedAt:now()};
  const seq=append(previous?'signal.updated':'signal.created',row);
  db.prepare('INSERT INTO signals VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET open=excluded.open,payload=excluded.payload')
   .run(id,row.symbol,row.timeframe,OPEN_SIGNAL_STATUSES.includes(row.status)?1:0,previous?previous.created_seq:seq,JSON.stringify(row));
  return true;
 }
 return {
  settings,
  configure(value,expectedRevision){return transaction(()=>{
   const old=settings();if(expectedRevision!==undefined&&old.revision!==expectedRevision)throw Error('SIGNAL_CONFIGURATION_CONFLICT');
   const revision=old.revision+1;
   db.prepare('UPDATE settings SET revision=?,payload=? WHERE id=1').run(revision,JSON.stringify(value));
   append('configuration',{revision,...value});return {revision,...value};
  });},
  acquire(owner,ttl=20000){return transaction(()=>{
   const old=db.prepare('SELECT * FROM lease WHERE id=1').get(),at=now();
   if(old&&old.owner!==owner&&old.expires>at)return null;
   const epoch=old&&old.owner===owner&&old.expires>at?old.epoch:(old?.epoch||0)+1;
   db.prepare('INSERT INTO lease VALUES(1,?,?,?) ON CONFLICT(id) DO UPDATE SET owner=excluded.owner,epoch=excluded.epoch,expires=excluded.expires').run(owner,epoch,at+ttl);
   return epoch;
  });},
  renew(owner,epoch,ttl=20000){return db.prepare('UPDATE lease SET expires=? WHERE id=1 AND owner=? AND epoch=? AND expires>?').run(now()+ttl,owner,epoch,now()).changes===1;},
  release(owner,epoch){db.prepare('DELETE FROM lease WHERE id=1 AND owner=? AND epoch=?').run(owner,epoch);},
  commit({owner,epoch,revision,job,updates=[],signal=null}){return transaction(()=>{
   checkFence(owner,epoch,revision);
   for(const s of updates)putSignal(s);
   const created=signal?putSignal(signal):false;
   if(job)db.prepare('INSERT INTO jobs VALUES(?,?) ON CONFLICT(key) DO UPDATE SET payload=excluded.payload').run(job.symbol+'|'+job.timeframe,JSON.stringify(job));
   return {created,watermark:watermark()};
  });},
  open(symbol,timeframe){return db.prepare('SELECT payload FROM signals WHERE open=1').all().map(parse).filter(s=>(!symbol||s.symbol===symbol)&&(!timeframe||s.timeframe===timeframe));},
  history({before=Number.MAX_SAFE_INTEGER,limit=100}={}){return db.prepare('SELECT created_seq,payload FROM signals WHERE created_seq<? ORDER BY created_seq DESC LIMIT ?').all(before,limit).map(r=>({...parse(r),historyCursor:r.created_seq}));},
  get(id){return parse(db.prepare('SELECT payload FROM signals WHERE id=?').get(id));},
  events(after,limit=100){return db.prepare('SELECT * FROM events WHERE seq>? ORDER BY seq LIMIT ?').all(after,limit).map(r=>({seq:r.seq,type:r.type,data:parse(r)}));},
  snapshot(){return transaction(()=>({mode:'SIGNALS_ONLY',executionEnabled:false,cursor:watermark(),config:settings(),signals:this.history(),active:this.open()}));},
  /** Every stored revision of one signal, oldest first: its immutable lifecycle as written. */
  revisions(id,limit=200){return db.prepare("SELECT seq,type,payload FROM events WHERE type IN ('signal.created','signal.updated') AND json_extract(payload,'$.id')=? ORDER BY seq LIMIT ?").all(id,limit).map(r=>({seq:r.seq,type:r.type,data:parse(r)}));},
  /** Counts over the whole durable history (not one page), grouped by status, side, timeframe, symbol and UTC day. */
  stats(){
   const group=expr=>Object.fromEntries(db.prepare(`SELECT ${expr} AS k,COUNT(*) AS n FROM signals GROUP BY k`).all().map(r=>[String(r.k),Number(r.n)]));
   const range=db.prepare("SELECT COUNT(*) AS n,MIN(json_extract(payload,'$.createdAt')) AS first,MAX(json_extract(payload,'$.createdAt')) AS last FROM signals").get();
   return {total:Number(range.n),first:range.first??null,last:range.last??null,
    byStatus:group("json_extract(payload,'$.status')"),bySide:group("json_extract(payload,'$.side')"),byTimeframe:group('timeframe'),bySymbol:group('symbol'),
    byStrategy:group("json_extract(payload,'$.strategy')"),
    byDay:group("strftime('%Y-%m-%d',json_extract(payload,'$.createdAt')/1000,'unixepoch')"),
    revisions:Number(db.prepare("SELECT COUNT(*) AS n FROM events WHERE type IN ('signal.created','signal.updated')").get().n)};
  },
  diagnostics(){return db.prepare('SELECT payload FROM jobs ORDER BY key').all().map(parse);},
  watermark,close(){db.close();}
 };
}
