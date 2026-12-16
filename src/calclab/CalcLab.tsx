/*
 * Calculator Lab — the page. Education and simulation only: there is no
 * order, bridge or broker function anywhere in this module tree.
 */
import { Component, Fragment, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { ResultChart } from './Chart.tsx';
import { historyCsv, historyJson, resultCsv, resultJson, resultText } from './export.ts';
import { CALCLAB_VERSION, CALCULATORS, calcById, calcsIn, categoryLabel, defaults, searchCalcs } from './registry.ts';
import type { CalcLabStore, LabSnapshot } from './store.ts';
import { CATEGORIES, type CalcDef, type CalcResult, type CategoryId, type FieldDef, type HistoryEntry, type Row, type Values } from './types.ts';
import { ROUNDING_NOTE } from './decimal.ts';

type Page = { k: 'overview' } | { k: 'cat'; id: CategoryId } | { k: 'calc'; id: string } | { k: 'history' } | { k: 'templates' };

const ICONS: Record<string, string> = {
  home: 'M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
  calc: 'M6 3h12a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM8 7h8M8 12h2M12 12h2M16 12h0M8 16h2M12 16h2M16 16h0',
  scale: 'M12 4v16M5 20h14M4 8h16M7 8l-3 6a3 3 0 0 0 6 0zM17 8l-3 6a3 3 0 0 0 6 0z',
  size: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  wave: 'M2 14c3 0 3-8 6-8s3 12 6 12 3-8 6-8 2 2 2 2',
  vol: 'M3 12h3l2-6 4 12 3-9 2 3h4',
  fib: 'M4 4h16M4 8.5h16M4 12h16M4 15h16M4 20h16',
  fx: 'M7 7h11l-3-3M17 17H6l3 3',
  pnl: 'M3 17l6-6 4 4 8-8M15 7h6v6',
  structure: 'M3 18l5-6 4 3 4-8 5 5',
  portfolio: 'M3 7h18v13H3zM8 7V4h8v3M3 12h18',
  history: 'M3 12a9 9 0 1 0 3-6.7M3 4v5h5M12 7v5l3 2',
  formula: 'M10 4H8a2 2 0 0 0-2 2v4l-2 2 2 2v4a2 2 0 0 0 2 2h2M14 4h2a2 2 0 0 1 2 2v4l2 2-2 2v4a2 2 0 0 1-2 2h-2',
  bookmark: 'M6 3h12v18l-6-4-6 4z',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  download: 'M12 3v12M7 10l5 5 5-5M4 21h16'
};
function Icon({ name }: { name: string }) { return <svg className="cl2-ico" viewBox="0 0 24 24" aria-hidden="true"><path d={ICONS[name] ?? ICONS.calc} /></svg>; }

const iso = (t: number | null | undefined) => (t ? new Date(t).toISOString().replace('T', ' ').slice(0, 19) + ' UTC' : 'N/A');
const ago = (t: number, now: number) => { const s = Math.max(0, Math.round((now - t) / 1000)); return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)}m ago` : s < 86400 ? `${Math.round(s / 3600)}h ago` : `${Math.round(s / 86400)}d ago`; };
const toneClass = (t?: Row['tone']) => (t ? `t-${t}` : '');

class Boundary extends Component<{ children: ReactNode; resetKey: string }, { err: string | null; key: string }> {
  override state = { err: null as string | null, key: '' };
  static getDerivedStateFromError(e: unknown) { return { err: String((e as Error)?.message || e).slice(0, 160) }; }
  static getDerivedStateFromProps(p: { resetKey: string }, s: { err: string | null; key: string }) { return p.resetKey !== s.key ? { err: null, key: p.resetKey } : null; }
  override render() { return this.state.err ? <div className="cl2-errors" role="alert"><b>This panel failed to draw.</b> {this.state.err} — inputs are kept; change a value or open another calculator.</div> : this.props.children; }
}

function useDebounced<T>(v: T, ms: number): T {
  const [d, setD] = useState(v);
  useEffect(() => { const t = setTimeout(() => setD(v), ms); return () => clearTimeout(t); }, [v, ms]);
  return d;
}

/* ---------------- fields ---------------- */
function FieldInput({ f, value, onChange, store, needsCandles, onToast }: { f: FieldDef; value: string; onChange: (v: string) => void; store: CalcLabStore; needsCandles: boolean; onToast: (m: string) => void }) {
  const id = `cl2-f-${f.key}`;
  const fileRef = useRef<HTMLInputElement>(null);
  let ctrl: ReactNode;
  if (f.kind === 'select' || f.kind === 'tf') {
    ctrl = <select id={id} value={value} onChange={e => onChange(e.target.value)}>{(f.options ?? []).map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select>;
  } else if (f.kind === 'instrument') {
    const list = store.instruments();
    ctrl = <select id={id} value={value} onChange={e => onChange(e.target.value)} data-cl-instrument="1">
      {f.optional && <option value="">— None (enter values manually) —</option>}
      {list.map(i => <option key={i.symbol} value={i.symbol}>{i.symbol} · {i.name}{needsCandles && !i.candles ? ' (no candle history)' : ''}</option>)}
    </select>;
  } else if (f.kind === 'textarea') {
    ctrl = <>
      <textarea id={id} value={value} spellCheck={false} onChange={e => onChange(e.target.value)} />
      {f.key === 'csv' && <div className="cl2-actions">
        <button type="button" className="cl2-btn" onClick={() => fileRef.current?.click()}>Import CSV file…</button>
        <input ref={fileRef} type="file" accept=".csv,text/csv,text/plain" hidden onChange={e => {
          const file = e.target.files?.[0]; e.target.value = '';
          if (!file) return;
          if (file.size > 2_000_000) { onToast('The file is larger than 2 MB — not imported.'); return; }
          file.text().then(t => { onChange(t); onToast(`Imported ${file.name} — rows are validated below.`); }).catch(() => onToast('The file could not be read.'));
        }} />
      </div>}
    </>;
  } else {
    ctrl = <input id={id} type="text" inputMode={f.kind === 'number' ? 'decimal' : 'text'} autoComplete="off" spellCheck={false} value={value} placeholder={f.placeholder} onChange={e => onChange(e.target.value)} />;
  }
  return <div className="cl2-field"><label htmlFor={id}>{f.label}{f.unit ? ` (${f.unit})` : ''}</label>{ctrl}{f.help && <span className="help">{f.help}</span>}</div>;
}

/* ---------------- result ---------------- */
function KV({ rows, toned, style }: { rows: readonly Row[]; toned?: boolean; style?: CSSProperties }) {
  return <dl className="cl2-kv" style={style}>{rows.map((r, i) => <Fragment key={i}><dt>{r.label}</dt><dd className={`mono ${toned ? toneClass(r.tone) : ''}`}>{r.value}{r.unit ? ` ${r.unit}` : ''}</dd></Fragment>)}</dl>;
}

function Section({ title, children, open: initial = true }: { title: string; children: ReactNode; open?: boolean }) {
  const [open, setOpen] = useState(initial);
  return <div className="cl2-sec"><button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>{title}<span className="sp" />{open ? '−' : '+'}</button>{open && children}</div>;
}

function ResultPanel({ calc, res, calcAt }: { calc: CalcDef; res: CalcResult; calcAt: number }) {
  if (res.pending) return <div className="cl2-pending" role="status"><b>Waiting for data.</b> {res.pending} Nothing is shown until real closed candles arrive.{(res.sources ?? []).map((s, i) => <div key={i} className="cl2-note">{s.provider} · {s.status}</div>)}</div>;
  if (!res.ok) return <div className="cl2-errors" role="alert" data-cl-errors="1"><b>Not calculated</b><ul>{res.errors.map((e, i) => <li key={i}>{e}</li>)}</ul></div>;
  const [head, ...rest] = res.results;
  return (
    <div data-cl-result={calc.id}>
      {head && <div className="cl2-head-res"><span className="lbl">{head.label}</span><span className={`val mono ${toneClass(head.tone)}`} data-cl-headline="1">{head.value}</span>{head.unit && <span className="unit">{head.unit}</span>}{head.note && <span className="cl2-note">{head.note}</span>}</div>}
      <div className="cl2-rows">{rest.map((r, i) => <div className="cl2-row" key={i}><span>{r.label}</span><b className={`mono ${toneClass(r.tone)}`}>{r.value}{r.unit ? <small style={{ display: 'inline', marginLeft: 6 }}>{r.unit}</small> : null}</b>{r.note && <small>{r.note}</small>}</div>)}</div>
      {res.chart && <ResultChart chart={res.chart} />}
      {res.table && <div className="cl2-scroll"><table className="cl2-table"><thead><tr>{res.table.head.map((h, i) => <th key={i} scope="col">{h}</th>)}</tr></thead><tbody>{res.table.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className="mono">{c}</td>)}</tr>)}</tbody></table></div>}
      <Section title="Inputs"><KV rows={res.inputs} /></Section>
      <Section title="Formula"><ul>{res.formula.map((f, i) => <li key={i} className="mono">{f}</li>)}</ul></Section>
      <Section title="Calculation"><ol>{res.steps.map((s, i) => <li key={i} className="mono">{s}</li>)}</ol></Section>
      <Section title="Result"><KV rows={res.results} toned /></Section>
      <Section title="Interpretation"><p style={{ margin: '6px 0 0' }}>{res.interpretation}</p></Section>
      <Section title="Data quality">
        <ul>
          {res.quality.missing.map((x, i) => <li key={'m' + i} className="t-warn">Missing: {x}</li>)}
          {res.quality.assumptions.map((x, i) => <li key={'a' + i}>Assumption: {x}</li>)}
          {res.quality.limitations.map((x, i) => <li key={'l' + i}>Limitation: {x}</li>)}
          <li>Rounding: {res.rounding || ROUNDING_NOTE}</li>
          <li>Formula version <span className="mono">{calc.version}</span> · engine <span className="mono">{CALCLAB_VERSION}</span> · calculated {iso(calcAt)}</li>
        </ul>
        <div className="cl2-src">{(res.sources ?? []).length ? (res.sources ?? []).map((s, i) => <span key={i} className={`cl2-badge ${s.status === 'LIVE' || s.status === 'CLOSED CANDLES' ? 'bull' : s.status === 'UNAVAILABLE' || s.status === 'STALE' ? 'bear' : s.status === 'USER' || s.status === 'HYPOTHETICAL' ? 'warn' : ''}`} title={s.detail}>{s.provider} · {s.status}{s.at ? ' · ' + iso(s.at) : ''}</span>) : <span className="cl2-badge">Inputs only — no market data used</span>}</div>
      </Section>
    </div>
  );
}

/* ---------------- calculator view ---------------- */
function CalcView({ store, snap, calc, values, setValues, fromHistory, onToast }: { store: CalcLabStore; snap: LabSnapshot; calc: CalcDef; values: Values; setValues: (v: Values) => void; fromHistory: HistoryEntry | null; onToast: (m: string) => void }) {
  const debounced = useDebounced(values, 250);
  const needs = useMemo(() => calc.needs?.(debounced) ?? [], [calc, debounced]);
  useEffect(() => { store.want(needs); }, [store, needs]);
  useEffect(() => () => store.want([]), [store, calc.id]);
  /* recompute when inputs settle or new data arrives (snap.v) */
  const [res, calcAt] = useMemo(() => [store.run(calc, debounced), store.deps.now()] as const, [store, calc, debounced, snap.v]);
  const [adv, setAdv] = useState(false);
  const [tplName, setTplName] = useState<string | null>(null);
  const [delFormula, setDelFormula] = useState<string | null>(null);
  const shown = calc.fields.filter(f => !f.showIf || f.showIf(values));
  const main = shown.filter(f => !f.advanced), extra = shown.filter(f => f.advanced);
  const set = (k: string, v: string) => setValues({ ...values, [k]: v });
  const fav = snap.prefs.favourites.includes(calc.id);
  const dl = (name: string, mime: string, text: string) => { if (store.deps.download) { store.deps.download(name, mime, text); onToast(`Exported ${name}`); } else onToast('Export is not available here.'); };
  const stamp = new Date(calcAt).toISOString().slice(0, 19).replace(/[:T]/g, '-');
  const copy = async () => {
    const text = resultText(calc, res, calcAt);
    let ok = false;
    try { ok = store.deps.copy ? await store.deps.copy(text) : (await navigator.clipboard.writeText(text), true); } catch { ok = false; }
    onToast(ok ? 'Result copied as text.' : 'Copy is not available in this browser — use Export instead.');
  };
  return (
    <>
      <div className="cl2-head">
        <div><h2>{calc.name}</h2><p>{calc.summary}</p></div>
        <span className="sp" />
        <span className="cl2-badge">{categoryLabel(calc.category)}</span>
        <span className="cl2-badge mono">{calc.version}</span>
        <button type="button" className="cl2-star" aria-pressed={fav} aria-label={fav ? 'Remove from favourites' : 'Add to favourites'} title={fav ? 'Remove from favourites' : 'Add to favourites'} onClick={() => store.toggleFavourite(calc.id)}>★</button>
      </div>
      {fromHistory && <div className="cl2-pending" role="status">Opened from history (saved {iso(fromHistory.at)}): saved result <b className="mono">{fromHistory.results[0]?.value ?? 'N/A'}</b>. The result below is recomputed from the same inputs with formula version <span className="mono">{calc.version}</span>{fromHistory.version !== calc.version ? <b className="t-warn"> — the entry was saved with {fromHistory.version}; results can differ.</b> : ''}{fromHistory.sources.length ? ' Market data may have changed since it was saved.' : ''}</div>}
      <div className="cl2-work">
        <div className="cl2-card"><h3>Inputs</h3>
          <form className="cl2-form" onSubmit={e => e.preventDefault()} aria-label={`${calc.name} inputs`}>
            {main.map(f => <FieldInput key={f.key} f={f} value={values[f.key] ?? ''} onChange={v => set(f.key, v)} store={store} needsCandles={!!calc.needs} onToast={onToast} />)}
            {extra.length > 0 && <div className="cl2-adv"><button type="button" aria-expanded={adv} onClick={() => setAdv(!adv)}>{adv ? '▾' : '▸'} Advanced settings ({extra.length})</button>
              {adv && <div className="cl2-form" style={{ marginTop: 8 }}>{extra.map(f => <FieldInput key={f.key} f={f} value={values[f.key] ?? ''} onChange={v => set(f.key, v)} store={store} needsCandles={!!calc.needs} onToast={onToast} />)}</div>}
            </div>}
            <div className="cl2-actions">
              <button type="button" className="cl2-btn primary" disabled={!res.ok} onClick={() => { const h = store.addHistory(calc, debounced, res); onToast(h ? 'Saved to history.' : 'Only a completed result can be saved.'); }}><Icon name="history" />Save to history</button>
              <button type="button" className="cl2-btn" onClick={() => setTplName(tplName === null ? calc.name : null)}><Icon name="bookmark" />Save as template</button>
              <button type="button" className="cl2-btn" onClick={() => setValues(defaults(calc))}>Reset inputs</button>
            </div>
            {tplName !== null && <div className="cl2-actions"><input aria-label="Template name" className="cl2-search" style={{ flex: 1 }} value={tplName} onChange={e => setTplName(e.target.value)} /><button type="button" className="cl2-btn primary" onClick={() => { store.addTemplate(calc, tplName, values); setTplName(null); onToast('Template saved.'); }}>Save</button><button type="button" className="cl2-btn" onClick={() => setTplName(null)}>Cancel</button></div>}
            {calc.id === 'formula' && <div className="cl2-adv">
              <div className="cl2-actions"><button type="button" className="cl2-btn primary" disabled={!res.ok} onClick={() => { store.saveFormula(values.name ?? '', values.expr ?? '', values.vars ?? ''); onToast('Formula saved — it is listed below for reuse.'); }}>Save formula</button></div>
              <div className="cl2-list" style={{ marginTop: 6 }}>
                {snap.formulas.length ? snap.formulas.map(f => <div key={f.id}><span className="nm"><b>{f.name}</b> <span className="mono cl2-note">{f.expr}</span></span><span className="meta">
                  {delFormula === f.id ? <><button type="button" className="cl2-btn danger" onClick={() => { store.deleteFormula(f.id); setDelFormula(null); onToast('Formula deleted.'); }}>Confirm delete</button> <button type="button" className="cl2-btn" onClick={() => setDelFormula(null)}>Cancel</button></>
                    : <><button type="button" className="cl2-btn" onClick={() => setValues({ ...values, name: f.name, expr: f.expr, vars: f.vars })}>Load</button> <button type="button" className="cl2-btn" onClick={() => setDelFormula(f.id)}>Delete…</button></>}
                </span></div>) : <div className="cl2-empty">No saved formulas yet.</div>}
              </div>
            </div>}
          </form>
        </div>
        <div className="cl2-card" aria-live="polite"><h3>Result<span className="sp" />
          <button type="button" className="cl2-btn" disabled={!res.ok} onClick={() => void copy()}><Icon name="copy" />Copy</button>
          <button type="button" className="cl2-btn" disabled={!res.ok} onClick={() => dl(`calclab-${calc.id}-${stamp}.json`, 'application/json', resultJson(calc, debounced, res, calcAt))}><Icon name="download" />JSON</button>
          <button type="button" className="cl2-btn" disabled={!res.ok} onClick={() => dl(`calclab-${calc.id}-${stamp}.csv`, 'text/csv', resultCsv(calc, res, calcAt))}><Icon name="download" />CSV</button>
        </h3>
          <Boundary resetKey={calc.id + JSON.stringify(debounced)}><ResultPanel calc={calc} res={res} calcAt={calcAt} /></Boundary>
        </div>
      </div>
    </>
  );
}

/* ---------------- overview ---------------- */
function Overview({ store, snap, open, openCat, openHistory, openTemplate }: { store: CalcLabStore; snap: LabSnapshot; open: (id: string) => void; openCat: (c: CategoryId) => void; openHistory: (h: HistoryEntry) => void; openTemplate: (id: string) => void }) {
  const now = store.deps.now();
  const inst = store.instruments();
  const states = inst.map(i => store.quote(i.symbol).state);
  const live = states.filter(s => s === 'LIVE').length, delayed = states.filter(s => s === 'DELAYED').length;
  const st = store.loadStats();
  const audit = snap.audit;
  const okRuns = audit.filter(a => a.outcome === 'OK');
  const avgMs = okRuns.length ? okRuns.reduce((a, x) => a + x.ms, 0) / okRuns.length : null;
  return (
    <>
      <div className="cl2-head"><div><h2>Quantitative Calculator Centre</h2><p>Transparent calculations for trading mathematics, risk education, indicators, levels and performance — every result shows its inputs, formula, steps, data source and limitations. Educational and simulation-only: nothing here can place an order.</p></div><span className="sp" /><span className="cl2-badge gold">EDUCATION · SIMULATION ONLY</span></div>
      <div className="cl2-tiles" data-cl-overview="1">
        <div className="cl2-tile"><span>Calculators</span><b data-cl-total="1">{CALCULATORS.length}</b><small>{CATEGORIES.length} categories</small></div>
        <div className="cl2-tile"><span>Favourites</span><b>{snap.prefs.favourites.length}</b><small>starred calculators</small></div>
        <div className="cl2-tile"><span>Saved calculations</span><b>{snap.history.length}</b><small>history in this browser</small></div>
        <div className="cl2-tile"><span>Templates</span><b>{snap.templates.length}</b><small>{snap.formulas.length} saved formulas</small></div>
        <div className="cl2-tile"><span>Last calculation</span><b style={{ fontSize: 14 }}>{snap.lastCalcAt ? ago(snap.lastCalcAt, now) : 'None yet'}</b><small>{snap.lastCalcAt ? iso(snap.lastCalcAt) : 'this visit'}</small></div>
        <div className="cl2-tile"><span>Engine</span><b style={{ fontSize: 14 }} className="t-bull">READY</b><small className="mono">{CALCLAB_VERSION} · Decimal 34 digits{avgMs !== null ? ` · avg ${avgMs.toFixed(1)} ms` : ''}</small></div>
        <div className="cl2-tile"><span>Price stream</span><b style={{ fontSize: 14 }} className={live + delayed ? 't-bull' : 't-warn'}>{live + delayed ? `${live} LIVE · ${delayed} DELAYED` : 'NO FRESH QUOTES'}</b><small>of {inst.length} instruments (LIVE ≤ 15 s, DELAYED ≤ 2 min)</small></div>
        <div className="cl2-tile"><span>Candle history</span><b style={{ fontSize: 14 }} className={st.failures && !st.requests ? 't-bear' : ''}>{st.requests ? `${st.requests} requests` : 'Not requested yet'}</b><small>{st.requests ? `${st.failures} failed · ${st.cacheHits} cached${st.lastLatencyMs !== null ? ` · ${st.lastLatencyMs} ms` : ''}` : 'loaded only when a candle calculator is open'}</small></div>
      </div>
      {snap.persist && <div className="cl2-pending" role="status">{snap.persist}</div>}
      <div className="cl2-card"><h3>Categories</h3>
        <div className="cl2-cats">{CATEGORIES.map(c => <button type="button" key={c.id} className="cl2-cat" onClick={() => openCat(c.id)} data-cl-cat={c.id}><Icon name={c.icon} /><span><b>{c.label}</b><small>{calcsIn(c.id).length} calculator{calcsIn(c.id).length === 1 ? '' : 's'}</small></span></button>)}</div>
      </div>
      <div className="cl2-grid" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(280px,1fr))' }}>
        <div className="cl2-card"><h3>Favourites</h3><div className="cl2-list">{snap.prefs.favourites.length ? snap.prefs.favourites.map(id => calcById(id)).filter((c): c is CalcDef => !!c).map(c => <button type="button" key={c.id} onClick={() => open(c.id)}><span className="nm">★ {c.name}</span><span className="meta">{categoryLabel(c.category)}</span></button>) : <div className="cl2-empty">Star a calculator to pin it here.</div>}</div></div>
        <div className="cl2-card"><h3>Recently used</h3><div className="cl2-list">{snap.prefs.recent.length ? snap.prefs.recent.map(id => calcById(id)).filter((c): c is CalcDef => !!c).map(c => <button type="button" key={c.id} onClick={() => open(c.id)}><span className="nm">{c.name}</span><span className="meta">{categoryLabel(c.category)}</span></button>) : <div className="cl2-empty">Calculators you open appear here.</div>}</div></div>
        <div className="cl2-card"><h3>Recent calculations</h3><div className="cl2-list">{snap.history.length ? snap.history.slice(0, 6).map(h => <button type="button" key={h.id} onClick={() => openHistory(h)}><span className="nm">{h.calcName}{h.instrument ? ` · ${h.instrument}` : ''}</span><span className="meta mono">{h.results[0]?.value ?? ''} · {ago(h.at, now)}</span></button>) : <div className="cl2-empty">Use “Save to history” on a result to keep it.</div>}</div></div>
        <div className="cl2-card"><h3>Templates</h3><div className="cl2-list">{snap.templates.length ? snap.templates.slice(0, 6).map(t => <button type="button" key={t.id} onClick={() => openTemplate(t.id)}><span className="nm">{t.name}</span><span className="meta">{calcById(t.calcId)?.name ?? t.calcId}</span></button>) : <div className="cl2-empty">Save a calculator’s inputs as a template to reuse them.</div>}</div></div>
        <div className="cl2-card"><h3>Calculation audit log</h3><div className="cl2-list">{audit.length ? audit.slice(0, 6).map((a, i) => <div key={i}><span className="nm">{calcById(a.calcId)?.name ?? a.calcId}</span><span className={`meta ${a.outcome === 'OK' ? 't-bull' : a.outcome === 'PENDING' ? '' : 't-warn'}`}>{a.outcome} · {a.ms} ms · {ago(a.at, now)}</span></div>) : <div className="cl2-empty">No calculations this visit.</div>}</div></div>
      </div>
    </>
  );
}

/* ---------------- history ---------------- */
function HistoryView({ store, snap, openHistory, onToast }: { store: CalcLabStore; snap: LabSnapshot; openHistory: (h: HistoryEntry) => void; onToast: (m: string) => void }) {
  const [q, setQ] = useState('');
  const [favOnly, setFavOnly] = useState(false);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState(false);
  const [cmp, setCmp] = useState<[HistoryEntry, HistoryEntry] | null>(null);
  const now = store.deps.now();
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const list = snap.history.filter(h => (!favOnly || h.favourite) && words.every(w => `${h.calcName} ${h.instrument ?? ''} ${h.tf ?? ''} ${h.version} ${h.results.map(r => r.value).join(' ')} ${Object.values(h.inputs).join(' ')}`.toLowerCase().includes(w)));
  const chosen = snap.history.filter(h => sel.has(h.id));
  const exportSet = chosen.length ? chosen : list;
  const dl = (name: string, mime: string, text: string) => { if (store.deps.download) { store.deps.download(name, mime, text); onToast(`Exported ${exportSet.length} entr${exportSet.length === 1 ? 'y' : 'ies'}.`); } };
  const toggle = (id: string) => { const s = new Set(sel); if (s.has(id)) s.delete(id); else s.add(id); setSel(s); setConfirm(false); };
  return (
    <>
      <div className="cl2-head"><div><h2>Calculation history</h2><p>Saved calculations with their inputs, formula version, data sources and results. Stored only in this browser ({snap.history.length} of 500 kept).</p></div></div>
      <div className="cl2-hist-tools">
        <input type="search" aria-label="Search history" placeholder="Search calculator, instrument, value…" value={q} onChange={e => setQ(e.target.value)} />
        <button type="button" className="cl2-btn" aria-pressed={favOnly} onClick={() => setFavOnly(!favOnly)}>★ Favourites only</button>
        <button type="button" className="cl2-btn" disabled={chosen.length !== 2} onClick={() => setCmp([chosen[0]!, chosen[1]!])}>Compare 2</button>
        <button type="button" className="cl2-btn" disabled={!exportSet.length} onClick={() => dl('calclab-history.json', 'application/json', historyJson(exportSet))}><Icon name="download" />JSON{chosen.length ? ` (${chosen.length})` : ''}</button>
        <button type="button" className="cl2-btn" disabled={!exportSet.length} onClick={() => dl('calclab-history.csv', 'text/csv', historyCsv(exportSet))}><Icon name="download" />CSV{chosen.length ? ` (${chosen.length})` : ''}</button>
        <button type="button" className="cl2-btn danger" disabled={!chosen.length} onClick={() => setConfirm(true)}>Delete selected…</button>
      </div>
      {confirm && chosen.length > 0 && <div className="cl2-confirm" role="alertdialog" aria-label="Confirm deletion"><span>Delete {chosen.length} saved calculation{chosen.length === 1 ? '' : 's'} permanently from this browser? Export first if you want a copy.</span><button type="button" className="cl2-btn danger" data-cl-confirm-delete="1" onClick={() => { const n = store.deleteHistory([...sel]); setSel(new Set()); setConfirm(false); onToast(`Deleted ${n} entr${n === 1 ? 'y' : 'ies'}.`); }}>Delete {chosen.length}</button><button type="button" className="cl2-btn" onClick={() => setConfirm(false)}>Cancel</button></div>}
      {cmp && <div className="cl2-card"><h3>Comparison<span className="sp" /><button type="button" className="cl2-btn" onClick={() => setCmp(null)}>Close</button></h3>
        <div className="cl2-cmp">{cmp.map(h => <div key={h.id}><b>{h.calcName}</b><div className="cl2-note mono">{iso(h.at)} · {h.version}</div>
          <KV rows={h.inputRows} />
          <KV rows={h.results} toned style={{ borderTop: '1px solid rgba(255,255,255,.08)', paddingTop: 6 }} />
        </div>)}</div></div>}
      <div className="cl2-card"><div className="cl2-list" data-cl-history="1">
        {list.length ? list.map(h => <div key={h.id}>
          <input type="checkbox" aria-label={`Select ${h.calcName} ${iso(h.at)}`} checked={sel.has(h.id)} onChange={() => toggle(h.id)} />
          <button type="button" className="cl2-star" aria-pressed={h.favourite} aria-label="Favourite" onClick={() => store.toggleHistoryFavourite(h.id)}>★</button>
          <span className="nm"><b>{h.calcName}</b>{h.instrument ? ` · ${h.instrument}` : ''}{h.tf ? ` · ${h.tf}` : ''} — <span className="mono">{h.results[0]?.label}: {h.results[0]?.value}</span></span>
          <span className="meta">{h.version} · {ago(h.at, now)} <button type="button" className="cl2-btn" onClick={() => openHistory(h)}>View</button></span>
        </div>) : <div className="cl2-empty">{snap.history.length ? 'No entry matches.' : 'No saved calculations yet.'}</div>}
      </div></div>
    </>
  );
}

function TemplatesView({ store, snap, openTemplate, onToast }: { store: CalcLabStore; snap: LabSnapshot; openTemplate: (id: string) => void; onToast: (m: string) => void }) {
  const [del, setDel] = useState<string | null>(null);
  return (
    <>
      <div className="cl2-head"><div><h2>Templates</h2><p>Saved input sets. Opening a template fills the calculator; nothing is calculated from stored results.</p></div></div>
      <div className="cl2-card"><div className="cl2-list">{snap.templates.length ? snap.templates.map(t => <div key={t.id}><span className="nm"><b>{t.name}</b> · {calcById(t.calcId)?.name ?? t.calcId}</span><span className="meta">
        {del === t.id ? <><button type="button" className="cl2-btn danger" onClick={() => { store.deleteTemplate(t.id); setDel(null); onToast('Template deleted.'); }}>Confirm delete</button> <button type="button" className="cl2-btn" onClick={() => setDel(null)}>Cancel</button></>
          : <><button type="button" className="cl2-btn" onClick={() => openTemplate(t.id)}>Open</button> <button type="button" className="cl2-btn" onClick={() => setDel(t.id)}>Delete…</button></>}
      </span></div>) : <div className="cl2-empty">No templates yet — use “Save as template” in any calculator.</div>}</div></div>
    </>
  );
}

function CalcList({ calcs, open, title, sub }: { calcs: readonly CalcDef[]; open: (id: string) => void; title: string; sub: string }) {
  return (
    <>
      <div className="cl2-head"><div><h2>{title}</h2><p>{sub}</p></div></div>
      <div className="cl2-cats">{calcs.map(c => <button type="button" key={c.id} className="cl2-cat" onClick={() => open(c.id)} data-cl-open={c.id}><Icon name={CATEGORIES.find(x => x.id === c.category)?.icon ?? 'calc'} /><span><b>{c.name}</b><small>{c.summary}</small></span></button>)}</div>
      {!calcs.length && <div className="cl2-empty">No calculator matches. Try “risk”, “pip”, “fibonacci”, “rsi” or “drawdown”.</div>}
    </>
  );
}

/* ---------------- page ---------------- */
export function CalcLab({ store, initial }: { store: CalcLabStore; initial?: string | undefined }) {
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const [page, setPage] = useState<Page>(initial && calcById(initial) ? { k: 'calc', id: initial } : { k: 'overview' });
  const [q, setQ] = useState('');
  const drafts = useRef(new Map<string, Values>());
  const [, bump] = useState(0);
  const [fromHistory, setFromHistory] = useState<HistoryEntry | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 3200); return () => clearTimeout(t); }, [toast]);
  const open = useCallback((id: string, values?: Values, hist: HistoryEntry | null = null) => {
    const c = calcById(id); if (!c) return;
    if (values) drafts.current.set(id, { ...defaults(c), ...values });
    setFromHistory(hist); setQ(''); setPage({ k: 'calc', id }); store.touchRecent(id);
  }, [store]);
  const openHistory = (h: HistoryEntry) => open(h.calcId, h.inputs, h);
  const openTemplate = (id: string) => { const t = snap.templates.find(x => x.id === id); if (t) open(t.calcId, t.inputs); };
  const calc = page.k === 'calc' ? calcById(page.id) : null;
  const values = calc ? drafts.current.get(calc.id) ?? defaults(calc) : {};
  const setValues = (v: Values) => { if (calc) { drafts.current.set(calc.id, v); bump(x => x + 1); } };
  const results = q.trim() ? searchCalcs(q) : null;
  const go = (p: Page) => { setQ(''); setFromHistory(null); setPage(p); };
  const cur = (p: Page) => (!results && page.k === p.k && (p.k !== 'cat' || (page.k === 'cat' && page.id === p.id)) ? 'page' : undefined);
  return (
    <div className="cl2" data-cl-lab="1">
      <aside className="cl2-side" aria-label="Calculator library">
        <div className="cl2-brand"><b>Calculator Lab</b><span>{CALCULATORS.length} calculators · education only</span></div>
        <input className="cl2-search" type="search" aria-label="Search calculators" placeholder="Search calculators…" value={q} onChange={e => setQ(e.target.value)} data-cl-search="1" />
        <nav className="cl2-nav">
          <button type="button" aria-current={cur({ k: 'overview' })} onClick={() => go({ k: 'overview' })}><Icon name="home" />Overview</button>
          <button type="button" aria-current={cur({ k: 'history' })} onClick={() => go({ k: 'history' })}><Icon name="history" />History<span className="n">{snap.history.length}</span></button>
          <button type="button" aria-current={cur({ k: 'templates' })} onClick={() => go({ k: 'templates' })}><Icon name="bookmark" />Templates<span className="n">{snap.templates.length}</span></button>
          <div className="sep" />
          {CATEGORIES.map(c => <button type="button" key={c.id} aria-current={cur({ k: 'cat', id: c.id }) ?? (calc && calc.category === c.id && !results ? 'page' : undefined)} onClick={() => go({ k: 'cat', id: c.id })} data-cl-nav={c.id}><Icon name={c.icon} />{c.label}<span className="n">{calcsIn(c.id).length}</span></button>)}
        </nav>
      </aside>
      <main className="cl2-main">
        {results ? <CalcList calcs={results} open={id => open(id)} title={`Search: “${q.trim().slice(0, 40)}”`} sub={`${results.length} calculator${results.length === 1 ? '' : 's'} found`} />
          : page.k === 'overview' ? <Overview store={store} snap={snap} open={id => open(id)} openCat={id => go({ k: 'cat', id })} openHistory={openHistory} openTemplate={openTemplate} />
            : page.k === 'history' ? <HistoryView store={store} snap={snap} openHistory={openHistory} onToast={setToast} />
              : page.k === 'templates' ? <TemplatesView store={store} snap={snap} openTemplate={openTemplate} onToast={setToast} />
                : page.k === 'cat' ? <CalcList calcs={calcsIn(page.id)} open={id => open(id)} title={categoryLabel(page.id)} sub="Choose a calculator. Every result shows inputs, formula, calculation, result, interpretation and data quality." />
                  : calc ? <CalcView key={calc.id} store={store} snap={snap} calc={calc} values={values} setValues={setValues} fromHistory={fromHistory} onToast={setToast} /> : null}
        {toast && <div className="cl2-toast" role="status">{toast}</div>}
      </main>
    </div>
  );
}
