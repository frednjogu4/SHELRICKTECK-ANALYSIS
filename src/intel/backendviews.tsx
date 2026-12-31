/*
 * Verified backend views of the Intelligence Centre (Increment 2).
 * Every number, classification and timestamp rendered here comes from a
 * validated /api/intel/* response. Loading, unavailable, stale, provider-error,
 * unsupported-market and unsupported-service states are explicit and never
 * show a substituted or invented value. Educational, read-only only.
 */
import { useState, type ReactNode } from 'react';
import {
  STATE_LABEL, arr, bool, freshnessOf, isoMs, num, obj, str,
  type BackendSnap, type JsonObj, type Loadable
} from './backend.ts';
import type { IntelStore } from './store.ts';
import { isoUtc, ago } from './types.ts';
import { maStrategyText, readMaStrategy } from '../../server/lib/mastrategy.js';

type Tone = 'bull' | 'bear' | 'neutral' | 'warn' | 'muted' | 'gold' | 'good' | 'bad';
const Badge = ({ tone, children, title }: { tone: Tone; children: ReactNode; title?: string | undefined }) => <span className={`ic-badge ic-${tone}`} title={title}>{children}</span>;
const Panel = ({ title, children, open = true, right }: { title: string; children: ReactNode; open?: boolean; right?: ReactNode }) =>
  <details className="ic-panel" open={open}><summary><span className="ic-ptitle">{title}</span>{right ? <span className="ic-pright">{right}</span> : null}</summary><div className="ic-pbody">{children}</div></details>;
const dirTone = (d: string): Tone => (d === 'BULLISH' || d === 'Bullish' ? 'bull' : d === 'BEARISH' || d === 'Bearish' ? 'bear' : d === 'CONFLICTING' || d === 'Conflicting' ? 'warn' : d ? 'neutral' : 'muted');
const classTone = (c: string): Tone => (c.includes('BULLISH') ? 'bull' : c.includes('BEARISH') ? 'bear' : c === 'UNAVAILABLE' || c === 'WAIT' ? 'warn' : 'neutral');
const Pct = ({ v }: { v: number | null }) => <>{v === null ? 'N/A' : Math.round(v) + '%'}</>;
const list = (v: unknown): readonly string[] => arr(v).map((x) => (typeof x === 'string' ? x : str(obj(x)?.text))).filter(Boolean);
const fnum = (v: unknown, d = 2): string => { const n = num(v); return n === null ? 'N/A' : n.toFixed(d); };
const stampMs = (v: unknown): number | null => { const iso = isoMs(v); if (iso !== null) return iso; const n = num(v); return n !== null && n > 0 ? n < 1e11 ? n * 1000 : n : null; };

/** Visible data-source timestamp + freshness badge. Always shown with backend panels. */
export function SourceStamp({ at, fetchedAt, now, maxAgeMs = 15 * 60_000, label = 'Data source' }: {
  at: number | null; fetchedAt: number | null; now: number; maxAgeMs?: number; label?: string;
}) {
  const f = freshnessOf(at, now, maxAgeMs);
  return <span className="ic-stamp" title={at ? isoUtc(at) : 'No verified data-source timestamp in the response'}>
    {label}: <b>{at ? isoUtc(at) : 'timestamp unavailable'}</b> · <Badge tone={f === 'FRESH' ? 'good' : f === 'STALE' ? 'warn' : 'muted'}>{f}</Badge>
    {fetchedAt ? <span className="ic-muted"> · received {ago(fetchedAt, now)}</span> : null}
  </span>;
}

export function LoadState({ load, what, onRetry }: { load: Loadable<JsonObj>; what: string; onRetry?: (() => void) | undefined }) {
  if (load.state === 'LOADING') return <div className="ic-run" role="status">Loading {what} from the verified backend…</div>;
  if (load.state === 'IDLE') return <div className="ic-run ic-muted">{what} has not been requested yet.</div>;
  if (load.state === 'STALE') return <div className="ic-warn" role="status"><b>Stale data.</b> {load.error || 'The newest verified data source is older than the freshness limit.'} Values below are the last verified reading, not live.</div>;
  if (load.state === 'AVAILABLE') return null;
  return <div className="ic-run ic-err" role="alert">
    <b>{STATE_LABEL[load.state]} — {what}.</b> {load.error || 'No verified response was returned.'}
    {onRetry ? <button type="button" className="ic-btn" onClick={onRetry}>Retry</button> : null}
  </div>;
}

export function BackendModeBadge({ backend }: { backend: BackendSnap }) {
  const label = backend.mode === 'server' ? 'SERVER ENGINE' : backend.mode === 'worker-static'
    ? 'WORKER · STATIC ONLY' : backend.mode === 'unavailable' ? 'BACKEND UNAVAILABLE' : 'CHECKING BACKEND';
  const tone: Tone = backend.mode === 'server' ? 'good' : backend.mode === 'worker-static' ? 'warn' : 'muted';
  return <Badge tone={tone} title={backend.runtime ? 'Runtime: ' + backend.runtime : undefined}>{label}</Badge>;
}

