/** Sniper Command Centre: pure, account-isolated paper validation. No broker or I/O. */
export const COMMAND_TIMEFRAMES = Object.freeze(['D1','H4','H2','H1','M30','M15','M5','M1']);
export const COMMAND_TF_LABELS = Object.freeze({D1:'1D',H4:'4H',H2:'2H',H1:'1H',M30:'30M',M15:'15M',M5:'5M',M1:'1M'});
export const COMMAND_QUOTE_MS = 15_000;
const object = v => !!v && typeof v === 'object' && !Array.isArray(v);
const number = v => typeof v === 'number' && Number.isFinite(v);
const positive = v => number(v) && v > 0;
const nonnegative = v => number(v) && v >= 0;
const round = (v, places = 2) => Number(v.toFixed(places));
const symbolOk = s => typeof s === 'string' && /^[A-Z0-9][A-Z0-9/._-]{0,23}$/.test(s);

/** Never turn a stale timestamp or a missing quote into a current price. */
export function commandQuote(raw, now = Date.now()) {
  const q = object(raw) ? raw : {};
  const rawAt = q.at ?? q.time_msc ?? q.time;
  const at = positive(rawAt) ? (rawAt < 1e11 ? rawAt * 1000 : rawAt) : null;
  const bid = positive(q.bid) ? q.bid : null, ask = positive(q.ask) ? q.ask : null;
  const pair = bid !== null && ask !== null && ask >= bid;
  const price = positive(q.price) ? q.price : pair ? (bid + ask) / 2 : null;
  const age = at === null ? null : now - at;
  const declared = String(q.freshness ?? q.state ?? '').toUpperCase();
  const state = at === null || price === null ? 'UNAVAILABLE' : age < 0 || age > COMMAND_QUOTE_MS || declared === 'STALE' || declared === 'DELAYED' || declared === 'CLOSED' ? 'STALE' : declared === 'UNAVAILABLE' ? 'UNAVAILABLE' : 'LIVE';
  const source = typeof q.sourceLabel === 'string' && q.sourceLabel.trim() ? q.sourceLabel.trim().slice(0, 100) : typeof q.source === 'string' && q.source.trim() ? q.source.trim().slice(0, 100) : '';
  return { state, at, age, price: state === 'LIVE' ? price : null, bid: state === 'LIVE' && pair ? bid : null, ask: state === 'LIVE' && pair ? ask : null, source, spread: state === 'LIVE' && pair ? ask - bid : null };
}

/** Explicit USD round-trip costs. An absent field is never interpreted as zero. */
export function validateCommandCosts(raw) {
  const c = object(raw) ? raw : {};
  const errors = [];
  for (const [key, label] of [['spreadPips','Spread'],['slippagePips','Slippage'],['commissionPerLot','Commission'],['otherCosts','Other transaction costs']]) {
    if (!nonnegative(c[key]) || c[key] > 100000) errors.push(`${label} must be explicitly entered as a number from 0 to 100000.`);
  }
  if (c.acknowledged !== true) errors.push('Confirm that these are the costs for this instrument and account scope.');
  if (errors.length) return { ok:false, errors, value:null };
  return { ok:true, errors:[], value:{spreadPips:c.spreadPips,slippagePips:c.slippagePips,commissionPerLot:c.commissionPerLot,otherCosts:c.otherCosts,acknowledged:true} };
}

/** USD fixed other costs + USD commission per lot, round turn. Historical cost models without otherCosts remain unchanged. */
export function commandFixedCosts(lots, costs) {
  if (!positive(lots) || !object(costs) || !nonnegative(costs.commissionPerLot)) return null;
  const other = costs.otherCosts === undefined ? 0 : costs.otherCosts;
  if (!nonnegative(other)) return null;
  return round(round(lots * costs.commissionPerLot) + other);
}

