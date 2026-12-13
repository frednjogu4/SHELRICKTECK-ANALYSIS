import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const main=readFileSync(new URL('../../src/main.js',import.meta.url),'utf8');
const escape=main.slice(main.indexOf('function escHtml('),main.indexOf('\n}',main.indexOf('function escHtml('))+2);
// Evaluate only the real error-rendering assignments. No broker command or UI
// sender is invoked, and no execution-policy override is supplied.
for(const label of ['Quote failed','Order not placed'])test('provider error '+label+' cannot create DOM markup',()=>{
 const lines=main.split('\n'),start=lines.findIndex(line=>line.includes('g.innerHTML=')&&line.includes(label));
 assert.ok(start>=0);let expression=lines[start].trim();let i=start;
 while(!expression.endsWith(';'))expression+='\n'+lines[++i];
 const dom=new JSDOM('<div id="gate"></div>'),g=dom.window.document.getElementById('gate');
 const attack='<img src=x onerror="globalThis.COMPROMISED=true"><svg onload=alert(1)>';
 const escHtml=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 try{vm.runInNewContext(expression,{g,e:{code:attack,message:attack},escHtml,isNoSessionErr:()=>false});
  assert.equal(g.querySelector('img,svg,script'),null);assert.ok(g.textContent.includes(attack));
 }finally{dom.window.close();}
});