/* ---------------------------------------------------------------- overview */
export function BackendOverviewPanel({ backend, store, now }: { backend: BackendSnap; store: IntelStore; now: number }) {
  const l = backend.overview, b = l.body;
  return <Panel title="Server-side Market Intelligence overview" right={<><BackendModeBadge backend={backend} /> <SourceStamp at={l.sourceAt} fetchedAt={l.fetchedAt} now={now} maxAgeMs={15 * 60_000} /></>}>
    <LoadState load={l} what="the server overview" onRetry={() => void store.refreshBackend(true)} />
    {b ? <>
      <div className="ic-mtfhead">
        {([['Instruments', b.totalInstruments], ['Available', b.availableInstruments], ['Analysed', b.analysedInstruments]] as const).map(([k, v]) =>
          <div key={k}><span className="ic-small ic-muted">{k}</span><b>{num(v) ?? 'N/A'}</b></div>)}
        <div><span className="ic-small ic-muted">Last successful update</span><b>{isoMs(b.lastSuccessfulUpdate) ? isoUtc(isoMs(b.lastSuccessfulUpdate)) : 'none yet'}</b></div>
      </div>
      {list(b.warnings).map((w, i) => <div key={i} className="ic-warn" role="alert">{w}</div>)}
      <div className="ic-row"><span className="ic-small ic-muted">Conditions: {Object.entries(obj(b.conditions) ?? {}).map(([k, v]) => k + ' ' + (num(v) ?? str(v))).join(' · ') || 'none yet'}</span></div>
      {obj(b.signalClassifications) ? <div className="ic-small ic-muted">Signal states: {Object.entries(obj(b.signalClassifications) ?? {}).map(([k, v]) => k + ' ' + (num(v) ?? str(v))).join(' · ') || 'none yet'}</div> : null}
      <h4>Provider status</h4>
      <div className="ic-scroll"><table className="ic-table"><thead><tr><th>Provider</th><th>Status</th><th>Error</th><th>Circuit breaker</th></tr></thead>
        <tbody>{arr(b.providers).map(obj).filter((p): p is JsonObj => !!p).map((p, i) =>
          <tr key={i}><td>{str(p.name || p.id) || 'N/A'}</td><td><Badge tone={str(p.status).includes('ACTIVE') ? 'good' : 'warn'}>{str(p.status) || 'UNKNOWN'}</Badge></td>
            <td className="ic-small">{str(p.error) || '—'}</td><td className="ic-small">{obj(p.breaker) ? str(obj(p.breaker)?.state) || 'recorded' : '—'}</td></tr>)}</tbody></table></div>
      <h4>Verified analysis table</h4>
      <div className="ic-scroll"><table className="ic-table"><thead><tr><th>Market</th><th>Classification</th><th>Trend</th><th>Momentum</th><th>Volatility</th><th>Evidence strength</th><th>Status</th><th>Analysed at</th></tr></thead>
        <tbody>{arr(b.table).map(obj).filter((r): r is JsonObj => !!r).map((r, i) =>
          <tr key={i}><td><b>{str(r.symbol) || 'N/A'}</b><div className="ic-small ic-muted">{str(r.category)} · {str(r.timeframe)}</div></td>
            <td><Badge tone={classTone(str(r.direction))}>{str(r.direction) || 'N/A'}</Badge>{str(r.signalClassification) && ['INVALID_DATA', 'STALE', 'UNAVAILABLE'].includes(str(r.signalClassification)) ? <div className="ic-small ic-warn">{str(r.signalClassification)}</div> : null}</td>
            <td>{str(r.trend) || 'N/A'}</td><td>{str(r.momentum) || 'N/A'}</td><td>{str(r.volatility) || 'N/A'}</td>
            <td>{fnum(r.confidence, 1)}</td><td className="ic-small">{str(r.status) || 'OK'}</td>
            <td className="ic-small">{isoMs(r.analysedAt) ? isoUtc(isoMs(r.analysedAt)) : 'N/A'}</td></tr>)}</tbody></table></div>
      {!arr(b.table).length ? <p className="ic-muted">No analysis has been recorded by the server yet.</p> : null}
    </> : null}
  </Panel>;
}

