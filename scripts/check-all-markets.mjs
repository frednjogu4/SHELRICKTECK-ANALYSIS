#!/usr/bin/env node
/*
 * All-markets signal check, on the owner's PC, with live public data.
 *
 *   npm run check:markets            (the PC server must be running: http://127.0.0.1:8788)
 *   node scripts/check-all-markets.mjs --json
 *
 * Read-only. It sends the same /api/signals/scan request the Market Scanner sends, for every built-in market,
 * and prints one line per market:
 *
 *   market · reading (BUY / SELL / WAIT / ERROR) · source · age of the newest candle ·
 *   what the engine leaned before the gates · which gate held it back
 *
 * No order, broker, account or bridge request is made. The local API token is read from
 * bridge/bridge_token.txt (or AURUM_LOCAL_API_TOKEN), the same way the PC page gets it, and is never printed.
 */
import { INSTRUMENTS } from '../server/lib/symbols.js';
import { readBridgeTokenFile } from '../server/lib/localsecurity.js';

const BASE = process.env.AURUM_LOCAL_URL || 'http://127.0.0.1:8788';
const CHUNK = 14;
const asJson = process.argv.includes('--json');

const base = new URL(BASE);
if (!['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname)) {
  console.error('This check only talks to the PC server on this computer (127.0.0.1).');
  process.exit(2);
}
const token = process.env.AURUM_LOCAL_API_TOKEN || process.env.AURUM_BRIDGE_TOKEN || readBridgeTokenFile();
if (!token) {
  console.error('No local API token found (bridge/bridge_token.txt). Start the PC app once with the .bat file, then retry.');
  process.exit(2);
}

const age = (sec) => {
  if (!(sec > 0)) return '-';
  const s = Math.max(0, Math.round(Date.now() / 1000 - (sec > 1e12 ? sec / 1000 : sec)));
  return s < 120 ? s + 's' : s < 7200 ? Math.round(s / 60) + 'm' : Math.round(s / 3600) + 'h';
};

const rows = [];
for (let i = 0; i < INSTRUMENTS.length; i += CHUNK) {
  const symbols = INSTRUMENTS.slice(i, i + CHUNK).map((x) => x.s);
  let data = null, status = 0;
  try {
    const res = await fetch(new URL('/api/signals/scan', base), {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(60000),
      headers: { 'content-type': 'application/json', 'x-aurum-local-api-token': token },
      body: JSON.stringify({ symbols })
    });
    status = res.status;
    data = await res.json().catch(() => null);
  } catch { status = 0; }
  if (!data || !Array.isArray(data.results)) {
    for (const s of symbols) rows.push({ symbol: s, reading: 'ERROR', detail: status ? 'HTTP ' + status : 'PC server not reachable at ' + BASE });
    continue;
  }
  const bySymbol = new Map(data.results.map((r) => [r.symbol, r]));
  for (const s of symbols) {
    const r = bySymbol.get(s);
    if (!r) { rows.push({ symbol: s, reading: 'ERROR', detail: 'no row returned' }); continue; }
    if (r.error) { rows.push({ symbol: s, reading: 'ERROR', detail: r.error }); continue; }
    const g = r.gates || null;
    rows.push({
      symbol: s, reading: r.signal, source: r.source || null, newest: age(r.latest_candle_time), engine: r.mtf_signal || null,
      preGate: g ? g.confluence_verdict : null,
      blockedBy: g && Array.isArray(g.failed) && g.failed.length ? g.failed.map((f) => f.code).join(' + ') : null,
      waitReason: r.wait_reason || null, structuralRR: typeof r.rrr === 'number' ? r.rrr : null
    });
  }
}

if (asJson) { console.log(JSON.stringify({ at: new Date().toISOString(), server: BASE, rows }, null, 2)); process.exit(0); }

const pad = (v, n) => String(v ?? '-').padEnd(n);
console.log(pad('MARKET', 11), pad('READING', 8), pad('NEWEST', 7), pad('ENGINE LEAN', 19), pad('PRE-GATE', 9), 'HELD BACK BY / DETAIL');
for (const r of rows) {
  console.log(pad(r.symbol, 11), pad(r.reading, 8), pad(r.newest, 7), pad(r.engine, 19), pad(r.preGate, 9),
    r.reading === 'ERROR' ? r.detail : r.blockedBy ? r.blockedBy + (r.structuralRR != null ? ' (RR ' + r.structuralRR + ')' : '') : r.waitReason || '');
}
const count = (k) => rows.filter((r) => r.reading === k).length;
console.log('\nBUY ' + count('BUY') + ' · SELL ' + count('SELL') + ' · WAIT ' + count('WAIT') + ' · ERROR ' + count('ERROR') + ' of ' + rows.length + ' markets.');
console.log('Indices (US30, NAS100, US100, SPX500, GER40, UK100) are daily context only and always read WAIT by design.');
