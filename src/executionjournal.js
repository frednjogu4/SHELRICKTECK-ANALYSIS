/** Local, allowlisted, broker-confirmed entries. Never ingest credentials or infer fills. */
export const JOURNAL_KEY = 'aurum.execution-journal.v1';
const number = v => typeof v !== 'boolean' && v !== null && v !== '' && v !== undefined && Number.isFinite(Number(v)) ? Number(v) : null;
const text = v => String(v ?? '').slice(0,160);
export function confirmedEntry(fill, signal = null) {
  if(fill?.type!=='filled'||!fill.journal_account_key||!['real','demo'].includes(fill.environment)||!(fill.entry_deal_id||fill.deal)||!fill.quality?.ok)return null;
  return {id:text(fill.journal_account_key)+':'+text(fill.entry_deal_id||fill.deal),accountKey:text(fill.journal_account_key),
    environment:fill.environment,entryDeal:text(fill.entry_deal_id||fill.deal),ticket:text(fill.ticket),symbol:text(fill.symbol),side:text(fill.side),
    currency:text(fill.currency),lots:number(fill.lots),fillPrice:number(fill.price),requestedPrice:number(fill.requested_price),
    filledAt:number(fill.execution_ts),slippagePrice:number(fill.slippage),sl:number(fill.sl),tp:number(fill.tp),initialRisk:number(fill.quality.initial_risk),
    estimatedCosts:number(fill.quality.estimated_cost_reserve),estimatedNetRR:number(fill.quality.net_rr),
    policy:text(fill.quality.policy),signalId:signal?text(signal.signalId):null,
    signalVersion:signal?text(signal.versionId):null,strategyVersion:signal?text(signal.strategyVersion||'closed-mtf-v1'):'manual',timeframe:signal?text(signal.timeframe):null,
    signalEntry:signal?number(signal.entry):null,signalAt:signal?number(signal.generatedAtMs):null,
    source:signal?'signal-linked':'manual-unattributed'};
}
export function appendEntry(rows, entry) {
  if(!entry||rows.some(r=>r.id===entry.id))return rows;
  return [...rows,entry].slice(-2000);
}
export function reconcileEntries(entries, {deals=[],openPositions=null,truncated=false,accountKey,environment}={}) {
  const unique=[...new Map(deals.filter(d=>d?.deal!=null).map(d=>[String(d.deal_id??d.deal),d])).values()];
  const open=new Set((openPositions||[]).map(p=>String(p.position_key??p.ticket??p.position_id)));
  return entries.filter(e=>e.accountKey===accountKey&&e.environment===environment).map(e=>{
    const unknown={...e,status:'UNVERIFIED',net:null,rMultiple:null,exitPrice:null,closedAt:null};
    const start=unique.find(d=>String(d.deal_id??d.deal)===e.entryDeal&&d.entry_kind==='IN');
    if(!(start?.position_key??start?.position_id)||openPositions===null||truncated)return unknown;
    const group=unique.filter(d=>String(d.position_key??d.position_id)===String(start.position_key??start.position_id));
    if(group.some(d=>!['IN','OUT'].includes(d.entry_kind)))return {...unknown,status:'UNSUPPORTED_REVERSAL'};
    // Multiple fills/scale-ins share a position. Do not assign the total P/L
    // to each app entry or invent an allocation of its risk.
    const ins=group.filter(d=>d.entry_kind==='IN'),outs=group.filter(d=>d.entry_kind==='OUT');
    if(ins.length!==1)return {...unknown,status:'MULTI_ENTRY_UNALLOCATED'};
    const incoming=ins.reduce((s,d)=>s+Number(d.volume),0),outgoing=outs.reduce((s,d)=>s+Number(d.volume),0);
    if(open.has(String(start.position_key??start.position_id))||!outs.length||!(incoming>0)||Math.abs(incoming-outgoing)>1e-8)return {...unknown,status:'OPEN_OR_PARTIAL'};
    if(group.some(d=>['profit','raw_commission','raw_swap','raw_fee','price','time','volume'].some(k=>number(d[k])===null)))return {...unknown,status:'UNKNOWN_COSTS'};
    const net=group.reduce((s,d)=>s+Number(d.profit)+Number(d.raw_commission)+Number(d.raw_swap)+Number(d.raw_fee),0);
    const costs=group.reduce((s,d)=>s+Number(d.raw_commission)+Number(d.raw_swap)+Number(d.raw_fee),0);
    return {...e,status:'CLOSED',net,costs,rMultiple:e.initialRisk>0?net/e.initialRisk:null,
      exitPrice:outs.reduce((s,d)=>s+Number(d.price)*Number(d.volume),0)/outgoing,
      closedAt:Math.max(...outs.map(d=>Number(d.time))),exitReason:[...new Set(outs.map(d=>text(d.reason)))].join(';')};
  });
}
export function journalStats(rows) {
  const closed=rows.filter(r=>r.status==='CLOSED'&&number(r.net)!==null);
  const wins=closed.filter(r=>r.net>0),losses=closed.filter(r=>r.net<0);
  const sum=items=>items.reduce((s,r)=>s+r.net,0),net=sum(closed);
  let equity=0,peak=0,maxDrawdown=0,streak=0,maxLossStreak=0;
  for(const row of [...closed].sort((a,b)=>a.closedAt-b.closedAt)){
    equity+=row.net;peak=Math.max(peak,equity);maxDrawdown=Math.max(maxDrawdown,peak-equity);
    streak=row.net<0?streak+1:0;maxLossStreak=Math.max(streak,maxLossStreak);
  }
  return {count:closed.length,unverified:rows.length-closed.length,net,
    winRate:closed.length?wins.length/closed.length:null,
    expectancy:closed.length?net/closed.length:null,averageWin:wins.length?sum(wins)/wins.length:null,
    averageLoss:losses.length?Math.abs(sum(losses)/losses.length):null,
    profitFactor:losses.length?sum(wins)/Math.abs(sum(losses)):null,maxDrawdown,maxLossStreak,
    meanR:closed.length&&closed.every(r=>number(r.rMultiple)!==null)?closed.reduce((s,r)=>s+r.rMultiple,0)/closed.length:null,
    evidence:closed.length<100?'INSUFFICIENT SAMPLE — not proof of an edge':'OBSERVED SAMPLE ONLY — forward/out-of-sample validation still required'};
}
export function journalCsv(rows) {
  const keys=['id','environment','symbol','side','currency','source','signalId','signalVersion','strategyVersion','timeframe','signalAt','signalEntry','filledAt','requestedPrice','fillPrice','slippagePrice','lots','sl','tp','initialRisk','estimatedCosts','estimatedNetRR','policy','status','closedAt','exitPrice','exitReason','costs','net','rMultiple'];
  const cell=v=>'"'+(typeof v==='string'?v.replace(/^[=+\-@\t\r]/,"'$&"):String(v??'')).replace(/"/g,'""')+'"';
  return [keys.join(','),...rows.map(r=>keys.map(k=>cell(r[k])).join(','))].join('\r\n');
}