/* ---------------------------------------------------------------- analysis */
const BACKEND_TFS = ['1D', '4H', '2H', '1H', '30M', '15M', '5M', '1M'] as const;
export function BackendAnalysisPanel({ backend, store, now }: { backend: BackendSnap; store: IntelStore; now: number }) {
  const l = backend.analysis, b = l.body;
  return <Panel title="Verified backend analysis (Market Intelligence engine)"
    right={<><BackendModeBadge backend={backend} /> <SourceStamp at={l.sourceAt || (b ? isoMs(b.analysedAt) : null)} fetchedAt={l.fetchedAt} now={now} maxAgeMs={15 * 60_000} /></>}>
    <div className="ic-row" role="toolbar" aria-label="Backend timeframe">
      <span className="ic-small ic-muted">Analysis timeframe</span>
      {BACKEND_TFS.map(tf => <button key={tf} type="button" className={`ic-chip${backend.timeframe === tf ? ' on' : ''}`}
        aria-pressed={backend.timeframe === tf} onClick={() => store.setBackendTimeframe(tf)}>{tf}</button>)}
      <button type="button" className="ic-btn" onClick={() => void store.refreshBackend(true)}>Refresh</button>
    </div>
    <LoadState load={l} what="the verified backend analysis" onRetry={() => void store.refreshBackend(true)} />
    {b ? <>
      {str(b.timeframeNote) ? <div className="ic-warn">{str(b.timeframeNote)}</div> : null}
      <div className="ic-summary">
        <div className="ic-class">
          <span className="ic-small ic-muted">{str(b.symbol) || 'N/A'} · {str(b.category) || 'N/A'} · {str(b.analysisTimeframe) || backend.timeframe}</span>
          <Badge tone={classTone(str(b.classification))}>{str(b.classification) || 'N/A'}</Badge>
          <p className="ic-small">{str(b.scoreMeaning) || 'Evidence strength is not a probability.'}</p>
        </div>
        <dl className="ic-kv">
          <div><dt>Evidence score (−100…100)</dt><dd>{fnum(b.evidenceScore, 1)}</dd></div>
          <div><dt>Evidence strength (0…100)</dt><dd>{fnum(b.confidence, 1)}</dd></div>
          <div><dt>Coverage</dt><dd><Pct v={num(b.coverage) === null ? null : (num(b.coverage) as number) * 100} /></dd></div>
          <div><dt>Conflicting evidence</dt><dd><Pct v={num(b.conflict) === null ? null : (num(b.conflict) as number) * 100} /></dd></div>
          <div><dt>Higher-timeframe bias</dt><dd>{fnum(b.higherTimeframeBias, 2)}</dd></div>
          <div><dt>Buyer evidence strength</dt><dd>{fnum(num(obj(b.strength)?.buyerEvidence), 1)}</dd></div>
          <div><dt>Seller evidence strength</dt><dd>{fnum(num(obj(b.strength)?.sellerEvidence), 1)}</dd></div>
          <div><dt>Directional difference</dt><dd>{fnum(num(obj(b.strength)?.directionalDifference), 1)}</dd></div>
          <div><dt>Rules version</dt><dd>{str(b.rulesVersion) || 'N/A'}</dd></div>
        </dl>
        {str(obj(b.strength)?.basis) ? <p className="ic-small ic-muted">Buyer/seller evidence: {str(obj(b.strength)?.basis)}</p> : null}
      </div>
      {list(b.reasons).length ? <Panel title="Why this classification">
        <ul className="ic-small">{list(b.reasons).map((r, i) => <li key={i}>{r}</li>)}</ul>
      </Panel> : null}
      {list(b.conflicting).length ? <div className="ic-warn">Conflicting families: {list(b.conflicting).join(', ')}</div> : null}
      {list(b.missing).length ? <div className="ic-warn">Missing evidence (lowers coverage, never scored negative): {list(b.missing).join(', ')}</div> : null}
      <Panel title="Calculation explanation (from the verified response)" open={false}>
        <ul className="ic-small">{list(b.explanation).map((line, i) => <li key={i}>{line}</li>)}</ul>
        {obj(b.weights) ? <p className="ic-small ic-muted">{str(b.weightsStatus) || 'Initial research weights.'} {Object.entries(obj(b.weights) ?? {}).map(([k, v]) => k + ' ' + (num(v) ?? 'N/A') + '%').join(' · ')}</p> : null}
      </Panel>
      {obj(b.economicContext) ? <Panel title="Economic context (provider-published only)" open={false}>
        <p className="ic-small ic-muted">Status {str(obj(b.economicContext)?.status) || 'UNAVAILABLE'} · provider {str(obj(b.economicContext)?.provider) || 'none'} · currencies {arr(obj(b.economicContext)?.currencies).map(str).join(', ') || '—'}</p>
        {arr(obj(b.economicContext)?.events).length ? <ul className="ic-small">{arr(obj(b.economicContext)?.events).map(obj).filter((e): e is JsonObj => !!e).map((e, i) =>
          <li key={i}>{isoMs(e.time) ? isoUtc(isoMs(e.time)) : 'N/A'}: {str(e.title)} ({str(e.currency)}, {str(e.impact)})</li>)}</ul> : <p className="ic-muted">No relevant high-impact event in the window.</p>}
      </Panel> : null}
    </> : null}
  </Panel>;
}

