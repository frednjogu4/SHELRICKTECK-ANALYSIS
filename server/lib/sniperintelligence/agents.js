import { AGENTS, DEFAULT_QUALITY, direction, finite, positive, timestamp, qualityWeights } from './contract.js';
import { normalizeCandles, trendFromCandles, atrAt, orderBook, volumeAt } from './market.js';
import { evaluateSmartMoney } from './strategy.js';
import { recognizePatterns } from './patterns.js';
import { checkIntelligenceRisk } from './risk.js';
import { derivativesEvidence } from './sources.js';

const result=(id,status,reason,evidence=[],extra={})=>({id,name:AGENTS.find(a=>a.id===id)?.name||id,status,reason,evidence,...extra});
const data=(input={})=>normalizeCandles(input.candles,{granularitySec:input.granularitySec,timeframe:input.timeframe,symbol:input.symbol||null,now:input.now??Date.now(),allowCurrent:false,source:input.source,verified:input.verified===true,volumeUnavailable:input.volumeUnavailable===true||typeof input.source==='string'&&input.source.toLowerCase().includes('deriv public'),fetchedAt:input.fetchedAt??null});
const stamp=input=>timestamp(input.now??Date.now());
const evidence=(key,value,note)=>({id:key,value,note});
const metric=(v)=>finite(v)?v:null;
const average=a=>a.length?a.reduce((x,y)=>x+y,0)/a.length:null;
const marketSummary=v=>{const {candles,...summary}=v;return {...summary,closedCount:candles.length};};

export function runEquityScout(input={}) {
  const at=stamp(input),s=input.scout||{},category=String(input.category||s.category||'').toLowerCase();
  if(!['stock','stocks','etf','etfs','index','indices','equity'].includes(category))return result('equity-scout','NOT_APPLICABLE','NON_EQUITY_INSTRUMENT',[],{at,category:category||null});
  const ev=[];for(const k of ['relativeStrength','breadth','sectorPerformance','volumeAnomaly','earnings','economicEvents'])if(s[k]!=null)ev.push(evidence(k,s[k],k==='economicEvents'||k==='earnings'?'Only provider-verified, instrument-matched events are evidence.':'Provider-reported equity metric.'));
  return result('equity-scout',ev.length?'AVAILABLE':'UNAVAILABLE',ev.length?null:'EQUITY_DATA_UNAVAILABLE',ev,{at,category,source:s.source||null,providerTimestamp:timestamp(s.timestamp),direction:direction(s.direction)});
}

export function runDerivativesIntelligence(input={}) {
  const at=stamp(input),d=derivativesEvidence(input.derivatives,at,{instrument:input.symbol,configured:!!input.derivativesProvider,error:input.derivativesError||null,previous:input.previousDerivatives||null});
  return result('derivatives-funding',d.available?'AVAILABLE':'UNAVAILABLE',d.reason,d.evidence,{at,provider:d.provider,providerTimestamp:d.timestamp,health:d.health,funding:d.funding,crowded:d.crowded,risks:d.crowded?['Crowded or unusually funded positioning; not a directional instruction.']:[],direction:null});
}

export function runOrderBookIntelligence(input={}) {
  const at=stamp(input),book=orderBook(input.book,at,15000,{instrument:input.symbol,configured:!!input.bookProvider,error:input.bookError||null,previous:input.previousBook||null}),v=data(input),c=v.candles,last=c.at(-1),volume=last?volumeAt(c,c.length-1):{available:false};
  if(!book.available)return result('order-book-liquidity','UNAVAILABLE',book.reason,[evidence('volume',volume,'Candle volume is separate from displayed depth.')],{at,book,health:book.health,liquidity:null,spread:null});
  const ev=[evidence('bid_depth',book.bidDepth,'Visible bid quantity; may disappear.'),evidence('ask_depth',book.askDepth,'Visible ask quantity; may disappear.'),evidence('spread',book.spread,'Spread from current visible best bid/ask.'),evidence('imbalance',book.imbalance,'(bid depth - ask depth) / total visible depth.'),evidence('volume',volume,'Executed/provider candle volume, never equated with book depth.')];
  if(book.concentration!==null)ev.push(evidence('concentration',book.concentration,'Largest displayed level / total visible depth.'));
  if(book.largeOrders.length)ev.push(evidence('large_orders',book.largeOrders,'Large displayed orders; not executions.'));
  if(book.gaps.length)ev.push(evidence('depth_gaps',book.gaps,'Adjacent visible price gaps; not proof of execution liquidity.'));
  return result('order-book-liquidity','AVAILABLE',null,ev,{at,book,health:book.health,liquidity:Math.min(book.bidDepth,book.askDepth),spread:book.spread,risks:['Displayed depth can disappear; execution risk remains.']});
}

