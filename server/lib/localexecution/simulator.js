/** Code-owned in-memory sender. There is deliberately NO transport injection, SDK or socket. */
import { fail } from './evidence.js';
const instances = new WeakSet();
export const isOfflineBroker = broker => instances.has(broker);
export function createOfflineBroker(options = {}) {
  if (Object.keys(options).some(k => !['snapshot', 'outcomes'].includes(k))) fail('NO_TRANSPORT_INJECTION');
  const { snapshot, outcomes = [] } = options;
  if (!snapshot || !Array.isArray(outcomes) || outcomes.some(v => !['ACK', 'UNKNOWN', 'REJECT', 'THROW'].includes(v))) fail('INVALID_SIMULATION');
  let current = structuredClone(snapshot), reads = 0;
  const calls = [], seen = new Set(), queue = [...outcomes];
  const broker = Object.freeze({
    async read() { reads++; return structuredClone(current); },
    replaceSnapshot(next) { current = structuredClone(next); },
    send(intent) {
      if (seen.has(intent.intentHash)) fail('SIMULATED_DUPLICATE_DISPATCH');
      seen.add(intent.intentHash); calls.push(structuredClone(intent));
      const outcome = queue.shift() || 'ACK';
      if (outcome === 'THROW') fail('SIMULATED_TRANSPORT_AMBIGUITY');
      return { simulationOnly: true, brokerSubmitted: false, intentHash: intent.intentHash,
        status: outcome === 'ACK' ? 'SIMULATED_ACKNOWLEDGED' : outcome === 'REJECT' ? 'SIMULATED_REJECTED' : 'SIMULATED_OUTCOME_UNKNOWN',
        positionId: intent.action === 'TARGET_CLOSE' ? intent.positionId : 'simulated-position-' + calls.length };
    },
    trace() { return { reads, calls: structuredClone(calls) }; }
  });
  instances.add(broker);
  return broker;
}