/* ------------------------------------------------------- eight-timeframe matrix */
export function EightTimeframeMatrix({ backend, now }: { backend: BackendSnap; now: number }) {
  const b = backend.analysis.body, l = backend.analysis;
  const matrix = arr(b?.matrix).map(obj).filter((r): r is JsonObj => !!r);
  const rows = arr(b?.timeframes).map(obj).filter((r): r is JsonObj => !!r);
  return <Panel title="Complete eight-timeframe analytical matrix (server engine)"
    right={<SourceStamp at={l.sourceAt} fetchedAt={l.fetchedAt} now={now} maxAgeMs={15 * 60_000} />}>
    <LoadState load={l} what="the eight-timeframe matrix" />
    {matrix.length ? <>
      <p className="ic-small ic-muted">Each row is computed independently from that timeframe's own closed candles. HTF bias: 1D 0.5, 4H 0.3, 2H 0.2.</p>
      <div className="ic-scroll"><table className="ic-table ic-mtf">
        <thead><tr><th>TF</th><th>Direction</th><th>Momentum</th><th>Condition</th><th>Structure</th><th>Volatility</th><th>EMA 20/50 strategy</th><th>Stale</th><th>Bars</th><th>Last closed candle</th><th>Reason</th></tr></thead>
        <tbody>{matrix.map((r, i) => {
          const raw = rows.find((x) => str(x.timeframe) === str(r.timeframe));
          const closed = num(raw?.lastClosedTime);
          const strategy = readMaStrategy(raw?.maStrategy) ?? readMaStrategy(obj(raw?.indicators)?.maStrategy) ?? readMaStrategy(r.maStrategy);
          return <tr key={i} className={str(r.condition) === 'Unavailable' ? 'ic-dim' : ''}>
            <th>{str(r.timeframe) || 'N/A'}</th>
            <td>{str(r.direction) || 'N/A'}</td>
            <td>{str(r.momentum) || 'N/A'}</td>
            <td><Badge tone={str(r.condition) === 'Confirmed' ? 'good' : str(r.condition) === 'Conflicting' || str(r.signalClassification) === 'INVALID_DATA' ? 'warn' : 'neutral'}>{str(r.signalClassification) === 'INVALID_DATA' ? 'INVALID_DATA' : str(r.condition) || 'N/A'}</Badge></td>
            <td>{str(r.structure) || 'N/A'}</td>
            <td>{str(r.volatility) || 'N/A'}</td>
            <td title={strategy?.detail}>{maStrategyText(strategy)}</td>
            <td>{bool(r.stale) ? <Badge tone="warn">STALE</Badge> : raw ? 'No' : 'N/A'}</td>
            <td>{num(raw?.bars) ?? 'N/A'}</td>
            <td className="ic-small">{closed ? isoUtc(closed * 1000) : 'N/A'}</td>
            <td className="ic-small ic-muted" title={str(r.reason) || str(raw?.detail)}>{str(r.reason) || str(raw?.detail) || '—'}</td>
          </tr>;
        })}</tbody>
      </table></div>
      <Panel title="Timeframe sources and fetch times" open={false}>
        <ul className="ic-small">{rows.map((r, i) => <li key={i}>{str(r.timeframe)}: {str(r.source) || 'source N/A'} · provider {str(r.provider) || 'N/A'} · fetched {isoMs(r.fetchedAt) ? isoUtc(isoMs(r.fetchedAt)) : 'N/A'}</li>)}</ul>
      </Panel>
    </> : <p className="ic-muted">No eight-timeframe matrix in the verified response yet.</p>}
  </Panel>;
}

/* --------------------------------------------------- indicator-family evidence */
const FAMILY_LABEL: Readonly<Record<string, string>> = {
  movingAverages: 'A · Moving averages', momentum: 'B · Momentum', volatility: 'C · Volatility', trend: 'D · Trend strength', volume: 'E · Volume'
};
const COMPONENT_LABEL: Readonly<Record<string, string>> = {
  higherTimeframe: 'Higher-timeframe trend', priceAction: 'Price action & structure', momentum: 'Momentum (one family vote)',
  trendStrength: 'Trend strength (one family vote)', volume: 'Volume (one family vote)', supportResistance: 'Support / resistance room',
  volatility: 'Volatility suitability', dataQuality: 'Data quality'
};
export function IndicatorFamilyPanel({ backend, now }: { backend: BackendSnap; now: number }) {
  const b = backend.analysis.body, l = backend.analysis;
  const rows = arr(b?.timeframes).map(obj).filter((r): r is JsonObj => !!r);
  const active = rows.find((r) => str(r.timeframe) === backend.timeframe) ?? rows[0] ?? null;
  const ind = active ? obj(active.indicators) : null;
  const votes = active ? obj(active.votes) : null;
  const components = obj(b?.components) ?? {};
  return <Panel title="Indicator-family evidence (server engine)"
    right={<SourceStamp at={num(active?.lastClosedTime) ? (num(active?.lastClosedTime) as number) * 1000 : l.sourceAt} fetchedAt={l.fetchedAt} now={now} />}>
    <LoadState load={l} what="indicator-family evidence" />
    {active && ind ? <>
      <p className="ic-small ic-muted">{str(active.timeframe)} · {num(ind.bars) ?? 'N/A'} closed candles · one vote per family so correlated oscillators are never counted as independent confirmations. Source: {str(active.source) || 'N/A'}.</p>
      <p className="ic-small" data-strategy="ema20-50">EMA 20/50 strategy: <b>{maStrategyText(active.maStrategy ?? ind.maStrategy)}</b> · {readMaStrategy(active.maStrategy ?? ind.maStrategy)?.detail || 'Supplemental only; existing scores and gates are unchanged.'}</p>
      <div className="ic-scroll"><table className="ic-table"><thead><tr><th>Family</th><th>Values (null = unavailable, never padded)</th><th>Family vote</th></tr></thead>
        <tbody>{Object.entries(FAMILY_LABEL).map(([k, label]) => {
          const fam = obj(ind[k]);
          const vote = num(votes?.[k]);
          const valueText = !fam ? 'UNAVAILABLE' : k === 'volume' && bool(fam.available) === false
            ? 'Unavailable — provider publishes no volume'
            : Object.entries(fam).map(([fk, fv]) => fk + ' ' + (typeof fv === 'number' ? fv.toFixed(3) : fv === null ? 'null' : str(fv))).join(' · ');
          return <tr key={k}><th>{label}</th><td className="ic-small ic-mono">{valueText}</td>
            <td>{vote === null ? <span className="ic-muted">MISSING</span> : <Badge tone={dirTone(vote > 0 ? 'BULLISH' : vote < 0 ? 'BEARISH' : 'NEUTRAL')}>{vote.toFixed(3)}</Badge>}</td></tr>;
        })}</tbody></table></div>
      <h4>Weighted components and calculation basis</h4>
      <div className="ic-scroll"><table className="ic-table"><thead><tr><th>Component</th><th>Weight</th><th>Score / suitability</th><th>State</th><th>Stance</th><th>Basis</th></tr></thead>
        <tbody>{Object.entries(components).map(([key, raw]) => {
          const c = obj(raw); if (!c) return null;
          const val = c.score ?? c.suitability;
          return <tr key={key}><th>{COMPONENT_LABEL[key] || key}</th>
            <td>{str(c.weight)}%</td><td>{fnum(val, 3)}</td><td>{str(c.state) || 'missing'}</td><td>{str(c.stance) || '—'}</td><td className="ic-small ic-muted">{str(c.basis)}</td></tr>;
        })}</tbody></table></div>
    </> : <p className="ic-muted">No indicator-family snapshot in the verified response yet.{active ? ' EMA 20/50 strategy: ' + maStrategyText(active.maStrategy ?? obj(active.indicators)?.maStrategy) + '.' : ''}</p>}
  </Panel>;
}