export function runMarketStructure(input={}) {
  const at=stamp(input),v=data(input),c=v.candles;if(v.rejected||c.length<30)return result('market-structure','UNAVAILABLE',v.rejected||'INSUFFICIENT_CANDLES',[],{at,market:marketSummary(v)});
  const smc=evaluateSmartMoney(input),patterns=recognizePatterns(input),trend=trendFromCandles(c,input.config?.swingSpan||2),atr=atrAt(c,c.length-1),last=c.at(-1),prev=c.at(-2);
  const ev=[evidence('trend',trend.label,'Confirmed swing trend; HH/HL bullish, LH/LL bearish, otherwise range/unknown.'),evidence('atr',atr,'Wilder ATR from closed candles.'),evidence('momentum',last.close-prev.close,'Last closed-candle change; not independent from price-derived indicators.')];
  if(smc.range)ev.push(evidence('range',smc.range,'Current range from last 20 closed candles.'));
  if(smc.structure?.swings?.length)ev.push(evidence('swings',smc.structure.swings.slice(-8),'Confirmed strict fractal swing highs/lows.'));
  for(const s of smc.setups||[])if(s.sweep)ev.push(evidence('sweep',s.sweep,'Sweep requires a closed reclaim, not any wick.'));
  const bos=smc.setups?.find(s=>s.choch?.kind==='BOS')?.choch||null,choch=smc.setups?.find(s=>s.choch?.kind==='CHoCH')?.choch||null;
  const orderBlocks=[];for(let i=1;i<c.length-1;i++){const x=c[i],next=c[i+1];if(x.close<x.open&&next.close>x.high)orderBlocks.push({direction:'BUY',index:i,time:x.time,low:x.low,high:x.high,rule:'Last opposing bearish candle before a closed bullish break of its high.'});if(x.close>x.open&&next.close<x.low)orderBlocks.push({direction:'SELL',index:i,time:x.time,low:x.low,high:x.high,rule:'Last opposing bullish candle before a closed bearish break of its low.'});}
  const range=smc.range,mid=range?(range.high+range.low)/2:null;
  const zone=mid===null?null:last.close>mid?'PREMIUM':'DISCOUNT';
  return result('market-structure','AVAILABLE',null,ev,{at,trend,smc,market:marketSummary(v),patterns:patterns.patterns,bos,choch,orderBlocks:orderBlocks.slice(-4),premiumDiscount:zone,range,liquidity:smc.setups?.map(s=>s.sweep).filter(Boolean)||[],direction:trend.direction||smc.higherTimeframe?.direction||null});
}

