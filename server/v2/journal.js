import {mkdirSync,openSync,closeSync,unlinkSync,chmodSync} from 'node:fs';
import {dirname} from 'node:path';
// New schema, no imports from legacy Sniper. A stale owner file is NOT stolen.
export class EventJournal {
 constructor(path){
  // Node 22's prefix-only SQLite builtin is capability-probed, never npm-resolved.
  const DatabaseSync=process.getBuiltinModule?.('node:sqlite')?.DatabaseSync;
  if(!DatabaseSync)throw Error('V2_REQUIRES_NODE_SQLITE');
  mkdirSync(dirname(path),{recursive:true,mode:0o700});this.path=path;this.listeners=new Set();
  this.lock=openSync(path+'.owner','wx',0o600);
  try{
   this.db=new DatabaseSync(path);chmodSync(path,0o600);
   const id=this.db.prepare('PRAGMA application_id').get().application_id;
   const version=this.db.prepare('PRAGMA user_version').get().user_version;
   const tables=this.db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all();
   if((id!==0&&id!==1397634610)||version>1||(id===0&&tables.length))throw Error('FOREIGN_DATABASE');
   this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA application_id=1397634610;
    CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY, at INTEGER NOT NULL, type TEXT NOT NULL, body TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS events_type_seq ON events(type,seq);
    CREATE TRIGGER IF NOT EXISTS no_update BEFORE UPDATE ON events BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
    CREATE TRIGGER IF NOT EXISTS no_delete BEFORE DELETE ON events BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
    PRAGMA user_version=1;`);
   if(this.db.prepare('PRAGMA quick_check').get().quick_check!=='ok')throw Error('INTEGRITY');
  }catch(e){this.db?.close();closeSync(this.lock);unlinkSync(path+'.owner');throw e;}
 }
 append(type,body={}){
  const at=Date.now(),text=JSON.stringify(body);
  let result;try{result=this.db.prepare('INSERT INTO events(at,type,body) VALUES (?,?,?)').run(at,type,text);}catch(e){this.failed=true;throw e;}
  const event={seq:Number(result.lastInsertRowid),at,type,body:JSON.parse(text)};
  // Persistence precedes delivery. Subscriber failures cannot authorize orders.
  for(const fn of this.listeners){try{fn(event);}catch{this.listeners.delete(fn);}}
  return event;
 }
 read(limit=200){return this.db.prepare('SELECT * FROM events ORDER BY seq DESC LIMIT ?').all(Math.min(1000,Math.max(1,limit))).reverse().map(e=>({...e,body:JSON.parse(e.body)}));}
 all(type){return this.db.prepare('SELECT * FROM events WHERE type=? ORDER BY seq').all(type).map(e=>({...e,body:JSON.parse(e.body)}));}
 close(){this.listeners.clear();this.db.close();closeSync(this.lock);if(!this.failed)unlinkSync(this.path+'.owner');}
}
