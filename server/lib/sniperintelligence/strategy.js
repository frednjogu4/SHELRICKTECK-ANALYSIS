import { strategyConfig, direction, finite, positive, timestamp, hashText, DEFAULT_RISK } from './contract.js';
import { canonicalTimeframe, candleFreshness } from '../signalcontract.js';
import { normalizeCandles, swings, trendFromSwings, trendFromCandles, higherTrend, atrAt, median, volumeAt } from './market.js';

const rules = Object.freeze({
  swing:'A strict fractal is confirmed only after span closed candles on each side; tied extremes are not pivots.',
  sweep:'Price must pierce a previously confirmed swing beyond the configured ATR band and reclaim it on a closed candle; a close beyond is a break, not a sweep.',
  choch:'After a sweep, a closed candle must break a confirmed internal swing in the opposite direction to the immediately preceding local structure; a wick is not confirmation.',
  fvg:'Three adjacent closed candles: bullish c3.low > c1.high; bearish c3.high < c1.low; the middle candle must be directional and the gap must meet ATR/tick minimums.',
  displacement:'A directional, contiguous leg after the sweep must meet minimum candles, net ATR and body/range criteria; volume is optional unless configured.',
  retracement:'A later candle must trade into the validated gap, without filling through its far edge; formation alone never arms entry.',
  entry:'A configured closed-candle confirmation is mandatory; if volume confirmation is configured but unavailable, WAIT.',
  invalidation:'A close beyond the sweep extreme, a close back through the CHoCH level, full gap mitigation, an opposite higher-timeframe trend or expiry invalidates the setup.'
});
const rule = (id,evidence) => ({ id, rule:rules[id], evidence });
const opposite = d => d==='BUY'?'SELL':'BUY';

const validTarget = (d,entry,target) => positive(target) && (d==='BUY'?target>entry:target<entry);

export function detectSwings(candles,span=2) { return swings(candles,span); }
export function detectSweep(candles, directionValue, index, cfg, { span=cfg.swingSpan }={}) {
  const d=direction(directionValue), c=candles[index]; if(!d||!c||c.gapBefore) return null;
  const prior=swings(candles.slice(0,index),span), points=prior.filter(p=>p.kind===(d==='BUY'?'LOW':'HIGH'));
  const p=points.at(-1); if(!p||p.confirmedIndex>=index) return null;
  const atr=atrAt(candles,index-1); if(!positive(atr)) return null;
  const penetration=d==='BUY'?p.price-c.low:c.high-p.price, reclaimed=d==='BUY'?c.close>p.price:c.close<p.price;
  if(penetration<cfg.sweepMinAtr*atr || penetration>cfg.sweepMaxAtr*atr || !reclaimed) return null;
  const range=c.high-c.low, rejection=d==='BUY'?(c.close-c.low)/range:(c.high-c.close)/range;
  if(cfg.sweepConfirmation==='rejection' && !(rejection>=cfg.minRejection)) return null;
  if(cfg.sweepConfirmation==='displacement' && !(Math.abs(c.close-c.open)>=cfg.minBodyMultiple*(median(candles.slice(Math.max(0,index-14),index).map(b=>Math.abs(b.close-b.open)))||0))) return null;
  return { direction:d,index,time:c.time,level:p.price,swing:p,extreme:d==='BUY'?c.low:c.high,close:c.close,penetration,penetrationAtr:penetration/atr,rejection,reclaimed:true,
    evidence:`Closed candle ${c.time}: ${d==='BUY'?'low below':'high above'} confirmed swing ${p.price}, reclaimed at ${c.close}; penetration ${penetration/atr} ATR.` };
}

