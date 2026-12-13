import {reject,UUID} from './security.js';
/** Existing provider's Auth REST protocol, isolated from portfolio/history synchronization.
 * Server-side only: provider access/refresh tokens never reach the browser or logs. */
export function shellIdentity(config,{fetchImpl=fetch,now=Date.now}={}){
 async function call(path,body,access){let r,data;try{r=await fetchImpl(config.issuer+'/auth/v1/'+path,{method:body?'POST':'GET',headers:{apikey:config.publicKey,'content-type':'application/json',...(access?{authorization:'Bearer '+access}:{})},...(body?{body:JSON.stringify(body)}:{}),redirect:'error',signal:AbortSignal.timeout(5000)});const raw=await r.text();if(raw.length>65536)throw Error();data=JSON.parse(raw||'{}');}catch{reject('IDENTITY_SERVICE_UNAVAILABLE',503);}
  if(!r.ok)reject(r.status===400||r.status===401||r.status===403?'AUTHENTICATION_REQUIRED':'IDENTITY_SERVICE_UNAVAILABLE',r.status===400||r.status===401||r.status===403?401:503);return data;
 }
 function tokens(data,previous){const ttl=Number(data.expires_in);if(typeof data.access_token!=='string'||data.access_token.length>8192||!Number.isFinite(ttl)||ttl<=0||ttl>86400)reject('IDENTITY_RESPONSE_INVALID',503);const refresh=data.refresh_token||previous?.refresh;if(typeof refresh!=='string'||refresh.length>8192)reject('IDENTITY_RESPONSE_INVALID',503);return {access:data.access_token,refresh,expiresAt:now()+ttl*1000,verifiedAt:0};}
 async function verify(token){const user=await call('user',null,token);if(!UUID.test(user.id||''))reject('AUTHENTICATION_REQUIRED',401);return user.id;}
 return {
  async login(email,password){const t=tokens(await call('token?grant_type=password',{email,password}));const userId=await verify(t.access);return {userId,tokens:{...t,verifiedAt:now()}};},
  async refresh(previous,expectedUser){const t=tokens(await call('token?grant_type=refresh_token',{refresh_token:previous.refresh}),previous);if(await verify(t.access)!==expectedUser)reject('AUTHENTICATION_REQUIRED',401);return {...t,verifiedAt:now()};},
  async verify(previous,expectedUser){if(await verify(previous.access)!==expectedUser)reject('AUTHENTICATION_REQUIRED',401);return {...previous,verifiedAt:now()};},
  async logout(token){await call('logout?scope=local',{},token);},
 };
}
