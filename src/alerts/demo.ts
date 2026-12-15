/*
 * SAMPLE alerts for testing the interface. Every record is marked demo, its
 * source is "DEMONSTRATION ENGINE" and its confidence is "SAMPLE ONLY". These
 * values are illustrative, not market signals, and they never enter the live
 * ledger, notifications, cloud sync or exports of live data.
 */
import type { Alert, AlertEvent, AssetClass, Direction } from './types.ts';
import { emptyAlert } from './sources.ts';
import { kindFor, observe, transition } from './lifecycle.ts';

export const DEMO_SOURCE = 'DEMONSTRATION ENGINE';

interface Spec { id: string; instrument: string; asset: AssetClass; direction: Direction | null; tf: string; minutesAgo: number; category: Alert['category']; title: string; explanation: string; expiresIn?: number | null }

function base(s: Spec, now: number): Alert {
  const createdAt = now - s.minutesAgo * 60_000;
  const a = emptyAlert({
    id: 'demo-' + s.id, origin: 'demo', category: s.category, instrument: s.instrument, createdAt, demo: true,
    signalId: 'SAMPLE-' + s.id.toUpperCase(), lineage: 'demo-' + s.id, assetClass: s.asset, direction: s.direction, timeframe: s.tf,
    frames: s.tf.startsWith('M') || s.tf.startsWith('H') || s.tf === 'D1' ? [s.tf as Alert['frames'][number]] : [],
    confidence: null, confidenceSource: 'SAMPLE ONLY', expiresAt: s.expiresIn === undefined ? createdAt + 45 * 60_000 : s.expiresIn === null ? null : now + s.expiresIn * 60_000,
    expiryPolicy: 'SAMPLE expiry policy', sourceEngine: DEMO_SOURCE, engineVersion: 'SAMPLE', dataSource: 'SAMPLE data — not a market feed',
    title: 'SAMPLE · ' + s.title, explanation: s.explanation + ' Illustrative only — not a live market signal.',
    levels: s.direction === 'BUY' || s.direction === 'SELL' ? { entry: 1.0850, stop: 1.0832, tp1: 1.0888, tp2: 1.0904 } : null,
    evidence: { engine: 'demo', notice: 'SAMPLE ONLY' }, key: 'demo-' + s.id, severity: s.category === 'system' || s.category === 'data' ? 'warning' : 'info'
  });
  const e: AlertEvent = { seq: 1, at: createdAt, from: null, to: s.category === 'system' || s.category === 'data' ? 'ACTIVE' : 'NEW', type: s.category === 'system' || s.category === 'data' ? 'RAISED' : 'CREATED', explanation: 'SAMPLE record created by the demonstration engine.', by: 'engine' };
  return { ...a, status: e.to, events: [e], kind: kindFor(a, e) };
}

/** The eight scenarios of the brief. */
export function demoAlerts(now: number): { alerts: Alert[]; duplicatesPrevented: number; staleMarket: boolean } {
  const m = (n: number) => now - n * 60_000;
  const by = 'engine' as const;
  const list: Alert[] = [];

  /* 1. New alert */
  list.push(base({ id: 'new', instrument: 'GBPUSD', asset: 'forex', direction: 'SELL', tf: 'M5', minutesAgo: 1, category: 'signal', title: 'New alert', explanation: 'A just-recorded alert that the engine has not classified yet.' }, now));

  /* 2. Developing setup (the example of the brief) */
  list.push(transition(base({ id: 'developing', instrument: 'EURUSD', asset: 'forex', direction: 'BUY', tf: 'M15', minutesAgo: 6, category: 'setup', title: 'Developing setup', explanation: 'Direction read, confirmation rules not yet met.' }, now), { to: 'DEVELOPING', at: m(6), by, explanation: 'SAMPLE: directional reading below the confirmation filters.' }));

  /* 3. Confirmed analysis */
  let c = base({ id: 'confirmed', instrument: 'XAUUSD', asset: 'metals', direction: 'BUY', tf: 'H1', minutesAgo: 22, category: 'signal', title: 'Confirmed analysis', explanation: 'Engine confirmation recorded.' }, now);
  c = transition(c, { to: 'DEVELOPING', at: m(22), by, explanation: 'SAMPLE: direction read.' });
  c = transition(c, { to: 'CONFIRMED', at: m(14), by, explanation: 'SAMPLE.', confirmation: 'SAMPLE confirmation rule' });
  c = observe(c, 'TARGET_REACHED', m(4), 'SAMPLE: TP1 reference reached in simulated monitoring (not a fill).', by, { level: { name: 'TP1', value: 1.0888, price: 1.0889 } });
  list.push(c);

  /* 4. Invalidated signal */
  let i = base({ id: 'invalidated', instrument: 'USDJPY', asset: 'forex', direction: 'SELL', tf: 'M15', minutesAgo: 70, category: 'signal', title: 'Invalidated signal', explanation: 'Stop reference reached after confirmation.' }, now);
  i = transition(i, { to: 'CONFIRMED', at: m(66), by, explanation: 'SAMPLE.', confirmation: 'SAMPLE confirmation rule' });
  i = observe(i, 'STOP_REACHED', m(31), 'SAMPLE: stop reference reached (simulated; no position exists).', by, { level: { name: 'Stop', value: 1.0832, price: 1.0831 } });
  i = transition(i, { to: 'INVALIDATED', at: m(31), by, explanation: 'SAMPLE: invalidation condition met.' });
  list.push(i);

  /* 5. Expired signal */
  let x = base({ id: 'expired', instrument: 'US500', asset: 'indices', direction: 'BUY', tf: 'M5', minutesAgo: 120, category: 'signal', title: 'Expired signal', explanation: 'Lifetime ended with no outcome inferred.', expiresIn: -60 }, now);
  x = transition(x, { to: 'CONFIRMED', at: m(118), by, explanation: 'SAMPLE.', confirmation: 'SAMPLE confirmation rule' });
  x = transition(x, { to: 'EXPIRED', at: m(60), effectiveAt: m(60), by: 'centre', explanation: 'SAMPLE: lifetime ended under its expiry policy. No outcome inferred.' });
  list.push(x);

  /* 6. Duplicate alert — repeat detections of one setup are refused, the original stays */
  let d = base({ id: 'duplicate', instrument: 'BTCUSD', asset: 'crypto', direction: 'BUY', tf: 'M5', minutesAgo: 9, category: 'signal', title: 'Duplicate detections refused', explanation: 'The same setup was detected on 3 later scans; no duplicate alert was created and no repeat notification was sent.' }, now);
  d = transition(d, { to: 'CONFIRMED', at: m(9), by, explanation: 'SAMPLE.', confirmation: 'SAMPLE confirmation rule' });
  list.push(d);

  /* 7. Stale market data */
  list.push(base({ id: 'stale', instrument: 'System', asset: 'other', direction: null, tf: '—', minutesAgo: 3, category: 'data', title: 'Stale market data', explanation: 'SAMPLE: the price feed has not delivered a tick for 4 minutes; prices are not shown as live.', expiresIn: null }, now));

  /* 8. Disconnected analysis engine */
  const g = base({ id: 'engine', instrument: 'System', asset: 'other', direction: null, tf: '—', minutesAgo: 2, category: 'system', title: 'Analysis engine disconnected', explanation: 'SAMPLE: the durable engine did not answer its health check. No signal is assumed.', expiresIn: null }, now);
  list.push({ ...g, severity: 'critical' });

  return { alerts: list, duplicatesPrevented: 3, staleMarket: true };
}