/* ------------------------------------------------------------ registry view */
export function MarketRegistry({ backend, store, now }: { backend: BackendSnap; store: IntelStore; now: number }) {
  const [q, setQ] = useState('');
  const l = backend.registry, b = l.body;
  const instruments = arr(b?.instruments).map(obj).filter((r): r is JsonObj => !!r);
  const shown = instruments.filter((r) => !q || str(r.id).toLowerCase().includes(q.toLowerCase()) || str(r.name).toLowerCase().includes(q.toLowerCase()));
  const cats = obj(b?.categories) ?? {};
  const workers = obj(b?.workers);
  return <>
    <h3 className="ic-viewtitle">Market registry · verified provider catalogue</h3>
    <div className="ic-row">
      <label className="ic-field"><span>Category</span><select aria-label="Registry category" value={backend.registryCategory ?? ''}
        onChange={e => store.setBackendRegistryFilter(e.target.value || null, backend.registryAvailable)}>
        <option value="">All categories</option>
        {Object.keys(cats).map(c => <option key={c} value={c}>{c} ({num(obj(cats[c])?.total) ?? 0})</option>)}
      </select></label>
      <label className="ic-field"><span>Availability</span><select aria-label="Registry availability" value={backend.registryAvailable ?? ''}
        onChange={e => store.setBackendRegistryFilter(backend.registryCategory, (e.target.value || null) as 'true' | 'false' | null)}>
        <option value="">All</option><option value="true">Available</option><option value="false">Unavailable</option>
      </select></label>
      <input type="search" aria-label="Search market registry" placeholder="Search instrument…" value={q} onChange={e => setQ(e.target.value)} />
      <SourceStamp at={l.sourceAt} fetchedAt={l.fetchedAt} now={now} maxAgeMs={15 * 60_000} />
      <button type="button" className="ic-btn" onClick={() => void store.refreshBackend(true)}>Reload registry</button>
    </div>
    <LoadState load={l} what="the market registry" onRetry={() => void store.refreshBackend(true)} />
    {b ? <>
      {workers ? <div className="ic-warn" role="status">{str(workers.note) || 'Static catalogue in the Worker.'}</div> : null}
      <Panel title="Providers">
        <div className="ic-scroll"><table className="ic-table"><thead><tr><th>Provider</th><th>Status</th><th>Timeframes</th><th>Volume kind</th><th>Listed</th><th>Error</th></tr></thead>
          <tbody>{arr(b.providers).map(obj).filter((p): p is JsonObj => !!p).map((p, i) =>
            <tr key={i}><td>{str(p.name || p.id)}</td><td><Badge tone={str(p.status).includes('RETRIEVED') || str(p.status) === 'STATIC_SOURCE_LIST' ? 'good' : 'warn'}>{str(p.status) || 'UNKNOWN'}</Badge></td>
              <td>{arr(p.timeframes).map(str).join(', ') || 'N/A'}</td><td>{str(p.volumeKind) || 'N/A'}</td>
              <td>{num(p.listed) ?? 'N/A'}</td><td className="ic-small">{str(p.error) || '—'}</td></tr>)}</tbody></table></div>
      </Panel>
      <Panel title={`Instruments (${shown.length} of ${instruments.length})`}>
        <p className="ic-small ic-muted">Duplicates detected by provider code: {arr(b.duplicates).length}. Generated {isoMs(b.generatedAt) ? isoUtc(isoMs(b.generatedAt)) : 'N/A'}.</p>
        <div className="ic-scroll"><table className="ic-table"><thead><tr><th>Market</th><th>Category</th><th>Provider</th><th>Code</th><th>Timeframes</th><th>Volume</th><th>Availability</th><th>Reason</th></tr></thead>
          <tbody>{shown.slice(0, 400).map((r, i) => {
            const p = arr(r.providers)[0] ?? {}; const po = obj(p) ?? {};
            return <tr key={i} className={bool(r.available) ? '' : 'ic-dim'}><td><b>{str(r.id) || 'N/A'}</b><div className="ic-small ic-muted">{str(r.name)}</div></td>
              <td>{str(r.category)} · {str(r.subcategory)}</td><td>{str(po.provider) || 'N/A'}</td><td className="ic-mono">{str(po.code) || '—'}</td>
              <td className="ic-small">{arr(po.timeframes).map(str).join(', ') || '—'}</td><td>{str(r.volumeKind) || 'N/A'}</td>
              <td><Badge tone={bool(r.available) ? (bool(r.verified) ? 'good' : 'warn') : 'bad'}>{bool(r.available) ? (bool(r.verified) ? 'AVAILABLE' : 'UNVERIFIED') : 'UNAVAILABLE'}</Badge></td>
              <td className="ic-small ic-muted">{str(r.unavailableReason) || (bool(r.verified) ? 'listed' : str(po.status) || '—')}</td></tr>;
          })}</tbody></table></div>
        {shown.length > 400 ? <p className="ic-small ic-muted">Showing the first 400 of {shown.length} matching instruments.</p> : null}
      </Panel>
    </> : null}
  </>;
}

