import {createHash} from 'node:crypto';
import {MARKET_TIMEFRAMES,validateMarketEvidence,QUOTE_MAX_AGE_MS} from './market-contract.js';
import {technicalSnapshot} from './technical.js';
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function analyzeMarket(snapshot, timeframe='M1', now=Date.now()) {
  const evidence=validateMarketEvidence(snapshot,now);
  const base={schema:'sniper-market-analysis-v2',symbol:snapshot?.symbol??null,brokerSymbol:snapshot?.brokerSymbol??null,source:snapshot?.source??null,
    timeframe,direction:'WAIT',entry:null,stopLoss:null,tp1:null,tp2:null,tp3:null,netRiskReward:null,confidenceScore:0,
    confidenceMeaning:'ordinal rule coverage, not a probability or measured accuracy',signalTimestamp:now,candleTimestamp:null,
    validUntil:null,evidence,indicators:null,timeframeAlignment:{},invalidationConditions:[],rejectionReasons:[...evidence.reasons],
    synthetic:snapshot?.synthetic===true,executionEligible:false,authority:'READ_ONLY_RESEARCH_PLAN'};
  if(!MARKET_TIMEFRAMES[timeframe])return {...base,rejectionReasons:[...base.rejectionReasons,'UNSUPPORTED_TIMEFRAME']};
  if(!evidence.valid)return base;
  const technical=Object.fromEntries(Object.keys(MARKET_TIMEFRAMES).map(tf=>[tf,technicalSnapshot(snapshot.frames[tf])]));
  const t=technical[timeframe],rows=snapshot.frames[timeframe],c=rows.at(-1),q=snapshot.quote;
  if(!t||Object.values(technical).some(v=>!v))return {...base,rejectionReasons:['INDICATORS_UNAVAILABLE']};
  const alignment=Object.fromEntries(Object.entries(technical).map(([tf,v])=>[tf,{trend:v.trend,candleTime:snapshot.frames[tf].at(-1).time}]));
  const shared={...base,candleTimestamp:c.time,indicators:t,timeframeAlignment:alignment,spread:q.ask-q.bid,
    // Quote observations may refresh; candle evidence identity never uses a fabricated tick.
    candleEvidenceDigest:digest({source:snapshot.source,symbol:snapshot.symbol,brokerSymbol:snapshot.brokerSymbol,frames:snapshot.frames}),
    invalidationConditions:['Any required quote/candle becomes stale or revised','Account, provider or instrument binding changes','STOP, news, risk, permission or margin evidence is unknown or adverse','Price invalidates the directional stop or execution cost assumptions']};
  const deny=reason=>({...shared,rejectionReasons:[reason]});
  if(!['UP','DOWN'].includes(t.trend))return deny('TREND_NOT_ALIGNED');
  if(Object.values(alignment).some(v=>v.trend!==t.trend))return deny('SEVEN_TIMEFRAME_ALIGNMENT_REQUIRED');
  if(!(t.atr14>0)||t.volatilityFraction<0.0001||t.volatilityFraction>0.05)return deny('VOLATILITY_VETO');
  if(q.ask-q.bid>t.atr14*0.15)return deny('SPREAD_VETO');
  const buy=t.trend==='UP',direction=buy?'BUY':'SELL',sign=buy?1:-1;
  const confirmations={emaAlignment:true,multiTimeframe:true,momentum:buy?t.rsi14>50&&t.rsi14<75&&t.macd.histogram>0:t.rsi14<50&&t.rsi14>25&&t.macd.histogram<0,
    structure:buy?t.breakout==='UP'||t.retest==='UP':t.breakout==='DOWN'||t.retest==='DOWN',sar:buy?t.parabolicSAR.direction==='UP':t.parabolicSAR.direction==='DOWN'};
  const score=Object.values(confirmations).filter(Boolean).length*20;
  if(!confirmations.momentum||!confirmations.structure||!confirmations.sar)return {...shared,confirmations,confidenceScore:score,rejectionReasons:['CLOSED_CANDLE_CONFLUENCE_NOT_MET']};
  const entry=buy?q.ask:q.bid,stopLoss=buy?Math.min(...rows.slice(-5).map(r=>r.low))-1.5*t.atr14:Math.max(...rows.slice(-5).map(r=>r.high))+1.5*t.atr14;
  if(stopLoss<=0||sign*(entry-stopLoss)<=0)return deny('INVALID_DIRECTIONAL_STOP');
  // Price-distance objectives only. Broker monetary costs/net RR are unknown until planning.
  const distance=Math.abs(entry-stopLoss),allowance=(q.ask-q.bid)+0.2*t.atr14;
  return {...shared,id:digest({symbol:snapshot.symbol,brokerSymbol:snapshot.brokerSymbol,source:snapshot.source,timeframe,candle:c.time,synthetic:snapshot.synthetic}),direction,entry,stopLoss,
    tp1:entry+sign*(2*(distance+allowance)+allowance),tp2:entry+sign*(3*(distance+allowance)+allowance),tp3:entry+sign*(4*(distance+allowance)+allowance),
    grossRiskReward:(2*(distance+allowance)+allowance)/distance,netRiskReward:null,confidenceScore:score,confirmations,rejectionReasons:[],
    validUntil:Math.min(q.at+QUOTE_MAX_AGE_MS,now+QUOTE_MAX_AGE_MS),costBasis:'price spread/slippage allowance only; monetary commission/margin not yet verified'};
}

// Persist first complete closed-candle research decision. This is not an order book.
export class MarketDecisionBook {
  constructor(journal) {
    this.journal=journal;this.decisions=new Map();
    for(const event of journal.all('MARKET_V2_DECISION'))this.decisions.set(event.body.key,event.body.decision);
  }
  evaluate(snapshot,timeframe,now=Date.now()) {
    const current=analyzeMarket(snapshot,timeframe,now);
    if(!current.evidence.valid||current.candleTimestamp===null)return current;
    const key=JSON.stringify([current.source,current.brokerSymbol,current.symbol,timeframe,current.candleTimestamp,current.synthetic]);
    const old=this.decisions.get(key);
    if(old) {
      if(old.candleEvidenceDigest!==current.candleEvidenceDigest)return {...current,direction:'WAIT',entry:null,stopLoss:null,tp1:null,tp2:null,tp3:null,rejectionReasons:['CLOSED_CANDLE_REVISION'],executionEligible:false};
      if(old.validUntil!==null&&now>old.validUntil)return {...current,direction:'WAIT',entry:null,stopLoss:null,tp1:null,tp2:null,tp3:null,rejectionReasons:['CANONICAL_DECISION_EXPIRED'],executionEligible:false};
      return structuredClone(old);
    }
    // Commit to durable journal before making the canonical result visible.
    this.journal.append('MARKET_V2_DECISION',{key,decision:current});
    this.decisions.set(key,structuredClone(current));
    return current;
  }
}