export function detectChoch(candles,directionValue,sweepIndex,cfg) {
  const d=direction(directionValue); if(!d||!Number.isInteger(sweepIndex)) return null;
  const span=cfg.swingSpan;
  for(let i=sweepIndex+1;i<candles.length;i++) {
    const c=candles[i], atr=atrAt(candles,i-1); if(!c||!positive(atr)||c.gapBefore) continue;
    const prior=swings(candles.slice(0,i),span).filter(p=>p.index>=Math.max(0,sweepIndex-cfg.maxSweepAgeBars) && p.confirmedIndex<i);
    const p=prior.filter(p=>p.kind===(d==='BUY'?'HIGH':'LOW')).at(-1); if(!p) continue;
    const breakConfirmed=d==='BUY'?c.close>p.price+cfg.chochMinAtr*atr:c.close<p.price-cfg.chochMinAtr*atr;
    if(!breakConfirmed) continue;
    const local=trendFromSwings(swings(candles.slice(Math.max(0,sweepIndex-20),sweepIndex),span));
    const kind=local.direction===opposite(d)?'CHoCH':'BOS';
    return { kind,direction:d,index:i,time:c.time,level:p.price,swing:p,close:c.close,breakDistance:Math.abs(c.close-p.price),breakDistanceAtr:Math.abs(c.close-p.price)/atr,
      localTrend:local.label,evidence:`Closed candle ${c.time} ${d==='BUY'?'above':'below'} internal swing ${p.price}; prior local structure ${local.label}. ${kind} is close-confirmed.` };
  }
  return null;
}

export function detectFvg(candles,directionValue,fromIndex,toIndex,cfg,atrValue) {
  const d=direction(directionValue); if(!d) return [];
  const out=[];
  for(let i=Math.max(fromIndex,2);i<=toIndex;i++) {
    const a=candles[i-2],b=candles[i-1],c=candles[i]; if(!a||!b||!c) continue;
    if(c.time-b.time!==b.time-a.time || b.gapBefore || c.gapBefore) continue;
    const directional=d==='BUY'?b.close>b.open:b.close<b.open;
    const relation=d==='BUY'?c.low>a.high:c.high<a.low;
    if(!directional||!relation) continue;
    const lower=d==='BUY'?a.high:c.high,upper=d==='BUY'?c.low:a.low,size=upper-lower;
    const formationAtr=positive(atrValue)?atrValue:atrAt(candles,i-1);
    const min=Math.max((formationAtr||0)*cfg.fvgMinAtr,positive(cfg.tickSize)?cfg.tickSize*cfg.fvgMinTicks:0);
    if(size<min) continue;
    const body=Math.abs(b.close-b.open),range=b.high-b.low;
    const baseline=median(candles.slice(Math.max(0,i-16),i-2).map(x=>Math.abs(x.close-x.open)));
    const displacement=positive(formationAtr)&&range>=formationAtr*0.5&&body>0&&(baseline===null||body>=baseline*cfg.minBodyMultiple);
    if(!displacement) continue;
    out.push({ id:`FVG-${d}-${c.time}`,direction:d,index:i,formedAt:c.time,candles:[a.time,b.time,c.time],lower,upper,midpoint:(lower+upper)/2,size,sizeAtr:formationAtr?size/formationAtr:null,
      middleIndex:i-1, displacement, volume:volumeAt(candles,i-1), evidence:`${d} three-candle gap [${lower}, ${upper}] on ${c.time}; directional middle candle and size ${size} (${formationAtr?size/formationAtr:'n/a'} ATR).` });
  }
  return out;
}

export function gapState(gap,candles,fromIndex,toIndex=candles.length-1) {
  const d=gap.direction;let touched=null,filled=null,deepest=d==='BUY'?Infinity:-Infinity;
  for(let i=fromIndex;i<=toIndex;i++) {
    const c=candles[i]; if(!c) continue;
    if(d==='BUY'){if(c.low<=gap.upper&&c.high>=gap.lower)touched??=c.time;deepest=Math.min(deepest,c.low);if(c.low<=gap.lower){filled=c.time;break;}}
    else {if(c.high>=gap.lower&&c.low<=gap.upper)touched??=c.time;deepest=Math.max(deepest,c.high);if(c.high>=gap.upper){filled=c.time;break;}}
  }
  return { status:filled!==null?'FULLY_MITIGATED':touched!==null?'PARTIALLY_MITIGATED':'UNMITIGATED',touchedAt:touched,filledAt:filled,
    deepest:finite(deepest)?deepest:null };
}

