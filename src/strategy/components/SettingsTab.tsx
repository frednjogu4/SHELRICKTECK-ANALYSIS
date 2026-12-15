/* Strategy settings: validated (both weight tables must total 100), versioned and audited. */
import { useEffect, useState } from 'react';
import type { StrategyConfig } from '../config.ts';
import { DEFAULT_CONFIG, NUM_RULES, configVersion, validateConfig } from '../config.ts';
import type { AuditEntry } from '../store.ts';
import { COMPONENTS, COMPONENT_LABEL, TFS, type ComponentId, type Tf } from '../types.ts';
import { utc } from './bits.tsx';

type NumKey = keyof typeof NUM_RULES;
const GROUPS: readonly { title: string; keys: readonly NumKey[] }[] = [
  { title: 'Swing & structure detection', keys: ['swingStrength', 'internalSwingStrength', 'bosMinAtr', 'chochMinAtr', 'recentBars'] },
  { title: 'Liquidity', keys: ['equalTolAtr'] },
  { title: 'Order block & FVG rules', keys: ['obDisplacementAtr', 'fvgMinAtr', 'zoneNearAtr'] },
  { title: 'Indicator periods & thresholds', keys: ['emaFast', 'emaSlow', 'emaTrend', 'rsiPeriod', 'atrPeriod', 'rsiBull', 'rsiBear'] },
  { title: 'Evidence & data quality', keys: ['minCoverage', 'minBars', 'freshnessPeriods', 'directionMargin'] }
];

export function SettingsTab({ config, audit, note, onApply, onReset }: { config: StrategyConfig; audit: readonly AuditEntry[]; note: string | null; onApply(c: StrategyConfig): string[]; onReset(): string[] }) {
  const [draft, setDraft] = useState<StrategyConfig>(config);
  const [errors, setErrors] = useState<string[]>([]);
  const [saved, setSaved] = useState<string | null>(null);
  useEffect(() => { setDraft(config); }, [config]);
  const live = validateConfig(draft);
  const cw = COMPONENTS.reduce((s, id) => s + (Number(draft.componentWeights[id]) || 0), 0);
  const tw = TFS.reduce((s, tf) => s + (Number(draft.tfWeights[tf]) || 0), 0);
  const num = (v: string) => (v.trim() === '' ? NaN : Number(v));
  const setN = (k: NumKey, v: string) => { setDraft({ ...draft, [k]: num(v) }); setSaved(null); };
  const setCW = (id: ComponentId, v: string) => { setDraft({ ...draft, componentWeights: { ...draft.componentWeights, [id]: num(v) } }); setSaved(null); };
  const setTW = (tf: Tf, v: string) => { setDraft({ ...draft, tfWeights: { ...draft.tfWeights, [tf]: num(v) } }); setSaved(null); };
  const apply = () => { const e = onApply(draft); setErrors(e); setSaved(e.length ? null : 'Applied as ' + configVersion(draft) + ' — the loaded candles were re-analysed.'); };
  const dirty = configVersion(draft) !== configVersion(config);
  return (
    <div data-testid="sb-settings">
      <section className="sb-card" aria-labelledby="sb-set-h">
        <h3 id="sb-set-h"><span>Strategy settings</span><span className="sb-mono sb-gold" data-active-version>{configVersion(config)}{configVersion(config) === configVersion(DEFAULT_CONFIG) ? ' (default)' : ''}</span></h3>
        {note && <p className="sb-note warn">{note}</p>}
        {GROUPS.map(g => <div key={g.title}><h4>{g.title}</h4><div className="sb-form">
          {g.keys.map(k => { const r = NUM_RULES[k], v = draft[k], bad = typeof v !== 'number' || !Number.isFinite(v) || v < r.min || v > r.max || (!!r.int && !Number.isInteger(v)); return (
            <label key={k} className="sb-field">{r.label}<input type="number" inputMode="decimal" min={r.min} max={r.max} step={r.int ? 1 : 0.01} value={Number.isFinite(v) ? v : ''} aria-invalid={bad} onChange={e => setN(k, e.target.value)} data-cfg={k} /></label>
          ); })}
        </div></div>)}
        <h4>Candle-close confirmation</h4>
        <label className="sb-chk"><input type="checkbox" checked={draft.bosCloseConfirm} onChange={e => { setDraft({ ...draft, bosCloseConfirm: e.target.checked }); setSaved(null); }} data-cfg="bosCloseConfirm" /> BOS / CHOCH confirmed only by a candle close beyond the swing (off: a wick beyond also confirms)</label>
        <h4>Component weights <span className={cw === 100 ? 'sb-bull' : 'sb-bear'} data-cw-total>total {Math.round(cw * 100) / 100}%</span></h4>
        <div className="sb-form">{COMPONENTS.map(id => <label key={id} className="sb-field">{COMPONENT_LABEL[id]}<input type="number" min={0} max={100} step={1} value={Number.isFinite(draft.componentWeights[id]) ? draft.componentWeights[id] : ''} onChange={e => setCW(id, e.target.value)} data-cw={id} /></label>)}</div>
        <h4>Timeframe weights <span className={tw === 100 ? 'sb-bull' : 'sb-bear'} data-tw-total>total {Math.round(tw * 100) / 100}%</span></h4>
        <div className="sb-form">{TFS.map(tf => <label key={tf} className="sb-field">{tf}<input type="number" min={0} max={100} step={1} value={Number.isFinite(draft.tfWeights[tf]) ? draft.tfWeights[tf] : ''} onChange={e => setTW(tf, e.target.value)} data-tw={tf} /></label>)}</div>
        {(errors.length > 0 || live.length > 0) && <ul className="sb-note bad" role="alert" data-cfg-errors style={{ paddingLeft: 26 }}>{(errors.length ? errors : live).map((e, i) => <li key={i}>{e}</li>)}</ul>}
        {saved && <p className="sb-note" role="status">{saved}</p>}
        <div className="sb-actions" style={{ marginTop: 10 }}>
          <button type="button" className="sb-btn primary" disabled={!dirty || live.length > 0} onClick={apply} data-sb-apply>Apply settings</button>
          <button type="button" className="sb-btn" disabled={!dirty} onClick={() => { setDraft(config); setErrors([]); }}>Discard changes</button>
          <button type="button" className="sb-btn" onClick={() => { const e = onReset(); setErrors(e); setSaved(e.length ? null : 'Defaults restored.'); }} data-sb-reset>Restore defaults</button>
        </div>
      </section>
      <section className="sb-card" style={{ marginTop: 12 }} aria-labelledby="sb-audit-h" data-testid="sb-audit">
        <h3 id="sb-audit-h">Settings audit trail</h3>
        <div className="sb-scroll"><table className="sb-table">
          <thead><tr><th>Changed (UTC)</th><th>From</th><th>To</th><th>Changes</th></tr></thead>
          <tbody>
            {[...audit].reverse().map((a, i) => <tr key={i} data-audit={a.to}><td>{utc(a.at)}</td><td className="sb-mono">{a.from}</td><td className="sb-mono">{a.to}</td><td>{a.changes.join(' · ')}</td></tr>)}
            {!audit.length && <tr><td colSpan={4} className="sb-neu">Default settings — no change recorded.</td></tr>}
          </tbody>
        </table></div>
      </section>
    </div>
  );
}
