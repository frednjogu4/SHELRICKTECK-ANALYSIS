/*
 * The Market Scanner's shared setup score, worded for the Signal Analyzer and
 * the Sniper dashboard. The scanner computes the score (src/scanner/setupscore.ts)
 * and publishes it per market; these pages only display it. Sniper keeps its
 * own independent verification: the scanner score never changes its status.
 */

/** A published score older than this is not shown as current. */
export const SCANNER_SCORE_MAX_AGE_MS = 15 * 60 * 1000;

const eat = (ms) => new Date(ms + 3 * 3600000).toISOString().slice(11, 16) + ' EAT';

/**
 * @param {null | undefined | {symbol?:string, score:number|null, cls:string, side:string, timeframe?:string, at?:number, overrides?:string[], summary?:string}} s
 * @param {string} symbol the market the page shows
 * @param {number} nowMs
 * @returns {{text:string, tone:'good'|'gold'|'warn'|'muted'|'bad', state:'NONE'|'OLD'|'NO TRADE'|'SCORED'}}
 */
export function scannerScoreText(s, symbol, nowMs) {
  if (!s || typeof s !== 'object' || (s.symbol && s.symbol !== symbol)) {
    return { text: 'Not scored yet — the Market Scanner scores its 12 markets while it is open.', tone: 'muted', state: 'NONE' };
  }
  const at = typeof s.at === 'number' && Number.isFinite(s.at) ? s.at : 0;
  if (!at || nowMs - at > SCANNER_SCORE_MAX_AGE_MS) {
    return { text: `Older than ${Math.round(SCANNER_SCORE_MAX_AGE_MS / 60000)} min — not shown as current. Open the Market Scanner to score again.`, tone: 'muted', state: 'OLD' };
  }
  const tf = s.timeframe ? ` · ${s.timeframe}` : '';
  const when = ` · ${eat(at)}`;
  if (s.cls === 'NO TRADE' || s.score === null || s.score === undefined) {
    const why = Array.isArray(s.overrides) && s.overrides[0] ? ` — ${s.overrides[0]}` : '';
    return { text: `NO TRADE${s.score !== null && s.score !== undefined ? ` (${s.score}/100)` : ''}${why}${tf}${when}`, tone: 'muted', state: 'NO TRADE' };
  }
  const tone = s.cls === 'STRONG' ? 'good' : s.cls === 'VALID' ? 'gold' : 'warn';
  return { text: `${s.score}/100 ${s.cls} · ${s.side}${tf}${when}`, tone, state: 'SCORED' };
}
