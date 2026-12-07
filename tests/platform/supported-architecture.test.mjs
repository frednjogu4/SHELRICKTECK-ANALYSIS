import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../../'+p,import.meta.url),'utf8');
test('README begins with the exact canonical architecture contract',()=>{
 const architecture=read('SUPPORTED_ARCHITECTURE.md'),readme=read('README.md');
 assert.ok(readme.startsWith(architecture),'README operational instructions must be byte-identical to the supported architecture');
 for(const text of ['server/server.js','index.html','Cloudflare','under-evaluation','deprecated','UNAVAILABLE','npm ci','npm run api','npm run verify','main','arena/a3c9e72d-shelrickteck-analysis'])assert.ok(architecture.includes(text),text);
});
test('current quick start does not recommend broker execution or credential setup',()=>{
 const readme=read('README.md'),current=readme.split('## Historical analysis reference')[0];
 assert.doesNotMatch(current,/trading relay|manual REAL\/DEMO orders|execution all work end-to-end|Full workspace/);
 assert.match(current,/READ-ONLY/);assert.match(current,/not production-verified/);
 assert.match(current,/not start.*bridge/i);
});
test('legacy architecture claims remain archived, not current instructions',()=>{
 const archive=read('docs/archive/README.before-remediation.md');assert.match(archive,/HISTORICAL.*NOT CURRENT/s);
 assert.match(archive,/Deriv execution all work end-to-end/);
 const migration=read('CLOUDFLARE_WORKER_MIGRATION.md');assert.match(migration,/SUPPORTED_ARCHITECTURE\.md/);assert.match(migration,/historical/i);
});
