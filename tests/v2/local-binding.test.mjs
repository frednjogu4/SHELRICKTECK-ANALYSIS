import test from 'node:test';
import assert from 'node:assert/strict';
import {v2ListenOptions} from '../../server/v2/server.js';
test('V2 local startup defaults loopback; remote preview requires two explicit settings',()=>{
 assert.deepEqual(v2ListenOptions(),{host:'127.0.0.1',port:4190});
 for(const host of ['127.0.0.1','localhost','::1'])assert.equal(v2ListenOptions({SNIPER_V2_HOST:host}).host,host);
 for(const host of ['0.0.0.0','192.168.1.2','evil.invalid','::'])assert.throws(()=>v2ListenOptions({SNIPER_V2_HOST:host}));
 assert.deepEqual(v2ListenOptions({SNIPER_V2_HOST:'0.0.0.0',SNIPER_V2_PREVIEW:'1',SNIPER_V2_PORT:'4195'}),{host:'0.0.0.0',port:4195});
 assert.throws(()=>v2ListenOptions({SNIPER_V2_HOST:'192.168.1.2',SNIPER_V2_PREVIEW:'1'}));
});
test('invalid V2 port is refused before startup can open a private journal',()=>{
 for(const port of ['',0,-1,65536,'4190x','1.2','Infinity',' 4190'])assert.throws(()=>v2ListenOptions({SNIPER_V2_PORT:port}));
 for(const port of ['1','4190','65535'])assert.equal(v2ListenOptions({SNIPER_V2_PORT:port}).port,Number(port));
});
