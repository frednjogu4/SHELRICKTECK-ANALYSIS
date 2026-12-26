#!/usr/bin/env node
/* Local API stdout/stderr boundary: bounded owner-private log, no raw child output. */
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { environmentSecrets, safeText } from '../server/lib/bridgediagnostics.js';
import { protectDiagnosticPath } from '../server/lib/diagnosticstore.js';

function bridgeToken(){try{const file=process.env.AURUM_BRIDGE_TOKEN_FILE||resolve(dirname(fileURLToPath(import.meta.url)),'../bridge/bridge_token.txt');return readFileSync(file,'utf8').replace(/^\uFEFF/,'').split(/\r?\n/)[0].trim();}catch{return '';}}
function protect(path,directory=false){protectDiagnosticPath(path,directory);}

export function createStartupLog({ file, maxBytes=1048576, backups=5, retentionDays=7, now=Date.now }={}) {
  const directory=dirname(file), name=file.split(/[\\/]/).at(-1), secrets=[...environmentSecrets(process.env),bridgeToken()];
  let directoryProtected=false,fileProtected=false;
  const privateFile=()=>{if(!existsSync(file)){fileProtected=false;return;}if(!fileProtected){protect(file);fileProtected=true;}};
  const rotate=()=>{
    if(!existsSync(file)||statSync(file).size<maxBytes)return;
    for(let i=backups;i>=1;i--){const from=i===1?file:file+'.'+(i-1),to=file+'.'+i;try{if(i===backups&&existsSync(to))unlinkSync(to);if(existsSync(from))renameSync(from,to);}catch{}}
    fileProtected=false;
  };
  const prune=()=>{
    const cutoff=now()-retentionDays*86400000;
    try{for(const entry of readdirSync(directory)){
      if(entry!==name&&!entry.startsWith(name+'.'))continue;
      if(entry!==name&&!/^\d+$/.test(entry.slice(name.length+1)))continue;
      const path=join(directory,entry);try{if(statSync(path).mtimeMs<cutoff)unlinkSync(path);}catch{}
    }}catch{}
  };
  return (line)=>{
    try{
      mkdirSync(directory,{recursive:true,mode:0o700});if(!directoryProtected){protect(directory,true);directoryProtected=true;}
      prune();rotate();
      if(!existsSync(file)){fileProtected=false;appendFileSync(file,'',{encoding:'utf8',mode:0o600});}
      privateFile();
      const clean=safeText(line,secrets);
      appendFileSync(file,clean+'\n',{encoding:'utf8',mode:0o600});
      return clean;
    }catch{return '[LOG_UNAVAILABLE]';}
  };
}

function lineReader(stream, write) {
  let pending='';
  stream.setEncoding('utf8');
  stream.on('data',chunk=>{
    pending+=chunk;
    if(pending.length>65536)pending=pending.slice(-65536);
    let at;
    while((at=pending.indexOf('\n'))>=0){const line=pending.slice(0,at).replace(/\r$/,'');pending=pending.slice(at+1);write(line);}
  });
  stream.on('end',()=>{if(pending)write(pending.replace(/\r$/,''));});
}

function main(args) {
  const separator=args.indexOf('--'), logAt=args.indexOf('--log');
  if(logAt<0||separator<0||!args[logAt+1]||!args[separator+1]){console.error('Local API log configuration invalid; child not started.');return 2;}
  const log=createStartupLog({file:resolve(args[logAt+1])});
  if(log('Starting local API (loopback; child output is redacted)')==='[LOG_UNAVAILABLE]'){console.error('Local API log could not be secured; child not started.');return 1;}
  const command=args.slice(separator+1);if(command[0]==='node')command.shift();
  const child=spawn(process.execPath,command,{stdio:['ignore','pipe','pipe'],env:process.env});
  lineReader(child.stdout,line=>{const clean=log(line);process.stdout.write(clean+'\n');});
  lineReader(child.stderr,line=>{const clean=log(line);process.stderr.write(clean+'\n');});
  for(const signal of ['SIGTERM','SIGINT'])process.on(signal,()=>{try{child.kill(signal);}catch{}});
  child.on('error',()=>{log('Local API child could not start; details suppressed.');process.exitCode=1;});
  child.on('close',(code,signal)=>{log('Local API exited with code '+(code??(signal?'1':'0')));process.exitCode=code===null?1:code;});
  return null;
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){const code=main(process.argv.slice(2));if(code!==null)process.exitCode=code;}
