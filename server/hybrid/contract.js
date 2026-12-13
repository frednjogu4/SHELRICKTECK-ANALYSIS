import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
export const SCHEMA='shelrickteck-monitor-v1';
export const AGENT_TTL_MS=45000;
export const SESSION_TTL_MS=300000;
export const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export class HybridError extends Error {constructor(code,status=400){super(code);this.status=status;}}
export const fail=(code,status)=>{throw new HybridError(code,status);};
export const digest=value=>createHash('sha256').update(value).digest('hex');
export function exact(value,keys){return !!value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(k=>keys.includes(k));}
const finite=value=>typeof value==='number'&&Number.isFinite(value)&&Math.abs(value)<1e15;
const text=(value,re,max)=>typeof value==='string'&&value.length<=max&&re.test(value);
export function validateSnapshot(body,now=Date.now()){
 if(!exact(body,['schema','observedAt','sequence','connectivity','account','quotes','error'])||body.schema!==SCHEMA
  ||!Number.isSafeInteger(body.observedAt)||body.observedAt<=0||body.observedAt>now||now-body.observedAt>30000
  ||!Number.isSafeInteger(body.sequence)||body.sequence<1||!['CONNECTED','DISCONNECTED','DEGRADED'].includes(body.connectivity)
  ||!['NONE','MT5_UNAVAILABLE','TERMINAL_DISCONNECTED','ACCOUNT_UNVERIFIED','POSITIONS_UNAVAILABLE','READ_FAILED'].includes(body.error))fail('INVALID_MONITOR_SNAPSHOT');
 const a=body.account;
 if(body.connectivity==='DISCONNECTED'&&a!==null)fail('DISCONNECTED_ACCOUNT_FORBIDDEN');
 if(body.connectivity==='CONNECTED'&&!a)fail('MONITOR_ACCOUNT_REQUIRED');
 if(a!==null){
  if(!exact(a,['broker','mode','maskedId','identityKey','server','currency','balance','equity','freeMargin','positions'])
   ||a.broker!=='EXNESS_MT5'||!['demo','real'].includes(a.mode)||!text(a.maskedId,/^\*{4}[A-Za-z0-9]{1,4}$/,8)
   ||!text(a.identityKey,/^[a-f0-9]{64}$/,64)||!text(a.server,/^[A-Za-z0-9 ._:\-]+$/,100)
   ||!text(a.currency,/^[A-Z]{3}$/,3)||![a.balance,a.equity,a.freeMargin].every(v=>v===null||finite(v)))fail('INVALID_MONITOR_ACCOUNT');
  if(a.positions!==null&&(!Array.isArray(a.positions)||a.positions.length>200))fail('INVALID_MONITOR_POSITIONS');
  for(const p of a.positions||[])if(!exact(p,['id','symbol','side','volume','profit'])||!text(p.id,/^[a-f0-9]{64}$/,64)
   ||!text(p.symbol,/^[A-Za-z0-9_.#\/ -]+$/,40)||!['BUY','SELL'].includes(p.side)||!finite(p.volume)||p.volume<=0
   ||!(p.profit===null||finite(p.profit)))fail('INVALID_MONITOR_POSITION');
  if(a.positions===null&&body.connectivity==='CONNECTED')fail('MONITOR_POSITIONS_UNVERIFIED');
 }
 if(!Array.isArray(body.quotes)||body.quotes.length>40||(!a&&body.quotes.length))fail('INVALID_MONITOR_QUOTES');
 for(const q of body.quotes)if(!exact(q,['symbol','bid','ask','observedAt','source'])||!text(q.symbol,/^[A-Za-z0-9_.#\/ -]+$/,40)
  ||q.source!=='MT5_TERMINAL_READ_ONLY'||!finite(q.bid)||!finite(q.ask)||q.bid<=0||q.ask<q.bid
  ||!Number.isSafeInteger(q.observedAt)||q.observedAt>body.observedAt||body.observedAt-q.observedAt>15000)fail('INVALID_MONITOR_QUOTE');
 return structuredClone(body);
}
export function sessionToken(claims,key){
 const data=Buffer.from(JSON.stringify(claims)).toString('base64url');return data+'.'+createHmac('sha256',key).update(data).digest('base64url');
}
export function verifySession(token,key,now=Date.now()){
 if(typeof token!=='string'||token.length>2000)fail('AGENT_SESSION_INVALID',401);
 const [data,mac,...extra]=token.split('.');if(!data||!mac||extra.length)fail('AGENT_SESSION_INVALID',401);
 const expected=createHmac('sha256',key).update(data).digest(),actual=Buffer.from(mac,'base64url');
 if(actual.length!==expected.length||!timingSafeEqual(actual,expected))fail('AGENT_SESSION_INVALID',401);
 let c;try{c=JSON.parse(Buffer.from(data,'base64url').toString());}catch{fail('AGENT_SESSION_INVALID',401);}
 if(!exact(c,['agentId','userId','sessionId','issuedAt','expiresAt','scope'])||![c.agentId,c.userId,c.sessionId].every(v=>UUID.test(v||''))
  ||c.scope!=='monitor:write'||!Number.isSafeInteger(c.issuedAt)||!Number.isSafeInteger(c.expiresAt)||c.issuedAt>now||c.expiresAt<=now
  ||c.expiresAt-c.issuedAt!==SESSION_TTL_MS)fail('AGENT_SESSION_INVALID',401);
 return c;
}
export function projectMonitor(row,now=Date.now()){
 const common={executionEnabled:false,brokerOrdersEnabled:false,reportedBy:'OWNER_LOCAL_AGENT_NOT_INDEPENDENT_BROKER_ATTESTATION'};
 if(!row)return {...common,agentOnline:false,brokerStatus:'UNKNOWN',lastSynchronization:null,account:null,quotes:[],error:'NO_AGENT_SNAPSHOT'};
 const payload=row.payload,received=Number(row.received_at),observed=Number(row.observed_at);
 const fresh=received<=now&&observed<=now&&now-received<=AGENT_TTL_MS&&now-observed<=AGENT_TTL_MS;
 return {...common,agentOnline:fresh,brokerStatus:fresh?payload.connectivity:'UNKNOWN',lastSynchronization:observed,receivedAt:received,
  account:fresh?payload.account:null,quotes:fresh?payload.quotes:[],error:fresh?payload.error:'AGENT_OFFLINE_OR_STALE'};
}
