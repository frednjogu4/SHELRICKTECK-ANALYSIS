import type { Filters, Session } from '../model.ts';
import { SESSIONS, activeFilterCount } from '../model.ts';
import type { AssetClass, ScannerInstrument, Timeframe } from '../types.ts';
import { ASSET_CLASSES, TIMEFRAMES } from '../types.ts';
import { Field, Segmented } from './ui.tsx';

export function FiltersBar({ f, universe, shown, onChange, onReset }: {
  f: Filters; universe: readonly ScannerInstrument[]; shown: number; onChange: (p: Partial<Filters>) => void; onReset: () => void;
}) {
  const toggle = <T extends string>(list: readonly T[], v: T): T[] => (list.includes(v) ? list.filter(x => x !== v) : [...list, v]);
  const present = new Set(universe.map(u => u.assetClass));
  const active = activeFilterCount(f);
  return (
    <section className="msx-filters" aria-label="Scanner filters">
      <div className="msx-filter-row">
        <div className="msx-chips" role="group" aria-label="Asset class" data-filter="asset">
          <button type="button" className={`msx-chip${f.assetClasses.length === 0 ? ' on' : ''}`} aria-pressed={f.assetClasses.length === 0} data-asset="ALL" onClick={() => onChange({ assetClasses: [] })}>All</button>
          {ASSET_CLASSES.map((a: AssetClass) => (
            <button key={a} type="button" className={`msx-chip${f.assetClasses.includes(a) ? ' on' : ''}`} aria-pressed={f.assetClasses.includes(a)} data-asset={a}
              disabled={!present.has(a)} title={present.has(a) ? undefined : `No ${a.toLowerCase()} market in the scanner list`}
              onClick={() => onChange({ assetClasses: toggle(f.assetClasses, a) })}>{a}</button>
          ))}
        </div>
        <input className="msx-input msx-search" id="msxSearch" type="search" placeholder="Search instrument…" aria-label="Search instruments" value={f.search}
          onChange={(e) => onChange({ search: e.currentTarget.value })} />
      </div>
      <div className="msx-chips msx-inst-chips" role="group" aria-label="Instruments" data-filter="instrument">
        {universe.map(u => (
          <button key={u.symbol} type="button" className={`msx-chip sm${f.instruments.includes(u.symbol) ? ' on' : ''}`} aria-pressed={f.instruments.includes(u.symbol)}
            data-inst={u.symbol} onClick={() => onChange({ instruments: toggle(f.instruments, u.symbol) })}>{u.display}</button>
        ))}
      </div>
      <div className="msx-filter-grid">
        <Field label="Timeframe">
          <Segmented<Timeframe> name="timeframe" label="Timeframe" value={f.timeframe} options={TIMEFRAMES.map(t => ({ value: t, label: t }))} onChange={(v) => onChange({ timeframe: v })} />
        </Field>
        <Field label="Direction">
          <Segmented<Filters['direction']> name="direction" label="Direction" value={f.direction}
            options={[{ value: 'ALL', label: 'All' }, { value: 'BUY', label: 'BUY', tone: 'good' }, { value: 'SELL', label: 'SELL', tone: 'bad' }, { value: 'WAIT', label: 'WAIT', tone: 'muted' }]}
            onChange={(v) => onChange({ direction: v })} />
        </Field>
        <Field label={`Min. confidence · ${f.minConfidence}`} htmlFor="msxMinConf">
          <input id="msxMinConf" className="msx-range" type="range" min={0} max={100} step={5} value={f.minConfidence}
            onChange={(e) => onChange({ minConfidence: Number(e.currentTarget.value) })} aria-valuetext={`${f.minConfidence} of 100`} />
        </Field>
        <Field label="Min. R:R" htmlFor="msxMinRR">
          <select id="msxMinRR" className="msx-input" value={String(f.minRR)} onChange={(e) => onChange({ minRR: Number(e.currentTarget.value) })}>
            <option value="0">Any</option><option value="1.5">1:1.5+</option><option value="2">1:2+</option><option value="3">1:3+</option>
          </select>
        </Field>
        <Field label="Volatility" htmlFor="msxVol">
          <select id="msxVol" className="msx-input" value={f.volatility} onChange={(e) => onChange({ volatility: e.currentTarget.value as Filters['volatility'] })}>
            <option value="ANY">Any</option><option value="ELEVATED">High</option><option value="NORMAL">Normal</option><option value="SUBDUED">Low</option>
          </select>
        </Field>
        <Field label="Trend strength" htmlFor="msxTrend">
          <select id="msxTrend" className="msx-input" value={f.trendStrength} onChange={(e) => onChange({ trendStrength: e.currentTarget.value as Filters['trendStrength'] })}>
            <option value="ANY">Any</option><option value="STRONG">Strong</option><option value="MODERATE">Moderate</option><option value="WEAK">Weak</option>
          </select>
        </Field>
        <Field label="Session" htmlFor="msxSession">
          <select id="msxSession" className="msx-input" value={f.session} onChange={(e) => onChange({ session: e.currentTarget.value as 'ANY' | Session })}>
            <option value="ANY">Any</option>
            {SESSIONS.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
        </Field>
        <Field label="Sort by" htmlFor="msxSort">
          <select id="msxSort" className="msx-input" value={f.sort} onChange={(e) => onChange({ sort: e.currentTarget.value as Filters['sort'] })}>
            <option value="default">Scanner order</option><option value="symbol">Symbol A–Z</option><option value="change">Biggest |change|</option><option value="volatility">Volatility (high first)</option><option value="status">Status</option>
          </select>
        </Field>
      </div>
      <div className="msx-filter-foot">
        <span id="msxShown">{shown} of {universe.length} markets shown{active ? ` · ${active} filter${active === 1 ? '' : 's'} active` : ''}</span>
        {active > 0 && <button type="button" className="msx-link" id="msxResetFilters" onClick={onReset}>Reset filters</button>}
      </div>
    </section>
  );
}