/* --------------------------------------------------- server history + research */
function outcomeText(value: unknown): string {
  const o = obj(value); if (!o) return 'pending / not recorded';
  const parts = [str(o.label) || 'recorded'];
  if (num(o.returnPct) !== null) parts.push(`return ${fnum(o.returnPct, 3)}%`);
  if (num(o.movementPct) !== null) parts.push(`movement ${fnum(o.movementPct, 3)}%`);
  if (num(o.mfePct) !== null) parts.push(`MFE ${fnum(o.mfePct, 3)}%`);
  if (num(o.maePct) !== null) parts.push(`MAE ${fnum(o.maePct, 3)}%`);
  if (num(o.pathDrawdownPct) !== null) parts.push(`drawdown ${fnum(o.pathDrawdownPct, 3)}%`);
  if (num(o.pathGaps) !== null) parts.push(`gaps ${num(o.pathGaps)}`);
  return parts.join(' · ');
}
export function BackendHistoryPanel({ backend, store, now }: { backend: BackendSnap; store: IntelStore; now: number }) {
  const l = backend.history, b = l.body;
  const rows = arr(b?.history).map(obj).filter((r): r is JsonObj => !!r);
  return <Panel title="Server-side classification history (SQLite, append-only)"
    right={<><SourceStamp at={l.sourceAt || (rows.length ? stampMs(rows[0]?.analysedAt) : null)} fetchedAt={l.fetchedAt} now={now} /><button type="button" className="ic-link" onClick={() => void store.refreshBackend()}>Reload</button></>}>
    <LoadState load={l} what="server-side history" onRetry={() => void store.refreshBackend()} />
    {rows.length ? <div className="ic-scroll"><table className="ic-table">
      <thead><tr><th>Analysed at</th><th>Symbol</th><th>TF</th><th>Classification</th><th>Previous</th><th>Score</th><th>Strength</th><th>Coverage</th><th>Reasons</th><th>Later outcome</th></tr></thead>
      <tbody>{rows.slice(0, 100).map((r, i) =>
        <tr key={i}><td className="ic-small">{stampMs(r.analysedAt) ? isoUtc(stampMs(r.analysedAt)) : 'N/A'}</td>
          <td><b>{str(r.symbol) || 'N/A'}</b></td><td>{str(r.timeframe)}</td>
          <td><Badge tone={classTone(str(r.classification))}>{str(r.classification) || 'N/A'}</Badge></td>
          <td>{str(r.previousClassification) || '—'}</td><td>{fnum(r.evidenceScore, 1)}</td><td>{fnum(r.confidence, 1)}</td>
          <td><Pct v={num(r.coverage) === null ? null : (num(r.coverage) as number) * 100} /></td>
          <td className="ic-small ic-muted">{list(r.reasons).join(', ') || '—'}</td>
          <td className="ic-small">{outcomeText(r.outcome)}</td></tr>)}</tbody>
    </table></div> : <p className="ic-muted">No server-side classifications recorded yet.</p>}
  </Panel>;
}

function MetricRow({ title, seg }: { title: string; seg: JsonObj | null }) {
  const m = seg ? obj(seg.engine) : null, base = seg ? obj(seg.naiveBaseline) : null;
  const pair = (v: unknown) => { const x = obj(v); return x ? `B ${fnum(x.BULLISH, 3)} / S ${fnum(x.BEARISH, 3)}` : fnum(v, 3); };
  return <tr><th>{title}</th><td>{seg ? `${isoUtc(isoMs(seg.from))} → ${isoUtc(isoMs(seg.to))}` : 'N/A'}</td>
    <td>{fnum(m?.accuracy, 3)}</td><td>{pair(m?.precision)}</td><td>{pair(m?.recall)}</td>
    <td>{fnum(m?.directionalAccuracy, 3)}</td><td>{fnum(base?.accuracy, 3)}</td></tr>;
}

