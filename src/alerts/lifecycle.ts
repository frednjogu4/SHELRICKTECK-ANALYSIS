/*
 * Alert lifecycle — a controlled state machine.
 *
 * Rules (brief section 5):
 *  - every alert starts with a unique id and a CREATED event;
 *  - every status change is an appended event (events are never edited or removed);
 *  - CONFIRMED needs engine confirmation evidence;
 *  - expiry follows the alert's own policy (expiresAt) and an expired alert is
 *    never presented as fresh (effectiveStatus);
 *  - missing market data never produces a confirmation (callers do not call
 *    transition() without a reading).
 */
import type { Alert, AlertEvent, AlertKind, AlertStatus, EventType } from './types.ts';

export const OPEN_SIGNAL: readonly AlertStatus[] = ['NEW', 'DEVELOPING', 'CONFIRMED'];
export const TERMINAL: readonly AlertStatus[] = ['WAITING', 'INVALIDATED', 'EXPIRED', 'COMPLETED', 'UNVERIFIABLE', 'RESOLVED'];

export const TRANSITIONS: Readonly<Record<AlertStatus, readonly AlertStatus[]>> = {
  NEW: ['DEVELOPING', 'CONFIRMED', 'WAITING', 'INVALIDATED', 'EXPIRED', 'UNVERIFIABLE'],
  DEVELOPING: ['CONFIRMED', 'WAITING', 'INVALIDATED', 'EXPIRED', 'UNVERIFIABLE'],
  CONFIRMED: ['INVALIDATED', 'EXPIRED', 'COMPLETED', 'UNVERIFIABLE'],
  WAITING: ['ARCHIVED'],
  INVALIDATED: ['ARCHIVED'],
  EXPIRED: ['ARCHIVED'],
  COMPLETED: ['ARCHIVED'],
  UNVERIFIABLE: ['ARCHIVED'],
  ACTIVE: ['RESOLVED'],
  RESOLVED: ['ARCHIVED'],
  ARCHIVED: []
};

export class TransitionError extends Error {
  readonly from: AlertStatus;
  readonly to: AlertStatus;
  constructor(from: AlertStatus, to: AlertStatus, reason: string) { super(reason); this.name = 'TransitionError'; this.from = from; this.to = to; }
}

