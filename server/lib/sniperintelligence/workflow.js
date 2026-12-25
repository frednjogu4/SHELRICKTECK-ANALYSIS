import { randomUUID } from 'node:crypto';
import { AGENTS, copy, direction } from './contract.js';
import { runIndependentAgents } from './agents.js';
import { compareModels } from './models.js';
import { checkIntelligenceRisk } from './risk.js';

const audit=(journal,event)=>{if(journal&&typeof journal.append==='function')journal.append(event);};
const bounded=(s,n=240)=>typeof s==='string'?s.slice(0,n):'';
export function approvalPolicy(env={}) { return {mode:['automatic','manual'].includes(String(env.SNIPER_APPROVAL_MODE||'manual'))?String(env.SNIPER_APPROVAL_MODE):'manual',
  conflictPolicy:'no_trade',liveAdminConfigured:!!String(env.SNIPER_LIVE_ADMIN_TOKEN||'').trim(),paperEnabled:String(env.SNIPER_PAPER_EXECUTION||'false').toLowerCase()==='true',
  releaseExecution:env.SNIPER_RELEASE_EXECUTION==='true',minModelConfidence:Math.max(0,Math.min(1,Number(env.SNIPER_MODEL_MIN_CONFIDENCE)||0.6))}; }

export async function evaluateWorkflow({input={},models,graph,journal,policy={},killSwitch=()=>false,now=Date.now,id=randomUUID,onAgents=null}={}) {
  const at=now(),decisionId=id(),events=[];let agents={};const killState=()=>{try{const v=killSwitch();return typeof v==='boolean'?v:null;}catch{return null;}};
  const record=(type,body={})=>{const e={decisionId,type,at:now(),...body};events.push(e);audit(journal,e);};
  record('DECISION_STARTED',{symbol:input.symbol||null,timeframe:input.timeframe||null,mode:'ANALYSIS_ONLY'});
  try{agents=await runIndependentAgents({...input,now:at,stopped:killState()});}catch{agents={};}
  for(const a of AGENTS)if(!agents[a.id])agents[a.id]={id:a.id,name:a.name,status:'UNAVAILABLE',reason:'AGENT_FAILURE',evidence:[],at};
  try{onAgents?.(agents);}catch{/* graph failure never authorizes an order */}
  record('AGENTS_COMPLETED',{agents:copy(agents)});
  const failed=AGENTS.filter(a=>agents[a.id]?.reason==='AGENT_FAILURE');
  if(failed.length){const outcome={id:decisionId,status:'NO_TRADE',approved:false,executionAuthorized:false,reason:'AGENT_FAILURE',agents,proposal:null,models:{A:null,B:null},risk:null,graph:graph?.snapshot()||null,events,at};record('DECISION_OUTCOME',{status:outcome.status,reason:outcome.reason,approved:false,executionAuthorized:false,failed:failed.map(a=>a.id)});return outcome;}
  const proposal=agents['opportunity-strategy']?.proposal||null;
  if(!proposal){const stopped=killState();const reason=stopped===true?'EMERGENCY_STOP':stopped!==false?'KILL_SWITCH_UNVERIFIED':'NO_CONFIRMED_PROPOSAL';const outcome={id:decisionId,status:stopped===true?'NO_TRADE':'WAIT',approved:false,executionAuthorized:false,reason,agents,proposal:null,models:{A:null,B:null},risk:null,graph:graph?.snapshot()||null,events,at};record('DECISION_WAIT',{reason:outcome.reason});record('DECISION_OUTCOME',{status:outcome.status,reason:outcome.reason,approved:false,executionAuthorized:false});return outcome;}
  record('PROPOSAL_CREATED',{proposal:copy(proposal)});
  const market={symbol:input.symbol||proposal.symbol,timeframe:input.timeframe||proposal.timeframe,trend:agents['market-structure']?.trend||null,structure:agents['market-structure']?.smc?.structure||null,scout:agents['equity-scout']||null,derivatives:agents['derivatives-funding']||null,liquidity:agents['order-book-liquidity']||null,news:input.news||null,asOf:agents['market-structure']?.smc?.asOf||null};
  let A={role:'A',status:'UNAVAILABLE',reason:'MODEL_NOT_CONFIGURED'},B={role:'B',status:'UNAVAILABLE',reason:'MODEL_NOT_CONFIGURED'};
  try{A=await models?.call?.('A',{market,proposal})||A;}catch{A={role:'A',status:'UNAVAILABLE',reason:'MODEL_FAILURE'};}
  record('MODEL_A_ANALYSIS',{model:copy(A)});
  // B sees only the same market and deterministic proposal, never A's reasoning/output.
  try{B=await models?.call?.('B',{market,proposal})||B;}catch{B={role:'B',status:'UNAVAILABLE',reason:'MODEL_FAILURE'};}
  record('MODEL_B_REVIEW',{model:copy(B)});
  const comparison=compareModels(A,B,proposal,{minConfidence:policy.minModelConfidence??0.6});record('DUAL_COMPARISON',{comparison});
  const risk=checkIntelligenceRisk({...input,proposal,now:now(),mode:input.mode||'ANALYSIS',stopped:killState()});record('RISK_CHECK',{risk:copy(risk)});
  const ids=graph&&input.symbol?graph.sources().filter(s=>s.instrument===String(input.symbol)).map(s=>s.id):null;
  const graphResult=graph?.contributions(ids)||null;record('SIGNAL_CONTRIBUTIONS',{graph:graphResult});
  let status='WAIT',reason='MODEL_UNAVAILABLE';
  if(killState()===true) {status='NO_TRADE';reason='EMERGENCY_STOP';}
  else if(killState()!==false){status='NO_TRADE';reason='KILL_SWITCH_UNVERIFIED';}
  else if(!risk.ok && !['ACCOUNT_EVIDENCE_UNVERIFIED','QUOTE_UNVERIFIED','MINIMUM_LIQUIDITY','EXECUTION_COSTS_UNVERIFIED','INSTRUMENT_SIZING_EVIDENCE_UNVERIFIED','NEWS_EVIDENCE_UNVERIFIED'].includes(risk.reason)){status='NO_TRADE';reason=risk.reason;}
  else if(comparison.code==='MATERIAL_CONFLICT'||comparison.code==='MATERIAL_DISAGREEMENT'||comparison.code==='DIRECTION_DISAGREEMENT'||comparison.code==='MODEL_SELF_APPROVAL'){status='NO_TRADE';reason=comparison.code;}
  else if(!comparison.ok){status='WAIT';reason=comparison.code;}
  else if(!risk.ok){status='WAIT';reason=risk.reason;}
  else if(graphResult?.conflicting){status='NO_TRADE';reason='CONFLICTING_SIGNAL_EVIDENCE';}
  else if(policy.mode==='manual'){status='MANUAL_REVIEW';reason='AUTHORIZED_APPROVAL_REQUIRED';}
  else if(policy.mode==='automatic'){status='APPROVED';reason=null;}
  else {status='WAIT';reason='APPROVAL_POLICY_UNAVAILABLE';}
  const outcome={id:decisionId,status,approved:status==='APPROVED',executionAuthorized:false,reason,proposal,agents,models:{A,B},comparison,risk,graph:graph?.snapshot()||null,contributions:graphResult,events,at};
  record('DECISION_OUTCOME',{status,reason,approved:outcome.approved,executionAuthorized:false});return outcome;
}

export function manualApproval(decision,{operator,policy,now=Date.now(),journal,killSwitch=()=>false}={}) {
  let stopped;try{stopped=killSwitch();}catch{stopped=null;}if(stopped!==false)return {ok:false,code:stopped===true?'EMERGENCY_STOP':'KILL_SWITCH_UNVERIFIED'};
  if(!decision||!decision.id||!operator)return {ok:false,code:'DECISION_OR_OPERATOR_REQUIRED'};
  if(policy?.mode!=='manual')return {ok:false,code:'MANUAL_POLICY_NOT_CONFIGURED'};
  if(decision.status!=='MANUAL_REVIEW'||decision.comparison?.ok!==true||decision.risk?.ok!==true||decision.contributions?.conflicting)return {ok:false,code:'DUAL_OR_RISK_NOT_APPROVED'};
  const event={decisionId:decision.id,type:'MANUAL_APPROVAL',at:now(),operator:bounded(operator,80),reason:'Authorized operator approved an already dual-positive and risk-approved proposal; execution remains separately gated.'};audit(journal,event);
  return {ok:true,decision:{...decision,status:'APPROVED',approved:true,manualApproval:{operator:bounded(operator,80),at:now()},events:[...(decision.events||[]),event]}};
}
