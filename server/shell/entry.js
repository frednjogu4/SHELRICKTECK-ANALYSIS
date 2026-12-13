import {readFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {startShell} from './server.js';
import {shellFailureLog} from './diagnostics.js';
async function main(){const assetsDir=dirname(process.argv[1]);const release=JSON.parse(readFileSync(join(assetsDir,'release.json'),'utf8'));await startShell(process.env,{assetsDir,release});}
main().catch(error=>{console.error(shellFailureLog('APP_STARTUP_REJECTED',error));process.exitCode=1;});
