import {validPlatformStatus,PLATFORM_TTL_MS} from '../server/lib/platformcontract.js';
import {localFetch} from './localfetch.js';
const ROOT='platform-operations';
const COMPONENTS=[['architecture','Shared architecture'],['market','Market intelligence'],['signals','Signals / DEMO'],['risk','Risk controls'],['supervisor','Advisory supervisor'],['analytics','Journal / analytics'],['broker','Broker connectivity'],['security','Identity / permissions'],['persistence','Persistence / backup'],['infrastructure','Release / deployment']];
const STATUSES=new Set(['AVAILABLE','UNVERIFIED','RESEARCH_ONLY','BLOCKED','ADVISORY_ONLY','EVIDENCE_REQUIRED','RELEASE_GATED']);
export function initPlatformWorkspace({doc=document,request=localFetch,clock=Date.now,setIntervalImpl=setInterval,clearIntervalImpl=clearInterval}={}){
 /* System Health holds this panel; the Command Centre keeps the market facts (directive of 24 Dec 2026: no repeated status cards). */
 const page=doc.getElementById('view-health'),host=page||doc.getElementById('view-overview');if(!host||doc.getElementById(ROOT))return null;
 const root=doc.createElement('section');root.id=ROOT;root.className='platform-ops';root.setAttribute('aria-labelledby','platform-operations-title');
 const style=doc.createElement('style');style.textContent=`
 .platform-ops{border:1px solid var(--border,#344158);border-radius:12px;background:var(--surface,#111b2c);margin:0 0 20px;padding:20px;color:var(--text,#e4eaf1)}.platform-ops header{display:flex;justify-content:space-between;gap:16px;align-items:start}.platform-ops h2{font-size:20px;margin:4px 0}.platform-ops p{font-size:12px;line-height:1.6;margin:6px 0;color:var(--text-2,#b9c5d5)}.platform-ops .po-label{font-size:10px;letter-spacing:.13em;color:var(--brand,#d8b773);font-weight:750}.platform-ops .po-grid{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px;margin:16px 0}.platform-ops article{border:1px solid var(--border,#344158);border-radius:8px;padding:12px;min-width:0}.platform-ops article h3{font-size:12px;margin:0 0 10px}.platform-ops article strong{display:block;font-size:10px;letter-spacing:.04em;color:var(--brand,#d8b773);overflow-wrap:anywhere}.platform-ops article p{font-size:10px}.platform-ops footer{display:flex;flex-wrap:wrap;gap:8px 20px;border-top:1px solid var(--border,#344158);padding-top:12px;font-size:11px}.platform-ops button{min-height:40px;padding:8px 12px}.platform-ops button:focus-visible{outline:2px solid var(--brand,#d8b773);outline-offset:3px}.platform-ops .po-risk{font-variant-numeric:tabular-nums;color:var(--text-2,#b9c5d5)}@media(max-width:1100px){.platform-ops .po-grid{grid-template-columns:repeat(3,minmax(0,1fr))}}@media(max-width:650px){.platform-ops{padding:14px}.platform-ops .po-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.platform-ops header{flex-direction:column}}
 `;
 const node=(tag,text)=>{const n=doc.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
 const header=node('header'),intro=node('div'),eyebrow=node('div','Shelricktech / PLATFORM OPERATIONS');eyebrow.className='po-label';const title=node('h2','One platform. Explicit evidence.');title.id='platform-operations-title';intro.append(eyebrow,title,node('p','Research, risk, brokers, analytics and infrastructure — capability status is not execution authority.'));
 const button=node('button','Refresh diagnostics');button.type='button';button.className='btn ghost sm';header.append(intro,button);
 const state=node('p','Loading authenticated local or public-cloud diagnostics. No broker status inferred.');state.setAttribute('role','status');state.id='platform-operations-status';
 const grid=node('div');grid.className='po-grid';const cells=new Map();
 for(const [id,label] of COMPONENTS){const card=node('article'),h=node('h3',label),status=node('strong','UNVERIFIED'),reason=node('p','Waiting for independent evidence.');card.dataset.platformComponent=id;card.append(h,status,reason);grid.append(card);cells.set(id,{status,reason});}
 const risk=node('p','Risk requirements unavailable. No account limits or funds inferred.');risk.className='po-risk';risk.id='platform-risk-requirements';
 const footer=node('footer'),scope=node('span','REAL READ-ONLY · BROKER DEMO UNAVAILABLE'),identity=node('span','Content/deployment identity unverified');identity.id='platform-deployment-identity';footer.append(scope,identity);
 root.append(header,state,grid,risk,footer);doc.head.append(style);if(page)host.append(root);else host.prepend(root);
 let disposed=false,busy=false,last=null,controller=null,timeout=null;
 function withdraw(message){last=null;state.textContent=message;identity.textContent='Content/deployment identity unverified';risk.textContent='Risk requirements unavailable. No account limits or funds inferred.';for(const {status,reason} of cells.values()){status.textContent='UNVERIFIED';reason.textContent='Evidence unavailable or stale. Do not infer a connection, fill, protection or permission.';}}
 async function refresh(){
  if(disposed||busy)return;busy=true;button.disabled=true;root.setAttribute('aria-busy','true');controller=new AbortController();
  timeout=setTimeout(()=>controller.abort(),8000);const signal=controller.signal;
  try{
   const response=await request('/api/platform/status',{method:'GET',cache:'no-store',signal});if(!response.ok)throw Error('UNAVAILABLE');const body=await response.json();if(disposed)return;
   if(!validPlatformStatus(body,clock())||!Array.isArray(body.components))throw Error('INVALID_OR_STALE');last=body;
   const expected=doc.querySelector?.('meta[name="shelrickteck-cloud"]')?'render-readonly':doc.location?.hostname?.endsWith('.workers.dev')?'cloudflare-readonly':'local';
   if(body.runtime!==expected)throw Error('RUNTIME_MISMATCH');
   state.textContent='API responding: '+body.runtime+' · observed '+new Date(body.observedAt).toISOString()+'. Broker identity, data freshness and operator permissions remain independently unverified.';
   for(const [id,cell] of cells){const c=body.components.find(c=>c?.id===id);cell.status.textContent=STATUSES.has(c?.status)?c.status:'UNVERIFIED';cell.reason.textContent=typeof c?.reason==='string'?c.reason.slice(0,300):'No independent evidence provided.';}
   const p=body.risk;
   risk.textContent=p&&Number.isFinite(p.maxRiskPercent)&&Number.isFinite(p.maxDailyLossPercent)&&Number.isFinite(p.minNetRR)&&Number.isFinite(p.maxAccountExposure)?`Canonical risk requirements: ≤${p.maxRiskPercent}% per trade · ≤${p.maxDailyLossPercent}% daily loss · net RR ≥${p.minNetRR} · max ${p.maxAccountExposure} exposure. Requirements only; not measured account risk or a loss guarantee.`:'Risk requirements unavailable.';
   identity.textContent='Content '+(body.release?.status==='AVAILABLE'?body.release.id:'UNVERIFIED')+' · deployed SHA '+(typeof body.deploymentSha==='string'&&/^[a-f0-9]{40}$/.test(body.deploymentSha)?body.deploymentSha:'UNVERIFIED');
  }catch{if(!disposed)withdraw('Diagnostics unavailable, stale or runtime mismatch. No broker or trading authority inferred.');}
  finally{clearTimeout(timeout);timeout=null;busy=false;if(!disposed){button.disabled=false;root.setAttribute('aria-busy','false');}}
 }
 const expire=()=>{if(last&&(!validPlatformStatus(last,clock())))withdraw('Diagnostics stale. Previous capability and identity projections withdrawn.');};
 const timers=[setIntervalImpl(()=>{if(!doc.hidden&&(!page||page.classList.contains('active')))void refresh();},10000),setIntervalImpl(expire,1000)];
 const onClick=()=>void refresh();button.addEventListener('click',onClick);
 const dispose=()=>{if(disposed)return;disposed=true;controller?.abort();clearTimeout(timeout);for(const timer of timers)clearIntervalImpl(timer);button.removeEventListener('click',onClick);doc.defaultView?.removeEventListener('pagehide',dispose);};
 doc.defaultView?.addEventListener('pagehide',dispose,{once:true});void refresh();
 return {refresh,dispose,root};
}
