/* Durable pre-charge before paid requests. Single-process local ledger, not
   a provider billing guarantee or a distributed quota service. */
export const AI_CALL_RESERVE_USD = 0.5;
export async function budgetedAiCall({store, config, model, endpoint, engine, session, promptBytes=0}, send) {
  const cap=config?.dailyBudgetUsd, stats=store.statsToday('local');
  if (!Number.isFinite(cap) || cap<=0 || !Number.isFinite(stats.cost) || stats.cost<0
      || stats.cost+AI_CALL_RESERVE_USD>cap+1e-9 || promptBytes>16000) {
    throw Object.assign(new Error('AI budget unavailable or exhausted; technical analysis remains available.'),{code:'ai_budget_blocked'});
  }
  // Synchronous pre-charge prevents concurrent requests or a process restart
  // from spending the same allowance. Unknown/timeout billing retains reserve.
  const row=store.recordUsage({user:'local',session,model,endpoint,engine,cost:AI_CALL_RESERVE_USD,tokens_in:0,tokens_out:0,billing:'reserved_or_unknown'});
  store.flush?.();
  const result=await send();
  const input=result.tokens_in, output=result.tokens_out;
  if(Number.isFinite(input)&&input>=0&&Number.isFinite(output)&&output>=0){
    // Conservative common upper tariff, not a claim of exact provider billing.
    // Failed/unknown invoices stay reserved rather than fabricated as zero.
    row.cost=Math.max(0.0001,(input*15+output*75)/1e6+0.02);
    row.tokens_in=input;row.tokens_out=output;row.billing='conservative_estimate';
    store.flush?.();
  }
  return result;
}
