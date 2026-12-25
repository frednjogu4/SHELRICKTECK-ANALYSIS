import { atr } from '../indicators.js';
import { direction, finite, positive, seconds, timestamp } from './contract.js';

export function normalizeCandles(raw, { granularitySec = null, now = Date.now(), allowCurrent = false } = {}) {
  if (!Array.isArray(raw) || raw.length > 2000) return { candles:[], rejected:'INVALID_CANDLE_ARRAY' };
  const rows = [];
  for (const c of raw) {
    const t = seconds(c?.time ?? c?.t ?? c?.epoch), o = c?.open ?? c?.o, h = c?.high ?? c?.h, l = c?.low ?? c?.l, cl = c?.close ?? c?.c;
    if (t === null || ![o,h,l,cl].every(positive) || h < Math.max(o,cl) || l > Math.min(o,cl) || h < l || (c.volume != null && (!finite(c.volume) || c.volume < 0))) return { candles:[], rejected:'INVALID_OHLC' };
    if (rows.length && t <= rows[rows.length-1].time) return { candles:[], rejected:'UNORDERED_CANDLES' };
    rows.push({ time:t, open:o, high:h, low:l, close:cl, volume:finite(c.volume)?c.volume:null, closed:c.closed === true ? true : c.closed === false ? false : null });
  }
  const spacing = granularitySec || (rows.length>1 ? rows[1].time-rows[0].time : null);
  if (!positive(spacing)) return { candles:[], rejected:'TIMEFRAME_REQUIRED' };
  if (rows.some((c,i)=>i>0 && c.time-rows[i-1].time !== spacing)) {
    for(let i=1;i<rows.length;i++) if(rows[i].time-rows[i-1].time!==spacing) rows[i].gapBefore=true;
  }
  const at = (now>1e11?now/1000:now);
  const closed = rows.filter(c=>c.closed !== false && (allowCurrent || c.time+spacing <= at));
  return { candles:closed, rejected:null, spacing };
}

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
export function orderBook(book, now=Date.now(), maxAgeMs=15000) {
  if (!book || !Array.isArray(book.bids) || !Array.isArray(book.asks)) return { available:false, reason:'ORDER_BOOK_UNAVAILABLE', visible:false };
  const at=timestamp(book.timestamp ?? book.at);
  if (at===null || at>now+1000 || now-at>maxAgeMs) return { available:false, reason:'ORDER_BOOK_STALE', visible:false };
  const rows=side=>side.filter(r=>Array.isArray(r)&&r.length>=2&&positive(r[0])&&positive(r[1])).slice(0,100);
  const bids=rows(book.bids),asks=rows(book.asks);
  if (!bids.length||!asks.length) return { available:false, reason:'ORDER_BOOK_EMPTY', visible:false };
  const bid=Math.max(...bids.map(r=>r[0])),ask=Math.min(...asks.map(r=>r[0]));
  if (bid>=ask) return { available:false, reason:'CROSSED_ORDER_BOOK', visible:false };
  const bidDepth=bids.reduce((s,r)=>s+r[1],0),askDepth=asks.reduce((s,r)=>s+r[1],0),total=bidDepth+askDepth;
  const clusters=[...bids,...asks].filter(r=>r[1]>=Math.max(bidDepth,askDepth)/Math.max(bids.length,asks.length)*3).map(r=>({price:r[0],quantity:r[1]}));
  return { available:true, visible:true, timestamp:at, bid, ask, spread:ask-bid, bidDepth, askDepth, totalDepth:total, imbalance:total?(bidDepth-askDepth)/total:0,
    concentration:total?Math.max(...bids.map(r=>r[1]),...asks.map(r=>r[1]))/total:null, largeOrders:clusters, volumeClusters:clusters,
    gaps: [...bids,...asks].sort((a,b)=>a[0]-b[0]).slice(1).map((r,i,all)=>({ from:all[i-1]?.[0] ?? null, to:r[0] })).filter(g=>g.from!==null),
    note:'Displayed liquidity only; it can disappear and is not executed volume.' };
}
export function marketSession(inst, now=Date.now()) {
  if (inst?.session && ['OPEN','CLOSED','BREAK','UNKNOWN'].includes(String(inst.session).toUpperCase())) return { status:String(inst.session).toUpperCase(), source:inst.sessionSource || 'provided', timestamp:timestamp(inst.sessionAt) };
  const c=String(inst?.category || inst?.c || '').toLowerCase();
  if (['crypto','synthetics'].includes(c)) return { status:'OPEN', source:'typical-24-7', timestamp:now };
  if (['forex','commodities','metals'].includes(c)) { const d=new Date(now),day=d.getUTCDay(),h=d.getUTCHours(); if (day===6 || day===0&&h<22 || day===5&&h>=22) return {status:'CLOSED',source:'typical-calendar',timestamp:now}; if (h===21&&day>=1&&day<=5) return {status:'BREAK',source:'typical-calendar',timestamp:now}; return {status:'OPEN',source:'typical-calendar',timestamp:now}; }
  return { status:'UNKNOWN', source:'not-configured', timestamp:null };
}