export function canTransition(from: AlertStatus, to: AlertStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

const EVENT_FOR: Readonly<Partial<Record<AlertStatus, EventType>>> = {
  DEVELOPING: 'DEVELOPING', CONFIRMED: 'CONFIRMED', WAITING: 'WAITING', INVALIDATED: 'INVALIDATED', EXPIRED: 'EXPIRED',
  COMPLETED: 'COMPLETED', UNVERIFIABLE: 'UNVERIFIABLE', RESOLVED: 'RESOLVED', ARCHIVED: 'ARCHIVED'
};

export interface TransitionInput {
  readonly to: AlertStatus;
  readonly at: number;
  readonly explanation: string;
  readonly by: AlertEvent['by'];
  /** Required for CONFIRMED: what confirmed it (engine rule). */
  readonly confirmation?: string | undefined;
  readonly type?: EventType | undefined;
  readonly revision?: number | undefined;
  readonly effectiveAt?: number | undefined;
  readonly level?: AlertEvent['level'];
}

/** Returns a new alert with the event appended. Throws TransitionError for an illegal change. */
export function transition(alert: Alert, t: TransitionInput): Alert {
  if (!canTransition(alert.status, t.to)) throw new TransitionError(alert.status, t.to, `Illegal transition ${alert.status} → ${t.to}`);
  if (t.to === 'CONFIRMED' && !(t.confirmation && t.confirmation.trim())) throw new TransitionError(alert.status, t.to, 'Confirmation requires engine confirmation evidence');
  const event: AlertEvent = {
    seq: nextSeq(alert), at: t.at, from: alert.status, to: t.to, type: t.type ?? EVENT_FOR[t.to] ?? 'CREATED',
    explanation: t.to === 'CONFIRMED' && t.confirmation ? (t.explanation ? t.explanation + ' ' : '') + 'Confirmed by: ' + t.confirmation : t.explanation,
    by: t.by, revision: t.revision, effectiveAt: t.effectiveAt, level: t.level
  };
  return { ...alert, status: t.to, updatedAt: Math.max(alert.updatedAt, t.at), events: [...alert.events, event], kind: kindFor(alert, event) };
}

/** A same-status observation (e.g. TP1 reached while the signal stays CONFIRMED). */
export function observe(alert: Alert, type: EventType, at: number, explanation: string, by: AlertEvent['by'], extra: Partial<Pick<AlertEvent, 'revision' | 'level'>> = {}): Alert {
  const event: AlertEvent = { seq: nextSeq(alert), at, from: alert.status, to: alert.status, type, explanation, by, revision: extra.revision, level: extra.level };
  return { ...alert, updatedAt: Math.max(alert.updatedAt, at), events: [...alert.events, event], kind: kindFor(alert, event) };
}

export function nextSeq(alert: Pick<Alert, 'events'>): number {
  return alert.events.length ? (alert.events[alert.events.length - 1]?.seq ?? 0) + 1 : 1;
}

/** The kind (one of the twelve) reported by an alert's latest event. */
export function kindFor(alert: Pick<Alert, 'category'>, e: AlertEvent): AlertKind {
  switch (alert.category) {
    case 'news': return 'NEWS';
    case 'volatility': return 'VOLATILITY';
    case 'broker': return 'BROKER';
    case 'system': case 'data': return 'SYSTEM';
    default: break;
  }
  switch (e.type) {
    case 'CREATED': return alert.category === 'setup' ? 'DEVELOPING' : 'NEW_SIGNAL';
    case 'DEVELOPING': return 'DEVELOPING';
    case 'CONFIRMED': return 'CONFIRMED';
    case 'ENTRY_ZONE': return 'ENTRY_ZONE';
    case 'TARGET_REACHED': case 'COMPLETED': return 'TARGET';
    case 'STOP_REACHED': return 'STOP';
    case 'INVALIDATED': case 'SUPERSEDED': case 'WAITING': return 'INVALIDATED';
    case 'EXPIRED': return 'EXPIRED';
    case 'UNVERIFIABLE': return 'SYSTEM';
    default: return alert.category === 'setup' ? 'DEVELOPING' : 'NEW_SIGNAL';
  }
}

export function isOpen(a: Pick<Alert, 'status'>): boolean { return OPEN_SIGNAL.includes(a.status) || a.status === 'ACTIVE'; }

/**
 * The status to show now. An open signal past its expiry is EXPIRED even before
 * the engine has written that (the engine reconciles on its next cycle).
 */
export function effectiveStatus(a: Pick<Alert, 'status' | 'expiresAt'>, now: number): AlertStatus {
  if (OPEN_SIGNAL.includes(a.status) && a.expiresAt !== null && now >= a.expiresAt) return 'EXPIRED';
  return a.status;
}

export function pendingExpiry(a: Pick<Alert, 'status' | 'expiresAt'>, now: number): boolean {
  return OPEN_SIGNAL.includes(a.status) && a.expiresAt !== null && now >= a.expiresAt;
}

/** Applies the expiry policy: appends EXPIRED (effective at expiresAt) to an open alert whose lifetime ended. */
export function expireIfDue(a: Alert, now: number): Alert {
  if (!pendingExpiry(a, now) || a.expiresAt === null) return a;
  return transition(a, { to: 'EXPIRED', at: now, effectiveAt: a.expiresAt, by: 'centre', explanation: 'Lifetime ended under its expiry policy (' + a.expiryPolicy + '). No outcome is inferred.' });
}

/** True when the alert ever reached CONFIRMED. */
export function wasConfirmed(a: Pick<Alert, 'events'>): boolean { return a.events.some(e => e.to === 'CONFIRMED'); }

/** The lifecycle path that actually occurred, in order, for the timeline (no invented steps). */
export function lifecyclePath(a: Pick<Alert, 'events'>): AlertEvent[] {
  return a.events.filter(e => e.type === 'CREATED' || e.from !== e.to || ['TARGET_REACHED', 'STOP_REACHED', 'ENTRY_ZONE', 'SUPERSEDED'].includes(e.type));
}
