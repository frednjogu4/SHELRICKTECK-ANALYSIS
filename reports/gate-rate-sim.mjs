/* Gate-rate simulation (analysis only; no network, no orders).
 * Runs the real signal engine (runDeterministicAnalysis -> localDecision) over synthetic
 * EUR/USD-like markets (~0.6% daily volatility, trend 0-1%/day) built from ONE 1-minute path
 * aggregated to 5m/15m/1h so the frames are consistent, and counts BUY/SELL vs WAIT and
 * which signal gates blocked. Synthetic data: it shows how the rules behave, not live results.
 * Run from the repository root of an up-to-date checkout:  node reports/gate-rate-sim.mjs */
import { runDeterministicAnalysis } from '../server/lib/analyzer.js';
import { localDecision } from '../server/lib/localdecision.js';
let seed = 1; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const gauss = () => { let u = 0, v = 0; while (!u) u = rnd(); v = rnd(); return Math.sqrt(-2*Math.log(u))*Math.cos(2*Math.PI*v); };
// one underlying 1-minute path, aggregated to 5m/15m/1h so the frames agree
function market(drift, vol, n1 = 60*24*12) {
  const end = Math.floor(Date.UTC(2026,11,29,15,0,0)/1000/3600)*3600; let p = 1.1; const m1 = [];
  for (let i = 0; i < n1; i++) { const o = p; let h = o, l = o; for (let k=0;k<4;k++){ p *= 1 + drift + vol*gauss(); h=Math.max(h,p); l=Math.min(l,p);} m1.push({ time: end - (n1 - i)*60, open:o, high:h, low:l, close:p, volume: 100 }); }
  const agg = (sec, keep) => { const out = []; for (const c of m1) { const t = Math.floor(c.time/sec)*sec, last = out.at(-1); if (last && last.time === t) { last.high=Math.max(last.high,c.high); last.low=Math.min(last.low,c.low); last.close=c.close; } else out.push({ ...c, time: t }); } return out.slice(-keep); };
  return { m1: m1.slice(-120), m5: agg(300,120), m15: agg(900,240), h1: agg(3600,120) };
}

const perDay = (pct) => pct/100/(1440*4);           // drift per sub-step
const VOL = 0.6/100/Math.sqrt(1440*4);              // ≈0.6% daily volatility
const sets = { 'no trend (0%/day)':0, 'trend 0.2%/day':0.2, 'trend 0.5%/day':0.5, 'trend 1.0%/day':1.0 };
const allGates = {};
for (const [name, pct] of Object.entries(sets)) {
  const tally = {}, gates = {}, N = 200; let mtfAgree = 0;
  for (let i = 0; i < N; i++) {
    const dir = i % 2 ? 1 : -1; const m = market(perDay(pct)*dir, VOL);
    const det = runDeterministicAnalysis('EUR/USD', m, { current: true });
    if (/CONFIRMED/.test(det.mtfSignal||'')) mtfAgree++;
    const dec = localDecision(det); const s = dec.signal; tally[s]=(tally[s]||0)+1;
    for (const f of (dec.gates?.failed||[])) { gates[f.gate+':'+f.code]=(gates[f.gate+':'+f.code]||0)+1; }
  }
  console.log(name.padEnd(20), 'signals', JSON.stringify(tally), '| timeframes agreed', mtfAgree+'/'+N);
  console.log('    gates that blocked:', Object.entries(gates).sort((a,b)=>b[1]-a[1]).map(([g,n])=>g+' '+n).join(', '));
}
