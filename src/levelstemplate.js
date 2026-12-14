/* Order-ticket SL/TP risk template (manual trading aid).
 *
 * When the live analysis has no confirmed setup for the side the trader picked, the
 * ticket still needs a broker-side stop-loss and take-profit before the local MT5
 * bridge will preview an order. This builds those two levels from the market's own
 * volatility (the ATR unit the deterministic analysis already used) and the trader's
 * chosen side. It is a sizing/protection aid, NOT a signal: it never picks a
 * direction, never places anything, and every order still needs the bridge preview
 * (caps, net reward:risk, spread, fees) and the trader's explicit confirmation.
 *
 * Distances: stop 1.5 ATR, TP1 2.5R, TP2 4R. TP1 sits above the bridge's 2.0 net
 * reward:risk floor so normal spread/slippage/fee reserves do not refuse it outright;
 * the bridge still decides with live broker numbers.
 */
export const TEMPLATE_STOP_ATR = 1.5;
export const TEMPLATE_TP1_R = 2.5;
export const TEMPLATE_TP2_R = 4;

const num = (v) => (v == null || v === '' || typeof v === 'boolean' ? NaN : Number(v));
const pos = (v) => Number.isFinite(v) && v > 0;

/**
 * ATR unit behind a scan reading (server/lib/localdecision.js contract):
 *  - confirmed BUY/SELL: stop = entry ∓ 1.5·ATR  → unit = |entry − stop| / 1.5
 *  - WAIT/lean:          stop = entry − ATR, tp1 = entry + ATR → unit = |entry − stop|,
 *                        cross-checked against |tp1 − entry| so a reading of another
 *                        shape is never misread as volatility.
 * Returns null when the reading does not carry a verifiable unit.
 */
export function atrUnitFromReading(sig) {
  if (!sig || typeof sig !== 'object' || sig.error) return null;
  if (Number.isFinite(num(sig.atr_unit)) && num(sig.atr_unit) > 0) return num(sig.atr_unit);
  const entry = num(sig.entry), sl = num(sig.stop_loss), tp1 = num(sig.tp1);
  if (!pos(entry) || !pos(sl)) return null;
  const dist = Math.abs(entry - sl);
  if (!(dist > 0)) return null;
  const signal = String(sig.signal || '').toUpperCase();
  if (signal === 'BUY' || signal === 'SELL') return dist / 1.5;
  if (!pos(tp1)) return null;
  const up = Math.abs(tp1 - entry);
  if (!(up > 0) || Math.abs(up - dist) > dist * 0.02) return null;
  return dist;
}

/**
 * Template levels for `side` around `entry` using `unit` (ATR, price units).
 * Returns {sl,tp1,tp2,rr1,rr2,stopDistance} rounded to `digits`, or null if inputs are invalid.
 */
export function riskTemplateLevels({ side, entry, unit, digits = 5 }) {
  const s = String(side || '').toUpperCase();
  const e = num(entry), u = num(unit);
  if ((s !== 'BUY' && s !== 'SELL') || !pos(e) || !pos(u)) return null;
  const d = Number.isInteger(digits) && digits >= 0 && digits <= 10 ? digits : 5;
  const dir = s === 'BUY' ? 1 : -1;
  const stop = TEMPLATE_STOP_ATR * u;
  const round = (v) => Number(v.toFixed(d));
  const sl = round(e - dir * stop), tp1 = round(e + dir * stop * TEMPLATE_TP1_R), tp2 = round(e + dir * stop * TEMPLATE_TP2_R);
  if (!(sl > 0) || !(tp1 > 0) || !(tp2 > 0)) return null;
  // Rounding must not collapse or invert either side of the trade.
  if ((e - sl) * dir <= 0 || (tp1 - e) * dir <= 0 || (tp2 - tp1) * dir <= 0) return null;
  return { sl, tp1, tp2, stopDistance: Math.abs(e - sl), rr1: Math.abs(tp1 - e) / Math.abs(e - sl), rr2: Math.abs(tp2 - e) / Math.abs(e - sl) };
}

/** Entry reference for the template: fresh broker quote for the side (ask for BUY, bid for SELL), else the live public price, else the reading's price. */
export function templateEntry({ side, brokerBid, brokerAsk, livePrice, readingPrice }) {
  const s = String(side || '').toUpperCase();
  const broker = s === 'SELL' ? num(brokerBid) : s === 'BUY' ? num(brokerAsk) : NaN;
  if (pos(broker)) return { price: broker, source: 'Exness quote' };
  if (pos(num(livePrice))) return { price: num(livePrice), source: 'live price' };
  if (pos(num(readingPrice))) return { price: num(readingPrice), source: 'analysis price' };
  return null;
}