export function ResearchPanel({ backend, store, now }: { backend: BackendSnap; store: IntelStore; now: number }) {
  const l = backend.research, b = l.body;
  const segs = obj(b?.segments) ?? {}, sample = obj(b?.sample), test = obj(obj(segs.test)?.engine);
  const average = (key: string) => { const value = obj(test?.[key]); return value ? `${fnum(value.mean, 3)} (n=${num(value.n) ?? 0})` : 'N/A'; };
  return <>
    <h3 className="ic-viewtitle">Historical research &amp; validation</h3>
    <div className="ic-row">
      <span className="ic-small ic-muted">Walk-forward validation on closed candles only: chronological 60/20/20 split with an embargo equal to the horizon, naive persistence baseline, no parameter search. Test segment should be read once.</span>
      <label className="ic-field"><span>Horizon (bars)</span><select aria-label="Research horizon" value={backend.researchHorizon}
        onChange={e => store.setResearchHorizon(Number(e.target.value))}>{[6, 12, 24, 48].map(h => <option key={h} value={h}>{h}</option>)}</select></label>
      <SourceStamp at={l.sourceAt} fetchedAt={l.fetchedAt} now={now} maxAgeMs={60 * 60_000} />
      <button type="button" className="ic-btn" onClick={() => store.loadBackendResearch()}>Run research</button>
    </div>
    <LoadState load={l} what="historical research" onRetry={() => store.loadBackendResearch()} />
    {b ? <>
      {bool(b.ok) === false ? <div className="ic-warn" role="alert">{str(b.reason) || 'Not enough closed history for this validation run.'}</div> : <>
        <div className="ic-mtfhead">
          <div><span className="ic-small ic-muted">Evaluation points</span><b>{num(b.evaluationPoints) ?? 'N/A'}</b></div>
          <div><span className="ic-small ic-muted">Embargo</span><b>{num(b.embargoPoints) ?? 'N/A'}</b></div>
          <div><span className="ic-small ic-muted">Inputs SHA-256</span><b className="ic-mono ic-small">{str(b.inputsSha256) || 'N/A'}</b></div>
        </div>
        <div className="ic-scroll"><table className="ic-table"><thead><tr><th>Segment</th><th>Window</th><th>Accuracy</th><th>Precision</th><th>Recall</th><th>Directional acc.</th><th>Naive baseline acc.</th></tr></thead>
          <tbody>{([['Train', 'train'], ['Validation', 'validation'], ['Test', 'test']] as const).map(([label, key]) =>
            <MetricRow key={key} title={label} seg={obj(segs[key])} />)}</tbody></table></div>
        <Panel title="Replay sample and movement (test segment)" open={false}>
          <p className="ic-small">{str(sample?.instrument) || str(b.symbol) || 'N/A'} · {str(sample?.timeframe) || str(b.analysisTimeframe) || 'N/A'} · {str(sample?.model) || 'N/A'} · {str(sample?.source) || 'N/A'}</p>
          <p className="ic-small">Observations: {num(test?.observations) ?? 'N/A'} · evaluated: {num(test?.evaluated) ?? 'N/A'} · invalid: {num(test?.invalid) ?? 'N/A'} · stale: {num(test?.stale) ?? 'N/A'} · unavailable: {num(test?.unavailable) ?? 'N/A'} · skipped: {num(test?.skipped) ?? 'N/A'}</p>
          <p className="ic-small">Average movement: {average('averageMovementPct')}% · forward return: {average('averageForwardReturnPct')}% · MFE: {average('averageMfePct')}% · MAE: {average('averageMaePct')}% · path drawdown: {average('averagePathDrawdownPct')}% · max drawdown: {fnum(test?.maxPathDrawdownPct, 3)}%</p>
          {arr(b.assumptions).length ? <ul className="ic-small">{list(b.assumptions).map((a, i) => <li key={i}>{a}</li>)}</ul> : null}
        </Panel>
        <Panel title="Calibration bins (observed frequency, not a probability)">
          <p className="ic-small ic-muted">{str(obj(b.calibration)?.note) || 'The score is not calibrated as a probability.'}</p>
          <ul className="ic-small">{arr(obj(b.calibration)?.test ?? obj(b.calibration)?.bins).map(obj).filter((x): x is JsonObj => !!x).map((bin, i) =>
            <li key={i}>{str(bin.bin) || 'bin'}: {fnum(bin.observedHitRate ?? bin.accuracy, 3)} observed hit rate over {num(bin.n ?? bin.count) ?? 0} points</li>)}</ul>
        </Panel>
        <Panel title="Regime and family agreement (test segment)" open={false}>
          <p className="ic-small">By regime: {Object.entries(obj(b.byRegime) ?? {}).map(([k, v]) => k + ' ' + fnum(obj(v)?.accuracy, 3)).join(' · ') || 'N/A'}</p>
          <p className="ic-small">Family agreement: {Object.entries(obj(b.familyAgreement) ?? {}).map(([k, v]) => k + ' ' + fnum(obj(v)?.agreementRate, 3)).join(' · ') || 'N/A'}</p>
          <p className="ic-small">By classification: {Object.entries(obj(b.byClassification) ?? {}).map(([k, v]) => k + ' ' + (num(obj(v)?.evaluated) ?? 0)).join(' · ') || 'N/A'}</p>
        </Panel>
      </>}
      {str(b.disclaimer) ? <p className="ic-small ic-muted">{str(b.disclaimer)}</p> : null}
    </> : null}
  </>;
}

