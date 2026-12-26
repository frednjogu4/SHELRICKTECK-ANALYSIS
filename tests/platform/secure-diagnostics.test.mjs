import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canonicalCode, diagnostic, environmentSecrets, providerMessage, redact, registerSecrets, safeServer, safeText, sanitizeDiagnostic } from '../../server/lib/bridgediagnostics.js';
import { createDiagnosticStore } from '../../server/lib/diagnosticstore.js';
import { createStartupLog } from '../../scripts/secure-api-log.mjs';
import { formatMt5ConnectionError } from '../../src/mt5connectionerror.js';

const temp = t => { const dir=mkdtempSync(join(tmpdir(),'aurum-secure-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));return dir; };

test('shared JS boundary masks known secrets, account IDs, paths and provider bodies',()=>{
  registerSecrets('SYNTHETIC_RUNTIME_SECRET_4838');
  const text='SYNTHETIC_RUNTIME_SECRET_4838 password=hidden-value account 1234567890 PID 123456 C:\\Users\\PrivateOwner\\Exness MT5\\terminal64.exe \\\\private-host\\share\\terminal64.exe /home/private-owner/install https://user:pass@example.invalid/path?token=abc123';
  const clean=safeText(text,['SYNTHETIC_EXPLICIT_SECRET']);
  for(const value of ['SYNTHETIC_RUNTIME_SECRET_4838','hidden-value','1234567890','PrivateOwner','private-host','private-owner','abc123'])assert.ok(!clean.includes(value),value);
  assert.match(clean,/••••7890/);assert.match(clean,/PID 123456/);assert.match(clean,/\[PATH\]/);assert.match(clean,/\[REDACTED\]/);
  for(const token of ['pat_SYNTHETIC_123','sk-SYNTHETIC123','sk_live_SYNTHETIC123','pplx-SYNTHETIC123','xoxb-SYNTHETIC123','AIza'+'A'.repeat(25),'AC'+'a'.repeat(32),'Bearer synthetic-token','Basic c3ludGhldGlj'])assert.ok(!safeText('provider: '+token).includes(token),token);
  for(const trace of ['Traceback (most recent call last):\n  File "C:\\Users\\PrivateOwner\\x.py", line 9','Error: failure\n    at Object.run (/home/private-owner/app.js:9:3)','At C:\\Users\\PrivateOwner\\x.ps1:9 char:4'])assert.equal(safeText(trace),'[EXCEPTION_SUPPRESSED]');
  assert.equal(providerMessage('Authorization failed: synthetic-body'), 'Authorization failed');
  assert.equal(providerMessage('synthetic provider body'), 'Provider details suppressed.');
  const known='SYNTHETIC_KNOWN_VALUE_4837', detail=sanitizeDiagnostic({code:'AUTHORIZATION_FAILED',description:known,recovery:known,evidence:{detail:known}},'UNKNOWN_BRIDGE_ERROR','mt5-bridge',[known]);
  assert.doesNotMatch(JSON.stringify(detail),/SYNTHETIC_KNOWN_VALUE_4837/);assert.equal(detail.evidence.detail,'[REDACTED]');
});

test('recursive diagnostics omit credentials and preserve masked account and safe server',()=>{
  const value={account:1234567890,login:'1234567890',accountMasked:'1234567890',server:'Exness-Exact',password:'synthetic-password',token:'synthetic-token',nested:[{authorization:'Bearer synthetic'},{account_id:'1234567890'}],stack:'private stack',accountKey:'a'.repeat(32),journal_account_key:'mock-journal-binding'};
  const clean=redact(value);
  assert.equal(clean.account,'••••7890');assert.equal(clean.login,'••••7890');assert.equal(clean.accountMasked,'••••7890');assert.equal(clean.server,'Exness-Exact');assert.equal(clean.password,'[REDACTED]');assert.equal(clean.nested[0].authorization,'[REDACTED]');assert.equal(clean.nested[1].account_id,'••••7890');assert.equal(clean.accountKey,'a'.repeat(32));assert.equal(clean.journal_account_key,'mock-journal-binding');assert.doesNotMatch(JSON.stringify(clean),/private stack|synthetic-password|synthetic-token/);
  const omit=redact(value,[],{omitSecrets:true});assert.equal(omit.password,undefined);assert.equal(omit.token,undefined);assert.equal(omit.stack,undefined);
  assert.equal(safeServer('Exness\u200b-Exact',true),'Exness\\u200b-Exact');assert.equal(safeServer('Exness\\u200b-Exact',true),'Exness\\u200b-Exact');assert.equal(safeServer('Exness\\u002f-Exact',true),'[REDACTED]');assert.equal(safeServer('Exness%2fExact',true),'[REDACTED]');assert.equal(safeServer('pass%77ord=synthetic',true),'[REDACTED]');assert.equal(safeServer('password=synthetic'),'[REDACTED]');
  assert.equal(safeText('account CR12345678 VRTC87654321 PID=123456'),'account ••••5678 ••••4321 PID=123456');
  const cycle={};cycle.self=cycle;assert.deepEqual(redact(cycle),{self:'[CIRCULAR]'});
  let getter=0;const hostile={get password(){getter++;throw new Error('private');}};assert.equal(redact(hostile).password,'[REDACTED]');assert.equal(getter,0);
});

test('canonical diagnostics and browser error formatting preserve reference without raw data',()=>{
  const reference='diag-'+'a'.repeat(24),detail=diagnostic('AUTHORIZATION_FAILED','mt5-bridge',reference,{evidence:{account:1234567890,token:'synthetic'}});
  assert.equal(canonicalCode('AUTHORIZATION_FAILED'),'AUTHENTICATION_FAILED');assert.equal(canonicalCode('not-a-code'),'UNKNOWN_BRIDGE_ERROR');assert.equal(detail.diagnostic_id,reference);assert.equal(detail.evidence.account,'••••7890');assert.equal(detail.evidence.token,'[REDACTED]');
  const display=formatMt5ConnectionError({code:'AUTHENTICATION_FAILED',legacy_code:'AUTHORIZATION_FAILED',message:'Authorization failed account 1234567890 password=synthetic',diagnostic:detail,diagnostics:{password:'synthetic',account:1234567890}},{hostname:'127.0.0.1',protocol:'http:'});
  assert.equal(display.code,'AUTHORIZATION_FAILED');assert.equal(display.diagnostic_code,'AUTHENTICATION_FAILED');assert.equal(display.diagnostic_id,reference);assert.match(display.text,/••••7890/);assert.doesNotMatch(display.text,/1234567890|synthetic/);assert.match(display.text,/Diagnostic reference/);
});

test('owner-private diagnostic store redacts, bounds and rotates without raw data',t=>{
  const directory=temp(t),store=createDiagnosticStore({directory,maxBytes:180,backups:2,now:()=>Date.now(),secrets:['SYNTHETIC_STORE_SECRET']});
  assert.equal(store.write({event:'fixture',password:'SYNTHETIC_STORE_SECRET',account:1234567890,detail:'SYNTHETIC_STORE_SECRET'}),true);
  assert.equal(store.write({event:'second',detail:'SYNTHETIC_STORE_SECRET'}),true);
  const file=join(directory,'backend.jsonl'),raw=readFileSync(file,'utf8');assert.doesNotMatch(raw,/SYNTHETIC_STORE_SECRET|1234567890/);assert.match(raw,/\[REDACTED\]/);
  if(process.platform!=='win32'){assert.equal(statSync(directory).mode&0o777,0o700);assert.equal(statSync(file).mode&0o777,0o600);}
  assert.ok(statSync(file).size<=180 || statSync(join(directory,'backend.jsonl.1')).size<=180);
});

test('local API startup log filters environment and installation token before writing',t=>{
  const directory=temp(t),tokenFile=join(directory,'bridge_token.txt'),file=join(directory,'local-api.log');
  writeFileSync(tokenFile,'SYNTHETIC_FILE_SECRET_4839\n');
  const oldToken=process.env.AURUM_BRIDGE_TOKEN_FILE,oldEnv=process.env.AURUM_TEST_DIAGNOSTIC_TOKEN;
  process.env.AURUM_BRIDGE_TOKEN_FILE=tokenFile;process.env.AURUM_TEST_DIAGNOSTIC_TOKEN='SYNTHETIC_ENV_SECRET_4840';
  try{
    const log=createStartupLog({file,maxBytes:1000});
    const clean=log('SYNTHETIC_FILE_SECRET_4839 SYNTHETIC_ENV_SECRET_4840 account 1234567890');
    assert.doesNotMatch(clean,/SYNTHETIC|1234567890/);assert.match(clean,/••••7890/);
    assert.doesNotMatch(readFileSync(file,'utf8'),/SYNTHETIC|1234567890/);
    assert.ok(environmentSecrets(process.env).includes('SYNTHETIC_ENV_SECRET_4840'));
  }finally{if(oldToken===undefined)delete process.env.AURUM_BRIDGE_TOKEN_FILE;else process.env.AURUM_BRIDGE_TOKEN_FILE=oldToken;if(oldEnv===undefined)delete process.env.AURUM_TEST_DIAGNOSTIC_TOKEN;else process.env.AURUM_TEST_DIAGNOSTIC_TOKEN=oldEnv;}
});

test('launchers filter child output and never stop an existing bridge or terminal',()=>{
  const launch=readFileSync('START_ALL_LOCAL.bat','utf8'),helper=readFileSync('bridge/secure_startup.ps1','utf8'),auto=readFileSync('bridge/AUTO_START.bat','utf8'),api=readFileSync('RUN_LOCAL_API.bat','utf8'),store=readFileSync('server/lib/diagnosticstore.js','utf8');
  assert.match(launch,/Get-SafeStartupLine/);assert.match(launch,/Start-Transcript/);assert.match(launch,/Clear-StartupTranscriptHeaders/);assert.match(launch,/setup was not started/);assert.doesNotMatch(launch,/2>&1[^\r\n]*>>/);
  assert.match(helper,/icacls\.exe/);assert.match(helper,/inheritance:r/);assert.match(helper,/\[EXCEPTION_SUPPRESSED\]/);assert.match(helper,/Username\|RunAs User\|Machine/);
  assert.match(store,/whoami\.exe/);assert.match(store,/icacls\.exe/);assert.match(store,/inheritance:r/);
  assert.match(api,/secure-api-log\.mjs/);assert.doesNotMatch(api,/node server\\server\.js\s*>>/);assert.doesNotMatch(auto,/taskkill|Stop-Process/i);
});
