// Read-only projection. Never accepts a quote, account, risk override or order command.
export function renderMarketEvidence(document,model,timeframe='M1',now=Date.now()) {
 const rows=document.querySelector('#market-evidence-rows'),status=document.querySelector('#market-evidence-status');
 if(!rows||!status)return;
 const node=(tag,text)=>{const n=document.createElement(tag);n.textContent=text;return n;};
 const available=model&&Number.isFinite(model.updatedAt)&&model.updatedAt<=now&&now-model.updatedAt<=10000;
 status.textContent=available?'Research evaluation current · DEMO NOT CONNECTED · REAL READ-ONLY':'UNAVAILABLE / NOT YET EVALUATED — no executable signal';
 const symbols=model?.symbols||['XAUUSD','EURUSD','GBPUSD','USDJPY','GBPJPY','NAS100','US30','GER40','BTCUSD'];
 const signals=available?model.signals||[]:[];
 rows.replaceChildren(...symbols.map(symbol=>{
  const signal=signals.find(s=>s.symbol===symbol&&s.timeframe===timeframe),tr=document.createElement('tr');
  const valid=signal?.evidence?.valid&&signal.validUntil!==null&&signal.validUntil>=now;
  const direction=valid?signal.direction:'WAIT';
  const num=n=>Number.isFinite(n)?String(Number(n.toPrecision(7))):'—';
  const label=signal?.synthetic?'SIMULATED DATA':signal?'PROVIDER PAYLOAD / NOT BROKER AUTHORITY':'UNAVAILABLE';
  const reasons=!available?'Waiting for current runtime evidence':!signal?'No evaluated instrument/timeframe':signal.rejectionReasons?.length?signal.rejectionReasons.join(' · '):!valid?'Canonical plan expired or incomplete':'Research plan only; no DEMO execution authority';
  tr.append(node('td',symbol+' / '+timeframe),node('td',direction),node('td',label),node('td',valid?num(signal.entry)+' / '+num(signal.stopLoss):'—'),node('td',valid?[signal.tp1,signal.tp2,signal.tp3].map(num).join(' / '):'—'));
  const reason=document.createElement('td');reason.append(node('span',reasons));
  if(signal?.indicators){const detail=document.createElement('details'),pre=node('pre',JSON.stringify({candleTimestamp:signal.candleTimestamp,confidence:signal.confidenceScore,confidenceMeaning:signal.confidenceMeaning,indicators:signal.indicators,alignment:signal.timeframeAlignment,invalidation:signal.invalidationConditions},null,2));detail.append(node('summary','Closed-candle supporting evidence'),pre);reason.append(detail);}
  tr.append(reason);return tr;
 }));
}
