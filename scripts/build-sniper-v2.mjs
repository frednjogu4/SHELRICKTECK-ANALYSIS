// Deterministic v2 release identity; distinct from the archived single-file UI ID.
import {readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {resolve,dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {build} from 'esbuild';
import {gitBuildMetadata} from './build-revision.mjs';
import {config} from '../server/v2/config.js';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const write=(path,content)=>{try{if(readFileSync(path,'utf8')===content)return;}catch{}writeFileSync(path,content);};
// Parse/link both entrypoints without starting Runtime, a feed, or a journal.
try{await build({entryPoints:[join(root,'server/v2/server.js'),join(root,'public/v2/dashboard.js')],bundle:true,format:'esm',platform:'node',packages:'external',write:false,outdir:join(root,'.arena/v2-static-check'),logLevel:'silent'});}
catch(error){console.error('V2_STATIC_BUILD_FAILED');for(const e of error.errors||[])console.error((e.location?.file||'unknown source')+':'+(e.location?.line||0));process.exit(1);}
write(join(root,'public/v2/config.json'),JSON.stringify(config,null,2)+'\n');
const files={};
for(const folder of ['server/v2','public/v2'])for(const name of readdirSync(join(root,folder)).sort()){
 if(name==='build.json'||!(/\.(?:js|json|html|css)$/.test(name)))continue;
 const path=folder+'/'+name;files[path]=createHash('sha256').update(readFileSync(join(root,path))).digest('hex');
}
for(const path of ['server/lib/buildidentitymodel.js','server/lib/platformcontract.js','server/lib/entrypolicy.js','server/lib/releasepolicy.js','server/lib/release_policy.json','bridge/entry_policy.json'])files[path]=createHash('sha256').update(readFileSync(join(root,path))).digest('hex');
const id='v2-'+createHash('sha256').update(JSON.stringify(files)).digest('hex').slice(0,16);
const path=join(root,'public/v2/build.json');let previous=null;try{previous=JSON.parse(readFileSync(path,'utf8'));}catch{}
const metadata=previous?.id===id&&previous.git&&previous.builtAt?{git:previous.git,builtAt:previous.builtAt}:gitBuildMetadata(root);
write(path,JSON.stringify({version:config.version,id,...metadata,files},null,2)+'\n');
console.log('Sniper v2 release identity: '+id);
