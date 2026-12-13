/* A signal's display lifetime is not broker execution authority. Never renew a
 * reading from the render clock, infer a side from price, or rewrite its side. */
export function signalTime(value) {
  if(!['number','string'].includes(typeof value)||value==='')return null;
  const n=typeof value==='string'&&!/^\d+(\.\d+)?$/.test(value)?Date.parse(value):Number(value);
  const ms=n<1e11?n*1000:n;
  return Number.isFinite(ms)&&ms>0&&ms<=8640000000000000?ms:null;
}
export function signalTimeframe(value='5m') {
  const raw=String(value).trim();
  const prefix=/^([MHD])(\d+)$/i.exec(raw),suffix=/^(\d+)([mhd])$/i.exec(raw);
  if(prefix)return prefix[1].toUpperCase()+prefix[2];
  if(suffix)return suffix[2].toUpperCase()+suffix[1];
  return /MTF/i.test(raw)?'M5':raw||'UNKNOWN';
}
export function createSignalLease(reading={}) {
  const generatedAtMs=signalTime(reading.generatedAtMs??reading.ts??reading.updatedAt);
  const timeframe=signalTimeframe(reading.timeframe??reading.tf??'5m');
  const match=/^([MHD])(\d+)$/.exec(timeframe);
  const interval=match?Number(match[2])*({M:60000,H:3600000,D:86400000}[match[1]]):null;
  const supplied=signalTime(reading.expiresAtMs);
  // Five minutes is the maximum entry window, not a promise of accuracy.
  const expiry=generatedAtMs&&interval?generatedAtMs+Math.min(interval,300000):null;
  const expiresAtMs=supplied&&expiry?Math.min(supplied,expiry):expiry;
  const direction=['BUY','SELL'].includes(reading.signal)?reading.signal:null;
  const source=String(reading.data_source||reading.source||'').trim();
  const daily=/daily|yahoo/i.test(source)||/^D\d+$/.test(timeframe)||/daily|\b\d+d\b/i.test(String(reading.timeframe??reading.tf??''));
  const price=v=>typeof v==='number'||(typeof v==='string'&&v.trim())?Number(v):NaN;
  const entry=price(reading.entry),stop=price(reading.stop_loss),target=price(reading.tp1);
  const ordered=direction==='BUY'?stop<entry&&entry<target:target<entry&&entry<stop;
  const complete=[entry,stop,target].every(n=>Number.isFinite(n)&&n>0)&&ordered;
  return Object.freeze({id:JSON.stringify([reading.signalId??null,reading.revision??null,reading.symbol,direction,timeframe,generatedAtMs,entry,stop,target,source]),symbol:String(reading.symbol||''),direction,timeframe,source,generatedAtMs,expiresAtMs,
    strength:!['number','string'].includes(typeof reading.confidence)||String(reading.confidence).trim()===''||!Number.isFinite(Number(reading.confidence))||Number(reading.confidence)<0||Number(reading.confidence)>100?null:Number(reading.confidence),
    complete:complete&&!!source&&!reading.error&&!['INCOMPLETE','CONTEXT_ONLY'].includes(reading.analysis_status)&&!daily,entry,stop,target});
}
export function signalLeaseState(lease,{nowMs=Date.now(),latestDirection=lease?.direction,symbol=lease?.symbol,intendedSide=lease?.direction}={}) {
  const blocked=(status,reason)=>({valid:false,status,reason,remainingSec:0,countdown:status});
  if(!lease?.direction)return blocked('CONTEXT','No directional entry signal.');
  if(!lease.generatedAtMs||!lease.expiresAtMs||!Number.isFinite(nowMs))return blocked('UNKNOWN','Signal generation/expiry time is unavailable. Refresh analysis.');
  if(lease.generatedAtMs>nowMs)return blocked('UNKNOWN','Signal generation time is in the future.');
  if(lease.expiresAtMs<=nowMs)return blocked('EXPIRED','Entry window expired. Refresh analysis; no order is authorized.');
  if(symbol!==lease.symbol||intendedSide!==lease.direction||latestDirection!==lease.direction)return blocked('INVALIDATED','Symbol or direction changed. The original signal cannot be executed.');
  if(!lease.complete)return blocked('INCOMPLETE','No complete, source-matched intraday trade plan.');
  const remainingSec=Math.ceil((lease.expiresAtMs-nowMs)/1000);
  return {valid:true,status:'ACTIVE',remainingSec,countdown:String(Math.floor(remainingSec/60)).padStart(2,'0')+':'+String(remainingSec%60).padStart(2,'0'),reason:'Display entry window only; independent broker, quote, permission and risk checks still required.'};
}
export function entryTimeText(value) {
  const ms=signalTime(value);
  return ms?new Date(ms).toISOString().replace('T',' ').replace(/\.\d{3}Z$/,' UTC'):'Unknown';
}
