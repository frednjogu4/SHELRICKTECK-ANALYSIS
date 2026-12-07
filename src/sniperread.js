import {collectSniperIndicatorProof} from './sniperindicatorproof.js';

/** Shared automatic/manual analysis path. Read-only dependencies only; no broker commands. */
export function createSniperEvidenceReader({scan,getScope,mt5History,publicCandles,collectProof=collectSniperIndicatorProof}) {
 return async function read(symbols,{isCurrent=()=>true}={}) {
  const scope=getScope(),active=()=>isCurrent()&&scope===getScope();
  if(!active())return [];
  const readings=await scan(symbols);
  if(!active())return [];
  const enriched=await Promise.all(readings.map(async original=>{
   const reading={...original};
   if(reading.error||!active())return reading;
   const mt5=reading.source==='Exness MT5 local candles'&&!reading.fallback;
   // Supplemental public candles never stand in for authenticated MT5 history.
   if(!mt5&&!String(reading.data_source||reading.source||'').startsWith('Deriv public candles'))return reading;
   reading.indicator_proof=await collectProof({symbol:reading.symbol,fetchCandles:async(tf,gran,count)=>{
    if(!active())throw Error('ANALYSIS_CONTEXT_CHANGED');
    const rows=mt5?(await mt5History(reading.broker_symbol||reading.symbol,tf,count)).candles
     :await publicCandles(reading.symbol,gran,count);
    if(!active())throw Error('ANALYSIS_CONTEXT_CHANGED');
    return rows;
   }});
   return reading;
  }));
  return active()?enriched:[];
 };
}
