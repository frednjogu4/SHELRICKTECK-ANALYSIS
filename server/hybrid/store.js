import {randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
import {digest,fail,projectMonitor,UUID,SESSION_TTL_MS,validateSnapshot,sessionToken,verifySession} from './contract.js';
const NS='shelrickteck_cloud';
/** PostgreSQL only. Never imports the JSON/SQLite stores or creates a volatile fallback. */
export function createHybridStore({pool,signingKey,now=Date.now}={}){
 if(!pool||typeof signingKey!=='string'||Buffer.byteLength(signingKey)<32)fail('CLOUD_DEPENDENCIES_REQUIRED');
 async function tx(fn,userId=null){
  const c=await pool.connect();try{await c.query('BEGIN');if(userId){if(!UUID.test(userId))fail('CLOUD_SUBJECT_INVALID',401);await c.query("SELECT set_config('shelrickteck.user_id',$1,true)",[userId]);}
   const r=await fn(c);await c.query('COMMIT');return r;
  }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
 }
 async function member(c,userId,owner=false){const r=await c.query(`SELECT role FROM ${NS}.members WHERE user_id=$1 AND active=true`,[userId]);
  if(!r.rows[0]||(owner&&r.rows[0].role!=='owner'))fail('CLOUD_ROLE_REQUIRED',403);return r.rows[0].role;
 }
 const audit=(c,user,event)=>c.query(`INSERT INTO ${NS}.audit(user_id,at,event) VALUES($1,$2,$3)`,[user,now(),event]);
 return {
  async ready(){const r=await pool.query(`SELECT version FROM ${NS}.schema_version`);if(r.rows.length!==1||r.rows[0].version!==1)fail('CLOUD_SCHEMA_UNAVAILABLE',503);return true;},
  membership:userId=>tx(c=>member(c,userId),userId),
  async pairing(userId){return tx(async c=>{await member(c,userId,true);const code=randomBytes(32).toString('hex'),expiresAt=now()+300000;
   await c.query(`INSERT INTO ${NS}.pairings(code_hash,user_id,expires_at) VALUES($1,$2,$3)`,[digest(code),userId,expiresAt]);
   await audit(c,userId,'AGENT_PAIRING_CREATED');return {code,expiresAt,notice:'One-use five-minute device pairing secret. Enter privately on your Windows PC; never broker credentials.'};
  },userId);},
  async enroll(code){if(typeof code!=='string'||!/^[a-f0-9]{64}$/.test(code))fail('PAIRING_INVALID',401);
   return tx(async c=>{const r=await c.query(`SELECT * FROM ${NS}.pairings WHERE code_hash=$1 FOR UPDATE`,[digest(code)]),p=r.rows[0];
    if(!p||p.used||Number(p.expires_at)<=now())fail('PAIRING_INVALID',401);await member(c,p.user_id,true);
    await c.query("SELECT set_config('shelrickteck.user_id',$1,true)",[p.user_id]);
    await c.query(`UPDATE ${NS}.pairings SET used=true WHERE code_hash=$1`,[digest(code)]);
    await c.query(`UPDATE ${NS}.agents SET active=false WHERE user_id=$1`,[p.user_id]);
    const agentId=randomUUID(),agentCredential=agentId+'.'+randomBytes(32).toString('hex'),credentialExpiresAt=now()+7*86400000;
    await c.query(`INSERT INTO ${NS}.agents(id,user_id,secret_hash,credential_expiry,created_at) VALUES($1,$2,$3,$4,$5)`,[agentId,p.user_id,digest(agentCredential),credentialExpiresAt,now()]);
    await audit(c,p.user_id,'READ_ONLY_AGENT_ENROLLED_PREVIOUS_DEVICES_REVOKED');return {schema:'shelrickteck-monitor-v1',agentId,agentCredential,credentialExpiresAt};
   });
  },
  async session(credential){
   if(typeof credential!=='string'||credential.length!==101||!UUID.test(credential.slice(0,36))||!/^\.[a-f0-9]{64}$/.test(credential.slice(36)))fail('AGENT_CREDENTIAL_INVALID',401);
   return tx(async c=>{const r=await c.query(`SELECT a.* FROM ${NS}.agents a JOIN ${NS}.members m ON m.user_id=a.user_id WHERE a.id=$1 AND a.active=true AND m.active=true AND m.role='owner' FOR UPDATE OF a`,[credential.slice(0,36)]),a=r.rows[0];
    const actual=Buffer.from(digest(credential),'hex'),expected=Buffer.from(a?.secret_hash||'0'.repeat(64),'hex');
    if(!timingSafeEqual(actual,expected)||!a||Number(a.credential_expiry)<=now())fail('AGENT_CREDENTIAL_INVALID',401);
    const issuedAt=now(),expiresAt=issuedAt+SESSION_TTL_MS,sessionId=randomUUID();
    await c.query(`UPDATE ${NS}.agents SET session_id=$2,session_expiry=$3,sequence=0 WHERE id=$1`,[a.id,sessionId,expiresAt]);
    return {schema:'shelrickteck-monitor-v1',token:sessionToken({agentId:a.id,userId:a.user_id,sessionId,issuedAt,expiresAt,scope:'monitor:write'},signingKey),expiresAt};
   });
  },
  async ingest(token,body){const claims=verifySession(token,signingKey,now()),snapshot=validateSnapshot(body,now());
   return tx(async c=>{await member(c,claims.userId,true);
    const r=await c.query(`UPDATE ${NS}.agents SET sequence=$4 WHERE id=$1 AND user_id=$2 AND session_id=$3 AND active=true AND session_expiry>$5 AND credential_expiry>$5 AND sequence<$4 RETURNING id`,[claims.agentId,claims.userId,claims.sessionId,snapshot.sequence,now()]);
    if(!r.rows.length)fail('AGENT_SESSION_REVOKED_OR_REPLAY',409);
    await c.query(`INSERT INTO ${NS}.snapshots(id,agent_id,user_id,observed_at,received_at,payload) VALUES($1,$2,$3,$4,$5,$6::jsonb)`,[randomUUID(),claims.agentId,claims.userId,snapshot.observedAt,now(),JSON.stringify(snapshot)]);
    await audit(c,claims.userId,'READ_ONLY_SNAPSHOT_ACCEPTED');return {accepted:true,serverTime:now(),expiresAt:claims.expiresAt};
   },claims.userId);
  },
  async status(userId){return tx(async c=>{const role=await member(c,userId);
   const r=await c.query(`SELECT s.* FROM ${NS}.snapshots s JOIN ${NS}.agents a ON a.id=s.agent_id WHERE s.user_id=$1 AND a.active=true ORDER BY s.received_at DESC,s.observed_at DESC LIMIT 1`,[userId]);
   const worker=await c.query(`SELECT observed_at,state FROM ${NS}.worker_health WHERE id=1`);const w=worker.rows[0],fresh=w&&Number(w.observed_at)<=now()&&now()-Number(w.observed_at)<90000;
   return {role,monitor:projectMonitor(r.rows[0],now()),worker:{online:!!fresh,state:fresh?w.state:'OFFLINE_OR_UNVERIFIED',lastSynchronization:w?Number(w.observed_at):null},paper:{enabled:false,available:false,reason:'CURRENT_MARKET_PAPER_NOT_IMPLEMENTED',brokerExecutionEnabled:false}};
  },userId);},
  async notifications(userId){return tx(async c=>{await member(c,userId);const r=await c.query(`SELECT id,symbol,timeframe,generated_at,expires_at,payload FROM ${NS}.signals ORDER BY generated_at DESC,id LIMIT 100`);return {scope:'PUBLIC_MARKET_ANALYSIS_NOT_BROKER_HISTORY',signals:r.rows.map(s=>({...s,generated_at:Number(s.generated_at),expires_at:Number(s.expires_at),status:Number(s.expires_at)<=now()?'EXPIRED':s.payload.status}))};},userId);},
  async settings(userId){return tx(async c=>{await member(c,userId);const r=await c.query(`SELECT revision,payload FROM ${NS}.settings WHERE user_id=$1`,[userId]);return r.rows[0]||{revision:0,payload:{paperEnabled:false}};},userId);},
  async revoke(userId){return tx(async c=>{await member(c,userId,true);await c.query(`UPDATE ${NS}.agents SET active=false WHERE user_id=$1`,[userId]);await audit(c,userId,'ALL_MONITORING_AGENTS_REVOKED');return {revoked:true};},userId);},
  close:()=>pool.end(),
 };
}
