import {randomUUID} from 'node:crypto';
import {SIGNAL_CATALOG} from '../lib/snipersignalworker.js';
import {SIGNAL_TIMEFRAMES,evaluateSniperSignal,advanceSniperSignal} from '../lib/snipersignalstrategy.js';
import {digest,fail} from './contract.js';
const NS='shelrickteck_cloud';
export function cloudScanScope(env={}){
 const symbols=String(env.HYBRID_SCAN_SYMBOLS||'XAU/USD,EUR/USD,USD/JPY').split(',');
 const timeframes=String(env.HYBRID_SCAN_TIMEFRAMES||'M1,M5,H1').split(',');
 if(symbols.length>100||!symbols.length||symbols.some(s=>!SIGNAL_CATALOG.some(i=>i.symbol===s&&i.supported))
  ||!timeframes.length||timeframes.length>6||timeframes.some(t=>!Object.hasOwn(SIGNAL_TIMEFRAMES,t)))fail('INVALID_CLOUD_SCAN_SCOPE');
 return {symbols:[...new Set(symbols)],timeframes:[...new Set(timeframes)]};
}
/** Existing strategy, PostgreSQL journal/fenced lease. Signals only; NO execution adapter or credentials. */
export function createCloudScanner({pool,fetchHistory,scope=cloudScanScope(),now=Date.now,owner=randomUUID()}={}){
 let closed=false,busy=false;const pending=new Set();
 async function tx(fn){const c=await pool.connect();try{await c.query('BEGIN');const result=await fn(c);await c.query('COMMIT');return result;}catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}}
 async function commit(epoch,symbol,timeframe,checked){return tx(async c=>{
  const lock=await c.query(`UPDATE ${NS}.worker_leases SET expires_at=$3 WHERE name='market-scan' AND owner=$1 AND epoch=$2 AND expires_at>$4 RETURNING epoch`,[owner,epoch,now()+30000,now()]);
  if(!lock.rows.length||closed)fail('CLOUD_SCAN_LEASE_LOST',409);
  const at=now();await c.query(`INSERT INTO ${NS}.scan_jobs(symbol,timeframe,observed_at,code,source,candle_close_at) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(symbol,timeframe) DO UPDATE SET observed_at=EXCLUDED.observed_at,code=EXCLUDED.code,source=EXCLUDED.source,candle_close_at=EXCLUDED.candle_close_at`,[symbol,timeframe,at,checked.code,checked.ok?'Deriv public candles':null,checked.closeAt||null]);
  const old=await c.query(`SELECT id,payload FROM ${NS}.signals WHERE symbol=$1 AND timeframe=$2 AND payload->>'status' IN ('ACTIVE','TP1_OBSERVED') FOR UPDATE`,[symbol,timeframe]);
  for(const row of old.rows){const change=checked.ok?advanceSniperSignal(row.payload,checked.closed,at):{status:'INVALIDATED',reason:'SOURCE_EVIDENCE_UNAVAILABLE'};
   if(change){const payload={...row.payload,...change};await c.query(`UPDATE ${NS}.signals SET payload=$2::jsonb WHERE id=$1`,[row.id,JSON.stringify(payload)]);
    await c.query(`INSERT INTO ${NS}.signal_events(signal_id,at,event,payload) VALUES($1,$2,$3,$4::jsonb)`,[row.id,at,change.status,JSON.stringify(change)]);}
  }
  if(checked.signal){
   const s=checked.signal,key=digest(JSON.stringify([s.strategy,s.symbol,s.timeframe,s.candleCloseAt,s.side,s.source])),id=randomUUID();
   const inserted=await c.query(`INSERT INTO ${NS}.signals(id,dedupe_key,symbol,timeframe,generated_at,expires_at,payload) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb) ON CONFLICT(dedupe_key) DO NOTHING RETURNING id`,[id,key,s.symbol,s.timeframe,s.createdAt,s.expiresAt,JSON.stringify(s)]);
   if(inserted.rows.length){
    const superseded=await c.query(`UPDATE ${NS}.signals SET payload=payload||$4::jsonb WHERE symbol=$1 AND timeframe=$2 AND id<>$3 AND payload->>'status' IN ('ACTIVE','TP1_OBSERVED') RETURNING id`,[symbol,timeframe,id,JSON.stringify({status:'INVALIDATED',reason:'SUPERSEDED_BY_NEW_CLOSED_CANDLE_VERSION',replacementId:id})]);
    for(const row of superseded.rows)await c.query(`INSERT INTO ${NS}.signal_events(signal_id,at,event,payload) VALUES($1,$2,'INVALIDATED',$3::jsonb)`,[row.id,at,JSON.stringify({replacementId:id})]);
    await c.query(`INSERT INTO ${NS}.signal_events(signal_id,at,event,payload) VALUES($1,$2,'GENERATED',$3::jsonb)`,[id,at,JSON.stringify(s)]);
   }
  }
  await c.query(`INSERT INTO ${NS}.worker_health(id,observed_at,state) VALUES(1,$1,'SIGNALS_ONLY') ON CONFLICT(id) DO UPDATE SET observed_at=EXCLUDED.observed_at,state=EXCLUDED.state`,[at]);
 });}
 return {
  async tick(){if(closed||busy||pending.size)return false;busy=true;let epoch;
   try{
    const r=await pool.query(`INSERT INTO ${NS}.worker_leases(name,owner,epoch,expires_at) VALUES('market-scan',$1,1,$2) ON CONFLICT(name) DO UPDATE SET owner=EXCLUDED.owner,epoch=CASE WHEN ${NS}.worker_leases.owner=EXCLUDED.owner THEN ${NS}.worker_leases.epoch ELSE ${NS}.worker_leases.epoch+1 END,expires_at=EXCLUDED.expires_at WHERE ${NS}.worker_leases.expires_at<=$3 OR ${NS}.worker_leases.owner=$1 RETURNING epoch`,[owner,now()+30000,now()]);
    if(!r.rows.length)return false;epoch=Number(r.rows[0].epoch);
    for(const symbol of scope.symbols)for(const timeframe of scope.timeframes){if(closed)return false;let checked,timer,timedOut=false;
     try{const read=Promise.resolve().then(()=>fetchHistory(symbol,timeframe,260));pending.add(read);read.finally(()=>pending.delete(read)).catch(()=>{});
      const history=await Promise.race([read,new Promise((_,reject)=>{timer=setTimeout(()=>{timedOut=true;reject(Error('PROVIDER_TIMEOUT'));},12000);})]);
      checked=evaluateSniperSignal({symbol,timeframe,candles:history?.candles,source:history?.source,now:now()});
     }catch{checked={ok:false,code:'PROVIDER_UNAVAILABLE'};}finally{clearTimeout(timer);}
     if(closed)return false;await commit(epoch,symbol,timeframe,checked);if(timedOut)return false;
    }
    return true;
   }finally{busy=false;}
  },
  async close(){closed=true;await pool.query(`UPDATE ${NS}.worker_leases SET expires_at=0 WHERE name='market-scan' AND owner=$1`,[owner]);},
 };
}
