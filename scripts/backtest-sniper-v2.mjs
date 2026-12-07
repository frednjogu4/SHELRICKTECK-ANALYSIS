// Read-only offline research. No feed, terminal or broker transport is imported.
import {readFileSync,mkdirSync,openSync,fsyncSync,closeSync,statSync,writeSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {runBacktest} from '../server/v2/backtest.js';
import {EventJournal} from '../server/v2/journal.js';
const args = process.argv.slice(2);
if (args.length < 1 || args.length > 2 || (args[1] && !['M1','M5','M15','H1','H4','D1'].includes(args[1]))) {console.error('Usage: npm run backtest:v2 -- <history.json> [M1|M5|M15|H1|H4|D1]'); process.exit(2);}
const output = resolve('server/data/sniper-v2/research');
mkdirSync(output, {recursive:true, mode:0o700});
let journal;
try {
  journal = new EventJournal(join(output,'backtests.sqlite'));
  if(statSync(resolve(args[0])).size>128*1024*1024)throw Error('INPUT_TOO_LARGE');
  const raw = readFileSync(resolve(args[0]));
  const inputSha256 = createHash('sha256').update(raw).digest('hex');
  const runId = randomUUID();
  journal.append('BACKTEST_REQUESTED',{runId,inputSha256,timeframe:args[1]||'M1'});
  const report = runBacktest(JSON.parse(raw),{timeframe:args[1]||'M1'});
  report.inputFileSha256=inputSha256;
  report.sourceSha256=Object.fromEntries(['backtest.js','history.js','signals.js','config.js','config.json'].map(name=>[name,createHash('sha256').update(readFileSync(new URL('../server/v2/'+name,import.meta.url))).digest('hex')]));
  const file = join(output,runId+'.json');
  const fd = openSync(file,'wx',0o600);
  try {const data=Buffer.from(JSON.stringify(report,null,2)+'\n');let offset=0;while(offset<data.length)offset+= writeSync(fd,data,offset,data.length-offset);fsyncSync(fd);} finally {closeSync(fd);}
  if(process.platform!=='win32'){const directory=openSync(output,'r');try{fsyncSync(directory);}finally{closeSync(directory);}}
  journal.append('BACKTEST_COMPLETED',{runId,inputSha256,reportSha256:createHash('sha256').update(readFileSync(file)).digest('hex'),realEligible:false,syntheticInput:report.syntheticInput});
  console.log(JSON.stringify({report:'server/data/sniper-v2/research/'+runId+'.json',source:report.source,syntheticInput:report.syntheticInput,outOfSample:report.outOfSample.metrics,realEligible:false},null,2));
} catch {
  try {journal?.append('BACKTEST_FAILED',{reason:'INVALID_INPUT_OR_RESEARCH_FAILURE',realEligible:false});}catch{}
  console.error('Backtest failed. No broker was contacted. Check the private input/schema and writable research storage.');process.exitCode=1;
} finally {journal?.close();}
