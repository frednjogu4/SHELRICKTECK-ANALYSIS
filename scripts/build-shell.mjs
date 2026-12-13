import {build} from 'esbuild';
import {readFile,writeFile,mkdir,readdir,rm,rename,mkdtemp} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
const root=resolve(import.meta.dirname,'..'),out=join(root,'artifacts','nontrading'),marker='SHELRICKTECK_NONTRADING_BUILD_V1';
await mkdir(join(root,'artifacts'),{recursive:true});
try{const existing=JSON.parse(await readFile(join(out,'build-inputs.json'),'utf8'));if(existing.kind!==marker)throw Error();}catch(e){try{await readdir(out);throw Error('UNRECOGNIZED_OUTPUT_DIRECTORY_PRESERVED');}catch(inner){if(inner.code!=='ENOENT')throw inner;}}
const temp=await mkdtemp(join(root,'artifacts','.shell-build-'));
try{
 const backend=await build({absWorkingDir:root,entryPoints:['server/shell/entry.js'],outfile:join(temp,'server.cjs'),bundle:true,platform:'node',target:'node22',format:'cjs',packages:'bundle',external:['pg-native','cloudflare:sockets'],metafile:true,minify:false,legalComments:'eof',define:{'process.env.NODE_ENV':'"production"'}});
 const frontend=await build({absWorkingDir:root,entryPoints:['src/shell/app.js'],outfile:join(temp,'app.js'),bundle:true,platform:'browser',target:'es2022',format:'esm',metafile:true,minify:true,legalComments:'eof'});
 const inputs=[...new Set([...Object.keys(backend.metafile.inputs),...Object.keys(frontend.metafile.inputs)])].sort();
 for(const p of inputs)if(!p.startsWith('node_modules/')&&!p.startsWith('server/shell/')&&!p.startsWith('src/shell/')&&p!=='server/lib/listenaddress.js')throw Error('NONTRADING_DEPENDENCY_BOUNDARY_VIOLATION');
 const forbidden=/^(?:@anthropic-ai\/sdk|ws|openai|@supabase\/supabase-js)$/;
 const packages=[...new Set(inputs.filter(p=>p.startsWith('node_modules/')).map(p=>{const x=p.slice(13).split('/');return x[0].startsWith('@')?x.slice(0,2).join('/'):x[0];}))].sort();
 if(packages.some(p=>forbidden.test(p)))throw Error('NONTRADING_PACKAGE_BOUNDARY_VIOLATION');
 for(const [from,to]of [['src/shell/index.html','index.html'],['src/shell/style.css','style.css']])await writeFile(join(temp,to),await readFile(join(root,from)));
 const hashes={};for(const name of ['server.cjs','app.js','index.html','style.css'])hashes[name]=createHash('sha256').update(await readFile(join(temp,name))).digest('hex');
 const id='s'+createHash('sha256').update(JSON.stringify(hashes)).digest('hex').slice(0,16);
 await writeFile(join(temp,'release.json'),JSON.stringify({id,application:'SHELRICKTECK',scope:'GENERAL_APPLICATION_ONLY',files:hashes},null,2)+'\n');
 await writeFile(join(temp,'build-inputs.json'),JSON.stringify({kind:marker,inputs,packages,entryPoints:['server/shell/entry.js','src/shell/app.js'],scope:'GENERAL_APPLICATION_ONLY'},null,2)+'\n');
 const notices=[];for(const pkg of packages){const meta=JSON.parse(await readFile(join(root,'node_modules',pkg,'package.json'),'utf8'));let license='';for(const name of ['LICENSE','LICENSE.md','LICENSE-MIT','LICENSE.txt','LICENSE-MIT.txt','license','LICENCE','License'])try{license=await readFile(join(root,'node_modules',pkg,name),'utf8');break;}catch{}notices.push(`${pkg} ${meta.version} — ${meta.license||'See package license'}\n${license}`);}
 await writeFile(join(temp,'THIRD_PARTY_NOTICES.txt'),notices.join('\n\n----------------\n\n'));
 // Only this marked generated directory is replaceable. No MAIN/V2/public/user data touched.
 await rm(out,{recursive:true,force:true});await rename(temp,out);
 console.log(`NONTRADING_BUILD_OK ${id}; ${inputs.length} audited inputs; isolated output artifacts/nontrading; no credentials included.`);
}catch(e){await rm(temp,{recursive:true,force:true});throw e;}
