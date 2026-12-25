import { MODEL_ROLES, clean, direction, finite, positive } from './contract.js';

const providers={anthropic:'https://api.anthropic.com/v1',openai:'https://api.openai.com/v1','openai-compatible':null};
const safeError=e=>String(e?.message||'').match(/^(MODEL_|PROVIDER_|AI_)[A-Z_]+$/)?.[0]||'MODEL_UNAVAILABLE';
const identity=c=>c?.provider&&c?.model?`${c.provider}:${c.model}`:null;
const price=n=>n!==''&&n!=null&&finite(Number(n))&&Number(n)>=0?Number(n):null;
export function modelConfig(env={},role='A') {
  const p=`SNIPER_MODEL_${role}_`,provider=clean(env[p+'PROVIDER'],40).toLowerCase(),model=clean(env[p+'MODEL'],120),key=clean(env[p+'API_KEY'],512),base=clean(env[p+'BASE_URL'],300);
  const cfg={role,requested:MODEL_ROLES.find(x=>x.role===role)?.requested||null,provider:provider||null,model:model||null,key:key||null,baseUrl:base||providers[provider]||null,
    inputUsdPerMillion:price(env[p+'INPUT_USD_PER_M']),outputUsdPerMillion:price(env[p+'OUTPUT_USD_PER_M']),
    pricingSource:clean(env[p+'PRICING_SOURCE'],300)||null,pricingCheckedAt:clean(env[p+'PRICING_CHECKED_AT'],40)||null,pricingAttested:String(env[p+'PRICING_VERIFIED']||'false').toLowerCase()==='true',
    capabilities:clean(env[p+'CAPABILITIES'],200).split(',').map(x=>x.trim()).filter(Boolean),timeoutMs:Math.max(1000,Math.min(30000,Number(env[p+'TIMEOUT_MS'])||12000)),
    allowProbe:String(env[p+'PROBE']||'false').toLowerCase()==='true'};
  if(!Object.hasOwn(providers,provider))return {...cfg,baseUrl:null,available:false,reason:'PROVIDER_NOT_CONFIGURED',configured:false};
  if(!model||!key||!cfg.baseUrl)return {...cfg,available:false,reason:'MODEL_NOT_CONFIGURED',configured:false};
  if(provider==='openai-compatible'&&!base)return {...cfg,available:false,reason:'COMPATIBLE_BASE_URL_REQUIRED',configured:false};
  if(!/^https:\/\//i.test(cfg.baseUrl))return {...cfg,available:false,reason:'HTTPS_PROVIDER_REQUIRED',configured:false};
  return {...cfg,available:false,reason:'MODEL_NOT_VERIFIED',configured:true};
}
function publicModel(cfg,verification=null) {
  return {role:cfg.role,requested:cfg.requested,provider:cfg.provider,model:cfg.model,configured:cfg.configured,available:verification?.available===true,
    verified:verification?.available===true,reason:verification?.reason||cfg.reason,pricing:{inputUsdPerMillion:cfg.inputUsdPerMillion,outputUsdPerMillion:cfg.outputUsdPerMillion,source:cfg.pricingSource,checkedAt:cfg.pricingCheckedAt,verified:verification?.pricingVerified===true},
    capabilities:cfg.capabilities,capabilitiesVerified:verification?.capabilitiesVerified===true,apiAccessVerified:verification?.apiAccessVerified===true,verifiedAt:verification?.verifiedAt||null};
}
function headers(cfg) { return cfg.provider==='anthropic'?{'x-api-key':cfg.key,'anthropic-version':'2023-06-01','content-type':'application/json'}:{authorization:`Bearer ${cfg.key}`,'content-type':'application/json'}; }
async function request(cfg,path,options={}) {
  if(!cfg.configured)throw Error('MODEL_NOT_CONFIGURED');
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),cfg.timeoutMs);
  try{const response=await (cfg.fetch||globalThis.fetch)(cfg.baseUrl.replace(/\/$/,'')+path,{...options,headers:{...headers(cfg),...(options.headers||{})},signal:controller.signal,redirect:'error'});if(!response.ok)throw Error(response.status===401||response.status===403?'MODEL_API_ACCESS_DENIED':'MODEL_PROVIDER_UNAVAILABLE');return await response.json();}finally{clearTimeout(timer);}
}
function verifiedPricing(cfg) { return cfg.pricingAttested===true&&cfg.inputUsdPerMillion!==null&&cfg.outputUsdPerMillion!==null&&!!cfg.pricingSource&&/^https:\/\//i.test(cfg.pricingSource)&&Number.isFinite(Date.parse(cfg.pricingCheckedAt)); }
function supportsJson(cfg,model) { const caps=Array.isArray(model?.capabilities)?model.capabilities:[];return cfg.capabilities.includes('json')&&cfg.capabilities.includes('text')&&(!caps.length||caps.some(c=>String(c).toLowerCase().includes('json')||String(c).toLowerCase().includes('text'))); }

export function createModelAdapter({env={},fetchImpl=globalThis.fetch,now=Date.now,probe=false}={}) {
  const cache=new Map();
  const config=role=>({...modelConfig(env,role),fetch:fetchImpl});
  async function verify(role,{force=false,capabilityProbe=false}={}) {
    const cfg=config(role),hit=cache.get(role);if(!force&&hit&&now()-hit.checkedAt<300000)return hit;
    const base={role,available:false,reason:cfg.reason,pricingVerified:verifiedPricing(cfg),capabilitiesVerified:false,apiAccessVerified:false,checkedAt:now(),verifiedAt:null};
    if(!cfg.configured){cache.set(role,base);return base;}
    try{
      const data=await request(cfg,'/models/'+encodeURIComponent(cfg.model));
      const metadata=Array.isArray(data?.data)?data.data.find(x=>x.id===cfg.model||x.model===cfg.model):data?.data||data;
      const id=metadata?.id||metadata?.model||data?.id||data?.model;
      if(id!==cfg.model)return {...base,reason:'MODEL_IDENTIFIER_NOT_VERIFIED'};
      const caps=supportsJson(cfg,metadata);if(!caps)return {...base,reason:'MODEL_CAPABILITIES_UNVERIFIED',apiAccessVerified:true};
      if(!base.pricingVerified)return {...base,reason:'MODEL_PRICING_UNVERIFIED',apiAccessVerified:true,capabilitiesVerified:true};
      if(!Array.isArray(metadata?.capabilities)&&!capabilityProbe&&!probe)return {...base,reason:'MODEL_CAPABILITY_PROBE_REQUIRED',apiAccessVerified:true};
      if((probe||capabilityProbe)&&!cfg.allowProbe)return {...base,reason:'MODEL_PROBE_DISABLED',apiAccessVerified:true};
      if(probe||capabilityProbe){const p=await call(role,{market:{symbol:'VERIFICATION',data:[]},proposal:null,mode:'probe',_verified:true});if(p.status!=='AVAILABLE')return {...base,reason:'MODEL_CAPABILITY_PROBE_FAILED',apiAccessVerified:true};}
      const good={...base,available:true,reason:null,apiAccessVerified:true,capabilitiesVerified:true,verifiedAt:now()};cache.set(role,good);return good;
    }catch(e){const bad={...base,reason:safeError(e)};cache.set(role,bad);return bad;}
  }
  async function call(role,{market={},proposal=null,mode='analysis',_verified=false}={}) {
    const cfg=config(role),v=_verified?{available:true}:await verify(role);if(!v.available)return {role,status:'UNAVAILABLE',reason:v.reason,model:cfg.model,provider:cfg.provider,at:now(),identity:identity(cfg)};
    const prompt={role,mode,market,proposal:proposal?{id:proposal.id,symbol:proposal.symbol,direction:proposal.direction,entry:proposal.entry,stopLoss:proposal.stopLoss,takeProfit:proposal.takeProfit,entryTrigger:proposal.entryTrigger,supportingEvidence:proposal.supportingEvidence||[]}:null,
      instruction:role==='A'?'Independently analyze market evidence and the deterministic proposal. Never approve your own model output; return structured evidence and risks.':'Independently review the market and deterministic proposal without seeing Model A reasoning. Challenge assumptions and identify conflicts/alternatives.',
      schema:{vote:'APPROVE|REJECT|WAIT',direction:'BUY|SELL|WAIT',confidence:'0..1',evidence:'string[]',risks:'string[]',conflicts:'string[]',alternative:'string|null',entry:'number|null',stopLoss:'number|null',takeProfit:'number|null'}};
    try{
      const body=cfg.provider==='anthropic'?{model:cfg.model,max_tokens:800,messages:[{role:'user',content:JSON.stringify(prompt)}],system:'Return valid JSON only. Do not invent provider data or execute orders.'}:{model:cfg.model,max_tokens:800,response_format:{type:'json_object'},messages:[{role:'system',content:'Return valid JSON only. Do not invent provider data or execute orders.'},{role:'user',content:JSON.stringify(prompt)}]};
      const data=await request(cfg,cfg.provider==='anthropic'?'/messages':'/chat/completions',{method:'POST',body:JSON.stringify(body)});
      const text=cfg.provider==='anthropic'?data?.content?.filter(x=>x.type==='text').map(x=>x.text).join('\n'):data?.choices?.[0]?.message?.content;
      let raw;try{raw=JSON.parse(text||'');}catch{return {role,status:'UNAVAILABLE',reason:'MODEL_INVALID_JSON',model:cfg.model,provider:cfg.provider,at:now(),identity:identity(cfg)};}
      if(!['APPROVE','REJECT','WAIT'].includes(raw.vote)||!['BUY','SELL','WAIT'].includes(raw.direction)||!finite(raw.confidence)||raw.confidence<0||raw.confidence>1||!Array.isArray(raw.evidence)||!Array.isArray(raw.risks)||!Array.isArray(raw.conflicts))return {role,status:'UNAVAILABLE',reason:'MODEL_INVALID_OUTPUT',model:cfg.model,provider:cfg.provider,at:now(),identity:identity(cfg)};
      return {role,status:'AVAILABLE',vote:raw.vote,direction:direction(raw.direction),confidence:raw.confidence,evidence:raw.evidence.slice(0,12).map(x=>clean(x,300)),risks:raw.risks.slice(0,12).map(x=>clean(x,300)),conflicts:raw.conflicts.slice(0,12).map(x=>clean(x,160)),alternative:clean(raw.alternative,300)||null,
        entry:positive(raw.entry)?raw.entry:null,stopLoss:positive(raw.stopLoss)?raw.stopLoss:null,takeProfit:positive(raw.takeProfit)?raw.takeProfit:null,model:cfg.model,provider:cfg.provider,identity:identity(cfg),at:now(),usage:{input:data?.usage?.input_tokens??data?.usage?.prompt_tokens??null,output:data?.usage?.output_tokens??data?.usage?.completion_tokens??null}};
    }catch(e){return {role,status:'UNAVAILABLE',reason:safeError(e),model:cfg.model,provider:cfg.provider,at:now(),identity:identity(cfg)};}
  }
  function status(){return MODEL_ROLES.map(r=>publicModel(config(r.role),cache.get(r.role)));}
  return {verify,call,status,config:role=>publicModel(config(role),cache.get(role))};
}

export function compareModels(a,b,proposal,{minConfidence=0.6,entryToleranceR=0.1,stopToleranceR=0.1,targetToleranceR=0.5}={}) {
  if(!a||!b||a.status!=='AVAILABLE'||b.status!=='AVAILABLE')return {ok:false,code:'MODEL_UNAVAILABLE',conflicts:['At least one model is unavailable or unverified.']};
  if(!a.identity||!b.identity||a.identity===b.identity||a.model&&b.model&&a.model===b.model)return {ok:false,code:'MODEL_SELF_APPROVAL',conflicts:['A model cannot approve its own proposal; distinct model identifiers and identities are required.']};
  if(a.vote!=='APPROVE'||b.vote!=='APPROVE')return {ok:false,code:'MODEL_NOT_POSITIVE',conflicts:['Both independent opinions must be APPROVE.']};
  if(a.direction!==proposal.direction||b.direction!==proposal.direction||a.direction!==b.direction)return {ok:false,code:'DIRECTION_DISAGREEMENT',conflicts:['Model directions disagree with the deterministic proposal.']};
  if(a.conflicts?.length||b.conflicts?.length)return {ok:false,code:'MATERIAL_CONFLICT',conflicts:[...(a.conflicts||[]),...(b.conflicts||[])]};
  const conflicts=[];const risk=Math.abs(proposal.entry-proposal.stopLoss);
  for(const [key,tolerance] of [['entry',entryToleranceR],['stopLoss',stopToleranceR],['takeProfit',targetToleranceR]])for(const [name,m] of [['A',a],['B',b]])if(positive(m[key])&&Math.abs(m[key]-proposal[key])>risk*tolerance)conflicts.push(`${name} ${key} materially differs from proposal.`);
  if(a.confidence<minConfidence||b.confidence<minConfidence)conflicts.push('Model confidence is below the configured minimum.');
  return {ok:!conflicts.length,code:conflicts.length?'MATERIAL_DISAGREEMENT':null,conflicts};
}