export function displacement(candles,sweepIndex,toIndex,d,cfg) {
  const out=[];for(let i=sweepIndex+1;i<=toIndex;i++) {const c=candles[i];if(!c)continue;if(c.gapBefore){if(out.length)break;continue;}if(d==='BUY'?c.close>c.open:c.close<c.open)out.push(i);else if(out.length)break;}
  if(!out.length)return null;
  const first=candles[out[0]],last=candles[out.at(-1)],atr=atrAt(candles,sweepIndex);if(!positive(atr))return null;
  const net=d==='BUY'?last.close-first.open:first.open-last.close,baseline=median(candles.slice(Math.max(0,sweepIndex-14),sweepIndex).map(c=>Math.abs(c.close-c.open)));
  const qualifying=out.filter(i=>Math.abs(candles[i].close-candles[i].open)>=(baseline||0)*cfg.minBodyMultiple || candles[i].high-candles[i].low>=atr*0.75);
  const valid=qualifying.length>=cfg.minDisplacementCandles&&net>=cfg.minDisplacementAtr*atr;
  return { valid,direction:d,startIndex:out[0],endIndex:out.at(-1),startTime:first.time,endTime:last.time,net,netAtr:net/atr,qualifying:qualifying.length,
    evidence:`${qualifying.length} directional candles, net ${net/atr} ATR after sweep; minimum ${cfg.minDisplacementCandles} candles and ${cfg.minDisplacementAtr} ATR.` };
}

export function entryConfirmation(candles,gap,cfg,fromIndex,toIndex=candles.length-1) {
  const d=gap.direction;let touched=false;
  for(let i=fromIndex;i<=toIndex;i++) {
    const c=candles[i];if(!c)continue;if(c.gapBefore){touched=false;continue;}
    const inZone=d==='BUY'?c.low<=gap.upper&&c.high>=gap.lower:c.high>=gap.lower&&c.low<=gap.upper;
    const notFilled=d==='BUY'?c.low>gap.lower:c.high<gap.upper;
    if(!inZone||!notFilled)continue;
    if(!touched){touched=true;continue;}
    if(cfg.entryZone==='midpoint' && !(d==='BUY'?c.low<=gap.midpoint:c.high>=gap.midpoint))continue;
    const directional=d==='BUY'?c.close>c.open:c.close<c.open;
    const reclaimed=d==='BUY'?c.close>=gap.lower:c.close<=gap.upper;
    const volume=volumeAt(candles,i);
    if(cfg.entryConfirmation==='directional_close'&&!directional)continue;
    if(cfg.entryConfirmation==='close_reclaim'&&(!directional||!reclaimed))continue;
    if(cfg.entryConfirmation==='volume'&&(!directional||!reclaimed||!volume.available||!positive(volume.ratio)||volume.ratio<cfg.minVolumeMultiple))continue;
    return { index:i,time:c.time,close:c.close,volume,evidence:`Later closed candle ${c.time} traded into the ${cfg.entryZone} FVG zone and met ${cfg.entryConfirmation} confirmation.` };
  }
  return null;
}

