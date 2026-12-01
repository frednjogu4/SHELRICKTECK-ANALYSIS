import {readFileSync} from 'node:fs';
import {createHmac} from 'node:crypto';
export const NEWS_POLICY=JSON.parse(readFileSync(new URL('../../bridge/news_policy.json',import.meta.url),'utf8'));
const fail=code=>{throw Object.assign(new Error(code),{code});};
export function instrumentCurrencies(symbol){
 const clean=String(symbol||'').replace('/','');
 if(NEWS_POLICY.instruments[clean])return NEWS_POLICY.instruments[clean];
 const known=new Set(Object.values(NEWS_POLICY.countries));
 if(/^[A-Z]{6}$/.test(clean)&&known.has(clean.slice(0,3))&&known.has(clean.slice(3)))return [...new Set([clean.slice(0,3),clean.slice(3)])];
 return fail('NEWS_INSTRUMENT_UNSUPPORTED');
}
const stamp=value=>{if(typeof value!=='string'||!/^\d{4}-\d\d-\d\dT/.test(value))return NaN;return Date.parse(/[zZ]|[+-]\d\d:\d\d$/.test(value)?value:value+'Z')/1000;};
export function validateNewsPacket(p,{symbol,binding,nonce,now=Date.now()/1000}){
 const policy=NEWS_POLICY,ccy=instrumentCurrencies(symbol);
 if(p?.version!==policy.version||p.origin!==policy.origin||p.symbol!==symbol||p.binding!==binding||p.nonce!==nonce)fail('NEWS_BINDING_INVALID');
 if(![p.fetchedAt,p.httpDate,p.from,p.to].every(Number.isFinite)||now<p.fetchedAt-2||now-p.fetchedAt>policy.ttlSeconds||Math.abs(p.fetchedAt-p.httpDate)>policy.httpDateMaxAgeSeconds||p.from>now-policy.afterSeconds||p.to<now+policy.beforeSeconds)fail('NEWS_STALE_OR_INCOMPLETE');
 if(!Array.isArray(p.events)||!p.events.length||p.events.length>policy.maxRows)fail('NEWS_EMPTY_OR_TRUNCATED');
 const covered=new Set(),ids=new Set();let count=0;
 for(const e of p.events){
  const currency=policy.countries[e.Country];
  if(!currency){if(ccy.includes(e.Currency))fail('NEWS_COUNTRY_UNKNOWN');continue;}
  if(!ccy.includes(currency))continue;
  const at=stamp(e.Date),updated=stamp(e.LastUpdate);
  if(!e.CalendarId||ids.has(String(e.CalendarId))||typeof e.Event!=='string'||!e.Event.trim()||![1,2,3].includes(e.Importance)||!Number.isFinite(at)||!Number.isFinite(updated)||updated>now+5||at<p.from||at>p.to||e.Currency&&e.Currency!==currency)fail('NEWS_EVENT_INVALID');
  ids.add(String(e.CalendarId));covered.add(currency);count++;
  if(e.Importance===3&&(String(e.DateSpan)!=='0'||at>=now-policy.afterSeconds&&at<=now+policy.beforeSeconds))fail('HIGH_IMPACT_NEWS');
 }
 if(ccy.some(c=>!covered.has(c)))fail('NEWS_CURRENCY_COVERAGE_MISSING');
 return {ok:true,code:'NEWS_CLEAR',currencies:ccy,eventCount:count,observedAt:p.fetchedAt,expiresAt:p.fetchedAt+policy.ttlSeconds};
}
export function createTrustedNews({env=process.env,fetchImpl=fetch,now=()=>Date.now()/1000}={}){
 return {async attest({symbol,binding,nonce}={}){
  const key=env.AURUM_NEWS_SIGNING_KEY,apiKey=env.TRADING_ECONOMICS_API_KEY;
  if(!key||key.length<32)fail('NEWS_SIGNING_KEY_REQUIRED');
  if(!apiKey)fail('NEWS_PROVIDER_KEY_REQUIRED');
  if(/guest/i.test(apiKey))fail('NEWS_PROVIDER_ENTITLED_KEY_REQUIRED');
  instrumentCurrencies(symbol);
  if(!/^[A-Za-z0-9_-]{16,128}$/.test(nonce||'')||typeof binding!=='string'||!binding||binding.length>200)fail('NEWS_REQUEST_INVALID');
  const at=now(),day=86400,from=Math.floor(at/day)*day-day,to=from+3*day-1;
  const date=t=>new Date(t*1000).toISOString().slice(0,10);
  const url=new URL(`${NEWS_POLICY.origin}/calendar/country/All/${date(from)}/${date(to)}`);
  url.searchParams.set('c',apiKey);url.searchParams.set('f','json');
  let r,events;
  try{
   r=await fetchImpl(url,{redirect:'error',signal:AbortSignal.timeout(5000),headers:{Accept:'application/json','Cache-Control':'no-cache'}});
   if(!r.ok)fail(r.status===401||r.status===403?'NEWS_PROVIDER_AUTH_REJECTED':'NEWS_PROVIDER_HTTP_ERROR');
   if(r.url&&new URL(r.url).origin!==NEWS_POLICY.origin)fail('NEWS_PROVIDER_IDENTITY_INVALID');
   if(!/application\/json/i.test(r.headers.get('content-type')||''))fail('NEWS_PROVIDER_CONTENT_INVALID');
   const age=Number(r.headers.get('age')||0);
   if(!Number.isFinite(age)||age<0||age>NEWS_POLICY.ttlSeconds||r.headers.get('link'))fail('NEWS_PROVIDER_CACHED_OR_PAGINATED');
   const reader=r.body?.getReader();let text='';
   if(reader){const decoder=new TextDecoder();while(true){const part=await reader.read();if(part.done)break;text+=decoder.decode(part.value,{stream:true});if(text.length>450000){await reader.cancel();fail('NEWS_PROVIDER_OVERSIZE');}}}else text=await r.text();
   if(text.length>450000)fail('NEWS_PROVIDER_OVERSIZE');events=JSON.parse(text);
  }catch(e){if(e.code?.startsWith('NEWS_'))throw e;fail('NEWS_PROVIDER_UNAVAILABLE');}
  const packet={version:NEWS_POLICY.version,origin:NEWS_POLICY.origin,symbol,binding,nonce,fetchedAt:now(),httpDate:Date.parse(r.headers.get('date'))/1000,from,to,events};
  const evidence=validateNewsPacket(packet,{symbol,binding,nonce,now:now()});
  const payload=JSON.stringify(packet),signature=createHmac('sha256',key).update(payload).digest('hex');
  return {ok:true,evidence,payload,signature};
 }};
}
