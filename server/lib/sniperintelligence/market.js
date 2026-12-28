import { atr } from '../indicators.js';
import { direction, finite, timestamp } from './contract.js';
import { bookEvidence } from './sources.js';
export { normalizeCandles } from './candles.js';

export function swings(candles, span = 2, until = candles.length-1) {
  const out = [];
  for (let i=span;i<=until-span;i++) {
    const c=candles[i]; let high=true,low=true;
    for (let j=i-span;j<=i+span;j++) if (j!==i) {
      if (candles[j].high>=c.high) high=false;
      if (candles[j].low<=c.low) low=false;
    }
    if (high) out.push({ kind:'HIGH', index:i, time:c.time, price:c.high, confirmedIndex:i+span, confirmedAt:candles[i+span].time });
    if (low) out.push({ kind:'LOW', index:i, time:c.time, price:c.low, confirmedIndex:i+span, confirmedAt:candles[i+span].time });
  }
  return out.sort((a,b)=>a.index-b.index || a.kind.localeCompare(b.kind));
}

export function trendFromSwings(points) {
  const highs=points.filter(p=>p.kind==='HIGH'), lows=points.filter(p=>p.kind==='LOW');
  const h=highs.at(-1), hp=highs.at(-2), l=lows.at(-1), lp=lows.at(-2);
  if (!h||!hp||!l||!lp) return { direction:null, label:'UNKNOWN', highs, lows };
  if (h.price>hp.price && l.price>lp.price) return { direction:'BUY', label:'HH_HL', highs, lows };
  if (h.price<hp.price && l.price<lp.price) return { direction:'SELL', label:'LH_LL', highs, lows };
  return { direction:null, label:'RANGE', highs, lows };
}

export function higherTrend(value) {
  if (typeof value === 'string') return direction(value);
  if (value && typeof value === 'object' && !Array.isArray(value)) return direction(value.direction ?? value.trend ?? value.bias);
  return null;
}
export function trendFromCandles(candles, span=2) { return trendFromSwings(swings(candles,span)); }
export function atrAt(candles, index=candles.length-1) { return index>=14 ? atr(candles.slice(Math.max(0,index-59),index+1),14) : null; }
export function median(values) { const a=values.filter(finite).sort((x,y)=>x-y); return a.length ? (a.length%2 ? a[(a.length-1)/2] : (a[a.length/2-1]+a[a.length/2])/2) : null; }
export function volumeAt(candles,index,window=20) {
  const c=candles[index]; if (!c || !finite(c.volume)) return { available:false, value:null, baseline:null, ratio:null, note:'Volume unavailable; displayed order-book liquidity is not executed volume.' };
  const prior=candles.slice(Math.max(0,index-window),index).map(x=>x.volume).filter(finite);
  const baseline=prior.length>=5 ? prior.reduce((a,b)=>a+b,0)/prior.length : null;
  return { available:true, value:c.volume, baseline, ratio:baseline>0?c.volume/baseline:null, note:baseline===null?'Insufficient volume baseline.':'Executed or provider-reported candle volume; not displayed order-book depth.' };
}
export function orderBook(book, now=Date.now(), maxAgeMs=15000, options={}) { return bookEvidence(book, now, { ...options, maxAge: maxAgeMs }); }
export function marketSession(inst, now=Date.now()) {
  if (inst?.session && ['OPEN','CLOSED','BREAK','UNKNOWN'].includes(String(inst.session).toUpperCase())) return { status:String(inst.session).toUpperCase(), source:inst.sessionSource || 'provided', timestamp:timestamp(inst.sessionAt) };
  const c=String(inst?.category || inst?.c || '').toLowerCase();
  if (['crypto','synthetics'].includes(c)) return { status:'OPEN', source:'typical-24-7', timestamp:now };
  if (['forex','commodities','metals'].includes(c)) { const d=new Date(now),day=d.getUTCDay(),h=d.getUTCHours(); if (day===6 || day===0&&h<22 || day===5&&h>=22) return {status:'CLOSED',source:'typical-calendar',timestamp:now}; if (h===21&&day>=1&&day<=5) return {status:'BREAK',source:'typical-calendar',timestamp:now}; return {status:'OPEN',source:'typical-calendar',timestamp:now}; }
  return { status:'UNKNOWN', source:'not-configured', timestamp:null };
}