export function evaluateSmartMoney(input={}) {
  const cfg=strategyConfig(input.config);const symbol=String(input.symbol||'').trim().slice(0,48),timeframe=canonicalTimeframe(input.timeframe||'M15')||String(input.timeframe||'M15');
  const normalized=normalizeCandles(input.candles,{granularitySec:input.granularitySec,timeframe,symbol:input.symbol||null,now:input.now??Date.now(),allowCurrent:input.allowCurrent===true,source:input.source,verified:input.verified===true,volumeUnavailable:input.volumeUnavailable===true||typeof input.source==='string'&&input.source.toLowerCase().includes('deriv public'),fetchedAt:input.fetchedAt??null});
  const c=normalized.candles, end=c.length-1, nowSec=timestamp(input.now??Date.now())/1000;
  const base={schema:'sniper-smc-v1',symbol,timeframe,available:false,status:'WAIT',reason:'INSUFFICIENT_CANDLES',rules,asOf:c.at(-1)?.time??null,patterns:[],setups:[],dataFreshness:null};
  if(!cfg.enabled)return {...base,reason:'STRATEGY_DISABLED'};
  if(normalized.rejected)return {...base,reason:normalized.rejected};
  if(c.length<30)return base;
  const last=c[end],atr=atrAt(c,end);if(!positive(atr))return {...base,reason:'ATR_UNAVAILABLE'};
  if(atr/last.close<cfg.minAtrRatio)return {...base,reason:'MINIMUM_VOLATILITY_NOT_MET'};
  const higherFrame=({M1:'M5',M5:'M15',M15:'H1',M30:'H4',H1:'H4',H2:'H4',H4:'D1',D1:'D1'})[timeframe]||null;
  const higherData=Array.isArray(input.higherTimeframe)?normalizeCandles(input.higherTimeframe,{timeframe:higherFrame,symbol:input.symbol||null,now:input.now??Date.now(),source:input.source,verified:input.verified===true,volumeUnavailable:input.volumeUnavailable===true||typeof input.source==='string'&&input.source.toLowerCase().includes('deriv public')}):null;
  const htfRows=higherData?.candles||[];
  const htf=Array.isArray(input.higherTimeframe)?{...(htfRows.length?trendFromCandles(htfRows,cfg.swingSpan):{direction:null,label:'UNKNOWN'}),range:htfRows.length?{high:Math.max(...htfRows.slice(-20).map(x=>x.high)),low:Math.min(...htfRows.slice(-20).map(x=>x.low)),bars:Math.min(20,htfRows.length)}:null,rejected:higherData?.rejected||null}:{direction:higherTrend(input.higherTimeframe),label:higherTrend(input.higherTimeframe)?'PROVIDED':'UNKNOWN',range:input.higherTimeframe?.range||null};
  if(!htf.range||!positive(htf.range.high)||!positive(htf.range.low)||htf.range.high<=htf.range.low)htf.range=null;
  const allSwings=swings(c,cfg.swingSpan),structure=trendFromSwings(allSwings),freshness=nowSec-last.time-normalized.spacing;
  const candleState=candleFreshness({timeframe,lastClosedTime:last.time,nowMs:timestamp(input.now??Date.now())});
  const dataFreshness={timestamp:timestamp(last.time)+normalized.spacing*1000,candleTime:last.time,source:String(input.source||'unverified'),ageSeconds:Math.max(0,freshness),thresholdSeconds:candleState.thresholdMs===null?null:candleState.thresholdMs/1000,status:candleState.status,note:'Closed candle age, not broker quote freshness; threshold is timeframe-aware.'};
  const out={...base,available:true,reason:null,asOf:last.time,structure:{...structure,swings:allSwings},higherTimeframe:htf,range:{high:Math.max(...c.slice(-20).map(x=>x.high)),low:Math.min(...c.slice(-20).map(x=>x.low)),bars:Math.min(20,c.length)},dataFreshness,atr};
  for(const d of ['BUY','SELL']) {
    const setup={direction:d,status:'WAIT',reason:'NO_CONFIRMED_SWEEP',evidence:[],sweep:null,choch:null,displacement:null,fvg:null,retracement:null,entryConfirmation:null,proposal:null};
    if(htf.direction&&htf.direction!==d){setup.status='NO_TRADE';setup.reason='HIGHER_TIMEFRAME_CONFLICT';out.setups.push(setup);continue;}
    const sweeps=[];for(let i=Math.max(cfg.swingSpan*2+1,end-cfg.maxSweepAgeBars);i<=end;i++){const s=detectSweep(c,d,i,cfg);if(s)sweeps.push(s);}
    const sweep=sweeps.at(-1);if(!sweep){out.setups.push(setup);continue;}
    setup.sweep=sweep;setup.evidence.push(rule('sweep',sweep.evidence));setup.reason='WAITING_FOR_CHOCH';
    const choch=detectChoch(c,d,sweep.index,cfg);if(!choch){out.setups.push(setup);continue;}
    setup.choch=choch;setup.evidence.push(rule('choch',choch.evidence));if(choch.kind!=='CHoCH'){setup.reason='STRUCTURE_BREAK_NOT_CHOCH';out.setups.push(setup);continue;}
    const disp=displacement(c,sweep.index,end,d,cfg);setup.displacement=disp;
    if(!disp?.valid){setup.reason='DISPLACEMENT_NOT_CONFIRMED';out.setups.push(setup);continue;}
    setup.evidence.push(rule('displacement',disp.evidence));
    const gaps=detectFvg(c,d,Math.max(choch.index,disp.startIndex+2),Math.min(end,disp.endIndex),{...cfg,tickSize:input.tickSize},null).filter(g=>g.middleIndex>=sweep.index+1 && g.index>=choch.index);
    const gap=gaps.at(-1);if(!gap){setup.reason='NO_VALID_FVG';out.setups.push(setup);continue;}
    setup.fvg=gap;setup.evidence.push(rule('fvg',gap.evidence));
    const state=gapState(gap,c,gap.index+1,end);setup.fvg={...gap,...state};
    if(state.filledAt!==null){setup.status='NO_TRADE';setup.reason='FVG_FULLY_MITIGATED';out.setups.push(setup);continue;}
    if(end-gap.index>cfg.expiryBars || (nowSec-c[gap.index].time-normalized.spacing>cfg.expiryBars*normalized.spacing && input.now!=null)){setup.status='NO_TRADE';setup.reason='EXPIRED';out.setups.push(setup);continue;}
    const invalid=c.slice(choch.index+1).find(x=>d==='BUY'?x.close<choch.level||x.close<sweep.extreme:x.close>choch.level||x.close>sweep.extreme);
    if(invalid){setup.status='NO_TRADE';setup.reason='STRUCTURE_INVALIDATED';setup.invalidation={time:invalid.time,close:invalid.close,rule:rules.invalidation};out.setups.push(setup);continue;}
    if(!state.touchedAt){setup.reason='WAITING_FOR_RETRACEMENT';out.setups.push(setup);continue;}
    setup.retracement={at:state.touchedAt,status:state.status};setup.evidence.push(rule('retracement',`Later candle ${state.touchedAt} traded into the gap; it remains unfilled.`));
    const confirm=entryConfirmation(c,gap,cfg,gap.index+1,end);if(!confirm){setup.reason=cfg.entryConfirmation==='volume'?'ENTRY_VOLUME_CONFIRMATION_MISSING':'ENTRY_CONFIRMATION_MISSING';out.setups.push(setup);continue;}
    setup.entryConfirmation=confirm;setup.evidence.push(rule('entry',confirm.evidence));
    const buffer=Math.max(cfg.stopBufferAtr*atr,positive(input.tickSize)?cfg.stopBufferTicks*input.tickSize:0);
    if(!positive(buffer)){setup.reason='STOP_BUFFER_UNAVAILABLE';out.setups.push(setup);continue;}
    const entry=gap.midpoint,stop=d==='BUY'?sweep.extreme-buffer:sweep.extreme+buffer,risk=Math.abs(entry-stop);
    if(!(risk>0&&stop>0)){setup.reason='INVALID_STOP';out.setups.push(setup);continue;}
    const opposing=allSwings.filter(p=>p.kind===(d==='BUY'?'HIGH':'LOW')&&p.confirmedIndex<end&&(d==='BUY'?p.price>entry:p.price<entry));
    const untouched=opposing.filter(p=>!c.slice(p.confirmedIndex+1).some(x=>d==='BUY'?x.close>p.price:x.close<p.price)).sort((a,b)=>d==='BUY'?a.price-b.price:b.price-a.price);
    const nearest=untouched[0]||null;let target=nearest?.price??null,targetBasis=nearest?`Next untouched ${d==='BUY'?'buy':'sell'}-side swing liquidity at ${nearest.price}`:null;
    if(cfg.targetMode==='objective'){target=d==='BUY'?entry+cfg.targetR*risk:entry-cfg.targetR*risk;targetBasis=`Configured ${cfg.targetR}R objective (not guaranteed); opposing liquidity ${nearest?`observed at ${nearest.price}`:'not supplied'}.`;}
    if(cfg.targetMode==='measured' && disp.net>0){target=d==='BUY'?entry+disp.net:entry-disp.net;targetBasis='Measured displacement projection; not a guarantee.';}
    if(!validTarget(d,entry,target)){setup.reason='NO_TECHNICAL_TARGET';out.setups.push(setup);continue;}
    const rr=Math.abs(target-entry)/risk;
    if(rr<cfg.minRR){setup.status='NO_TRADE';setup.reason='REWARD_BELOW_MINIMUM';setup.rewardToRisk=rr;out.setups.push(setup);continue;}
    if(rr>cfg.maxTargetR){setup.status='NO_TRADE';setup.reason='TARGET_UNREALISTIC';setup.rewardToRisk=rr;out.setups.push(setup);continue;}
    if(htf.rejected){setup.reason=htf.rejected;out.setups.push(setup);continue;}
    if(!htf.direction){setup.reason='HIGHER_TIMEFRAME_UNVERIFIED';out.setups.push(setup);continue;}
    if(!htf.range){setup.reason='HIGHER_TIMEFRAME_RANGE_UNVERIFIED';out.setups.push(setup);continue;}
    const id=`smc-${hashText(`${symbol}|${timeframe}|${d}|${sweep.time}|${choch.time}|${gap.formedAt}`)}`;
    setup.status='CONFIRMED';setup.reason='ENTRY_CONFIRMED';setup.rewardToRisk=rr;setup.invalidation={level:sweep.extreme,structure:choch.level,rule:rules.invalidation};
    setup.proposal={id,idempotencyKey:id,symbol,timeframe,direction:d,entry,entryZone:{low:gap.lower,high:gap.upper},entryTrigger:cfg.entryConfirmation,stopLoss:stop,takeProfit:target,
      riskToReward:rr,objectiveR:cfg.objectiveR,objectivePrice:d==='BUY'?entry+cfg.objectiveR*risk:entry-cfg.objectiveR*risk,targetBasis,strategy:'LIQUIDITY_SWEEP_CHOCH_FVG',confidence:null,
      supportingEvidence:setup.evidence.map(e=>e.evidence),invalidation:[`Close beyond sweep extreme ${sweep.extreme}`,`Close back through CHoCH ${choch.level}`,'Full gap mitigation or expiry'],
      dataFreshness,createdAt:timestamp(confirm.time)+normalized.spacing*1000,expiresAt:timestamp(gap.formedAt)+(cfg.expiryBars+1)*normalized.spacing*1000,source:String(input.source||'unverified')};
    out.setups.push(setup);
  }
  out.status=out.setups.some(s=>s.status==='CONFIRMED')?'CONFIRMED':out.setups.some(s=>s.status==='NO_TRADE')?'NO_TRADE':'WAIT';
  return out;
}
