/* Trading & Portfolio — shared presentation pieces (one look for all seven pages). */
import type { ReactNode } from 'react';
import type { Listed } from '../../manual/types.ts';
import type { PortfolioSnapshot, PortfolioStore } from '../store.ts';
import { eatClock, eatDate } from '../../command/sessions.ts';

export const NA = 'N/A';
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function money(v: number | null | undefined, ccy: string | null = null, signed = false): string {
  if (!finite(v)) return NA;
  const s = Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const sign = v < 0 ? '−' : signed && v > 0 ? '+' : '';
  return sign + s + (ccy ? ' ' + ccy : '');
}
export function pct(v: number | null | undefined, d = 2): string { return finite(v) ? v.toFixed(d) + '%' : NA; }
export function lots(v: number | null | undefined): string { return finite(v) ? String(Number(v.toFixed(8))) : NA; }
export function price(v: number | null | undefined, digits: number | null = null): string {
  if (!finite(v) || v <= 0) return NA;
  return digits !== null && Number.isInteger(digits) ? v.toFixed(digits) : String(Number(v.toPrecision(10)));
}
export function when(ms: number | null | undefined): string { return ms ? eatDate(ms, false) + ' ' + eatClock(ms) : NA; }
export function tone(v: number | null | undefined): string { return !finite(v) ? '' : v > 0 ? 'up' : v < 0 ? 'down' : ''; }
export function pf(v: number | null | undefined): string { return v === Infinity ? '∞ (no losses)' : finite(v) ? v.toFixed(2) : NA; }

export interface Hooks {
  readonly goto: (view: string) => void;
  readonly openConnections: () => void;
  readonly netTarget?: { readonly enabled: () => boolean; readonly get: (key: string) => number | null; readonly set: (key: string, value: number) => void };
}

export function Kpi({ label, value, sub, cls = '', onClick }: { label: string; value: ReactNode; sub?: ReactNode; cls?: string; onClick?: () => void }) {
  const body = (<><div className="pf-kpi-label">{label}</div><div className={'pf-kpi-value ' + cls}>{value}</div>{sub ? <div className="pf-kpi-sub">{sub}</div> : null}</>);
  return onClick
    ? <button type="button" className="pf-kpi pf-kpi-link" onClick={onClick}>{body}</button>
    : <div className="pf-kpi">{body}</div>;
}

export function Card({ title, sub, actions, children, id }: { title: string; sub?: ReactNode; actions?: ReactNode; children: ReactNode; id?: string }) {
  return (
    <section className="pf-card" id={id} aria-label={title}>
      <header><div><h2>{title}</h2>{sub ? <p className="pf-sub">{sub}</p> : null}</div>{actions ? <div className="pf-actions">{actions}</div> : null}</header>
      {children}
    </section>
  );
}

const STATUS_TEXT: Readonly<Record<string, string>> = { live: 'LIVE SYNC', stale: 'STALE', syncing: 'SYNCING', failed: 'SYNC FAILED', disconnected: 'NOT CONNECTED', unavailable: 'PC-LOCAL ONLY', readonly: 'READ-ONLY' };

/** The account context shown on top of every page: which account, which mode, how fresh. */
export function ContextBar({ snap, store }: { snap: PortfolioSnapshot; store: PortfolioStore }) {
  const s = snap.scope, c = snap.connection;
  return (
    <div className="pf-context" role="status" aria-live="polite">
      <span className={'pf-mode ' + (s?.environment ?? 'none')}>{s?.environment ? s.environment.toUpperCase() : 'NO ACCOUNT'}</span>
      <span className="pf-acct">{s ? s.brokerLabel + ' · ' + s.accountMasked + (snap.account?.server ? ' · ' + snap.account.server : '') + (s.currency ? ' · ' + s.currency : '') : 'No verified broker account'}</span>
      <span className={'pf-pill ' + c.status}>{STATUS_TEXT[c.status] ?? c.status.toUpperCase()}</span>
      <span className="pf-mute pf-grow">{c.text}</span>
      <button type="button" className="pf-btn sm" disabled={c.status === 'unavailable' || !s || s.broker !== 'mt5'} onClick={() => { void store.sync(true); void store.loadHistory(); }}>Refresh from broker</button>
    </div>
  );
}

/** Loading / empty / error / unavailable states of a broker list, in the same words everywhere. */
export function ListState<T>({ list, what, snap, children }: { list: Listed<T>; what: string; snap: PortfolioSnapshot; children: ReactNode }) {
  if (list.state === 'unavailable') return <div className="pf-empty">{snap.connection.text}</div>;
  if (list.state === 'idle') return <div className="pf-empty">{snap.scope ? 'Waiting for the broker sync…' : `Connect and verify an Exness MT5 account (Settings → Connections) to see ${what}.`}</div>;
  if (list.state === 'loading' && !list.items.length) return <div className="pf-empty" aria-busy="true">Reading {what} from MT5…</div>;
  return (
    <>
      {list.state === 'failed' ? <p className="pf-note bad" role="alert">{list.items.length ? 'The last refresh failed: ' + list.error + ' The rows below are the last confirmed broker values.' : list.error}</p> : null}
      {list.state === 'failed' && !list.items.length ? null : children}
    </>
  );
}

export function download(name: string, text: string, type = 'text/csv'): boolean {
  try {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  } catch { return false; }
}
