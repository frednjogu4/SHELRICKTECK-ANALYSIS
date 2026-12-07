import {mkdirSync,chmodSync} from 'node:fs';
import {dirname} from 'node:path';
import {createSniperLoopJournal} from './sniperloopjournal.js';

/** Private additive store. Exclusive process ownership; never replays interrupted jobs. */
export function createPaperReplayStore(path,{now=Date.now}={}){
 const DatabaseSync=process.getBuiltinModule?.('node:sqlite')?.DatabaseSync;
 if(!DatabaseSync)throw Error('PAPER_SQLITE_UNAVAILABLE');
 if(path===':memory:')throw Error('DURABLE_PAPER_PATH_REQUIRED');
 mkdirSync(dirname(path),{recursive:true,mode:0o700});
 const owner=createSniperLoopJournal(path+'.authority.jsonl');let db;
 try{
  const old=owner.load();if(old&&old.schema!=='paper-authority-v1')throw Error('PAPER_AUTHORITY_INVALID');
  owner.save({schema:'paper-authority-v1',startedAt:now()});
  db=new DatabaseSync(path);chmodSync(path,0o600);
  if(db.prepare('PRAGMA quick_check').get().quick_check!=='ok')throw Error('PAPER_DATABASE_INVALID');
  const v=Number(db.prepare('PRAGMA user_version').get().user_version),appId=Number(db.prepare('PRAGMA application_id').get().application_id);
  if(v>1)throw Error('PAPER_SCHEMA_UNSUPPORTED');
  const tables=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
  if((v===0&&(tables.length||appId!==0))||(v!==0&&appId!==1346457682))throw Error('PAPER_DATABASE_NAMESPACE_MISMATCH');
  db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;');
  db.exec(`BEGIN IMMEDIATE;
   CREATE TABLE IF NOT EXISTS paper_runs(id TEXT PRIMARY KEY, request_key TEXT UNIQUE NOT NULL, owner TEXT NOT NULL, command TEXT NOT NULL, state TEXT NOT NULL, at INTEGER NOT NULL, payload TEXT);
   CREATE TABLE IF NOT EXISTS paper_events(seq INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT, type TEXT NOT NULL, at INTEGER NOT NULL, payload TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS paper_stop(id INTEGER PRIMARY KEY CHECK(id=1), reason TEXT NOT NULL, at INTEGER NOT NULL);
   CREATE TRIGGER IF NOT EXISTS paper_events_no_update BEFORE UPDATE ON paper_events BEGIN SELECT RAISE(ABORT,'append-only paper audit'); END;
   CREATE TRIGGER IF NOT EXISTS paper_events_no_delete BEFORE DELETE ON paper_events BEGIN SELECT RAISE(ABORT,'append-only paper audit'); END;
   PRAGMA application_id=1346457682; PRAGMA user_version=1; COMMIT;`);
  db.exec("UPDATE paper_runs SET state='INTERRUPTED' WHERE state='RUNNING'");
 }catch(e){try{db?.close();}finally{owner.close();}throw e;}
 const tx=fn=>{db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}};
 const event=(id,type,payload={})=>db.prepare('INSERT INTO paper_events(run_id,type,at,payload) VALUES(?,?,?,?)').run(id,type,now(),JSON.stringify(payload));
 const parse=r=>r?{id:r.id,state:r.state,createdAt:r.at,report:r.payload?JSON.parse(r.payload):null}:null;
 return {
  path,
  blocking:()=>db.prepare("SELECT state FROM paper_runs WHERE state IN ('INTERRUPTED','RECONCILE_REQUIRED') LIMIT 1").get()?.state||null,
  stopped:()=>db.prepare('SELECT reason,at FROM paper_stop WHERE id=1').get()||null,
  halt(reason='OWNER_PAPER_STOP'){return tx(()=>{db.prepare('INSERT OR IGNORE INTO paper_stop VALUES(1,?,?)').run(reason,now());event(null,'PAPER_STOP',{reason});});},
  lookup(key,operator,command){const r=db.prepare('SELECT * FROM paper_runs WHERE request_key=?').get(key);if(r&&(r.owner!==operator||r.command!==command))throw Error('PAPER_IDEMPOTENCY_CONFLICT');return parse(r);},
  reserve({id,key,operator,command}){return tx(()=>{
   if(db.prepare('SELECT 1 FROM paper_stop').get())throw Error('PAPER_STOPPED');
   if(db.prepare("SELECT 1 FROM paper_runs WHERE state='RUNNING'").get())throw Error('PAPER_BUSY');
   if(db.prepare("SELECT 1 FROM paper_runs WHERE state IN ('INTERRUPTED','RECONCILE_REQUIRED')").get())throw Error('PAPER_RECONCILIATION_REQUIRED');
   const count=db.prepare('SELECT COUNT(*) AS n FROM paper_runs WHERE at>=?').get(now()-86400000).n;
   if(count>=20)throw Error('PAPER_FREQUENCY_LIMIT');
   db.prepare("INSERT INTO paper_runs VALUES(?,?,?,?,'RUNNING',?,NULL)").run(id,key,operator,command,now());
   event(id,'PAPER_RUN_AUTHORIZED',JSON.parse(command));return id;
  });},
  audit(id,type,payload){event(id,type,payload);},
  finish(id,report){return tx(()=>{db.prepare('UPDATE paper_runs SET state=?,payload=? WHERE id=? AND state=\'RUNNING\'').run(report.requiresReconciliation?'RECONCILE_REQUIRED':'COMPLETED',JSON.stringify(report),id);event(id,'PAPER_REPORT',{result:report.result});});},
  fail(id,code){return tx(()=>{db.prepare("UPDATE paper_runs SET state='INTERRUPTED' WHERE id=?").run(id);event(id,'PAPER_INTERRUPTED',{code});});},
  history(operator,limit=50){return db.prepare('SELECT * FROM paper_runs WHERE owner=? ORDER BY at DESC,rowid DESC LIMIT ?').all(operator,limit).map(parse);},
  events(id,operator){if(!db.prepare('SELECT 1 FROM paper_runs WHERE id=? AND owner=?').get(id,operator))throw Error('PAPER_RUN_NOT_FOUND');return db.prepare('SELECT seq,type,at,payload FROM paper_events WHERE run_id=? ORDER BY seq LIMIT 2000').all(id).map(r=>({...r,payload:JSON.parse(r.payload)}));},
  close(){try{db.close();}finally{owner.close();}}
 };
}