/* --------------------------------------------------- build identity & service */
export function BuildIdentityPanel({ snap }: { snap: BackendSnap }) {
  const b = snap.build;
  return <Panel title="Build identity & deployed commit SHA" right={b ? <Badge tone={b.releaseStatus === 'AVAILABLE' ? 'good' : 'warn'}>{b.releaseStatus}</Badge> : null}>
    {!b ? <p className="ic-muted">Build identity unavailable — no verified /api/platform/status or /build.json response.</p> : <dl className="ic-kv">
      <div><dt>Deployed commit SHA</dt><dd className="ic-mono" data-testid="deployed-commit-sha">{b.deployedSha || 'UNAVAILABLE'}</dd></div>
      <div><dt>Build ID</dt><dd className="ic-mono">{b.buildId || 'UNAVAILABLE'}</dd></div>
      <div><dt>Version</dt><dd>{b.version || 'UNAVAILABLE'}</dd></div>
      <div><dt>Built at</dt><dd>{b.builtAt ? isoUtc(isoMs(b.builtAt)) : 'UNAVAILABLE'}</dd></div>
      <div><dt>Runtime</dt><dd>{b.runtime || 'UNKNOWN'}</dd></div>
      <div><dt>Verified source</dt><dd>{b.source} · {isoUtc(b.observedAt)}</dd></div>
    </dl>}
    <p className="ic-small ic-muted">The deployed commit SHA comes from the verified deployment response, never inferred from a local build.</p>
  </Panel>;
}

export function BackendServicePanel({ backend, store, now }: { backend: BackendSnap; store: IntelStore; now: number }) {
  const scan = obj(backend.scanner.body);
  const last = obj(scan?.lastSuccessfulScan), latest = obj(arr(scan?.recentScans)[0]), stats = obj(latest?.stats) ?? obj(last?.stats), frames = obj(scan?.frameStats);
  return <Panel title="Market Intelligence backend & Cloudflare compatibility"
    right={<><BackendModeBadge backend={backend} /> <SourceStamp at={backend.lastSourceAt} fetchedAt={backend.scanner.fetchedAt} now={now} /></>}>
    <div className="ic-row">
      <span className="ic-small">Mode: <b>{backend.mode}</b> · Runtime: <b>{backend.runtime || 'unknown'}</b></span>
      <button type="button" className="ic-btn" onClick={() => void store.refreshBackend(true)}>Recheck backend</button>
    </div>
    {backend.unsupportedRoutes.length ? <div className="ic-warn" role="status">
      Unsupported in this runtime (explicit 501 responses, never claimed as running): {backend.unsupportedRoutes.join(', ')}.
    </div> : null}
    {scan ? <ul className="ic-small">
      <li>Background scanning: {bool(scan.background) ? 'enabled' : 'off'} · environment: {str(scan.environment) || 'N/A'} · note: {str(scan.environmentNote) || str(scan.note) || str(scan.settingNote) || '—'}</li>
      {arr(scan.recentScans).length ? <li>Recent scans: {arr(scan.recentScans).length}{str(latest?.status) ? ` · latest: ${str(latest?.status)}` : ''}</li> : null}
      {str(scan.lastAttemptAt) ? <li>Last attempt: {isoUtc(isoMs(scan.lastAttemptAt))} · next: {isoMs(scan.nextScanAt) ? isoUtc(isoMs(scan.nextScanAt)) : 'not scheduled'}</li> : null}
      {stats ? <li>Last cycle: {num(stats.instruments) ?? 0} instruments · {num(stats.analysed) ?? 0} analysed · {num(stats.unavailable) ?? 0} unavailable · {num(stats.skipped) ?? 0} skipped · {num(stats.providerFailures) ?? 0} provider failures · {num(stats.invalid) ?? 0} invalid frames · {num(stats.stale) ?? 0} stale frames · {num(stats.timeouts) ?? 0} timeouts{num(stats.durationMs) !== null ? ` · ${num(stats.durationMs)} ms` : ''}</li> : null}
      {stats && (num(stats.invalidInstruments) !== null || num(stats.staleInstruments) !== null) ? <li>Primary data: {num(stats.invalidInstruments) ?? 0} invalid instruments · {num(stats.staleInstruments) ?? 0} stale instruments</li> : null}
      {stats && obj(stats.frameFailures) ? <li>Timeframe failures: {Object.entries(obj(stats.frameFailures) ?? {}).map(([k, v]) => k + ' ' + (num(v) ?? str(v))).join(' · ') || 'none'}</li> : null}
      {stats && obj(stats.diagnostics) ? <li>Diagnostics: {Object.entries(obj(stats.diagnostics) ?? {}).map(([k, v]) => k + ' ' + (num(v) ?? str(v))).join(' · ') || 'none'}</li> : null}
      {frames ? <li>Frame requests: {num(frames.requests) ?? 0} · cache hits: {num(frames.cacheHits) ?? 0} · deduplicated: {num(frames.deduplicated) ?? 0} · failures: {num(frames.failures) ?? 0} · timeouts: {num(frames.timeouts) ?? 0}</li> : null}
    </ul> : null}
    {stats && arr(stats.marketFailures).length ? <Panel title="Scanner market failures" open={false}><ul className="ic-small">{arr(stats.marketFailures).map(obj).filter((r): r is JsonObj => !!r).map((r, i) => <li key={i}>{str(r.symbol)} · {str(r.status)} · {str(r.reason) || list(r.reasons).join(', ') || '—'}{arr(r.frames).length ? ` · ${arr(r.frames).map(obj).filter((f): f is JsonObj => !!f).map(f => `${str(f.timeframe)} ${str(f.reason) || str(f.status)}`).join(', ')}` : ''}</li>)}</ul></Panel> : null}
    <LoadState load={backend.scanner} what="scanner status" />
  </Panel>;
}
