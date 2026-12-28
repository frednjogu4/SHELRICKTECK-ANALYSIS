/** Independent, non-monetary signal observations and explicitly costed paper performance. */
import type { PaperPosition } from '../paper/types.ts';
import type { HistoryRow } from './store.ts';
const fin=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v);
export function referencePerformance(rows:readonly HistoryRow[]) {
  const target=rows.filter(r=>r.status==='TP1_OBSERVED'||r.status==='TP2_OBSERVED').length;
  const stop=rows.filter(r=>r.status==='INVALIDATED'&&!/^Withdrawn/.test(r.outcome?.[0]??'')).length;
  const active=rows.filter(r=>r.status==='ACTIVE').length;
  const resolved=target+stop;
  return {total:rows.length,target,stop,active,other:rows.length-target-stop-active,resolved,hitRate:resolved?Math.round(target/resolved*1000)/10:null};
}
export function costedPaperPerformance(positions:readonly PaperPosition[]) {
  const closed=positions.filter(p=>p.status!=='OPEN'&&p.status!=='WAITING'&&p.entryFill!==null);
  const complete=closed.filter(p=>p.assumptions.costs.acknowledged===true&&fin(p.assumptions.costs.otherCosts)&&fin(p.assumptions.costs.commissionPerLot)&&fin(p.assumptions.costs.spreadPips)&&fin(p.assumptions.costs.slippagePips)&&fin(p.realised));
  const excluded=closed.length-complete.length;
  const wins=complete.filter(p=>(p.realised??0)>0),losses=complete.filter(p=>(p.realised??0)<0);
  const sum=(xs:readonly PaperPosition[])=>xs.reduce((a,p)=>a+(p.realised??0),0);
  return {trades:complete.length,excluded,wins:wins.length,losses:losses.length,net:complete.length?Math.round(sum(complete)*100)/100:null,winRate:complete.length?Math.round(wins.length/complete.length*1000)/10:null,profitFactor:losses.length&&sum(losses)!==0?Math.abs(sum(wins)/sum(losses)):null};
}
