/** Sniper's public-market SIMULATION adapter and coordinator.
 * No broker client, token, account binding, financial route or live policy override.
 * Provider prices are inputs; quantities, costs, transactions and P&L are MODELLED.
 */
import {mkdirSync, chmodSync} from 'node:fs';
import {dirname} from 'node:path';
import {randomUUID} from 'node:crypto';
import {DERIV_SYMBOLS} from './derivfeed.js';

export const SIMULATION_CONTRACT = 'sniper-simulation-v1';
const methods = ['context','catalogue','scan','prepare','enter','position','close','settlement'];
const number = x => typeof x === 'number' && Number.isFinite(x);
const positive = x => number(x) && x > 0;
const fail = code => {throw Object.assign(Error(code), {code});};
const fresh = (at, now, age=15000) => number(at) && at <= now && now-at <= age;
const initial = () => ({enabled:false,active:null,used:[],completedCycles:0,sessionProfitUsd:0,lastSignalAt:null,lastTransactionAt:null});

/** Isolated SQLite WAL ledger: FULL-sync atomic state+audit; fenced expiring lease.
 * Expired ownership may be recovered ONLY because there are no external order sends.
 * Live coordinator/journal/owner markers and synthetic replay databases are untouched.
 */
export function createSimulationStore(path,{now=Date.now}={}) {
 const DatabaseSync=process.getBuiltinModule?.('node:sqlite')?.DatabaseSync;
 if(!DatabaseSync || path === ':memory:') fail('SIMULATION_DURABLE_SQLITE_REQUIRED');
 mkdirSync(dirname(path),{recursive:true,mode:0o700});
 const db=new DatabaseSync(path), owner=randomUUID();let closed=false;
 try {
  chmodSync(path,0o600);
  const app=Number(db.prepare('PRAGMA application_id').get().application_id);
  const version=Number(db.prepare('PRAGMA user_version').get().user_version);
  const tables=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
  if(app!==1397312848 && (app!==0 || version!==0 || tables.length)) fail('SIMULATION_DATABASE_NAMESPACE_MISMATCH');
  if(version>1 || db.prepare('PRAGMA quick_check').get().quick_check!=='ok') fail('SIMULATION_DATABASE_INVALID');
  db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
   BEGIN IMMEDIATE;
   CREATE TABLE IF NOT EXISTS sim_state(id INTEGER PRIMARY KEY CHECK(id=1), payload TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS sim_lease(id INTEGER PRIMARY KEY CHECK(id=1), owner TEXT NOT NULL, expires INTEGER NOT NULL);
   CREATE TABLE IF NOT EXISTS sim_events(seq INTEGER PRIMARY KEY, at INTEGER NOT NULL, type TEXT NOT NULL, payload TEXT NOT NULL);
   CREATE TRIGGER IF NOT EXISTS sim_events_no_update BEFORE UPDATE ON sim_events BEGIN SELECT RAISE(ABORT,'append-only simulation journal'); END;
   CREATE TRIGGER IF NOT EXISTS sim_events_no_delete BEFORE DELETE ON sim_events BEGIN SELECT RAISE(ABORT,'append-only simulation journal'); END;
   PRAGMA application_id=1397312848; PRAGMA user_version=1; COMMIT;`);
 } catch(e) {db.close();throw e;}
 const tx=fn=>{if(closed)fail('SIMULATION_STORE_CLOSED');db.exec('BEGIN IMMEDIATE');try{const v=fn();db.exec('COMMIT');return v;}catch(e){db.exec('ROLLBACK');throw e;}};
 const load=()=>{
  const r=db.prepare('SELECT payload FROM sim_state WHERE id=1').get(),s=r?JSON.parse(r.payload):initial();
  if(typeof s.enabled!=='boolean'||!Array.isArray(s.used)||s.used.length>10000||s.used.some(id=>typeof id!=='string')
   ||!Number.isInteger(s.completedCycles)||s.completedCycles<0||!number(s.sessionProfitUsd)
   ||s.active&&(!positive(s.active.entryPrice)||!positive(s.active.units)||!positive(s.active.stopLoss)
    ||!positive(s.active.takeProfit)||!['BUY','SELL'].includes(s.active.direction)||!Object.hasOwn(DERIV_SYMBOLS,s.active.symbol)
    ||typeof s.active.id!=='string'||s.active.executionMode!=='SIMULATION'||s.active.brokerFill!==false))fail('SIMULATION_LEDGER_INVALID');
  return s;
 };
 return {
  load,
  update(type,fn){return tx(()=>{
   const at=now(), lease=db.prepare('SELECT * FROM sim_lease WHERE id=1').get();
   if(lease && lease.owner!==owner && lease.expires>at)fail('SIMULATION_ALREADY_OWNED');
   db.prepare('INSERT INTO sim_lease VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET owner=excluded.owner,expires=excluded.expires').run(owner,at+30000);
   const state=load(), detail=fn(state)||{};
   const encode=x=>JSON.stringify(x,(_k,v)=>{if(typeof v==='number'&&!Number.isFinite(v))fail('SIMULATION_NONFINITE_LEDGER');return v;});
   db.prepare('INSERT INTO sim_state VALUES(1,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload').run(encode(state));
   db.prepare('INSERT INTO sim_events(at,type,payload) VALUES(?,?,?)').run(at,type,encode(detail));return structuredClone(state);
  });},
  history(){return db.prepare('SELECT seq,at,type,payload FROM sim_events ORDER BY seq DESC LIMIT 100').all().map(r=>({...r,payload:JSON.parse(r.payload)}));},
  close(){if(closed)return;db.prepare('DELETE FROM sim_lease WHERE owner=?').run(owner);closed=true;db.close();}
 };
}

export function validSimulationSignal(s,now) {
 if(!s || typeof s.id!=='string' || !s.id || !Object.hasOwn(DERIV_SYMBOLS,s.symbol)
  || !['M1','M5','M15','H1','H4','D1'].includes(s.timeframe) || !['BUY','SELL'].includes(s.side)
  || s.status!=='ACTIVE' || s.source!=='Deriv public candles'
  || !fresh(s.createdAt,now,300000) || !number(s.expiresAt) || s.expiresAt<=now
  || ![s.entry,s.stop_loss,s.tp1].every(positive) || s.evidence?.breakoutConfirmed!==true) return false;
 const d=s.side==='BUY'?1:-1,risk=(s.entry-s.stop_loss)*d;
 return risk>0 && risk/s.entry<=.1 && (s.tp1-s.entry)*d/risk>=2;
}

export function createSimulationAdapter({store,signals,feed,now=Date.now}) {
 let lastMarketAt=null;
 const quote=async symbol=>{
  const q=await feed.fetchTickByCode(DERIV_SYMBOLS[symbol]);
  if(!q || q.code!==DERIV_SYMBOLS[symbol] || !positive(q.quote) || !fresh(q.epoch*1000,now()))fail('SIMULATION_QUOTE_STALE_OR_INVALID');
  lastMarketAt=q.epoch*1000;return q;
 };
 const mark=(p,q)=>{
  const dir=p.direction==='BUY'?1:-1;
  // Fixed disclosed 2bps spread + 1bps slippage EACH side; $0.02 round-trip fee.
  const exit=q.quote*(1-dir*.0002);
  return {exit,net:(exit-p.entryPrice)*dir*p.units-.02};
 };
 const adapter={
  contract:SIMULATION_CONTRACT,
  async context(){return {mode:'SIMULATION',brokerVerification:'UNVERIFIED',accountMode:'UNKNOWN',lastMarketAt};},
  async catalogue(){
   const rows=await feed.fetchActiveSymbols({force:true});
   const config=signals.settings();
   const symbols=config.symbols.filter(s=>Object.hasOwn(DERIV_SYMBOLS,s)&&rows.some(r=>r.code===DERIV_SYMBOLS[s]&&r.open&&!r.suspended));
   if(!symbols.length)fail('SIMULATION_CATALOGUE_UNAVAILABLE');
   return {symbols,observedAt:now(),scope:'OPEN_CONFIGURED_PUBLIC_MARKETS'};
  },
  async scan({symbols}){
   if(!signals.settings().enabled)fail('SIMULATION_SCANNER_INACTIVE');
   return signals.open().filter(s=>symbols.includes(s.symbol)&&validSimulationSignal(s,now()))
    .sort((a,b)=>b.createdAt-a.createdAt||a.id.localeCompare(b.id));
  },
  async prepare(s){
   if(!validSimulationSignal(s,now()))fail('SIMULATION_SIGNAL_INVALID');
   const q=await quote(s.symbol),d=s.side==='BUY'?1:-1;
   const price=q.quote*(1+d*.0002),risk=(price-s.stop_loss)*d;
   if(risk<=0 || Math.abs(price-s.entry)>Math.abs(s.entry-s.stop_loss)*.25
    || (s.tp1-price)*d/risk<2 || q.quote*.0004/risk>.2)fail('SIMULATION_SPREAD_RISK_OR_DRIFT');
   const units=Math.min(10/(risk+q.quote*.0002),10000/price);
   if(!positive(units))fail('SIMULATION_SIZE_INVALID');
   return {signalId:s.id,symbol:s.symbol,direction:s.side,timeframe:s.timeframe,entryPrice:price,
    stopLoss:s.stop_loss,takeProfit:s.tp1,expiresAt:s.expiresAt,units,entryAt:now(),marketAt:q.epoch*1000,
    executionMode:'SIMULATION',brokerFill:false,costModel:'2bps spread + 1bps slippage per side; $0.02 round-trip fee',
    brokerSpread:'UNVERIFIED',riskUsd:units*(risk+q.quote*.0002)+.02};
  },
  async enter(p){
   // Read the current durable signal again; prepared/browser state cannot authorize entry.
   const s=signals.open().find(s=>s.id===p.signalId);
   if(!validSimulationSignal(s,now()) || !fresh(p.marketAt,now()) || !positive(p.riskUsd) || p.riskUsd>10.021)fail('SIMULATION_ENTRY_EVIDENCE_INVALID');
   return store.update('SIMULATED_ENTRY',state=>{
    if(!state.enabled || state.active || state.used.includes(p.signalId))fail('SIMULATION_DUPLICATE_OR_INACTIVE');
    if(state.used.length>=10000)fail('SIMULATION_LEDGER_CAPACITY');
    state.used.push(p.signalId);state.active={...p,id:randomUUID()};state.lastSignalAt=s.createdAt;state.lastTransactionAt=now();
    return state.active;
   }).active;
  },
  async position(p){
   const q=await quote(p.symbol),m=mark(p,q),d=p.direction==='BUY'?1:-1;
   return {...m,marketAt:q.epoch*1000,shouldClose:(q.quote-p.stopLoss)*d<=0||(q.quote-p.takeProfit)*d>=0||now()>=p.expiresAt};
  },
  async close(p){const q=await quote(p.symbol);return {...mark(p,q),marketAt:q.epoch*1000};},
  async settlement(p,closed){
   if(!fresh(closed.marketAt,now()) || !number(closed.net) || !positive(closed.exit))fail('SIMULATION_SETTLEMENT_INVALID');
   return store.update('SIMULATED_SETTLEMENT',state=>{
    if(state.active?.id!==p.id)fail('SIMULATION_POSITION_MISMATCH');
    state.active=null;state.completedCycles++;state.sessionProfitUsd+=closed.net;state.lastTransactionAt=now();
    if(state.completedCycles>=100 || state.sessionProfitUsd<=-100)state.enabled=false;
    return {id:p.id,signalId:p.signalId,exitPrice:closed.exit,simulatedNetUsd:closed.net,brokerFill:false};
   });
  }
 };
 return adapter;
}

/** Independent adapter registration. Cannot route SIMULATION through a broker adapter. */
export function createSimulationLoop({store,adapter,authorize,scannerStatus=()=>null,now=Date.now,
 schedule=setTimeout,unschedule=clearTimeout,intervalMs=5000}={}) {
 let timer=null,busy=false,disposed=false,epoch=0,phase='INACTIVE',reason='NOT_STARTED',lastMarketAt=null,liveNet=null;
 const available=!!store && adapter?.contract===SIMULATION_CONTRACT && methods.every(k=>typeof adapter[k]==='function') && typeof authorize==='function';
 if(available)store.update('SIMULATION_RESTART_PAUSED',s=>{s.enabled=false;return {recoveredPosition:!!s.active,automaticEntriesResumed:false};});
 const status=()=>{
  const state=store?.load()||initial();let scanner=null;try{scanner=scannerStatus();}catch{/* diagnostic only */}
  return {contract:SIMULATION_CONTRACT,executionMode:'SIMULATION',available,enabled:state.enabled,phase,reason,serverTime:now(),
   engine:state.enabled||busy?'ACTIVE':'INACTIVE',scanner:scanner?.config?.enabled&&['SCANNING','IDLE','WAITING'].includes(scanner.phase)?'ACTIVE':'INACTIVE',
   market:fresh(lastMarketAt,now())?'CONNECTED':'DISCONNECTED',brokerVerification:'UNVERIFIED',accountMode:'UNKNOWN',
   lastMarketAt,lastSignalAt:state.lastSignalAt,lastTransactionAt:state.lastTransactionAt,active:state.active,
   completedCycles:state.completedCycles,sessionProfitUsd:state.sessionProfitUsd,simulatedOpenNetUsd:liveNet,
   liveExecutionAvailable:false,automaticRealExecution:false,
   notice:'SIMULATION ONLY. Public-data ticks are not an authenticated broker account. Modelled costs and USD reference P&L are not fills, executable bid/ask, broker contract sizing or guaranteed profit. Gaps settle at the next observed price, not a guaranteed stop. Restart pauses entries; explicitly start to resume monitoring.'};
 };
 const arm=()=>{if(disposed)return;try{if(store.load().enabled){timer=schedule(()=>{timer=null;void tick().catch(()=>{phase='PAUSED';reason='SIMULATION_STORAGE_UNAVAILABLE';});},intervalMs);timer?.unref?.();}}catch{phase='PAUSED';reason='SIMULATION_STORAGE_UNAVAILABLE';}};
 const permitted=async()=>{if(!available || await authorize({mode:'SIMULATION'})!==true)fail('SIMULATION_AUTHORIZATION_DENIED');};
 async function tick(){
  if(busy||disposed||!store?.load().enabled)return false;
  busy=true;const token=epoch;phase='SCANNING';
  const current=()=>{if(disposed||token!==epoch||!store.load().enabled)fail('SIMULATION_CANCELLED');};
  try {
   await permitted();current();await adapter.context();current();
   const state=store.load();
   if(state.active){
    const mark=await adapter.position(state.active);current();lastMarketAt=mark.marketAt;liveNet=mark.net;phase='MONITORING';
    if(mark.shouldClose){await permitted();current();const close=await adapter.close(state.active);current();await permitted();current();await adapter.settlement(state.active,close);liveNet=null;phase='SETTLED';}
   }else{
    const catalog=await adapter.catalogue();current();const candidates=await adapter.scan(catalog);current();
    const s=candidates.find(s=>!state.used.includes(s.id));
    if(s){const p=await adapter.prepare(s);current();await permitted();current();await adapter.enter(p);lastMarketAt=p.marketAt;phase='MONITORING';}
    else phase='WAITING_FOR_VALID_SIGNAL';
   }
   reason=null;return true;
  }catch(e){
   lastMarketAt=null;liveNet=null;phase='PAUSED';reason=/^SIMULATION_[A-Z_]+$/.test(e.code||'')?e.code:'SIMULATION_DATA_UNAVAILABLE';
   // Transient public-data errors retry reads only; no external financial request exists.
   if(reason==='SIMULATION_AUTHORIZATION_DENIED') {try{store.update('SIMULATION_AUTHORIZATION_REVOKED',s=>{s.enabled=false;});}catch{/* fail closed */}}
   return false;
  }finally{busy=false;arm();}
 }
 return {status,tick,
  start(input){
   if(!available)fail('SIMULATION_ADAPTER_OR_AUTHORIZATION_MISSING');
   if(disposed||input?.consent!=='SIMULATION_ONLY'||Object.keys(input).some(k=>k!=='consent'))fail('SIMULATION_EXPLICIT_CONSENT_REQUIRED');
   if(busy)fail('SIMULATION_BUSY');
   const old=store.load();if(old.completedCycles>=100||old.sessionProfitUsd<=-100)fail('SIMULATION_SESSION_LIMIT');
   store.update('SIMULATION_STARTED',s=>{s.enabled=true;});epoch++;phase='ACTIVE';reason=null;
   if(timer!==null)unschedule(timer);arm();return status();
  },
  stop(){epoch++;if(timer!==null)unschedule(timer);timer=null;if(store)store.update('SIMULATION_STOPPED',s=>{s.enabled=false;});phase='INACTIVE';reason='OWNER_STOPPED';return status();},
  history:()=>store?.history()||[],
  close(){disposed=true;epoch++;if(timer!==null)unschedule(timer);timer=null;store?.close();}
 };
}
