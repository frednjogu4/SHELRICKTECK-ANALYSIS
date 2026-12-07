import test from 'node:test';
import assert from 'node:assert/strict';
import {cpSync,existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
const root=resolve('.');
function fixture(t){
 const dir=mkdtempSync(join(tmpdir(),'aurum-build-isolation-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 mkdirSync(join(dir,'bridge'),{recursive:true});
 for(const path of ['bridge/entry_policy.json','src','server/lib','server/v2','public','scripts','index.html','package.json','package-lock.json','vite.config.js'])cpSync(join(root,path),join(dir,path),{recursive:true});
 mkdirSync(join(dir,'bridge'),{recursive:true});symlinkSync(join(root,'node_modules'),join(dir,'node_modules'),'dir');
 return dir;
}
function run(dir,script){const npm=process.env.npm_execpath;return spawnSync(npm?process.execPath:process.platform==='win32'?'npm.cmd':'npm',npm?[npm,'run',script]:['run',script],{cwd:dir,encoding:'utf8',timeout:120000,shell:!npm&&process.platform==='win32',env:{...process.env,GITHUB_SHA:'1'.repeat(40),SOURCE_DATE_EPOCH:'1700000000'}});}
test('main build succeeds with intentionally broken V2 configuration in an isolated source copy; build:all identifies V2 failure',t=>{
 const dir=fixture(t);writeFileSync(join(dir,'server/v2/config.js'),'export const config = ; // INTENTIONAL SYNTHETIC BUILD FAILURE\n');
 const main=run(dir,'build');assert.equal(main.status,0,main.stdout+main.stderr);assert.match(readFileSync(join(dir,'dist/index.html'),'utf8'),/aurum-build/);assert.equal(existsSync(join(dir,'dist/v2')),false,'main publication must not contain V2 assets');
 const all=run(dir,'build:all');assert.notEqual(all.status,0);assert.match(all.stdout+all.stderr,/MAIN: PASS/);assert.match(all.stdout+all.stderr,/V2: FAIL/);console.log('Intentionally broken V2: npm run build exit='+main.status+'; npm run build:all exit='+all.status+'\n'+all.stdout.slice(all.stdout.indexOf('=== BUILD SUMMARY ===')));
});
test('build:all reports main failure but still attempts independent V2 build',t=>{
 const dir=fixture(t);writeFileSync(join(dir,'index.html'),'<script type="module" src="/intentionally-missing-main-entry.js"></script>');
 const all=run(dir,'build:all');assert.notEqual(all.status,0);assert.match(all.stdout+all.stderr,/MAIN: FAIL/);assert.match(all.stdout+all.stderr,/V2: PASS/);console.log('Intentionally broken MAIN: npm run build:all exit='+all.status+'\n'+all.stdout.slice(all.stdout.indexOf('=== BUILD SUMMARY ===')));
});
test('V2 build validates arbitrary source syntax, not just config or content hashes',t=>{
 const dir=fixture(t);const path=join(dir,'server/v2/data.js');writeFileSync(path,'export const broken = ; // INTENTIONAL SYNTHETIC BUILD FAILURE\n');
 const before=readFileSync(join(dir,'public/v2/build.json'),'utf8');const v2=run(dir,'build:v2');assert.notEqual(v2.status,0);assert.equal(readFileSync(join(dir,'public/v2/build.json'),'utf8'),before,'failed V2 validation cannot stamp a successful release');
});
