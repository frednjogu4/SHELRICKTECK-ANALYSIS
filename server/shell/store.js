import {AppError,reject,hash,hmac,opaque,seal,unseal,UUID} from './security.js';
const NS='shelrickteck_app';
export const IDLE_MS=15*60000,ABSOLUTE_MS=8*3600000;
export function shellStore({pool,config,now=Date.now}){
 async function tx(userId,fn){const c=await pool.connect();try{await c.query('BEGIN');if(userId)await c.query("SELECT set_config('shelrickteck_app.user_id',$1,true)",[userId]);const r=await fn(c);await c.query('COMMIT');return r;}catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}}
 const audit=(c,actor,event,target=actor)=>c.query(`INSERT INTO ${NS}.audit(actor_id,target_id,observed_at,event) VALUES($1,$2,$3,$4)`,[actor,target,now(),event]);
 async function member(c,id,admin=false){const r=await c.query(`SELECT role,auth_version FROM ${NS}.members WHERE user_id=$1 AND active=true`,[id]);if(!r.rows[0]||(admin&&r.rows[0].role!=='admin'))reject('ACCESS_DENIED',403);return r.rows[0];}
 async function authorized(c,session,admin=false){const r=await c.query(`SELECT m.role FROM ${NS}.members m JOIN ${NS}.sessions s ON s.user_id=m.user_id AND s.member_version=m.auth_version WHERE s.id_hash=$1 AND m.user_id=$2 AND s.revoked=false AND m.active=true AND s.expires_at>$3 AND s.absolute_expiry>$3 FOR SHARE OF m,s`,[session.idHash,session.userId,now()]);if(!r.rows[0])reject('AUTHENTICATION_REQUIRED',401);if(admin&&r.rows[0].role!=='admin')reject('ACCESS_DENIED',403);return r.rows[0].role;}
 return {
  async ready(){const r=await pool.query(`SELECT version,(SELECT count(*)::int FROM information_schema.tables WHERE table_schema='${NS}' AND table_name IN ('schema_version','members','profiles','preferences','sessions','audit','rate_limits')) AS tables FROM ${NS}.schema_version`);if(r.rows.length!==1||r.rows[0].version!==1||r.rows[0].tables!==7)reject('APPLICATION_SCHEMA_NOT_READY',503);const role=await pool.query(`SELECT r.rolsuper,r.rolbypassrls,r.rolcreatedb,r.rolcreaterole,r.rolreplication,
   has_schema_privilege(current_user,'${NS}','CREATE') AS can_create,
   has_table_privilege(current_user,'${NS}.audit','UPDATE,DELETE,TRUNCATE') AS audit_mutable,
   has_table_privilege(current_user,'${NS}.sessions','DELETE,TRUNCATE') AS can_delete,
   (SELECT count(*)::int FROM pg_class t JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname='${NS}' AND t.relname IN ('profiles','preferences') AND t.relrowsecurity AND t.relforcerowsecurity) AS rls_tables
   FROM pg_roles r WHERE r.rolname=current_user`);
   const security=role.rows[0];if(!security||security.rolsuper||security.rolbypassrls||security.rolcreatedb||security.rolcreaterole||security.rolreplication||security.can_create||security.audit_mutable||security.can_delete||security.rls_tables!==2)reject('RESTRICTED_DATABASE_ROLE_REQUIRED',503);
   // Zero-row probes validate column names, privileges and sequence access without writes.
   for(const columns of ['schema_version(version)','members(user_id,role,active,auth_version)','profiles(user_id,display_name)','preferences(user_id,revision,theme,language)','sessions(id_hash,user_id,encrypted_tokens,expires_at,absolute_expiry,member_version,revoked,created_at)','audit(id,actor_id,target_id,observed_at,event)','rate_limits(key_hash,bucket,hits)']){
    const [table,fields]=columns.slice(0,-1).split('(');await pool.query(`SELECT ${fields} FROM ${NS}.${table} WHERE false`);
   }
   const required={members:['INSERT','UPDATE'],sessions:['INSERT','UPDATE'],profiles:['INSERT','UPDATE'],preferences:['INSERT','UPDATE'],rate_limits:['INSERT','UPDATE'],audit:['INSERT']};
   const privileges=Object.entries(required).flatMap(([table,permissions])=>permissions.map(permission=>`has_table_privilege(current_user,'${NS}.${table}','${permission}')`)).join(' AND ');
   const permissions=await pool.query(`SELECT ${privileges} AND has_sequence_privilege(current_user,'${NS}.audit_id_seq','USAGE') AS allowed`);
   if(!permissions.rows[0]?.allowed)reject('DATABASE_PRIVILEGES_NOT_READY',503);return true;},
  async limit(scope,max,windowMs=60000){const key=hmac(config.signingKey,'rate:'+scope),window=Math.floor(now()/windowMs);const r=await pool.query(`INSERT INTO ${NS}.rate_limits(key_hash,bucket,hits) VALUES($1,$2,1) ON CONFLICT(key_hash,bucket) DO UPDATE SET hits=${NS}.rate_limits.hits+1 RETURNING hits`,[key,window]);if(r.rows[0].hits>max)reject('RATE_LIMITED',429);},
  async login(userId,tokens){if(!UUID.test(userId||''))reject('AUTHENTICATION_REQUIRED',401);return tx(userId,async c=>{const m=await member(c,userId);const value=opaque(),idHash=hash(value),expiresAt=now()+IDLE_MS;
   await c.query(`INSERT INTO ${NS}.sessions(id_hash,user_id,encrypted_tokens,expires_at,absolute_expiry,member_version,created_at) VALUES($1,$2,$3,$4,$5,$6,$7)`,[idHash,userId,seal(tokens,config.encryptionKey,userId+':'+idHash),expiresAt,now()+ABSOLUTE_MS,m.auth_version,now()]);await audit(c,userId,'LOGIN');return {value,expiresAt};});},
  async authenticate(value,identity){if(!/^[a-f0-9]{64}$/.test(value||''))reject('AUTHENTICATION_REQUIRED',401);const idHash=hash(value);
   const result=await tx(null,async c=>{const r=await c.query(`SELECT s.*,m.role,m.active,m.auth_version FROM ${NS}.sessions s JOIN ${NS}.members m ON m.user_id=s.user_id WHERE s.id_hash=$1 FOR UPDATE OF s`,[idHash]),s=r.rows[0];
    if(!s||s.revoked||!s.active||s.auth_version!==s.member_version||Number(s.expires_at)<=now()||Number(s.absolute_expiry)<=now())return null;
    await c.query("SELECT set_config('shelrickteck_app.user_id',$1,true)",[s.user_id]);let tokens;
    try{tokens=unseal(s.encrypted_tokens,config.encryptionKey,s.user_id+':'+idHash);
     if(tokens.expiresAt<=now()+60000)tokens=await identity.refresh(tokens,s.user_id);else if(!tokens.verifiedAt||now()-tokens.verifiedAt>=60000)tokens=await identity.verify(tokens,s.user_id);
    }catch(e){if(e instanceof AppError&&e.status===503)throw e;await c.query(`UPDATE ${NS}.sessions SET revoked=true WHERE id_hash=$1`,[idHash]);await audit(c,s.user_id,'SESSION_REVOKED');return null;}
    const expiresAt=Math.min(now()+IDLE_MS,Number(s.absolute_expiry));await c.query(`UPDATE ${NS}.sessions SET expires_at=$2,encrypted_tokens=$3 WHERE id_hash=$1`,[idHash,expiresAt,seal(tokens,config.encryptionKey,s.user_id+':'+idHash)]);
    return {idHash,userId:s.user_id,role:s.role,expiresAt};
   });if(!result)reject('AUTHENTICATION_REQUIRED',401);return result;
  },
  async session(session){return tx(session.userId,async c=>{const role=await authorized(c,session);const p=await c.query(`SELECT display_name FROM ${NS}.profiles WHERE user_id=$1`,[session.userId]);return {userId:session.userId,role,displayName:p.rows[0]?.display_name||'Member',expiresAt:session.expiresAt};});},
  async preferences(session){return tx(session.userId,async c=>{await authorized(c,session);const r=await c.query(`SELECT revision,theme,language FROM ${NS}.preferences WHERE user_id=$1`,[session.userId]);return r.rows[0]||{revision:0,theme:'dark',language:'en'};});},
  async updatePreferences(session,{revision,theme,language}){return tx(session.userId,async c=>{await authorized(c,session);let r;
   if(revision===0)r=await c.query(`INSERT INTO ${NS}.preferences(user_id,revision,theme,language) VALUES($1,1,$2,$3) ON CONFLICT(user_id) DO NOTHING RETURNING revision,theme,language`,[session.userId,theme,language]);
   else r=await c.query(`UPDATE ${NS}.preferences SET revision=revision+1,theme=$3,language=$4 WHERE user_id=$1 AND revision=$2 RETURNING revision,theme,language`,[session.userId,revision,theme,language]);
   if(!r.rows[0])reject('SETTINGS_CHANGED_REFRESH_REQUIRED',409);await audit(c,session.userId,'PREFERENCES_UPDATED');return r.rows[0];});},
  async updateProfile(session,displayName){return tx(session.userId,async c=>{await authorized(c,session);await c.query(`INSERT INTO ${NS}.profiles(user_id,display_name) VALUES($1,$2) ON CONFLICT(user_id) DO UPDATE SET display_name=EXCLUDED.display_name`,[session.userId,displayName]);await audit(c,session.userId,'PROFILE_UPDATED');return {displayName};});},
  async users(session){return tx(session.userId,async c=>{await authorized(c,session,true);await c.query("SELECT set_config('shelrickteck_app.is_admin','true',true)");const r=await c.query(`SELECT m.user_id,m.role,m.active,COALESCE(p.display_name,'Member') AS display_name FROM ${NS}.members m LEFT JOIN ${NS}.profiles p ON p.user_id=m.user_id ORDER BY m.user_id LIMIT 200`);return {users:r.rows};});},
  async membership(session,{userId,role,active}){return tx(session.userId,async c=>{await c.query('SELECT pg_advisory_xact_lock(919260124)');await authorized(c,session,true);if(userId===session.userId)reject('SELF_MEMBERSHIP_CHANGE_FORBIDDEN',409);
   await c.query(`INSERT INTO ${NS}.members(user_id,role,active) VALUES($1,$2,$3) ON CONFLICT(user_id) DO UPDATE SET role=EXCLUDED.role,active=EXCLUDED.active,auth_version=${NS}.members.auth_version+1`,[userId,role,active]);
   await c.query(`UPDATE ${NS}.sessions SET revoked=true WHERE user_id=$1`,[userId]);await audit(c,session.userId,'MEMBERSHIP_UPDATED',userId);return {updated:true,existingSessionsRevoked:true};});},
  async audit(session){return tx(session.userId,async c=>{await authorized(c,session,true);const r=await c.query(`SELECT id,actor_id,target_id,observed_at,event FROM ${NS}.audit ORDER BY id DESC LIMIT 100`);return {events:r.rows.map(r=>({...r,id:String(r.id),observed_at:Number(r.observed_at)}))};});},
  async logout(session,identity){const tokens=await tx(session.userId,async c=>{const r=await c.query(`UPDATE ${NS}.sessions SET revoked=true WHERE id_hash=$1 AND user_id=$2 RETURNING encrypted_tokens`,[session.idHash,session.userId]);await audit(c,session.userId,'LOGOUT');return r.rows[0]?.encrypted_tokens;});if(tokens)try{const t=unseal(tokens,config.encryptionKey,session.userId+':'+session.idHash);await identity.logout(t.access);}catch{/* Local durable session is revoked regardless of provider availability. */}return {signedOut:true};},
  close:()=>pool.end(),
 };
}
