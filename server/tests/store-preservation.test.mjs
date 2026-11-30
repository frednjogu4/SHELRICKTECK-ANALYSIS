import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createStore} from '../lib/store.js';
test('corrupt or malformed store stops safely instead of overwriting user data',()=>{
 const folder=mkdtempSync(join(tmpdir(),'aurum-preserve-')),file=join(folder,'store.json');
 try{for(const raw of ['{"broken":','null','{"signals":"wrong","usage":[]}']){
   writeFileSync(file,raw);assert.throws(()=>createStore(file),/Original file was not changed/);assert.equal(readFileSync(file,'utf8'),raw);
 }}finally{rmSync(folder,{recursive:true,force:true});}
});
