import { finite, positive, strategyConfig, timestamp } from './contract.js';
import { normalizeCandles } from './market.js';
import { evaluateSmartMoney } from './strategy.js';

const n=(v,d=0)=>finite(v)?v:d;
const metrics=trades=>{
  const closed=trades.filter(t=>t.status!=='OPEN'),wins=closed.filter(t=>t.net>0),losses=closed.filter(t=>t.net<0),flat=closed.filter(t=>t.net===0);
  const grossProfit=wins.reduce((a,t)=>a+t.gross,0),grossLoss=Math.abs(losses.reduce((a,t)=>a+t.gross,0)),costs=trades.reduce((a,t)=>a+t.costs,0),net=closed.reduce((a,t)=>a+t.net,0);
  let peak=0,equity=0,drawdown=0;for(const t of closed){equity+=t.net;peak=Math.max(peak,equity);drawdown=Math.max(drawdown,peak-equity);}
  return {trades:closed.length,open:trades.length-closed.length,wins:wins.length,losses:losses.length,flat:flat.length,winRate:closed.length?wins.length/closed.length:null,grossProfit,grossLoss,costs,net,expectancy:closed.length?net/closed.length:null,profitFactor:grossLoss?grossProfit/grossLoss:null,maxDrawdown:drawdown,averageWin:wins.length?wins.reduce((a,t)=>a+t.net,0)/wins.length:null,averageLoss:losses.length?losses.reduce((a,t)=>a+t.net,0)/losses.length:null,averageRR:closed.length?closed.reduce((a,t)=>a+t.riskToReward,0)/closed.length:null};
};