/** Contract fields must come from the instrument specification; no assumed currency conversion. */
export function commandRisk(input) {
  const i = object(input) ? input : {}, e = [];
  const side = i.side === 'BUY' || i.side === 'SELL' ? i.side : null;
  if (!side) e.push('Choose BUY or SELL before sizing.');
  if (!positive(i.entry) || !positive(i.stop) || !positive(i.target)) e.push('Entry, stop and target must all be positive.');
  if (side && positive(i.entry) && positive(i.stop) && positive(i.target) && (side === 'BUY' ? !(i.stop < i.entry && i.target > i.entry) : !(i.stop > i.entry && i.target < i.entry))) e.push('Stop and target must be on opposite sides of entry for this direction.');
  if (!positive(i.balance)) e.push('A positive virtual balance is required.');
  if (!positive(i.riskPct) || i.riskPct < 0.01 || i.riskPct > 5) e.push('Risk percentage must be from 0.01 to 5.');
  const spec = object(i.spec) ? i.spec : {};
  if (!positive(spec.units) || !positive(spec.pip) || !positive(spec.conversion)) e.push('Instrument units, pip size and a verified USD conversion are required.');
  const step = i.step === undefined ? 0.01 : i.step, min = i.min === undefined ? 0.01 : i.min, max = i.max === undefined ? 100 : i.max;
  if (!positive(step) || !positive(min) || !positive(max) || min > max) e.push('Instrument size step, minimum and maximum must be valid.');
  const costs = validateCommandCosts(i.costs);
  if (!costs.ok) e.push(...costs.errors);
  if (e.length) return {ok:false,errors:e,value:null};
  const c = costs.value, distance = Math.abs(i.entry - i.stop), reward = Math.abs(i.target - i.entry);
  const moneyRisk = i.balance * i.riskPct / 100;
  const priceCost = (c.spreadPips + 2 * c.slippagePips) * spec.pip;
  const riskPerLot = (distance + priceCost) * spec.units * spec.conversion + c.commissionPerLot;
  const available = moneyRisk - c.otherCosts;
  if (available <= 0 || riskPerLot <= 0) return {ok:false,errors:['Fixed costs equal or exceed the available risk budget.'],value:null};
  const raw = Math.min(available / riskPerLot, max), steps = Math.floor((raw + 1e-9) / step), lots = round(steps * step, 8);
  if (lots < min) return {ok:false,errors:[`The risk budget allows less than the instrument minimum of ${min} lots; size was not rounded up.`],value:null};
  const fixed = commandFixedCosts(lots,c);
  const loss = round(distance * lots * spec.units * spec.conversion + priceCost * lots * spec.units * spec.conversion + fixed);
  const gain = round(reward * lots * spec.units * spec.conversion - priceCost * lots * spec.units * spec.conversion - fixed);
  return {ok:true,errors:[],value:{lots,riskUsd:loss,rewardUsd:gain,costsUsd:round(priceCost * lots * spec.units * spec.conversion + fixed),budgetUsd:round(moneyRisk),grossRR:reward / distance,netRR:loss > 0 ? gain / loss : null,capped:raw < available / riskPerLot}};
}

/** Paper scenario validation shared by browser and server; never creates a financial transaction. */
export function validateCommandPaper(input, now = Date.now()) {
  const p = object(input) ? input : {}, errors = [];
  if (!symbolOk(p.symbol)) errors.push('Choose a valid instrument.');
  if (!COMMAND_TIMEFRAMES.includes(p.timeframe)) errors.push('Choose a supported timeframe.');
  if (!['BUY','SELL','WAIT'].includes(p.side)) errors.push('Direction must be BUY, SELL or WAIT.');
  if (p.side === 'WAIT') return {ok:false,errors:['WAIT is an analysis only; no paper scenario is created.'],value:null};
  if (!positive(p.entry) || !positive(p.stop) || !positive(p.target)) errors.push('Entry, stop and target must be positive.');
  if (p.side === 'BUY' && positive(p.entry) && positive(p.stop) && positive(p.target) && !(p.stop < p.entry && p.entry < p.target)) errors.push('BUY requires stop below entry and target above entry.');
  if (p.side === 'SELL' && positive(p.entry) && positive(p.stop) && positive(p.target) && !(p.target < p.entry && p.entry < p.stop)) errors.push('SELL requires target below entry and stop above entry.');
  if (!positive(p.lots) || p.lots > 100 || Math.abs(p.lots / 0.01 - Math.round(p.lots / 0.01)) > 1e-7) errors.push('Size must be 0.01 to 100 lots in 0.01 increments.');
  if (p.entryMode !== 'MARKET' && p.entryMode !== 'LEVEL') errors.push('Choose market entry or wait for an entry level.');
  if (!positive(p.expiryHours) || p.expiryHours < 1 || p.expiryHours > 720) errors.push('Expiry must be from 1 to 720 hours.');
  const quote = commandQuote(p.quote,now);
  if (quote.state !== 'LIVE') errors.push('A verified quote no older than 15 seconds is required; no stale or synthetic price can create a paper scenario.');
  if (quote.state === 'LIVE' && p.entryMode === 'MARKET' && positive(p.entry) && Math.abs(p.entry - quote.price) / quote.price > 0.002) errors.push('Market entry must match the current verified price (within 0.2%).');
  const cost = validateCommandCosts(p.costs);
  if (!cost.ok) errors.push(...cost.errors);
  if (errors.length) return {ok:false,errors:[...new Set(errors)],value:null};
  return {ok:true,errors:[],value:{symbol:p.symbol,timeframe:p.timeframe,side:p.side,entry:p.entry,stop:p.stop,target:p.target,lots:p.lots,entryMode:p.entryMode,expiryHours:p.expiryHours,quote,costs:cost.value}};
}

/** Observed levels only; when price is unavailable, last state stays intact. */
export function commandTarget(direction, entry, stop, target, rawQuote, now = Date.now()) {
  const q = commandQuote(rawQuote,now);
  if (!['BUY','SELL'].includes(direction) || !positive(entry) || !positive(stop) || !positive(target)) return 'UNAVAILABLE';
  if (q.state !== 'LIVE') return 'NO_QUOTE';
  const p = q.price, buy = direction === 'BUY';
  if (buy ? p <= stop : p >= stop) return 'STOP_REACHED';
  if (buy ? p >= target : p <= target) return 'TARGET_REACHED';
  if (buy ? p >= entry : p <= entry) return 'ENTRY_REACHED';
  return 'WAITING';
}
