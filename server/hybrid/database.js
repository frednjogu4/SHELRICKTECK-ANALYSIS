import pg from 'pg';
import {fail} from './contract.js';
/** A managed PostgreSQL connection, never a local-file/SQLite fallback. */
export function createCloudPool(env=process.env){
 let u;try{u=new URL(env.DATABASE_URL);}catch{fail('POSTGRESQL_URL_REQUIRED');}
 if(!['postgres:','postgresql:'].includes(u.protocol))fail('POSTGRESQL_URL_REQUIRED');
 // node-postgres URL sslmode options can override the explicit certificate policy.
 for(const k of ['sslmode','sslcert','sslkey','sslrootcert'])if(u.searchParams.has(k))fail('USE_EXPLICIT_DATABASE_CA_NOT_SSL_URL_OVERRIDES');
 return new pg.Pool({connectionString:u.toString(),ssl:{rejectUnauthorized:true,...(env.HYBRID_DATABASE_CA_PEM?{ca:env.HYBRID_DATABASE_CA_PEM}:{})},max:5,connectionTimeoutMillis:5000,idleTimeoutMillis:30000,statement_timeout:10000});
}
