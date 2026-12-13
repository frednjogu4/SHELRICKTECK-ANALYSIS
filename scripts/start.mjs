import {spawn} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';

/** Preserve local startup; hosted startup always uses the existing read-only cloud boundary. */
export function applicationEntry(env=process.env){
 const runtime=env.SHELRICKTECK_RUNTIME;
 if(runtime&&runtime!=='render-readonly')throw Error('UNSUPPORTED_APPLICATION_RUNTIME');
 return fileURLToPath(new URL(env.RENDER==='true'||env.RENDER_SERVICE_ID||runtime==='render-readonly'?'./start-hybrid.mjs':'../server/server.js',import.meta.url));
}
export function launchApplication(env=process.env){
 const child=spawn(process.execPath,[applicationEntry(env)],{env,stdio:'inherit'});
 const forward=signal=>{if(!child.killed)child.kill(signal);};
 const onTerm=()=>forward('SIGTERM'),onInt=()=>forward('SIGINT');
 process.once('SIGTERM',onTerm);process.once('SIGINT',onInt);
 child.once('error',()=>{console.error('SHELRICKTECK_START_FAILED');process.exitCode=1;});
 child.once('exit',(code,signal)=>{process.removeListener('SIGTERM',onTerm);process.removeListener('SIGINT',onInt);process.exitCode=code??(signal==='SIGTERM'?143:signal==='SIGINT'?130:1);});
 return child;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{launchApplication();}catch{console.error('SHELRICKTECK_START_REJECTED: unsupported runtime; no fallback.');process.exitCode=1;}
}
