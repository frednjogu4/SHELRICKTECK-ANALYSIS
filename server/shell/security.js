import {randomBytes,createHash,createHmac,createCipheriv,createDecipheriv,timingSafeEqual} from 'node:crypto';
export class AppError extends Error{constructor(code,status=400){super(code);this.status=status;}}
export const reject=(code,status)=>{throw new AppError(code,status);};
export const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
export const opaque=()=>randomBytes(32).toString('hex');
export const hash=s=>createHash('sha256').update(s).digest('hex');
export const hmac=(key,s)=>createHmac('sha256',key).update(s).digest('hex');
export const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(k=>keys.includes(k));
export function same(a,b){if(typeof a!=='string'||typeof b!=='string')return false;const aa=Buffer.from(a),bb=Buffer.from(b);return aa.length===bb.length&&timingSafeEqual(aa,bb);}
export function seal(value,key,context){const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',Buffer.from(key,'hex'),iv);cipher.setAAD(Buffer.from(context));const body=Buffer.concat([cipher.update(JSON.stringify(value),'utf8'),cipher.final()]);return Buffer.concat([iv,cipher.getAuthTag(),body]).toString('base64url');}
export function unseal(value,key,context){try{const b=Buffer.from(value,'base64url');if(b.length<29||b.length>20000)throw Error();const decipher=createDecipheriv('aes-256-gcm',Buffer.from(key,'hex'),b.subarray(0,12));decipher.setAuthTag(b.subarray(12,28));decipher.setAAD(Buffer.from(context));return JSON.parse(Buffer.concat([decipher.update(b.subarray(28)),decipher.final()]).toString('utf8'));}catch{reject('SESSION_UNAVAILABLE',401);}}
export const COOKIE='__Host-shelrickteck_app';
export function readCookie(req){const parts=String(req.headers.cookie||'').split(';').map(s=>s.trim()).filter(s=>s.startsWith(COOKIE+'='));if(parts.length!==1)return null;const v=parts[0].slice(COOKIE.length+1);return /^[a-f0-9]{64}$/.test(v)?v:null;}
export function sessionCookie(res,value,maxAge){res.append('Set-Cookie',`${COOKIE}=${value}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${Math.max(0,Math.floor(maxAge/1000))}`);}