export function runOpportunityAnalyst(input={}) {
  const at=stamp(input),structure=input.structure||runMarketStructure(input),scout=input.scoutResult||runEquityScout(input),liquidity=input.liquidityResult||runOrderBookIntelligence(input),trend=input.trend|| (structure.trend?.direction?structure.trend:structure.smc?.higherTimeframe||{});
  const weights=qualityWeights(input.qualityWeights||DEFAULT_QUALITY),setups=structure.smc?.setups||[],confirmed=setups.filter(s=>s.status==='CONFIRMED'&&s.proposal);
  const candidates=confirmed.map(s=>({proposal:s.proposal,structure:s,score:0}));
  // Proposals are generated only from confirmed strategy evidence; API callers cannot inject a proposal.
  if(!candidates.length)return result('opportunity-strategy','WAIT','NO_CONFIRMED_SETUP',[],{at,ranked:[],required:['trend','structure','entry confirmation','liquidity','volatility','risk'],structureStatus:structure.status});
  const news=input.news||{},vol=structure.smc?.atr||null;
  for(const c of candidates){const d=direction(c.proposal.direction),alignment=direction(trend.direction)===d?1:0,struct=c.structure?1:0,liq=liquidity.status==='AVAILABLE'?1:0,sc=scout.status==='AVAILABLE'?1:scout.status==='NOT_APPLICABLE'?0.5:0,volume=input.volume?.available===true?1:0,newsScore=news.verified===true&&!news.blocked?1:0;
    c.score=Math.round(100*(weights.structure*struct+weights.trend*alignment+weights.liquidity*liq+weights.scout*sc+weights.volume*volume+weights.news*newsScore));c.criteria={structure:struct,trend:alignment,liquidity:liq,scout:sc,volume,news:newsScore};}
  candidates.sort((a,b)=>b.score-a.score);const best=candidates[0];
  const missing=[];if(!direction(trend.direction))missing.push('TREND_UNVERIFIED');if(!positive(vol))missing.push('VOLATILITY_UNVERIFIED');if(liquidity.status!=='AVAILABLE')missing.push('LIQUIDITY_UNVERIFIED');if(news.verified!==true)missing.push('NEWS_UNVERIFIED');
  const p={...best.proposal,confidence:null,quality:best.score,ranking:candidates.map(c=>({id:c.proposal.id,score:c.score,criteria:c.criteria})),supportingEvidence:[...(best.proposal.supportingEvidence||[]),`Quality score ${best.score}/100; it is not a probability of profit.`]};
  return result('opportunity-strategy',missing.length?'WAIT':'AVAILABLE',missing.length?missing.join(','):null,[evidence('ranking',p.ranking,'Configurable, normalized criteria; correlated indicators are not independent confirmations.')],{at,proposal:p,ranked:candidates,missing,qualityWeights:weights});
}

export function runRiskSupervisor(input={}) {
  const at=stamp(input),proposal=input.proposal||input.opportunity?.proposal;
  if(!proposal)return result('risk-supervisor','WAIT','NO_PROPOSAL',[],{at});
  const risk=checkIntelligenceRisk({...input,proposal,now:at,mode:input.mode||'ANALYSIS'});
  return result('risk-supervisor',risk.ok?'APPROVED':risk.reason==='ACCOUNT_EVIDENCE_UNVERIFIED'||risk.reason==='QUOTE_UNVERIFIED'||risk.reason==='MINIMUM_LIQUIDITY'?'WAIT':'REJECTED',risk.reason,risk.checks||[],{at,risk,executionAuthorized:false});
}

export const AGENT_FUNCTIONS=Object.freeze({ 'equity-scout':runEquityScout,'derivatives-funding':runDerivativesIntelligence,'order-book-liquidity':runOrderBookIntelligence,'market-structure':runMarketStructure,'opportunity-strategy':runOpportunityAnalyst,'risk-supervisor':runRiskSupervisor });
export async function runIndependentAgents(input={}) {
  const entries=AGENTS.slice(0,4).map(a=>[a.id,AGENT_FUNCTIONS[a.id]]);
  const results=await Promise.allSettled(entries.map(async([id,fn])=>({id,value:await fn(input)})));
  const agents={};for(let i=0;i<entries.length;i++){const [id]=entries[i],r=results[i];agents[id]=r.status==='fulfilled'?r.value.value:result(id,'UNAVAILABLE','AGENT_FAILURE',[],{at:stamp(input)});}
  try{agents['opportunity-strategy']=runOpportunityAnalyst({...input,structure:agents['market-structure'],scoutResult:agents['equity-scout'],liquidityResult:agents['order-book-liquidity']});}catch{agents['opportunity-strategy']=result('opportunity-strategy','UNAVAILABLE','AGENT_FAILURE',[],{at:stamp(input)});}
  try{agents['risk-supervisor']=runRiskSupervisor({...input,proposal:agents['opportunity-strategy'].proposal});}catch{agents['risk-supervisor']=result('risk-supervisor','UNAVAILABLE','AGENT_FAILURE',[],{at:stamp(input)});}
  return agents;
}