/** Historical and out-of-sample strategy replay. No broker, no live data, no profitability claim. */
export function backtestIntelligence({candles=[],higherTimeframe=null,allowFixedHigherTimeframe=false,symbol='TEST',timeframe='M15',granularitySec=900,splitIndex=null,config={},costs={},units=1,contractSize=1,conversionRate=1,initialEquity=10000,maxTrades=200,now=null,synthetic=null}={}) {
  const normalized=normalizeCandles(candles,{granularitySec,timeframe,symbol,now:now??Number.MAX_SAFE_INTEGER,allowCurrent:false});
  if(normalized.rejected)return {ok:false,reason:normalized.rejected,trades:[],profitabilityClaim:false};
  const c=normalized.candles;if(c.length<30)return {ok:false,reason:'INSUFFICIENT_CANDLES',trades:[],profitabilityClaim:false};
  if(!positive(units)||!positive(contractSize)||!positive(conversionRate)||!positive(initialEquity))return {ok:false,reason:'INVALID_SIMULATION_SIZING',trades:[],profitabilityClaim:false};
  const spread=Math.max(0,n(costs.spread,0)),commission=Math.max(0,n(costs.commission,0)),slippage=Math.max(0,n(costs.slippage,0));
  const split=Number.isInteger(splitIndex)&&splitIndex>=30&&splitIndex<c.length?splitIndex:null;
  const cfg=strategyConfig(config),trades=[],seen=new Set();let open=null;
  const settle=(trade,bar,at)=>{const d=trade.direction,stop=d==='BUY'?bar.low<=trade.stopLoss:bar.high>=trade.stopLoss,target=d==='BUY'?bar.high>=trade.takeProfit:bar.low<=trade.takeProfit;
    if(!stop&&!target)return false;const exit=stop?trade.stopLoss:trade.takeProfit;trade.status=stop?'STOP':'TARGET';trade.exit=exit;trade.exitAt=at;trade.gross=(d==='BUY'?exit-trade.fill:trade.fill-exit)*units*contractSize*conversionRate;trade.net=trade.gross-trade.costs;return true;};
  for(let i=29;i<c.length;i++){
    const bar=c[i],at=timestamp(bar.time)+granularitySec*1000;
    if(open){if(settle(open,bar,at)){open=null;continue;}}
    if(open||trades.length>=maxTrades)continue;
    // The proposal is known only after the preceding candle closes. The current bar may then trade through it.
    const htf=Array.isArray(higherTimeframe)?higherTimeframe.filter(row=>{
      const raw=row?.time??row?.epoch;const value=typeof raw==='number'?raw:typeof raw==='string'&&raw.trim()?Number(raw):NaN;
      const sec=({M1:300,M5:900,M15:3600,M30:14400,H1:14400,H2:14400,H4:86400,D1:86400})[timeframe]||3600;
      const time=value>1e12?value/1000:value;return Number.isFinite(time)&&time+sec<=bar.time;
    }):allowFixedHigherTimeframe===true?higherTimeframe:null;
    const r=evaluateSmartMoney({symbol,timeframe,granularitySec,candles:c.slice(0,i),higherTimeframe:htf,config:cfg,now:timestamp(bar.time)});
    const proposal=r.setups?.find(s=>s.status==='CONFIRMED'&&s.proposal)?.proposal;if(!proposal||seen.has(proposal.id))continue;
    const d=proposal.direction,canFill=d==='BUY'?bar.low<=proposal.entry&&bar.high>=proposal.entry:bar.high>=proposal.entry&&bar.low<=proposal.entry;
    if(!canFill)continue;seen.add(proposal.id);
    const fill=proposal.entry+(d==='BUY'?spread/2+slippage:-spread/2-slippage),tradeCosts=(spread+2*slippage)*units*contractSize*conversionRate+commission;
    open={id:proposal.id,symbol,timeframe,direction:d,entry:proposal.entry,fill,stopLoss:proposal.stopLoss,takeProfit:proposal.takeProfit,riskToReward:proposal.riskToReward,entryAt:at,exitAt:null,exit:null,status:'OPEN',gross:0,costs:tradeCosts,net:0,units,segment:split===null?'ALL':i<split?'IN_SAMPLE':'OUT_OF_SAMPLE'};trades.push(open);
    if(settle(open,bar,at))open=null;
  }
  const report=metrics(trades),segments={inSample:split===null?null:metrics(trades.filter(t=>t.segment==='IN_SAMPLE')),outOfSample:split===null?null:metrics(trades.filter(t=>t.segment==='OUT_OF_SAMPLE'))};
  const fixed=!!higherTimeframe&&!Array.isArray(higherTimeframe),mode=Array.isArray(higherTimeframe)?'timestamped':fixed&&allowFixedHigherTimeframe===true?'fixed-opt-in':'unavailable';
  return {ok:true,schema:'sniper-intelligence-backtest-v1',synthetic:synthetic===true?true:synthetic===false?false:null,dataProvenance:'caller-supplied; not independently verified',profitabilityClaim:false,initialEquity,units,contractSize,conversionRate,costs:{spread,commission,slippage},splitIndex:split,metrics:report,segments,trades,sample:{instrument:symbol,timeframe,model:'sniper-smart-money',source:'caller-supplied; not independently verified',observations:c.length,period:{from:new Date(timestamp(c[0].time)).toISOString(),to:new Date(timestamp(c.at(-1).time)).toISOString()}},higherTimeframeMode:mode,lookAheadRisk:mode==='fixed-opt-in',byInstrument:{[symbol]:report},byTimeframe:{[timeframe]:report},byModel:{'sniper-smart-money':report},assumptions:['Closed candles only; same-candle stop/target ambiguity resolves to stop first.','Entry must trade through the proposed midpoint after confirmation; spread and slippage are applied to the fill.','Commission and spread/slippage are deducted; no financing, overnight fees or broker fill guarantees are inferred.','No optimization is performed; in-sample/out-of-sample are observational only.','Timestamped higher-timeframe candles are cut at each evaluation bar; fixed direction/range is ignored by default because it can introduce look-ahead. Explicit exploratory opt-in is reported separately.'],warning:'Historical, out-of-sample and paper results are not proof of profitability, especially with a small sample.'};
}
