// Isolated lifecycle fixture. Only temporary PGlite data and mocked identity are used.
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {startShell} from '../../server/shell/server.js';
import {SYNTHETIC_PUBLISHABLE_KEY,SYNTHETIC_SIGNING_KEY,SYNTHETIC_ENCRYPTION_KEY,SYNTHETIC_FIXTURE_TOKEN,SYNTHETIC_REFRESH_TOKEN} from './synthetic-test-credentials.mjs';
const db=new PGlite(process.env.SHELL_FIXTURE_DIRECTORY);
const exists=await db.query("SELECT count(*)::int AS n FROM information_schema.schemata WHERE schema_name='shelrickteck_app'");
if(!exists.rows[0].n){await db.exec(readFileSync('server/shell/migrations/001_application.sql','utf8'));await db.exec(readFileSync('server/shell/migrations/002_runtime_role.sql','utf8'));await db.query("INSERT INTO shelrickteck_app.members(user_id,role) VALUES('123e4567-e89b-42d3-a456-426614174001','member')");}
await db.exec('SET ROLE shelrickteck_app_runtime');
let unlock;const gate=new Promise(r=>unlock=r);process.once('message',()=>unlock());
let pending=true;const pool={async query(...args){if(pending){pending=false;await gate;}return db.query(...args);},async connect(){return {query:(...a)=>db.query(...a),release(){}};},end:()=>db.close()};
const config={NODE_ENV:'production',RENDER:'true',PORT:process.env.PORT,APP_ENVIRONMENT:'staging',APP_PUBLIC_ORIGIN:'https://shell-fixture.example',APP_AUTH_URL:'https://fixture.supabase.co',APP_AUTH_PUBLISHABLE_KEY:SYNTHETIC_PUBLISHABLE_KEY,APP_DATABASE_URL:'postgresql://shell_fixture@fixture.invalid/shell',APP_SESSION_SIGNING_KEY:SYNTHETIC_SIGNING_KEY,APP_SESSION_ENCRYPTION_KEY:SYNTHETIC_ENCRYPTION_KEY};
const identity={login:async()=>({userId:'123e4567-e89b-42d3-a456-426614174001',tokens:{access:SYNTHETIC_FIXTURE_TOKEN,refresh:SYNTHETIC_REFRESH_TOKEN,expiresAt:Date.now()+3600000,verifiedAt:Date.now()}}),verify:async t=>({...t,verifiedAt:Date.now()}),refresh:async t=>({...t,expiresAt:Date.now()+3600000,verifiedAt:Date.now()}),logout:async()=>{}};
try{await startShell(config,{poolFactory:()=>pool,identityFactory:()=>identity,assetsDir:resolve('artifacts/nontrading')});if(process.connected)process.disconnect();}catch{console.error('FIXTURE_STARTUP_REJECTED');process.exitCode=1;if(process.connected)process.disconnect();}
