import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { AlertView, SearchHit, WatchSnapshot, WatchStore } from '../store.ts';
import type { AlertKind, AssetTab, ColKey, EngineTf, WatchSettings } from '../types.ts';
import { ALERT_KINDS, ALERT_LABEL, ALERT_TFS, ASSET_TABS, COL_LABEL, OPTIONAL_COLS, TAB_LABEL } from '../types.ts';
import { needsTf, needsThreshold } from '../alerts.ts';
import { Badge, Empty, Panel } from '../../command/components/ui.tsx';

/* ------------------------------------------------------------ dialog shell */

export function Dialog({ title, onClose, children, footer, wide }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const el = ref.current;
    const first = el?.querySelector('input,select,textarea,button:not([data-close])') as HTMLElement | null;
    first?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); onClose(); return; }
      if (e.key !== 'Tab' || !el) return;
      const f = Array.from(el.querySelectorAll('button,input,select,textarea,[tabindex="0"]')).filter(n => !(n as HTMLButtonElement).disabled) as HTMLElement[];
      if (!f.length) return;
      const a = f[0] as HTMLElement, z = f[f.length - 1] as HTMLElement;
      if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); } else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
    };
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('keydown', key); prev?.focus?.(); };
  }, [onClose]);
  return (
    <div className="wlx-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={'wlx-dialog' + (wide ? ' wide' : '')} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <header><h2>{title}</h2><button type="button" className="wlx-iconbtn" data-close onClick={onClose} aria-label="Close">✕</button></header>
        <div className="body">{children}</div>
        {footer ? <footer>{footer}</footer> : null}
      </div>
    </div>
  );
}

export function Confirm({ title, text, confirm, onYes, onNo }: { title: string; text: string; confirm: string; onYes: () => void; onNo: () => void }) {
  return (
    <Dialog title={title} onClose={onNo} footer={<><button type="button" className="mcc-btn sm" onClick={onNo}>Cancel</button><button type="button" className="mcc-btn sm primary" onClick={onYes}>{confirm}</button></>}>
      <p style={{ margin: 0 }}>{text}</p>
    </Dialog>
  );
}

/* ------------------------------------------------------------ add instrument */

