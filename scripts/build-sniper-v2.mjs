// Deterministic v2 release identity; distinct from the archived single-file UI ID.
import {readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {resolve,dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {config} from '../server/v2/config.js';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const write=(path,content)=>{try{if(readFileSync(path,'utf8')===content)return;}catch{}writeFileSync(path,content);};
write(join(root,'public/v2/config.json'),JSON.stringify(config,null,2)+'\n');
const files={};
for(const folder of ['server/v2','public/v2'])for(const name of readdirSync(join(root,folder)).sort()){
 if(name==='build.json'||!(/\.(?:js|json|html|css)$/.test(name)))continue;
 const path=folder+'/'+name;files[path]=createHash('sha256').update(readFileSync(join(root,path))).digest('hex');
}
const id='v2-'+createHash('sha256').update(JSON.stringify(files)).digest('hex').slice(0,16);
write(join(root,'public/v2/build.json'),JSON.stringify({version:'2.0.0',id,files},null,2)+'\n');
console.log('Sniper v2 release identity: '+id);
