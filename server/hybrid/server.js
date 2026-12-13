import {createServer} from 'node:http';
import {createCloudPool} from './database.js';
import {createHybridStore} from './store.js';
import {createHybridApp,hybridConfig} from './app.js';

export async function startHybridServer(env=process.env,{readOnlyWorker,poolFactory=createCloudPool,appOptions={}}={}){
 const config=hybridConfig(env),pool=poolFactory(env),store=createHybridStore({pool,signingKey:config.signingKey});
 let server,ready=false;
 try{
  server=createServer(createHybridApp({...appOptions,store,config,readOnlyWorker,isReady:()=>ready}));
  await new Promise((resolve,reject)=>{const onError=error=>reject(error);server.once('error',onError);server.listen(config.port,config.host,()=>{server.removeListener('error',onError);resolve();});});
  console.log(`SHELRICKTECK HTTP socket bound on http://${config.host}:${config.port}; readiness pending.`);
  await store.ready();ready=true;
 }catch{ready=false;if(server?.listening){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}await pool.end().catch(()=>{});throw Error('CLOUD_STARTUP_NOT_READY_NO_LOCAL_FALLBACK');}
 let closing;
 const onTerm=()=>void close().catch(()=>{process.exitCode=1;});
 const close=()=>closing??(closing=(async()=>{
  ready=false;
  process.removeListener('SIGTERM',onTerm);process.removeListener('SIGINT',onTerm);
  const deadline=setTimeout(()=>{console.error('SHELRICKTECK shutdown deadline reached');process.exit(1);},15000);deadline.unref();
  try{server.closeIdleConnections();await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));await store.close();console.log('SHELRICKTECK cloud shutdown complete; PostgreSQL pool closed.');}
  finally{clearTimeout(deadline);}
 })());
 process.once('SIGTERM',onTerm);process.once('SIGINT',onTerm);
 console.log(`SHELRICKTECK read-only web/API listening on http://${config.host}:${config.port}; PostgreSQL schema checked; broker execution disabled.`);
 return {server,close};
}
