// Actual extracted ZIP and offline CLI. All input is explicitly synthetic TEST_FIXTURE.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readdirSync,symlinkSync,readFileSync,writeFileSync,rmSync,statSync,mkdirSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
mkdirSync('.arena',{recursive:true});const dir=mkdtempSync(resolve('.arena/backtest-package-'));
const evidence={scope:'Actual LOCAL ZIP offline research CLI; synthetic flat fixture only, NOT empirical market results.',checks:[]};
try{
 const extracted=spawnSync('python3',['-c','import sys,zipfile;zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])',resolve('FREDRICK_AURUM_LOCAL_UPDATE.zip'),dir],{encoding:'utf8'});assert.equal(extracted.status,0);
 const root=join(dir,readdirSync(dir)[0]);symlinkSync(resolve('node_modules'),join(root,'node_modules'),'dir');
 const anchor=1704067200,frames={};
 for(const [tf,seconds]of Object.entries({M1:60,H1:3600,H4:14400})){const start=tf==='M1'?anchor:anchor-240*seconds;frames[tf]=Array.from({length:tf==='M1'?240:250},(_,i)=>({time:start+i*seconds,open:100,high:100.01,low:99.99,close:100,spread:0.001,volume:null}));}
 const input={schema:'sniper-history-v1',source:'TEST_FIXTURE',synthetic:true,pair:'XAUUSD',frames,costs:{unitValueUsd:1,unitStep:0.001,minimumUnits:0.001,maximumUnits:1000,commissionPerUnitUsd:0.001,slippagePrice:0.0001}};
 const raw=JSON.stringify(input),file=join(root,'private-test-input.json');writeFileSync(file,raw,{mode:0o600});
 const run=spawnSync(process.execPath,['--import',resolve('scripts/test-network-guard.mjs'),'scripts/backtest-sniper-v2.mjs',file,'M1'],{cwd:root,encoding:'utf8',timeout:15000});assert.equal(run.status,0,run.stderr);
 const summary=JSON.parse(run.stdout),reportFile=join(root,summary.report),report=JSON.parse(readFileSync(reportFile));
 assert.equal(report.source,'TEST_FIXTURE');assert.equal(report.syntheticInput,true);assert.equal(report.realEligible,false);assert.equal(report.outOfSample.metrics.trades,0);assert.equal(report.outOfSample.metrics.winRate,null);
 evidence.checks.push('Packaged CLI computes honest no-trade/null metrics without scripted outcomes or a synthetic fallback');
 assert.equal(report.inputFileSha256,createHash('sha256').update(raw).digest('hex'));
 for(const [name,digest]of Object.entries(report.sourceSha256))assert.equal(digest,createHash('sha256').update(readFileSync(join(root,'server/v2',name))).digest('hex'));
 if(process.platform!=='win32')assert.equal(statSync(reportFile).mode&0o077,0);
 const {EventJournal}=await import(pathToFileURL(join(root,'server/v2/journal.js')).href);const journal=new EventJournal(join(root,'server/data/sniper-v2/research/backtests.sqlite'));
 try{assert.equal(journal.all('BACKTEST_REQUESTED').length,1);assert.equal(journal.all('BACKTEST_COMPLETED').length,1);assert.equal(journal.all('BACKTEST_COMPLETED')[0].body.reportSha256,createHash('sha256').update(readFileSync(reportFile)).digest('hex'));}finally{journal.close();}
 evidence.checks.push('Private report/input/source digests and durable completion receipt match actual packaged bytes');
 evidence.build=JSON.parse(readFileSync(join(root,'public/v2/build.json'))).id;
}finally{rmSync(dir,{recursive:true,force:true});mkdirSync('docs/verification',{recursive:true});writeFileSync('docs/verification/checklist-backtest-package.json',JSON.stringify(evidence,null,2)+'\n');}
console.log(JSON.stringify(evidence,null,2));
