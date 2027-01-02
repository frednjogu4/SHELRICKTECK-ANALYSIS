import pg from 'pg';
import {listenAddress} from '../lib/listenaddress.js';
import {reject} from './security.js';
export const SHELL_SCHEMA_VERSION=1;
export function shellConfig(env=process.env){
 if(env.NODE_ENV!=='production'||env.DEBUG||env.APP_DEBUG||env.NODE_DEBUG||env.NODE_TLS_REJECT_UNAUTHORIZED==='0'||/--inspect/.test(env.NODE_OPTIONS||''))reject('PRODUCTION_CONFIGURATION_REQUIRED');
 if(!['staging','production'].includes(env.APP_ENVIRONMENT))reject('APP_ENVIRONMENT_REQUIRED');
 if(env.APP_ENVIRONMENT==='production'&&env.APP_PRODUCTION_APPROVED!=='NONTRADING_REVIEWED')reject('PRODUCTION_REVIEW_REQUIRED');
 if(!env.PORT)reject('RENDER_ASSIGNED_PORT_REQUIRED');
 // Cloud detection mirrors isHostedRuntime in server/lib/hostedguard.js (Render/Railway set
 // these on every deployment); duplicated inline because the nontrading build graph admits
 // only server/shell/*, src/shell/* and server/lib/listenaddress.js. Keep the key list in sync.
 const cloud=['RAILWAY_ENVIRONMENT','RAILWAY_ENVIRONMENT_ID','RAILWAY_ENVIRONMENT_NAME','RAILWAY_PROJECT_ID','RAILWAY_SERVICE_ID'].some(k=>Boolean(env[k]))||String(env.RENDER||'').toLowerCase()==='true'||Boolean(env.RENDER_SERVICE_ID)||env.SHELRICKTECK_RUNTIME==='render-readonly';
 const binding=listenAddress(env,{cloud});let origin,issuer,database;
 try{origin=new URL(env.APP_PUBLIC_ORIGIN);if(origin.protocol!=='https:'||origin.origin!==env.APP_PUBLIC_ORIGIN||origin.username||origin.password)throw Error();}catch{reject('APP_PUBLIC_ORIGIN_REQUIRED');}
 if(!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(env.APP_AUTH_URL||''))reject('APP_AUTH_URL_REQUIRED');issuer=env.APP_AUTH_URL;
 const publicKey=env.APP_AUTH_PUBLISHABLE_KEY||'';let validKey=/^sb_publishable_[A-Za-z0-9_-]{10,}$/.test(publicKey);
 if(!validKey)try{const p=publicKey.split('.');validKey=p.length===3&&JSON.parse(Buffer.from(p[1],'base64url').toString()).role==='anon';}catch{}
 if(!validKey)reject('PUBLIC_AUTH_KEY_REQUIRED_NOT_SERVICE_ROLE');
 for(const k of ['APP_SESSION_SIGNING_KEY','APP_SESSION_ENCRYPTION_KEY'])if(!/^[a-f0-9]{64}$/.test(env[k]||'')||new Set(env[k]).size<8)reject('STRONG_DISTINCT_SESSION_KEYS_REQUIRED');
 if(env.APP_SESSION_SIGNING_KEY===env.APP_SESSION_ENCRYPTION_KEY)reject('STRONG_DISTINCT_SESSION_KEYS_REQUIRED');
 try{database=new URL(env.APP_DATABASE_URL);if(!['postgres:','postgresql:'].includes(database.protocol)||!database.hostname||!database.username||database.pathname.length<2||database.search||database.hash)throw Error();}catch{reject('MANAGED_POSTGRESQL_TLS_URL_REQUIRED');}
 return Object.freeze({...binding,origin:origin.origin,issuer,publicKey,databaseUrl:database.toString(),databaseCa:env.APP_DATABASE_CA_PEM||null,signingKey:env.APP_SESSION_SIGNING_KEY,encryptionKey:env.APP_SESSION_ENCRYPTION_KEY,environment:env.APP_ENVIRONMENT,deploymentSha:/^[a-f0-9]{40}$/.test(env.RENDER_GIT_COMMIT||'')?env.RENDER_GIT_COMMIT:null});
}
export function shellPool(config){return new pg.Pool({connectionString:config.databaseUrl,ssl:{rejectUnauthorized:true,...(config.databaseCa?{ca:config.databaseCa}:{})},max:5,connectionTimeoutMillis:5000,statement_timeout:5000,idleTimeoutMillis:30000});}
