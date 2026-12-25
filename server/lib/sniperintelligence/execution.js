import { timingSafeEqual } from 'node:crypto';
import { checkIntelligenceRisk, riskConfig } from './risk.js';
import { finite, positive, timestamp } from './contract.js';

const same=(a,b)=>{const x=Buffer.from(String(a||'')),y=Buffer.from(String(b||''));return x.length>0&&x.length===y.length&&timingSafeEqual(x,y);};
const code=(code,extra={})=>({ok:false,executionAuthorized:false,code,...extra});
const record=(journal,event)=>{if(journal?.append)journal.append(event);};
const modeOf=m=>['PAPER','DEMO','LIVE'].includes(String(m||'').toUpperCase())?String(m).toUpperCase():null;

export function createExecutionGateway({journal,adapter=null,policy={},release={},risk={},killSwitch=()=>false,clock=Date.now,env={},timeoutMs=10000}={}) {
  let busy=false;
  const state=()=>{try{return killSwitch();}catch{return null;}};
  function allowedMode(mode,admin) {
    if(mode==='PAPER')return policy.paperEnabled===true?null:'PAPER_EXECUTION_DISABLED';
    if(release.executionAvailable!==true||release.automaticEntries!==true)return 'RELEASE_EXECUTION_UNAVAILABLE';
    if(mode==='DEMO'&&release.demoExecution!==true)return 'DEMO_RELEASE_UNAVAILABLE';
    if(mode==='LIVE'){
      if(release.realExecution!==true)return 'LIVE_RELEASE_UNAVAILABLE';
      if(!env.SNIPER_LIVE_ADMIN_TOKEN||!same(admin,env.SNIPER_LIVE_ADMIN_TOKEN))return 'ADMIN_AUTHORIZATION_REQUIRED';
    }
    return null;
  }
  async function execute({decision,mode,account,quote,instrument,book,news,positions=[],pending=[],adminAuthorization=null,idempotencyKey=null}={}) {
    const m=modeOf(mode);if(!m)return code('INVALID_OPERATING_MODE');
    if(state()!==false)return code(state()===true?'EMERGENCY_STOP':'KILL_SWITCH_UNVERIFIED');
    if(!decision?.approved||decision.status!=='APPROVED'||!decision.proposal)return code('DUAL_APPROVAL_REQUIRED');
    if(decision.comparison?.ok!==true||decision.risk?.ok!==true||decision.contributions?.conflicting)return code('DUAL_OR_RISK_NOT_APPROVED');
    const blocked=allowedMode(m,adminAuthorization);if(blocked)return code(blocked);
    if(!adapter||typeof adapter.send!=='function'||adapter.mode!==m)return code('EXECUTION_ADAPTER_UNAVAILABLE');
    if(!journal||typeof journal.reserve!=='function'||journal.kind!=='sqlite'&&!(m==='PAPER'&&journal.kind==='memory'))return code('DURABLE_JOURNAL_REQUIRED');
    if(m!=='PAPER'&&(!account||account.trusted!==true||account.mode!==m||!finite(timestamp(account.timestamp??account.at))||clock()-timestamp(account.timestamp??account.at)>60000))return code('BROKER_ACCOUNT_UNVERIFIED');
    if(busy)return code('GATEWAY_BUSY');busy=true;
    const key=decision.proposal.idempotencyKey||decision.proposal.id;
    if(idempotencyKey&&idempotencyKey!==key){busy=false;return code('IDEMPOTENCY_KEY_MISMATCH');}
    try{
      const existing=journal.intent(key);if(existing)return {ok:false,executionAuthorized:false,code:'DUPLICATE_ORDER',intent:existing};
      const checked=checkIntelligenceRisk({proposal:decision.proposal,account,quote,instrument,book,news,positions,pending,seen:[],risk,mode:m,stopped:state(),now:clock()});
      record(journal,{decisionId:decision.id,type:'GATEWAY_RISK',at:clock(),mode:m,risk:checked});
      if(!checked.ok)return code(checked.reason,{risk:checked});
      const reservation=journal.reserve(key,decision.id,{mode:m,proposalId:decision.proposal.id,units:checked.units,notional:checked.notional});
      if(!reservation.created)return code('DUPLICATE_ORDER',{intent:reservation.intent});
      const order={id:key,idempotencyKey:key,decisionId:decision.id,proposalId:decision.proposal.id,symbol:decision.proposal.symbol,direction:decision.proposal.direction,entry:decision.proposal.entry,stopLoss:decision.proposal.stopLoss,takeProfit:decision.proposal.takeProfit,units:checked.units,notional:checked.notional,mode:m,synthetic:m==='PAPER',quote:{bid:quote.bid,ask:quote.ask,roundTripCostPerUnit:quote.roundTripCostPerUnit,slippagePerUnit:quote.slippagePerUnit}};
      record(journal,{decisionId:decision.id,type:'ORDER_INTENT',at:clock(),order});
      if(state()!==false){journal.updateIntent(key,{status:'RECONCILIATION_REQUIRED'});record(journal,{decisionId:decision.id,type:'ORDER_BLOCKED',at:clock(),code:'EMERGENCY_STOP'});return code('EMERGENCY_STOP');}
      const fresh=checkIntelligenceRisk({proposal:decision.proposal,account,quote,instrument,book,news,positions,pending,seen:[],risk,mode:m,stopped:state(),now:clock()});
      if(!fresh.ok||fresh.units<checked.units){journal.updateIntent(key,{status:'REJECTED',reason:fresh.reason||'SIZE_CHANGED'});return code(fresh.reason||'SIZE_CHANGED');}
      let timer;let ack;try{ack=await Promise.race([Promise.resolve().then(()=>adapter.send(order)),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('EXECUTION_TIMEOUT')),timeoutMs);})]);}finally{clearTimeout(timer);}
      if(!ack||ack.id!==key||ack.mode!==m||!['FILLED','PARTIALLY_FILLED','PENDING','REJECTED','UNKNOWN'].includes(ack.status))throw Error('INVALID_ACK');
      if(ack.status==='REJECTED'){journal.updateIntent(key,{status:'REJECTED',reason:ack.reason||'BROKER_REJECTED'});record(journal,{decisionId:decision.id,type:'ORDER_REJECTED',at:clock(),ack});return code(ack.reason||'BROKER_REJECTED',{ack});}
      if(ack.status==='UNKNOWN')throw Error('UNKNOWN_ACK');
      if(['FILLED','PARTIALLY_FILLED'].includes(ack.status)){
        if(!positive(ack.filledUnits)||ack.filledUnits>checked.units||!positive(ack.fillPrice)||ack.status==='FILLED'&&ack.filledUnits!==checked.units||ack.status==='PARTIALLY_FILLED'&&ack.filledUnits>=checked.units)throw Error('INVALID_FILL');
        const drift=Math.abs(ack.fillPrice-order.entry);if(drift/Math.abs(order.entry-order.stopLoss)>riskConfig(risk).maxSlippageR||!finite(ack.fillPrice))throw Error('FILL_SLIPPAGE');
      }
      journal.updateIntent(key,{status:ack.status,ack});record(journal,{decisionId:decision.id,type:'ORDER_ACK',at:clock(),ack});
      return {ok:true,executionAuthorized:true,mode:m,order:{...order,status:ack.status,filledUnits:ack.filledUnits??0,remainingUnits:Math.max(0,checked.units-(ack.filledUnits??0)),fillPrice:ack.fillPrice??null},ack,notice:m==='PAPER'?'Simulated paper fill only; not a broker order.':'Broker-side validation remains authoritative.'};
    }catch(e){if(journal.intent(key))journal.updateIntent(key,{status:'RECONCILIATION_REQUIRED',reason:e?.message==='EXECUTION_TIMEOUT'?'EXECUTION_TIMEOUT':'ACK_UNVERIFIED'});record(journal,{decisionId:decision.id,type:'RECONCILIATION_REQUIRED',at:clock(),reason:e?.message==='EXECUTION_TIMEOUT'?'EXECUTION_TIMEOUT':'ACK_UNVERIFIED'});return code('RECONCILIATION_REQUIRED');}
    finally{busy=false;}
  }
  async function reconcile(key){const intent=journal?.intent?.(key);if(!intent)return code('INTENT_NOT_FOUND');if(!adapter?.reconcile)return code('RECONCILIATION_ADAPTER_UNAVAILABLE');const reply=await adapter.reconcile(key);if(!reply||reply.id!==key||!['FILLED','PARTIALLY_FILLED','PENDING','REJECTED','UNKNOWN'].includes(reply.status))return code('RECONCILIATION_UNVERIFIED');journal.updateIntent(key,{status:reply.status,ack:reply});record(journal,{decisionId:intent.decisionId,type:'ORDER_RECONCILED',at:clock(),ack:reply});return {ok:true,status:reply.status,ack:reply};}
  return {execute,reconcile,allowedMode};
}

export function createPaperAdapter({clock=Date.now}={}) {
  const orders=new Map();return {mode:'PAPER',async send(order){const quote=order.quote||{},side=order.direction==='BUY'?quote.ask:quote.bid,fillPrice=positive(side)?side:order.entry;const costs=(quote.roundTripCostPerUnit||0)+(quote.slippagePerUnit||0)*2;const ack={id:order.id,mode:'PAPER',status:'FILLED',filledUnits:order.units,fillPrice,costs:costs*order.units,synthetic:true,at:clock()};orders.set(order.id,ack);return ack;},async reconcile(id){return orders.get(id)||{id,mode:'PAPER',status:'UNKNOWN',synthetic:true};}};
}
