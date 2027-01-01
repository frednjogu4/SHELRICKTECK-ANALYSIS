import {createServer} from 'node:http';
import {shellConfig,shellPool} from './config.js';
import {shellIdentity} from './identity.js';
import {shellStore} from './store.js';
import {shellApp} from './app.js';
import {shellDiagnosticCode} from './diagnostics.js';

export async function startShell(env=process.env,{poolFactory=shellPool,identityFactory=shellIdentity,assetsDir,release={id:null}}={}){
 const config=shellConfig(env);if(!assetsDir)throw Error('ISOLATED_ASSET_DIRECTORY_REQUIRED');
 const pool=poolFactory(config),store=shellStore({pool,config}),identity=identityFactory(config);let ready=false,server,closing;
 const shutdown=()=>closing??(closing=(async()=>{ready=false;process.removeListener('SIGTERM',onSignal);process.removeListener('SIGINT',onSignal);const deadline=setTimeout(()=>{console.error('APP_SHUTDOWN_DEADLINE');process.exit(1);},10000);deadline.unref();try{if(server?.listening){server.closeIdleConnections();await new Promise((r,j)=>server.close(e=>e?j(e):r()));}await store.close();console.log('APP_SHUTDOWN_COMPLETE');}finally{clearTimeout(deadline);}})());
 const onSignal=()=>void shutdown().catch(()=>{console.error('APP_SHUTDOWN_FAILED');process.exitCode=1;});
 pool.on?.('error',()=>{ready=false;console.error('APP_DATABASE_CONNECTION_FAILED');process.exitCode=1;void shutdown().catch(()=>{});});
 try{
  server=createServer(shellApp({config,store,identity,assetsDir,isReady:()=>ready,release}));server.requestTimeout=15000;server.headersTimeout=10000;server.keepAliveTimeout=5000;server.maxHeadersCount=50;
  server.on('upgrade',(_req,socket)=>socket.destroy());
  await new Promise((r,j)=>{const failed=e=>j(e);server.once('error',failed);server.listen(config.port,config.host,()=>{server.removeListener('error',failed);r();});});
  process.once('SIGTERM',onSignal);process.once('SIGINT',onSignal);
  server.on('error',()=>{console.error('APP_HTTP_FAILED');process.exitCode=1;void shutdown();});
  console.log(`APP_HTTP_BOUND ${config.host}:${config.port} READINESS_PENDING`);
  await store.ready();if(closing)throw Error('APP_STOPPED_DURING_STARTUP');ready=true;console.log('APP_READY GENERAL_APPLICATION_ONLY');
  return {server,close:shutdown};
 }catch(error){await shutdown().catch(()=>{});throw Error(shellDiagnosticCode(error));}
}
