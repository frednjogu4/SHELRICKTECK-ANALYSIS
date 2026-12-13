import {RELEASE_POLICY} from './releasepolicy.js';
import {projectBuildIdentity} from './buildidentitymodel.js';
export const PLATFORM_SCHEMA='shelricktech-platform-v1';
export const PLATFORM_TTL_MS=15000;
const runtimes=new Set(['local','cloudflare-readonly','v2-research','render-readonly']);
/** Public-safe read model, NOT broker state, authentication, risk approval or an
 * execution API. Only trusted factories choose runtime/identity. No arbitrary
 * object, credential, account balance, settings or error is projected. */
export function platformStatus({runtime,release=null,deploymentSha=null,entryPolicy=null,now=Date.now()}={}){
 if(!runtimes.has(runtime)||!Number.isSafeInteger(now)||now<=0)throw Error('PLATFORM_CONTEXT_INVALID');
 const p=entryPolicy;
 const verified=p&&p.version==='protected-entry-v1'&&[p.maxRiskPct,p.maxDailyLossPct,p.minNetRR,p.maxAccountExposure].every(v=>typeof v==='number'&&Number.isFinite(v)&&v>0)&&p.maxRiskPct<=.25&&p.maxDailyLossPct<=1&&p.minNetRR>=2&&p.maxAccountExposure<=1;
 const risk=verified?{policyVersion:p.version,maxRiskPercent:p.maxRiskPct,maxDailyLossPercent:p.maxDailyLossPct,minNetRR:p.minNetRR,maxAccountExposure:p.maxAccountExposure,limitsAreRequirementsNotMeasuredAccountState:true}:null;
 return {schema:PLATFORM_SCHEMA,authority:'READ_ONLY_DIAGNOSTICS',observedAt:now,ttlMs:PLATFORM_TTL_MS,runtime,
  release:projectBuildIdentity(release),deploymentSha:typeof deploymentSha==='string'&&/^[a-f0-9]{40}$/.test(deploymentSha)?deploymentSha:null,
  execution:{available:false,realReadOnly:true,demoBrokerEnabled:false,releaseCode:RELEASE_POLICY.code},risk,
  supervisor:{role:'ADVISORY_ONLY',canAuthorizeOrders:false,canOverrideRisk:false,canClearStop:false},
  identity:{accountMode:'UNVERIFIED',accountIdentity:'UNVERIFIED',operatorRole:'NOT_VERIFIED_BY_DIAGNOSTICS'},
  components:[
   {id:'architecture',label:'Shared runtime contract',status:'AVAILABLE',reason:'This response uses the versioned public-safe contract; not end-to-end acceptance.'},
   {id:'market',label:'Market intelligence',status:'UNVERIFIED',reason:'Provider freshness, candles and news must be checked independently. No prices inferred.'},
   {id:'signals',label:'Signals and DEMO',status:'RESEARCH_ONLY',reason:'Analytical reference signals and synthetic models are not broker-confirmed DEMO orders.'},
   {id:'risk',label:'Central risk requirements',status:'BLOCKED',reason:'Only trusted factory policy can supply requirements; account exposure, margin, costs and STOP remain unverified.'},
   {id:'supervisor',label:'Supervisor',status:'ADVISORY_ONLY',reason:'Deterministic advisory analysis cannot authorize orders, clear STOP or bypass risk.'},
   {id:'analytics',label:'Journal and analytics',status:'EVIDENCE_REQUIRED',reason:'Only complete matched broker history can support realized trade metrics. No performance inferred.'},
   {id:'broker',label:'Exness MT5 / Deriv',status:'UNVERIFIED',reason:runtime==='cloudflare-readonly'?'Public cloud runtime has no local terminal or private broker session.':'A reachable API is not a verified broker account or execution permission.'},
   {id:'security',label:'Identity and permissions',status:'UNVERIFIED',reason:'Existing local/preview capability or public-cloud access is not verified-human RBAC.'},
   {id:'persistence',label:'Persistence and backup',status:'UNVERIFIED',reason:'No owner database, backup restoration or private journal is inspected by diagnostics.'},
   {id:'infrastructure',label:'Release and deployment',status:'RELEASE_GATED',reason:'Build identity is separate from deployment SHA. Failed gates prohibit publication.'}
  ]};
}
export function validPlatformStatus(value,now=Date.now()){
 return value?.schema===PLATFORM_SCHEMA&&value.authority==='READ_ONLY_DIAGNOSTICS'&&runtimes.has(value.runtime)
  &&Number.isSafeInteger(value.observedAt)&&value.observedAt<=now&&now-value.observedAt<=PLATFORM_TTL_MS
  &&value.ttlMs===PLATFORM_TTL_MS&&value.execution?.available===false&&value.execution.realReadOnly===true
  &&value.execution.demoBrokerEnabled===false&&value.supervisor?.canAuthorizeOrders===false
  &&value.supervisor.canOverrideRisk===false&&value.supervisor.canClearStop===false;
}
