// Independent builds: one failure must not hide the other build's outcome.
import {spawnSync} from 'node:child_process';
const results=[];
for(const [name,script]of [['MAIN','build'],['V2','build:v2']]){
 console.log(`\n=== ${name} independent build ===`);
 const npm=process.env.npm_execpath;
 const result=spawnSync(npm?process.execPath:process.platform==='win32'?'npm.cmd':'npm',npm?[npm,'run',script]:['run',script],{stdio:'inherit',shell:!npm&&process.platform==='win32'});
 results.push({name,ok:!result.error&&result.status===0});
}
console.log('\n=== BUILD SUMMARY ===');for(const r of results)console.log(`${r.name}: ${r.ok?'PASS':'FAIL'}`);
process.exitCode=results.every(r=>r.ok)?0:1;
