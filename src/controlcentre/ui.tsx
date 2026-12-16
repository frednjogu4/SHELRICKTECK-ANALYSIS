/*
 * Small, typed building blocks of the Settings & Control Centre.
 * Plain text only (no HTML injection); every control is a real form element.
 */
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type React from 'react';

const ICONS: Readonly<Record<string, string>> = {
  gauge: 'M12 14l4-4M3.5 15a9 9 0 1 1 17 0M12 14a1 1 0 1 0 0 .01',
  sliders: 'M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M14 4v4M8 10v4M16 16v4',
  palette: 'M12 3a9 9 0 1 0 0 18c1 0 1.5-.8 1.5-1.5 0-1.2-1-1.5-1-2.5s.8-1.5 2-1.5H17a4 4 0 0 0 4-4c0-4.4-4-8.5-9-8.5zM7.5 11h0M10 7.5h0M15 7.5h0',
  plug: 'M9 2v5M15 2v5M6 7h12v4a6 6 0 0 1-12 0zM12 17v5',
  radar: 'M12 12l6-6M12 3a9 9 0 1 0 9 9M12 7a5 5 0 1 0 5 5',
  spark: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z',
  layers: 'M12 3l9 5-9 5-9-5zM3 13l9 5 9-5',
  'bell-ring': 'M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 20a2 2 0 0 0 4 0M3 6l2 2M21 6l-2 2',
  'shield-half': 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM12 3v18',
  candles: 'M7 4v4M7 16v4M5 8h4v8H5zM17 3v5M17 15v6M15 8h4v7h-4z',
  bell: 'M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 20a2 2 0 0 0 4 0',
  cog: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  download: 'M12 3v12M7 10l5 5 5-5M4 19h16',
  archive: 'M3 4h18v4H3zM5 8v12h14V8M10 12h4',
  lock: 'M6 11h12v10H6zM8 11V7a4 4 0 0 1 8 0v4',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  activity: 'M3 12h4l3-8 4 16 3-8h4',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h0M3 12h0M3 18h0',
  info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v6M12 7.5h0',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-4.3-4.3',
  check: 'M5 12l5 5 9-11',
  x: 'M6 6l12 12M18 6L6 18',
  chevron: 'M9 6l6 6-6 6'
};
export function Icon({ name, size = 16 }: { name: string; size?: number }) {
  return (
    <svg className="cc-icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d={ICONS[name] ?? ICONS.info} />
    </svg>
  );
}

export type Tone = 'good' | 'warn' | 'bad' | 'info' | '';
export function Pill({ tone = '', children, title }: { tone?: Tone; children: React.ReactNode; title?: string }) {
  return <span className={`cc-pill ${tone}`} title={title}>{children}</span>;
}
export const toneOf = (s: string | null | undefined): Tone => {
  const v = String(s ?? '').toUpperCase();
  if (/^(LIVE|OK|ON|CONNECTED|VERIFIED|RESPONDING|AVAILABLE|GRANTED|ENABLED|SUCCESS|INSTALLED|UP TO DATE|OPEN|SIGNED IN)/.test(v)) return 'good';
  if (/^(DELAYED|STALE|PAUSED|CACHED|DEFAULT|PENDING|WARN|IDLE|CLOSED|NOT CONFIGURED|PROMPT|OFF)/.test(v)) return 'warn';
  if (/^(UNAVAILABLE|DISCONNECTED|FAIL|ERROR|HALTED|DENIED|BROKEN|N\/A)/.test(v)) return 'bad';
  return '';
};

export function Card({ title, icon, sub, children, right, collapsible, defaultOpen = true, id }: { title: string; icon?: string; sub?: string; children: React.ReactNode; right?: React.ReactNode; collapsible?: boolean; defaultOpen?: boolean; id?: string }) {
  const [open, setOpen] = useState(defaultOpen);
  const bodyId = useId();
  return (
    <section className="cc-card" id={id}>
      <header className="cc-card-head">
        {collapsible
          ? <button type="button" className="cc-card-toggle" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen(o => !o)}><span className={`cc-chev${open ? ' open' : ''}`}><Icon name="chevron" size={14} /></span>{icon && <Icon name={icon} />}<h3>{title}</h3></button>
          : <div className="cc-card-title">{icon && <Icon name={icon} />}<h3>{title}</h3></div>}
        <span className="cc-grow" />{right}
      </header>
      {sub && <p className="cc-card-sub">{sub}</p>}
      <div id={bodyId} hidden={collapsible ? !open : false} className="cc-card-body">{children}</div>
    </section>
  );
}

export function Row({ label, hint, children, tip }: { label: string; hint?: string; tip?: string; children: React.ReactNode }) {
  return (
    <div className="cc-row">
      <div className="cc-row-text"><div className="cc-row-label">{label}{tip && <Tip text={tip} />}</div>{hint && <div className="cc-row-hint">{hint}</div>}</div>
      <div className="cc-row-ctl">{children}</div>
    </div>
  );
}
export function Tip({ text }: { text: string }) {
  return <span className="cc-tip" tabIndex={0} role="note" aria-label={text} title={text}>?</span>;
}

