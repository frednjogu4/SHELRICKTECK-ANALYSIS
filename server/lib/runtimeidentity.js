import {readFileSync} from 'node:fs';
import {readBuildIdentity} from './buildidentity.js';
/** What this process was started from. dist/build.json can be replaced while it runs; these values cannot change. */
export function captureRuntimeIdentity({build=readBuildIdentity(),marker=new URL('../../updates/restart-check.json',import.meta.url)}={}){
 let nonce=null;
 try{const n=JSON.parse(readFileSync(marker,'utf8').replace(/^\uFEFF/,'')).nonce;if(typeof n==='string'&&/^[a-z0-9]{1,64}$/i.test(n))nonce=n;}catch{/* not started by the updater */}
 return Object.freeze({buildId:build.id,restartNonce:nonce,pid:process.pid,startedAt:new Date().toISOString()});
}
export const RUNNING=captureRuntimeIdentity();
