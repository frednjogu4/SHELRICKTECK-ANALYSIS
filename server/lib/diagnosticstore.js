/* Bounded, owner-private diagnostic log storage; never accepts raw request/provider objects. */
import { appendFileSync, chmodSync, existsSync, mkdirSync, readdirSync, renameSync, statSync, unlinkSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { redact, environmentSecrets, runtimeSecretValues } from './bridgediagnostics.js';

/* Guarded: this module is also bundled into the Cloudflare worker, where
   import.meta.url is not a file URL and an unguarded top-level new URL()
   throws at startup. Null simply disables the default diagnostic store. */
function defaultDiagnosticDir(){
  try{return fileURLToPath(new URL('../data/diagnostics', import.meta.url));}
  catch{return null;}
}
export const DEFAULT_DIAGNOSTIC_DIR = defaultDiagnosticDir();
let ownerSid;
export function protectDiagnosticPath(path,directory=false) {
  if(process.platform!=='win32'){chmodSync(path,directory?0o700:0o600);return;}
  const system=process.env.SystemRoot||'C:\\Windows';
  if(!ownerSid){
    const owner=spawnSync(join(system,'System32','whoami.exe'),['/user','/fo','csv','/nh'],{encoding:'utf8',timeout:10000,windowsHide:true,stdio:['ignore','pipe','ignore']});
    ownerSid=owner.status===0?String(owner.stdout||'').match(/S-1-\d+(?:-\d+)+/i)?.[0]:null;
  }
  if(!ownerSid)throw new Error('Diagnostic log owner unavailable');
  const acl=spawnSync(join(system,'System32','icacls.exe'),[path,'/inheritance:r','/grant:r','*'+ownerSid+(directory?':(OI)(CI)F':':F')],{timeout:10000,windowsHide:true,stdio:'ignore'});
  if(acl.error||acl.status!==0)throw new Error('Diagnostic log permissions unavailable');
}
export function createDiagnosticStore({ directory, maxBytes=1048576, backups=5, retentionDays=7, now=Date.now, secrets=[] }={}) {
  const path = directory ? join(directory, 'backend.jsonl') : null;
  let directoryProtected=false,fileProtected=false;
  const prune = () => {
    if(!path)return;
    const cutoff=now()-retentionDays*86400000;
    try { for(const name of readdirSync(directory)) {
      if(!/^backend\.jsonl(?:\.\d+)?$/.test(name))continue;
      const file=join(directory,name);try{if(statSync(file).mtimeMs<cutoff)unlinkSync(file);}catch{}
    }} catch {}
  };
  const rotate = () => {
    if(!path||!existsSync(path)||statSync(path).size<maxBytes)return;
    for(let i=backups;i>=1;i--){const from=i===1?path:join(directory,`backend.jsonl.${i-1}`),to=join(directory,`backend.jsonl.${i}`);try{if(i===backups&&existsSync(to))unlinkSync(to);if(existsSync(from))renameSync(from,to);}catch{}}
    fileProtected=false;
  };
  return { write(value) {
    if(!path)return false;
    try {
      mkdirSync(directory,{recursive:true,mode:0o700});if(!directoryProtected){protectDiagnosticPath(directory,true);directoryProtected=true;}
      prune();rotate();
      const data=JSON.stringify(redact(value,[...secrets,...runtimeSecretValues()]))+'\n';
      if(!existsSync(path)){fileProtected=false;appendFileSync(path,'',{encoding:'utf8',mode:0o600});}
      if(!fileProtected){protectDiagnosticPath(path);fileProtected=true;}
      appendFileSync(path,data,{encoding:'utf8',mode:0o600});
      return true;
    } catch { return false; }
  }};
}

let defaultStore;
export function writeDiagnostic(value) {
  if(process.env.AURUM_DIAGNOSTIC_LOG_DISABLED==='1'||process.env.NODE_TEST_CONTEXT)return false;
  if(!defaultStore) {
    const hosted=Boolean(process.env.RENDER||process.env.RENDER_SERVICE_ID||process.env.RAILWAY_ENVIRONMENT||process.env.RAILWAY_ENVIRONMENT_ID||process.env.RAILWAY_ENVIRONMENT_NAME||process.env.RAILWAY_PROJECT_ID||process.env.RAILWAY_SERVICE_ID||process.env.SHELRICKTECK_RUNTIME==='render-readonly');
    const directory=process.env.AURUM_DIAGNOSTIC_LOG_DIR||(hosted?null:DEFAULT_DIAGNOSTIC_DIR);
    defaultStore=createDiagnosticStore({directory,secrets:environmentSecrets(process.env)});
  }
  return defaultStore.write(value);
}
