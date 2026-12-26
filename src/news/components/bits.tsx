/* Small shared pieces of the News module UI. */
import { Component, useEffect, useRef, useState, type ErrorInfo, type ReactNode } from 'react';
import type { Capabilities, Impact, NewsEvent, Verification } from '../types.ts';
import { VERIFICATION_HELP, VERIFICATION_LABEL } from '../types.ts';
import type { NewsSnapshot } from '../store.ts';
import { safeLink, surprise } from '../model.ts';
import { clock, dateText, providerTime, relative, zoneShort } from '../time.ts';
import { safeText } from '../../../server/lib/bridgediagnostics.js';

export const IMPACT_TEXT: Readonly<Record<Impact, string>> = { High: 'High', Medium: 'Medium', Low: 'Low', Holiday: 'Holiday' };
export function ImpactLabel({ impact }: { impact: Impact }) {
  return <span className={'nix-imp ' + impact} title={impact + ' impact (provider rating)'}><i aria-hidden="true" />{IMPACT_TEXT[impact]}</span>;
}

export function DemoTag({ on }: { on: boolean | undefined }) { return on ? <span className="nix-tag-demo" title="Fictional sample data">DEMO</span> : null; }

/** A link that only leaves the app for http(s), in a new tab, without referrer or opener. */
export function SafeA({ href, children, className, label }: { href: string | null | undefined; children: ReactNode; className?: string; label?: string }) {
  const url = safeLink(href);
  if (!url) return <span className="nix-na">{children}</span>;
  return <a className={className} href={url} target="_blank" rel="noopener noreferrer nofollow" aria-label={label}>{children}</a>;
}

/** A provider value; '—' when the provider did not publish one. */
export function Val({ v, cls }: { v: string | null; cls?: string }) {
  return v === null || v === '' ? <span className="nix-na" title="Not published by the provider">—</span> : <span className={'nix-val' + (cls ? ' ' + cls : '')}>{v}</span>;
}
/** The actual, coloured only by whether it is above or below the forecast (a fact, not a direction for prices). */
export function ActualVal({ e }: { e: NewsEvent }) {
  const s = surprise(e.actual, e.forecast);
  return <span title={s ? s.text : undefined}><Val v={e.actual} cls={s && s.direction !== 'inline' ? s.direction : ''} />{s && s.direction !== 'inline' ? <span className="sr-only"> ({s.text})</span> : null}</span>;
}

export function TimeCell({ e, snap }: { e: NewsEvent; snap: NewsSnapshot }) {
  const z = snap.settings.timezone;
  if (e.allDay) return <span className="nix-time"><b>All day</b><span>{dateText(e.at, 'UTC')}</span></span>;
  const orig = providerTime(e.at, e.sourceOffset);
  return (
    <span className="nix-time">
      <b>{clock(e.at, z, snap.settings.hour12)} <small className="t2">{zoneShort(z)}</small></b>
      <span title="Time as published by the provider">Source {orig}</span>
    </span>
  );
}

/** "in 12 min" only when the device clock agrees with the server; otherwise the absolute time alone. */
export function Countdown({ at, snap }: { at: number; snap: NewsSnapshot }) {
  if (!snap.synced) return <span className="nix-na" title="This device's clock has not been verified against the server, so no countdown is shown.">clock unverified</span>;
  return <span>{relative(at, snap.now)}</span>;
}

export function VerBadge({ v }: { v: Verification }) {
  return <span className={'mcc-badge nix-ver ' + v} title={VERIFICATION_HELP[v]}>{VERIFICATION_LABEL[v]}</span>;
}

export function capsOf(snap: NewsSnapshot): Capabilities | null { return (snap.view.data ?? snap.base.data)?.provider.capabilities ?? null; }

/** A text input that reports its value after the user pauses typing. */
export function SearchBox({ value, onChange, placeholder, label, id }: { value: string; onChange: (v: string) => void; placeholder: string; label: string; id: string }) {
  const [v, setV] = useState(value);
  const first = useRef(true);
  useEffect(() => { setV(value); }, [value]);
  useEffect(() => {
    if (first.current) { first.current = false; return undefined; }
    const t = setTimeout(() => { if (v !== value) onChange(v); }, 250);
    return () => clearTimeout(t);
  }, [v]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <label className="sr-only" htmlFor={id}>{label}</label>
      <input id={id} className="mcc-input nix-search" type="search" value={v} maxLength={80} placeholder={placeholder} onChange={ev => setV(ev.target.value)} autoComplete="off" spellCheck={false} />
    </>
  );
}

export function Pills<T extends string>({ options, selected, onToggle, label, render }: { options: readonly T[]; selected: readonly T[]; onToggle: (v: T) => void; label: string; render?: (v: T) => ReactNode }) {
  return (
    <div className="nix-pills" role="group" aria-label={label}>
      {options.map(o => <button key={o} type="button" className="nix-pill" aria-pressed={selected.includes(o)} onClick={() => onToggle(o)}>{render ? render(o) : o}</button>)}
    </div>
  );
}
export const toggle = <T,>(list: readonly T[], v: T): T[] => (list.includes(v) ? list.filter(x => x !== v) : [...list, v]);

/** One section failing to render never takes down the page. */
export class Boundary extends Component<{ name: string; children: ReactNode }, { error: string | null }> {
  override state: { error: string | null } = { error: null };
  static getDerivedStateFromError(e: unknown) { return { error: safeText((e as Error)?.message || e).slice(0, 200) }; }
  override componentDidCatch(_e: unknown, _info: ErrorInfo) { console.error('News module section failed: ' + this.props.name + ' [EXCEPTION_SUPPRESSED]'); }
  override render() {
    if (this.state.error) return <div className="mcc-empty" role="alert"><b>{this.props.name} could not be shown</b><span>{this.state.error}</span><button type="button" className="mcc-btn sm" onClick={() => this.setState({ error: null })}>Try again</button></div>;
    return this.props.children;
  }
}
