import {sniperSignalEvidence} from './moduleevidence.js';

// Review data only: never produces an order payload or execution authorization.
export function prepareSniperManualReview({identity={},account={},signal=null,symbol='',emergency=false,local=false,now=Date.now()}={}) {
  const fail=reason=>({ok:false,reason,orderAuthorized:false});
  if(emergency)return fail('Emergency stop is latched. Review cannot clear it.');
  if(!local||identity.connected!==true||!identity.authKey||!identity.currency||!identity.accountId||!['demo','real'].includes(identity.environment))return fail('A fresh, verified local broker account is required.');
  if(identity.broker!=='mt5'||!account.journal_account_key)return fail('A verified MT5 account binding is required for this review.');
  if(!symbol||signal?.symbol!==symbol)return fail('Select a setup whose symbol matches the reviewed analysis.');
  const evidence=sniperSignalEvidence(signal,{now});
  if(!evidence.ok)return fail(evidence.reason);
  if(signal.source!=='Exness MT5 local candles'||signal.fallback)return fail('Review requires connected Exness-candle analysis, not a fallback venue.');
  const fields={symbol,side:signal.signal,entry:signal.entry,sl:signal.stop_loss,tp:signal.tp1,candle:signal.latest_candle_time};
  return {ok:true,orderAuthorized:false,environment:identity.environment,accountMasked:identity.accountId,currency:identity.currency,
    ...fields,checkedAt:now,scope:JSON.stringify([identity.authKey,account.journal_account_key,identity.environment,identity.currency,identity.accountId,fields]),
    reason:'Review only. Every REAL order requires separate manual confirmation in MT5; app-side REAL execution remains blocked. Missing news/risk evidence is not waived.'};
}
export function confirmSniperManualReview(before,after){
  return before?.ok===true&&after?.ok===true&&before.scope===after.scope&&after.checkedAt>=before.checkedAt&&after.checkedAt-before.checkedAt<=30000;
}