export function AddInstrument({ snap, store, onClose }: { snap: WatchSnapshot; store: WatchStore; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [target, setTarget] = useState(snap.list.id);
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const seq = useRef(0);
  useEffect(() => {
    const n = ++seq.current;
    const t = setTimeout(() => { void store.search(q).then(h => { if (n === seq.current) setHits(h); }); }, q ? 220 : 0);
    return () => clearTimeout(t);
  }, [q, store]);
  const list = snap.doc.lists.find(l => l.id === target) ?? snap.list;
  return (
    <Dialog title="Add instrument" onClose={onClose} wide footer={<button type="button" className="mcc-btn sm" onClick={onClose}>Done</button>}>
      <div className="wlx-fields">
        <label className="wlx-field"><span>Search</span>
          <input className="mcc-input" type="search" value={q} maxLength={32} placeholder="EURUSD, gold, US30Cash, crypto…" onChange={e => setQ(e.target.value)} aria-describedby="wlxAddHelp" />
          <small id="wlxAddHelp">By symbol, name, asset class or broker symbol (suffixes such as m, .r, Cash are matched{snap.broker.connected ? '; your MT5 terminal is searched too' : ''}).</small>
        </label>
        <label className="wlx-field"><span>Add to</span>
          <select className="wlx-select" value={target} onChange={e => setTarget(e.target.value)}>{snap.doc.lists.map(l => <option key={l.id} value={l.id}>{l.name} ({l.symbols.length})</option>)}</select>
        </label>
      </div>
      {hits === null ? <p className="mcc-note">Searching…</p> : hits.length ? (
        <ul className="wlx-hits" aria-label="Search results">
          {hits.map(h => {
            const inList = list.symbols.includes(h.inst.display);
            return (
              <li key={h.inst.display}>
                <div><b>{h.inst.display}</b><small>{h.inst.name} · {h.inst.asset}{h.brokerName && h.brokerName !== h.inst.display ? ' · broker ' + h.brokerName : ''}</small></div>
                <Badge tone={h.tone}>{h.availability}</Badge>
                <button type="button" className="mcc-btn sm" disabled={inList} onClick={() => store.addToList(target, h.inst.display)}>{inList ? '✓ In list' : '+ Add'}</button>
              </li>
            );
          })}
        </ul>
      ) : <Empty title="No instrument found">Only instruments of the app catalogue can be added: each needs a price and candle provider.</Empty>}
    </Dialog>
  );
}

/* ------------------------------------------------------------ alert editor */

export interface AlertDraft { id?: string; display: string; kind: AlertKind; threshold: string; tf: EngineTf; repeat: 'ONCE' | 'REARM'; note: string; active: boolean }

export function draftFrom(a: AlertView | null, display: string, tf: EngineTf): AlertDraft {
  if (!a) return { display, kind: 'PRICE_ABOVE', threshold: '', tf, repeat: 'REARM', note: '', active: true };
  return { id: a.rule.id, display: a.rule.display, kind: a.rule.kind, threshold: a.rule.threshold === null ? '' : String(a.rule.threshold), tf: a.rule.tf ?? tf, repeat: a.rule.repeat, note: a.rule.note, active: a.rule.active };
}

export function AlertEditor({ snap, store, initial, onClose }: { snap: WatchSnapshot; store: WatchStore; initial: AlertDraft; onClose: () => void }) {
  const [d, setD] = useState<AlertDraft>(initial);
  const [errors, setErrors] = useState<string[]>([]);
  const inst = store.instrument(d.display);
  const row = snap.rows.find(r => r.display === d.display) ?? (snap.selected?.display === d.display ? snap.selected : null);
  const digits = store.digits(d.display);
  const hint = (() => {
    if (!row) return '';
    if (d.kind === 'PRICE_ABOVE' || d.kind === 'PRICE_BELOW') return row.last !== null ? 'Current price ' + row.last.toFixed(digits) : 'No live price yet';
    if (d.kind === 'PCT_CHANGE') return row.change !== null ? 'Today ' + row.change.toFixed(2) + '%' : '';
    if (d.kind === 'RSI_ABOVE' || d.kind === 'RSI_BELOW') return row.base.rsi !== null ? 'RSI (H1) now ' + row.base.rsi.toFixed(1) : '';
    if (d.kind === 'ATR_ABOVE') return row.atrPct !== null ? 'ATR (H1) now ' + row.atrPct.toFixed(2) + '% of price' : '';
    return '';
  })();
  const save = () => {
    const th = d.threshold.trim() === '' ? null : Number(d.threshold);
    const e = store.saveAlert({ ...(d.id ? { id: d.id } : {}), display: d.display, kind: d.kind, threshold: th !== null && Number.isFinite(th) ? th : null, tf: d.tf, repeat: d.repeat, note: d.note, active: d.active });
    if (e.length) setErrors(e); else onClose();
  };
  return (
    <Dialog title={d.id ? 'Edit alert' : 'Create alert'} onClose={onClose} footer={<><button type="button" className="mcc-btn sm" onClick={onClose}>Cancel</button><button type="button" className="mcc-btn sm primary" onClick={save}>Save alert</button></>}>
      {errors.length ? <ul className="wlx-errors" role="alert">{errors.map(e => <li key={e}>{e}</li>)}</ul> : null}
      <div className="wlx-fields">
        <label className="wlx-field"><span>Instrument</span>
          <select className="wlx-select" value={d.display} onChange={e => setD({ ...d, display: e.target.value })}>
            {store.universe.map(i => <option key={i.display} value={i.display}>{i.display} · {i.name}{i.symbol ? '' : ' (no provider)'}</option>)}
          </select>
          {inst && !inst.symbol ? <small>No candle provider: only price conditions can work, and only with an MT5 quote on the PC.</small> : null}
        </label>
        <label className="wlx-field"><span>Condition</span>
          <select className="wlx-select" value={d.kind} onChange={e => setD({ ...d, kind: e.target.value as AlertKind })}>{ALERT_KINDS.map(k => <option key={k} value={k}>{ALERT_LABEL[k]}</option>)}</select>
        </label>
        {needsThreshold(d.kind) ? (
          <label className="wlx-field"><span>{d.kind === 'PCT_CHANGE' || d.kind === 'ATR_ABOVE' ? 'Threshold (%)' : d.kind.startsWith('RSI') ? 'RSI level' : 'Price'}</span>
            <input className="mcc-input" inputMode="decimal" value={d.threshold} onChange={e => setD({ ...d, threshold: e.target.value })} />
            {hint ? <small>{hint}</small> : null}
          </label>
        ) : null}
        {needsTf(d.kind) ? (
          <label className="wlx-field"><span>Timeframe (closed candles)</span>
            <select className="wlx-select" value={d.tf} onChange={e => setD({ ...d, tf: e.target.value as EngineTf })}>{ALERT_TFS.map(t => <option key={t} value={t}>{t}</option>)}</select>
          </label>
        ) : null}
        <label className="wlx-field"><span>Repeat</span>
          <select className="wlx-select" value={d.repeat} onChange={e => setD({ ...d, repeat: e.target.value as 'ONCE' | 'REARM' })}>
            <option value="REARM">Every new crossing (re-arms after the condition resets)</option>
            <option value="ONCE">Once, then pause</option>
          </select>
        </label>
        <label className="wlx-field"><span>Note (optional)</span><input className="mcc-input" maxLength={40} value={d.note} onChange={e => setD({ ...d, note: e.target.value })} /></label>
      </div>
      <label className="wlx-check"><input type="checkbox" checked={d.active} onChange={e => setD({ ...d, active: e.target.checked })} /> Active</label>
      <p className="mcc-note">An alert fires when its condition <b>becomes</b> true while this app is open (a level already crossed when you save waits for the next crossing). Indicator alerts read closed candles only. Each occurrence notifies once, even across tabs and reconnects.</p>
    </Dialog>
  );
}

/* ------------------------------------------------------------ alerts panel */

export function AlertsPanel({ snap, store, onEdit, onNew }: { snap: WatchSnapshot; store: WatchStore; onEdit: (a: AlertView) => void; onNew: () => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<AlertView | null>(null);
  const fmt = (t: number) => new Date(t).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  return (
    <Panel id="wlxAlerts" title="Price alerts" sub={snap.activeAlerts + ' active · in-app' + (snap.doc.settings.browserNotify ? ' · browser' : '') + (snap.doc.settings.externalNotify && snap.external.available ? ' · WhatsApp' : '') + ' · email not configured'} right={<button type="button" className="mcc-btn sm" onClick={onNew}>+ New alert</button>}>
      {snap.alerts.length ? (
        <div className="wlx-tablewrap">
          <table className="wlx-atable">
            <thead><tr><th scope="col">Alert</th><th scope="col">Status</th><th scope="col">Last triggered</th><th scope="col">Active</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {snap.alerts.map(a => {
                const last = a.rule.history[a.rule.history.length - 1];
                return (
                  <tr key={a.rule.id}>
                    <td><b>{a.text}</b>{a.rule.note ? <div className="mcc-mute">{a.rule.note}</div> : null}{!a.available ? <div><Badge tone="bad">No data source</Badge></div> : null}
                      {open === a.rule.id ? (a.rule.history.length ? <ol className="wlx-hist">{a.rule.history.slice().reverse().map(h => <li key={h.key}>{fmt(h.at)} — {h.detail}</li>)}</ol> : <p className="mcc-note">Never triggered.</p>) : null}
                    </td>
                    <td className="mcc-mute">{a.rule.active ? a.runtime.status : 'Paused'}{a.rule.repeat === 'ONCE' ? ' · once' : ''}</td>
                    <td>{last ? fmt(last.at) : '—'}{a.rule.history.length ? <div><button type="button" className="mcc-link" onClick={() => setOpen(open === a.rule.id ? null : a.rule.id)} aria-expanded={open === a.rule.id}>History ({a.rule.history.length})</button></div> : null}</td>
                    <td><input type="checkbox" aria-label={'Alert active: ' + a.text} checked={a.rule.active} onChange={e => store.setAlertActive(a.rule.id, e.target.checked)} /></td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <button type="button" className="wlx-iconbtn" onClick={() => onEdit(a)}>Edit</button>{' '}
                      <button type="button" className="wlx-iconbtn" onClick={() => setConfirm(a)} aria-label={'Delete alert ' + a.text}>Delete</button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : <Empty title="No alerts">Create one from an instrument's actions or with “New alert”. Conditions: price above / below, daily % move, today's high / low break, RSI threshold, EMA 20 / 50 cross, ATR threshold.</Empty>}
      {confirm ? <Confirm title="Delete alert" text={'Delete “' + confirm.text + '” and its trigger history?'} confirm="Delete" onNo={() => setConfirm(null)} onYes={() => { store.deleteAlert(confirm.rule.id); setConfirm(null); }} /> : null}
    </Panel>
  );
}

/* ------------------------------------------------------------ lists manager */

function download(name: string, text: string): boolean {
  try {
    if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return false;
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  } catch { return false; }
}

export function ListsManager({ snap, store, onClose }: { snap: WatchSnapshot; store: WatchStore; onClose: () => void }) {
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [confirm, setConfirm] = useState<{ id: string; name: string } | null>(null);
  const [paste, setPaste] = useState('');
  const [exported, setExported] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);
  const cur = snap.list;
  const doExport = (ids?: string[]) => {
    const text = store.exportLists(ids);
    const stamp = new Date(snap.now).toISOString().slice(0, 10);
    if (!download('shelricktech-watchlists-' + stamp + '.json', text)) setExported(text);
  };
  const onFile = (f: File | undefined) => {
    if (!f) return;
    if (f.size > 500_000) { store.say('bad', 'The file is too large (over 500 KB).'); store.refresh(); return; }
    void f.text().then(t => store.importLists(t));
  };
  return (
    <Dialog title="Manage watchlists" onClose={onClose} wide footer={<button type="button" className="mcc-btn sm" onClick={onClose}>Done</button>}>
      <form className="mcc-row" onSubmit={e => { e.preventDefault(); if (store.createList(name)) setName(''); }}>
        <input className="mcc-input" style={{ flex: 1 }} maxLength={40} placeholder="New list name" value={name} onChange={e => setName(e.target.value)} aria-label="New list name" />
        <button type="submit" className="mcc-btn sm primary">Create list</button>
      </form>
      <ul className="wlx-lists">
        {snap.doc.lists.map(l => (
          <li key={l.id} className={l.id === cur.id ? 'on' : ''}>
            {editing?.id === l.id ? (
              <form className="nm mcc-row" onSubmit={e => { e.preventDefault(); if (store.renameList(l.id, editing.name)) setEditing(null); }}>
                <input className="mcc-input" maxLength={40} value={editing.name} onChange={e => setEditing({ id: l.id, name: e.target.value })} aria-label="List name" autoFocus />
                <button type="submit" className="wlx-iconbtn">Save</button><button type="button" className="wlx-iconbtn" onClick={() => setEditing(null)}>Cancel</button>
              </form>
            ) : (
              <span className="nm"><b>{l.name}</b> <span className="mcc-mute">· {l.symbols.length} instruments{l.builtIn ? ' · built-in' : ''}</span>{snap.doc.defaultListId === l.id ? <> <Badge tone="gold">Default</Badge></> : null}</span>
            )}
            <button type="button" className="wlx-iconbtn" onClick={() => store.selectList(l.id)} disabled={l.id === cur.id}>{l.id === cur.id ? 'Showing' : 'Open'}</button>
            <button type="button" className="wlx-iconbtn" onClick={() => store.setDefaultList(l.id)} disabled={snap.doc.defaultListId === l.id}>Set default</button>
            <button type="button" className="wlx-iconbtn" onClick={() => setEditing({ id: l.id, name: l.name })} disabled={l.builtIn}>Rename</button>
            <button type="button" className="wlx-iconbtn" onClick={() => store.duplicateList(l.id)}>Duplicate</button>
            <button type="button" className="wlx-iconbtn" onClick={() => doExport([l.id])}>Export</button>
            <button type="button" className="wlx-iconbtn" onClick={() => setConfirm({ id: l.id, name: l.name })} disabled={l.builtIn}>Delete</button>
          </li>
        ))}
      </ul>
      <h3 className="mcc-h3">Order of {cur.name}</h3>
      {cur.symbols.length ? (
        <div className="wlx-symchips">
          {cur.symbols.map((s, i) => (
            <span key={s} className="wlx-symchip">{s}
              <button type="button" aria-label={'Move ' + s + ' left'} disabled={i === 0} onClick={() => store.moveInList(cur.id, s, -1)}>◀</button>
              <button type="button" aria-label={'Move ' + s + ' right'} disabled={i === cur.symbols.length - 1} onClick={() => store.moveInList(cur.id, s, 1)}>▶</button>
              <button type="button" aria-label={'Remove ' + s} onClick={() => store.removeFromList(cur.id, s)}>✕</button>
            </span>
          ))}
        </div>
      ) : <p className="mcc-note">Empty list.</p>}
      <h3 className="mcc-h3">Import / export</h3>
      <div className="mcc-row">
        <button type="button" className="mcc-btn sm" onClick={() => doExport()}>Export all lists &amp; alerts</button>
        <button type="button" className="mcc-btn sm" onClick={() => fileRef.current?.click()}>Import file…</button>
        <input ref={fileRef} type="file" accept=".json,.txt,.csv,application/json,text/plain" hidden onChange={e => { onFile(e.target.files?.[0]); e.target.value = ''; }} />
      </div>
      <label className="wlx-field"><span>Or paste symbols / an export</span>
        <textarea className="mcc-input" rows={3} value={paste} onChange={e => setPaste(e.target.value)} placeholder="EURUSD, XAUUSD, US30 …" />
      </label>
      <div className="mcc-row"><button type="button" className="mcc-btn sm" disabled={!paste.trim()} onClick={() => { const r = store.importLists(paste); if (r.ok) setPaste(''); }}>Import pasted text</button></div>
      {exported ? <label className="wlx-field"><span>Export (copy this text)</span><textarea className="mcc-input" rows={6} readOnly value={exported} /></label> : null}
      <p className="mcc-note">Imports merge into lists of the same name without duplicates; unknown symbols are listed and skipped. Built-in lists (Core markets, Favourites) cannot be renamed or deleted. Favourites is the same list as the pins of the Command Centre and Market Scanner.</p>
      {confirm ? <Confirm title="Delete list" text={'Delete the list “' + confirm.name + '”? Its instruments stay available in the other lists.'} confirm="Delete list" onNo={() => setConfirm(null)} onYes={() => { store.deleteList(confirm.id); setConfirm(null); }} /> : null}
    </Dialog>
  );
}

/* ------------------------------------------------------------ settings */

export function Settings({ snap, store, onClose }: { snap: WatchSnapshot; store: WatchStore; onClose: () => void }) {
  const s = snap.doc.settings;
  const set = (p: Partial<WatchSettings>) => store.updateSettings(p);
  const [confirm, setConfirm] = useState(false);
  return (
    <Dialog title="Watchlist settings" onClose={onClose} wide footer={<><button type="button" className="mcc-btn sm" onClick={() => setConfirm(true)}>Reset to defaults</button><button type="button" className="mcc-btn sm primary" onClick={onClose}>Done</button></>}>
      <div className="wlx-fields">
        <label className="wlx-field"><span>Default watchlist</span>
          <select className="wlx-select" value={snap.doc.defaultListId} onChange={e => store.setDefaultList(e.target.value)}>{snap.doc.lists.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select>
        </label>
        <label className="wlx-field"><span>Default asset class</span>
          <select className="wlx-select" value={s.defaultTab} onChange={e => set({ defaultTab: e.target.value as AssetTab })}>{ASSET_TABS.map(t => <option key={t} value={t}>{TAB_LABEL[t]}</option>)}</select>
        </label>
        <label className="wlx-field"><span>Default sort</span>
          <div className="mcc-row">
            <select className="wlx-select" value={s.sort.key} onChange={e => set({ sort: { key: e.target.value as WatchSettings['sort']['key'], dir: s.sort.dir } })}>
              <option value="list">List order</option><option value="symbol">Symbol</option>{OPTIONAL_COLS.filter(c => c !== 'spark').map(c => <option key={c} value={c}>{COL_LABEL[c]}</option>)}
            </select>
            <select className="wlx-select" value={s.sort.dir} onChange={e => set({ sort: { key: s.sort.key, dir: e.target.value as 'asc' | 'desc' } })}><option value="asc">Ascending</option><option value="desc">Descending</option></select>
          </div>
        </label>
        <label className="wlx-field"><span>Default chart timeframe</span>
          <select className="wlx-select" value={s.defaultTf} onChange={e => set({ defaultTf: e.target.value as EngineTf })}>{(['M5', 'M15', 'M30', 'H1', 'H4', 'D1'] as const).map(t => <option key={t} value={t}>{t}</option>)}</select>
        </label>
        <label className="wlx-field"><span>Price precision</span>
          <select className="wlx-select" value={s.precision} onChange={e => set({ precision: e.target.value as WatchSettings['precision'] })}><option value="instrument">Instrument digits (broker / catalogue)</option><option value="reduced">One decimal fewer (no pipettes)</option></select>
        </label>
        <label className="wlx-field"><span>Screen refresh</span>
          <select className="wlx-select" value={s.refreshMs} onChange={e => set({ refreshMs: Number(e.target.value) as WatchSettings['refreshMs'] })}><option value={1000}>1 second</option><option value={2000}>2 seconds</option><option value={5000}>5 seconds</option></select>
          <small>Also the MT5 quote cadence while this page is open. Analyses refresh when their candle closes.</small>
        </label>
        <label className="wlx-field"><span>Row density</span>
          <select className="wlx-select" value={s.density} onChange={e => set({ density: e.target.value as WatchSettings['density'] })}><option value="compact">Compact</option><option value="comfortable">Comfortable</option></select>
        </label>
        <label className="wlx-field"><span>Colours</span>
          <select className="wlx-select" value={s.colours} onChange={e => set({ colours: e.target.value as WatchSettings['colours'] })}><option value="standard">Standard (green / red)</option><option value="colourblind">Colour-blind safe (blue / orange)</option></select>
        </label>
      </div>
      <h3 className="mcc-h3">Columns</h3>
      <div className="mcc-row">
        {OPTIONAL_COLS.map(c => <label key={c} className="wlx-check"><input type="checkbox" checked={s.columns[c]} onChange={e => set({ columns: { ...s.columns, [c]: e.target.checked } as Record<ColKey, boolean> })} />{c === 'spark' ? 'Sparkline (48h)' : COL_LABEL[c]}</label>)}
      </div>
      <label className="wlx-check"><input type="checkbox" checked={s.sparklines} onChange={e => set({ sparklines: e.target.checked })} /> Show sparklines (closed H1 candles already loaded; no extra requests)</label>
      <button type="button" className="mcc-link" onClick={() => set({ widths: {} })}>Reset column widths</button>
      <h3 className="mcc-h3">Alerts</h3>
      <label className="wlx-check"><input type="checkbox" checked={s.alertSound} onChange={e => set({ alertSound: e.target.checked })} /> Sound</label>
      <label className="wlx-check"><input type="checkbox" checked={s.browserNotify} onChange={e => set({ browserNotify: e.target.checked })} /> Browser notifications <span className="mcc-mute">({snap.browserPermission})</span>
        {snap.browserPermission !== 'granted' && snap.browserPermission !== 'unsupported' ? <button type="button" className="mcc-link" onClick={() => void store.requestBrowserPermission()}>Allow…</button> : null}</label>
      <label className="wlx-check"><input type="checkbox" checked={s.externalNotify} disabled={!snap.external.available} onChange={e => set({ externalNotify: e.target.checked })} /> WhatsApp (local server) <span className="mcc-mute">— {snap.external.detail}</span>
        {snap.external.available ? <button type="button" className="mcc-link" onClick={() => void store.testExternal()}>Send test</button> : null}</label>
      <p className="mcc-note">Email: not configured — this app has no mail service. In-app and browser notifications always use the existing Notification Centre.</p>
      <h3 className="mcc-h3">Account sync</h3>
      <p className="mcc-note" style={{ marginTop: 0 }}><Badge tone={snap.sync.state === 'SYNCED' ? 'good' : snap.sync.state === 'ERROR' || snap.sync.state === 'MISSING_TABLE' ? 'bad' : 'muted'}>{snap.sync.state}</Badge> {snap.sync.detail} <button type="button" className="mcc-link" onClick={() => store.syncNow()}>Sync now</button></p>
      {confirm ? <Confirm title="Reset settings" text="Reset all Watchlist display and alert settings to their defaults? Your lists and alerts are kept." confirm="Reset" onNo={() => setConfirm(false)} onYes={() => { store.resetSettings(); setConfirm(false); }} /> : null}
    </Dialog>
  );
}