export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <label className="cc-switch">
      <input type="checkbox" role="switch" aria-label={label} checked={checked} aria-checked={checked} disabled={disabled} onChange={e => onChange(e.target.checked)} />
      <i aria-hidden="true" /><span className="cc-sr">{label}</span>
    </label>
  );
}
export function Select<T extends string | number>({ value, options, onChange, label }: { value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void; label: string }) {
  return (
    <select className="cc-input" aria-label={label} value={String(value)} onChange={e => { const o = options.find(x => String(x[0]) === e.target.value); if (o) onChange(o[0]); }}>
      {options.map(([k, l]) => <option key={String(k)} value={String(k)}>{l}</option>)}
    </select>
  );
}
/** Number input committed on blur / Enter; refused values snap back (the store explains why). */
export function NumberInput({ value, onCommit, label, step, min, max, unit, width = 110 }: { value: number; onCommit: (v: number) => boolean; label: string; step?: number; min?: number; max?: number; unit?: string; width?: number }) {
  const [text, setText] = useState(String(value));
  useEffect(() => { setText(String(value)); }, [value]);
  const commit = () => { const n = Number(text); if (String(n) === String(value)) return; if (!text.trim() || !Number.isFinite(n) || !onCommit(n)) setText(String(value)); };
  return (
    <span className="cc-num">
      <input className="cc-input mono" inputMode="decimal" aria-label={label} style={{ width }} step={step} min={min} max={max} value={text} onChange={e => setText(e.target.value)} onBlur={commit} onKeyDown={e => { if (e.key === 'Enter') commit(); }} />
      {unit && <span className="cc-unit">{unit}</span>}
    </span>
  );
}
export function TextInput({ value, onCommit, label, pattern, placeholder, width = 120 }: { value: string; onCommit: (v: string) => boolean; label: string; pattern?: string; placeholder?: string; width?: number }) {
  const [text, setText] = useState(value);
  useEffect(() => { setText(value); }, [value]);
  const commit = () => { if (text === value) return; if (!onCommit(text.trim())) setText(value); };
  return <input className="cc-input mono" aria-label={label} style={{ width }} pattern={pattern} placeholder={placeholder} value={text} onChange={e => setText(e.target.value)} onBlur={commit} onKeyDown={e => { if (e.key === 'Enter') commit(); }} />;
}

export function KV({ rows }: { rows: readonly (readonly [string, React.ReactNode])[] }) {
  return <dl className="cc-kv">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
}

/** Two-step confirmation for destructive actions (restore, reset): no browser dialog needed. */
export function ConfirmButton({ label, confirmLabel, onConfirm, tone = 'danger', disabled, title }: { label: string; confirmLabel: string; onConfirm: () => void; tone?: 'danger' | 'primary' | 'ghost'; disabled?: boolean; title?: string }) {
  const [armed, setArmed] = useState(false);
  if (!armed) return <button type="button" className={`cc-btn ${tone === 'danger' ? 'ghost' : tone}`} disabled={disabled} title={title} onClick={() => setArmed(true)}>{label}</button>;
  return (
    <span className="cc-confirm" role="group" aria-label={`Confirm: ${label}`}>
      <button type="button" className={`cc-btn ${tone}`} onClick={() => { setArmed(false); onConfirm(); }}>{confirmLabel}</button>
      <button type="button" className="cc-btn ghost" onClick={() => setArmed(false)}>Keep current</button>
    </span>
  );
}

export function FileButton({ label, accept, onText, maxBytes = 400_000 }: { label: string; accept: string; onText: (t: string) => void; maxBytes?: number }) {
  const ref = useRef<HTMLInputElement | null>(null);
  return (
    <>
      <button type="button" className="cc-btn ghost" onClick={() => ref.current?.click()}>{label}</button>
      <input ref={ref} type="file" accept={accept} hidden onChange={e => {
        const f = e.target.files?.[0]; e.target.value = '';
        if (!f) return;
        if (f.size > maxBytes) { onText(''); return; }
        void f.text().then(onText).catch(() => onText(''));
      }} />
    </>
  );
}

/**
 * Hosts existing settings cards (same nodes, ids and listeners) inside a section.
 * On unmount the nodes go back to the hidden parking container, so code that
 * looks them up by id keeps working while another section is shown.
 */
export function LegacySlot({ ids, host, park, title }: { ids: readonly string[]; host: (id: string) => HTMLElement | null; park: () => HTMLElement | null; title?: string }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [missing, setMissing] = useState<string[]>([]);
  useLayoutEffect(() => {
    const slot = ref.current; if (!slot) return;
    const moved: HTMLElement[] = [], gone: string[] = [];
    for (const id of ids) {
      const el = host(id);
      if (!el) { gone.push(id); continue; }
      slot.appendChild(el); el.hidden = false; el.classList.add('cc-legacy'); moved.push(el);
    }
    setMissing(gone);
    return () => { const p = park(); for (const el of moved) { el.classList.remove('cc-legacy'); if (p) p.appendChild(el); } };
  }, [ids.join('|')]);
  return (
    <div className="cc-legacy-slot" ref={ref} aria-label={title}>
      {missing.length > 0 && <p className="cc-note warn">Not available in this build: {missing.join(', ')}.</p>}
    </div>
  );
}
