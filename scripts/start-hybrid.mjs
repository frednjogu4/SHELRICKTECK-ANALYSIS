// Explicit cloud launcher, selected by npm start on Render. No local-store or broker-session fallback.
import {createReadOnlyWorker} from '../cloudflare/worker.js';
process.env.SHELRICKTECK_RUNTIME='render-readonly';
const {startHybridServer}=await import('../server/hybrid/server.js');
await startHybridServer(process.env,{readOnlyWorker:createReadOnlyWorker()}).catch(()=>{console.error('CLOUD_STARTUP_REJECTED: verify reviewed identity, PostgreSQL, TLS and schema configuration. No local fallback.');process.exitCode=1;});
