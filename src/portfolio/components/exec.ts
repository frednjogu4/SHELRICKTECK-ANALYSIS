/*
 * The execution binding of the Trading & Portfolio pages. There is no second trading engine:
 * every management action goes to the app's single Manual Trading Centre store (src/manual),
 * i.e. the bridge's guarded preview → explicit confirmation → submit → MT5 verification path,
 * with its execution log and audit trail. Server-side (bridge) validation, account binding,
 * idempotent intent ids and the local-manual-v2 caps all stay where they are.
 */
import type { ManualSnapshot, ManualStore } from '../../manual/store.ts';
import type { PendingOrder, Position } from '../../manual/types.ts';

export interface Exec {
  readonly ready: boolean;
  readonly blocker: string;
  readonly store: ManualStore | null;
  readonly snap: ManualSnapshot | null;
  readonly closePosition: (p: Position) => void;
  readonly manage: (kind: 'modify' | 'modify_pending' | 'partial_close' | 'cancel_pending', target: Position | PendingOrder,
    values: { sl?: number | null; tp?: number | null; lots?: number | null; price?: number | null; expiresAt?: number | null }) => void;
}

export function makeExec(store: ManualStore | null, snap: ManualSnapshot | null, claim: () => void): Exec {
  const ready = !!store && !!snap && snap.executionReady;
  const blocker = !store ? 'Execution is not available on this surface.' : snap?.executionBlocker ?? '';
  return {
    ready, blocker, store, snap,
    closePosition: p => { if (!ready || !store) return; claim(); void store.reviewClose(p); },
    manage: (kind, target, values) => { if (!ready || !store) return; claim(); void store.reviewManagement(kind, target, values); }
  };
}
