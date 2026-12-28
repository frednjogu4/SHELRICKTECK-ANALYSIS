/*
 * AI MARKET INTELLIGENCE — Institutional AI Market Analysis & Intelligence Centre.
 * Presentation of IntelStore. Educational analysis only: no control here can
 * place, modify or close an order. Missing evidence reads N/A / UNAVAILABLE.
 */
import { useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { Tf } from '../strategy/types.ts';
import { COMPONENT_LABEL, LIQ_LABEL, TFS, TF_ROLE, TF_SEC } from '../strategy/types.ts';
import { diffRecords, changes, followThrough, searchHistory, type HistoryRecord } from './history.ts';
import { CORE_TFS, SENTIMENT_UNAVAILABLE, breadth, coreDir, coreUsable, coreVol, currencyStrength, quoteState, readingSpan, volatilityShare } from './overview.ts';
import { PRESET_PAIRS } from './compare.ts';
import { REPORT_KIND_LABEL, type Report, type ReportKind } from './reports.ts';
import { LOOKAHEAD_H, REFRESH_CHOICES, RETENTION_DAYS, RETENTION_MAX, type IntelSettings } from './settings.ts';
import type { IntelSnap, IntelStore } from './store.ts';
import { TECH_GROUPS, type TechGroup } from './technical.ts';
import { FUND_TOPICS } from './fundamentals.ts';
import type { AssetClass, EvidenceRef, HealthItem, IntelInstrument, ReasonItem, Scenario, Section, SummaryClass } from './types.ts';
import { ASSET_CLASSES, INTEL_ENGINE_VERSION, INTEL_NOTICE, SECTIONS, SECTION_LABEL, STRENGTH_NOTE, ago, fmtPx, isoUtc } from './types.ts';
import { STOCKS_NOTE } from './universe.ts';
import { maStrategyText } from '../../server/lib/mastrategy.js';
import {
  BackendAnalysisPanel, BackendHistoryPanel, BackendModeBadge, BackendOverviewPanel, BackendServicePanel,
  BuildIdentityPanel, EightTimeframeMatrix, IndicatorFamilyPanel, MarketRegistry, ResearchPanel, SourceStamp
} from './backendviews.tsx';

type Tone = 'bull' | 'bear' | 'neutral' | 'warn' | 'muted' | 'gold' | 'good' | 'bad';
const Badge = ({ tone, children, title }: { tone: Tone; children: ReactNode; title?: string }) => <span className={`ic-badge ic-${tone}`} title={title}>{children}</span>;
const dirTone = (d: string | null | undefined): Tone => (d === 'BULLISH' ? 'bull' : d === 'BEARISH' ? 'bear' : d === 'CONFLICTING' ? 'warn' : d ? 'neutral' : 'muted');
export function classTone(c: SummaryClass): Tone {
  return c.includes('BULLISH') ? 'bull' : c.includes('BEARISH') ? 'bear' : c === 'HIGH VOLATILITY' || c === 'CONFLICTING CONDITIONS' ? 'warn' : c === 'INSUFFICIENT DATA' ? 'muted' : 'neutral';
}
const healthTone = (s: HealthItem['state']): Tone => (s === 'OK' ? 'good' : s === 'DEGRADED' ? 'warn' : s === 'DOWN' ? 'bad' : s === 'LOCAL' ? 'gold' : 'muted');
const KIND_LABEL: Readonly<Record<ReasonItem['kind'], string>> = { FACT: 'Fact', INTERPRETATION: 'Interpretation', HYPOTHESIS: 'Hypothesis', LIMITATION: 'Limitation' };

function Refs({ refs }: { refs: readonly EvidenceRef[] }) {
  if (!refs.length) return null;
  const shown = refs.slice(0, 3);
  return <span className="ic-refs" title={refs.map(r => `${r.label} · ${r.source} · ${isoUtc(r.at)}`).join('\n')}>{shown.map((r, i) => <span key={i}>{(r.tf && !r.label.startsWith(r.tf) ? r.tf + ' ' : '') + r.label} · {isoUtc(r.at)}</span>)}{refs.length > 3 ? <span>+{refs.length - 3}</span> : null}</span>;
}
function Items({ items, empty = 'N/A' }: { items: readonly ReasonItem[]; empty?: string }) {
  if (!items.length) return <p className="ic-muted">{empty}</p>;
  return <ul className="ic-items">{items.map((it, i) => <li key={i} className={`ic-item ic-k-${it.kind.toLowerCase()}${it.tone ? ' ic-t-' + it.tone : ''}`}><span className="ic-kind">{KIND_LABEL[it.kind]}</span><span className="ic-text">{it.text}</span><Refs refs={it.refs} /></li>)}</ul>;
}
function Panel({ title, children, open = true, right }: { title: string; children: ReactNode; open?: boolean; right?: ReactNode }) {
  return <details className="ic-panel" open={open}><summary><span className="ic-ptitle">{title}</span>{right ? <span className="ic-pright">{right}</span> : null}</summary><div className="ic-pbody">{children}</div></details>;
}
const Pct = ({ v }: { v: number | null }) => <>{v === null ? 'N/A' : v + '%'}</>;
function ShareBar({ bull, bear, neutral }: { bull: number | null; bear: number | null; neutral: number | null }) {
  if (bull === null || bear === null || neutral === null) return <span className="ic-muted">N/A</span>;
  return <span className="ic-share" role="img" aria-label={`bullish ${bull}%, bearish ${bear}%, unresolved ${neutral}%`}><i className="ic-sb-bull" style={{ width: bull + '%' }} /><i className="ic-sb-neu" style={{ width: neutral + '%' }} /><i className="ic-sb-bear" style={{ width: bear + '%' }} /></span>;
}

export function IntelCentre({ store }: { store: IntelStore }) {
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot);
  return (
    <div className="ic-root">
      <Header snap={snap} store={store} />
      <nav className="ic-tabs" aria-label="Intelligence sections">
        {SECTIONS.map(s => <button key={s} type="button" className={`ic-tab${snap.section === s ? ' on' : ''}`} aria-current={snap.section === s ? 'page' : undefined} onClick={() => store.setSection(s)}>{SECTION_LABEL[s]}</button>)}
      </nav>
      <div className="ic-body" data-section={snap.section}>
        <SectionView snap={snap} store={store} />
      </div>
      <p className="ic-notice">{INTEL_NOTICE}</p>
    </div>
  );
}

function SectionView({ snap, store }: { snap: IntelSnap; store: IntelStore }) {
  const s: Section = snap.section;
  if (s === 'overview') return <><BackendOverviewPanel backend={snap.backend} store={store} now={snap.now} /><Overview snap={snap} store={store} /></>;
  if (s === 'registry') return <MarketRegistry backend={snap.backend} store={store} now={snap.now} />;
  if (s === 'research') return <ResearchPanel backend={snap.backend} store={store} now={snap.now} />;
  if (s === 'compare') return <Compare snap={snap} store={store} />;
  if (s === 'reports') return <Reports snap={snap} store={store} />;
  if (s === 'history') return <><BackendHistoryPanel backend={snap.backend} store={store} now={snap.now} /><History snap={snap} store={store} /></>;
  if (s === 'assistant') return <Assistant snap={snap} store={store} />;
  if (s === 'health') return <><BuildIdentityPanel snap={snap.backend} /><BackendServicePanel backend={snap.backend} store={store} now={snap.now} /><Health items={snap.health} /></>;
  if (s === 'settings') return <SettingsView snap={snap} store={store} />;
  if (s === 'sentiment') return <Sentiment snap={snap} />;
  /* instrument sections need a loaded analysis */
  const w = snap.current;
  if (!w) return <RunStatus snap={snap} store={store} />;
  if (s === 'intelligence') return <><RunStatus snap={snap} store={store} compact /><BackendAnalysisPanel backend={snap.backend} store={store} now={snap.now} /><Intelligence snap={snap} /></>;
  if (s === 'mtf') return <><EightTimeframeMatrix backend={snap.backend} now={snap.now} /><Mtf snap={snap} /></>;
  if (s === 'technical') return <><IndicatorFamilyPanel backend={snap.backend} now={snap.now} /><Technical snap={snap} /></>;
  if (s === 'liquidity') return <Liquidity snap={snap} />;
  if (s === 'fundamentals') return <FundamentalsView snap={snap} store={store} />;
  return <Scenarios list={w.brief.scenarios} />;
}

/* ---------------------------------------------------------------- header */
function Header({ snap, store }: { snap: IntelSnap; store: IntelStore }) {
  const w = snap.current;
  const inst = snap.universe.find(i => i.id === snap.selected);
  const market = snap.health.find(h => h.id === 'market');
  const ai = snap.health.find(h => h.id === 'reasoning');
  const lastData = w ? Math.max(...TFS.map(tf => w.analysis.tfs[tf].quality.lastCloseT ?? 0)) * 1000 : null;
  const byClass = ASSET_CLASSES.map(c => [c, snap.universe.filter(i => i.cls === c)] as const);
  return (
    <header className="ic-head">
      <div className="ic-title">
        <h2>AI MARKET INTELLIGENCE</h2>
        <span className="ic-sub">Institutional AI Market Analysis &amp; Intelligence Centre · engine {INTEL_ENGINE_VERSION}</span>
      </div>
      <div className="ic-hctl">
        <label className="ic-field"><span>Instrument</span>
          <select value={snap.selected} onChange={e => store.select(e.target.value)} aria-label="Instrument">
            {byClass.map(([c, list]) => <optgroup key={c} label={c}>{list.map(i => <option key={i.id} value={i.id} disabled={!i.symbol}>{i.id}{i.symbol ? '' : ' — no provider'}</option>)}</optgroup>)}
          </select>
        </label>
        <button type="button" className="ic-btn gold" onClick={() => store.refreshAll()} disabled={snap.run.loading}>{snap.run.loading ? 'Analysing…' : 'Refresh analysis'}</button>
        <button type="button" className="ic-btn" onClick={() => store.setSection('settings')} aria-label="Intelligence settings">Settings</button>
      </div>
      <dl className="ic-status">
        <div><dt>Asset class</dt><dd>{inst?.cls ?? 'N/A'}</dd></div>
        <div><dt>Session</dt><dd>{snap.session}</dd></div>
        <div><dt>Market data</dt><dd>{market ? <Badge tone={healthTone(market.state)} title={market.lastError || market.freshness}>{market.state === 'OK' ? 'STREAMING' : market.state}</Badge> : 'N/A'}</dd></div>
        <div><dt>AI engine</dt><dd>{ai ? <Badge tone={healthTone(ai.state)} title={ai.lastError || ai.limits}>{ai.state === 'OK' ? 'RULES ENGINE · VALIDATED' : ai.state}</Badge> : 'N/A'}</dd></div>
        <div><dt>Last analysis</dt><dd title={w ? isoUtc(w.brief.at) : ''}>{w ? ago(w.brief.at, snap.now) : 'none yet'}</dd></div>
        <div><dt>Last data update</dt><dd title={lastData ? isoUtc(lastData) : ''}>{lastData ? 'candle closed ' + ago(lastData, snap.now) : 'N/A'}</dd></div>
        <div><dt>Backend engine</dt><dd><BackendModeBadge backend={snap.backend} /></dd></div>
        <div><dt>Verified source time</dt><dd title={snap.backend.lastSourceAt ? isoUtc(snap.backend.lastSourceAt) : ''}>{snap.backend.lastSourceAt ? isoUtc(snap.backend.lastSourceAt) : 'N/A'}</dd></div>
        <div><dt>Deployed commit</dt><dd className="ic-mono" title={snap.backend.build?.deployedSha || 'Not verified'}>{snap.backend.build?.deployedSha ? snap.backend.build.deployedSha.slice(0, 12) : 'UNAVAILABLE'}</dd></div>
        <div><dt>Refresh</dt><dd>{snap.settings.refreshSec ? 'every ' + (snap.settings.refreshSec >= 60 ? snap.settings.refreshSec / 60 + ' min' : snap.settings.refreshSec + ' s') : 'manual only'}</dd></div>
      </dl>
      <div className="ic-row ic-srcrow"><SourceStamp at={snap.backend.lastSourceAt} fetchedAt={snap.backend.analysis.fetchedAt} now={snap.now} label="Latest verified data source" /></div>
    </header>
  );
}

function RunStatus({ snap, store, compact = false }: { snap: IntelSnap; store: IntelStore; compact?: boolean }) {
  const r = snap.run;
  if (r.loading) return <div className="ic-run" role="status">Loading candles and running the analysis of {snap.selected}…</div>;
  if (r.error) return (
    <div className="ic-run ic-err" role="alert">
      <b>Analysis unavailable — {snap.selected}.</b> {r.error}
      {r.validation.length ? <ul className="ic-small">{r.validation.map((v, i) => <li key={i}>{v}</li>)}</ul> : null}
      {snap.current ? <span className="ic-muted"> The last validated analysis ({isoUtc(snap.current.brief.at)}) is shown below.</span> : null}
      <button type="button" className="ic-btn" onClick={() => void store.analyzeSelected(true)}>Try again</button>
    </div>
  );
  if (compact) return null;
  return <div className="ic-run">No analysis of {snap.selected} yet. <button type="button" className="ic-btn gold" onClick={() => void store.analyzeSelected(true)}>Run analysis</button></div>;
}

/* ---------------------------------------------------------------- overview */
function Overview({ snap, store }: { snap: IntelSnap; store: IntelStore }) {
  const [add, setAdd] = useState('');
  const quoteCell = (i: IntelInstrument) => {
    if (!i.symbol) return <span className="ic-muted">—</span>;
    const p = store.priceOfAny(i.symbol);
    const st = quoteState(p.at, snap.now, snap.settings.quoteLiveSec, snap.settings.quoteDelayedSec);
    return p.price === null || st === 'NO DATA' ? <span className="ic-muted">No quote</span> : <span className={st === 'STALE' ? 'ic-stale' : ''}>{fmtPx(p.price, i.digits)} <Badge tone={st === 'LIVE' ? 'good' : st === 'DELAYED' ? 'warn' : 'muted'}>{st}</Badge></span>;
  };
  const span = readingSpan(Object.values(snap.core).flatMap(c => CORE_TFS.map(tf => c[tf])));
  return (
    <>
      <div className="ic-row">
        <span className="ic-muted">Engine readings on D1 / H4 / H1 from the app's shared timeframe analysis (the Command Centre's). {snap.corePending ? `Loading… ${snap.corePending} pending.` : span.newest ? `Readings from ${isoUtc(span.oldest)} to ${isoUtc(span.newest)}.` : ''}</span>
        <button type="button" className="ic-btn" onClick={() => store.loadCore(true)} disabled={snap.corePending > 0}>Reload readings</button>
      </div>
      {span.oldest !== null && span.newest !== null && span.newest - span.oldest > 30 * 60_000 ? <div className="ic-warn" role="alert">Readings span more than 30 minutes ({ago(span.oldest, snap.now)} to {ago(span.newest, snap.now)}): older rows are not directly comparable with fresh ones.</div> : null}
      {ASSET_CLASSES.map(cls => {
        const list = snap.universe.filter(i => i.cls === cls);
        const b = breadth(snap.universe, snap.core, 'H4', cls);
        return (
          <Panel key={cls} title={cls} right={<span className="ic-small">H4 breadth {b.n ? <>{b.bull}% bull · {b.bear}% bear ({b.n}/{b.of})</> : 'N/A'}</span>}>
            <div className="ic-scroll"><table className="ic-table">
              <thead><tr><th>Instrument</th><th>Price</th>{CORE_TFS.map(tf => <th key={tf}>{tf}</th>)}<th>H4 volatility</th><th>Watchlist</th><th></th></tr></thead>
              <tbody>{list.map(i => {
                const c = i.symbol ? snap.core[i.symbol] ?? {} : {};
                return (
                  <tr key={i.id} className={snap.selected === i.id ? 'ic-sel' : ''}>
                    <td><b>{i.id}</b><span className="ic-small ic-muted"> {i.name !== i.id ? i.name : ''}</span></td>
                    <td>{quoteCell(i)}</td>
                    {CORE_TFS.map(tf => { const cell = c[tf]; const d = coreDir(cell); return <td key={tf} title={cell?.error || (coreUsable(cell) ? 'Analysed ' + isoUtc(cell.reading.analysedAt ?? null) : '')}>{!i.symbol ? <span className="ic-muted">No provider</span> : cell?.pending && !cell.reading ? <span className="ic-muted">…</span> : d ? <Badge tone={dirTone(d)}>{d}</Badge> : <span className="ic-muted">{cell ? 'N/A' : '—'}</span>}</td>; })}
                    <td>{coreVol(c.H4) ?? <span className="ic-muted">N/A</span>}</td>
                    <td>{i.symbol ? <button type="button" className="ic-link" onClick={() => store.togglePin(i.symbol as string)}>{i.pinned ? 'Unpin' : 'Pin'}</button> : null}</td>
                    <td>{i.symbol ? <button type="button" className="ic-link" onClick={() => { store.select(i.id); store.setSection('intelligence'); }}>Analyse</button> : <span className="ic-small ic-muted" title={i.reason}>no data</span>}</td>
                  </tr>
                );
              })}</tbody>
            </table></div>
          </Panel>
        );
      })}
      <Panel title="Stocks" open={false}><p className="ic-muted">{STOCKS_NOTE}</p></Panel>
      <div className="ic-row">
        <label className="ic-field"><span>Add an instrument to your Watchlist</span>
          <select value={add} onChange={e => setAdd(e.target.value)}><option value="">Choose…</option>{snap.addable.map(a => <option key={a.symbol} value={a.symbol}>{a.label}</option>)}</select>
        </label>
        <button type="button" className="ic-btn" disabled={!add} onClick={() => { store.togglePin(add); setAdd(''); }}>Add</button>
        <span className="ic-small ic-muted">Uses the app's existing Watchlist — removing a pin removes it there too.</span>
      </div>
    </>
  );
}

/* ---------------------------------------------------------------- intelligence (summary + reasoning) */
function Intelligence({ snap }: { snap: IntelSnap }) {
  const w = snap.current;
  if (!w) return null;
  const b = w.brief;
  const sec = b.sections;
  return (
    <>
      <section className="ic-summary" aria-label="AI market summary">
        <div className="ic-class">
          <span className="ic-small ic-muted">{w.inst.id} · {w.inst.cls} · {isoUtc(b.at)}</span>
          <Badge tone={classTone(b.classification)}>{b.classification}</Badge>
          <div className="ic-why"><Items items={b.classificationWhy} /></div>
          <p className="ic-small ic-muted">{STRENGTH_NOTE}</p>
        </div>
        <dl className="ic-kv">{b.summary.map(r => <div key={r.k}><dt>{r.k}</dt><dd className={r.tone ? 'ic-t-' + r.tone : ''}>{r.v}</dd></div>)}</dl>
      </section>
      <Panel title="Market observation"><Items items={sec.observation} /></Panel>
      <Panel title="Technical evidence"><Items items={sec.technical} /></Panel>
      <Panel title="Fundamental evidence"><Items items={sec.fundamental} /></Panel>
      <Panel title="Multi-timeframe agreement"><Items items={sec.agreement} /></Panel>
      <Panel title="Conflicting evidence"><Items items={sec.conflicting} /></Panel>
      <Panel title="Market uncertainty"><Items items={sec.uncertainty} /></Panel>
      <Panel title="Final intelligence summary"><Items items={sec.final} /></Panel>
      <Panel title="Reasoning questions (12)" open={false}>
        {b.questions.map((q, i) => <div key={i} className="ic-q"><h4>{i + 1}. {q.q}</h4><Items items={q.a} /></div>)}
      </Panel>
    </>
  );
}

/* ---------------------------------------------------------------- multi-timeframe */
function Mtf({ snap }: { snap: IntelSnap }) {
  const w = snap.current;
  if (!w) return null;
  const an = w.analysis, o = an.overall;
  const tfs = TFS.filter(tf => snap.settings.tfs.includes(tf));
  return (
    <>
      <div className="ic-mtfhead">
        <div><span className="ic-small ic-muted">Overall</span><Badge tone={dirTone(o.classification.replace('STRONG ', ''))}>{o.classification}</Badge></div>
        <div><span className="ic-small ic-muted">Bull / bear / unresolved</span><b><Pct v={o.bull} /> / <Pct v={o.bear} /> / <Pct v={o.neutral} /></b><ShareBar bull={o.bull} bear={o.bear} neutral={o.neutral} /></div>
        <div><span className="ic-small ic-muted">Coverage</span><b>{o.coverage}%</b></div>
        <div><span className="ic-small ic-muted">Quality</span><Badge tone={o.quality === 'GOOD' ? 'good' : 'warn'} title={o.qualityWhy}>{o.quality}</Badge></div>
        <div><span className="ic-small ic-muted">HTF vs LTF</span><span>{o.htfConflict ?? 'No D1 / H4 conflict'}</span></div>
      </div>
      {w.feedNote ? <div className="ic-warn">{w.feedNote}</div> : null}
      <div className="ic-scroll"><table className="ic-table ic-mtf">
        <thead><tr><th>TF</th><th>Trend</th><th>Strength</th><th>Bull / Bear / Unres.</th><th>Coverage</th><th>Swings</th><th>BOS</th><th>CHOCH</th><th>Liquidity</th><th>Sweeps</th><th>S / R</th><th>OB</th><th>FVG</th><th>Momentum</th><th>Volatility</th><th>Confirmation</th><th>Data quality</th><th>EMA 20/50 strategy</th></tr></thead>
        <tbody>{tfs.map(tf => {
          const a = an.tfs[tf];
          const t = w.tech[tf];
          const bos = [...a.events].reverse().find(e => e.type === 'BOS' && e.status === 'CONFIRMED');
          const ch = [...a.events].reverse().find(e => e.type === 'CHOCH' && e.status === 'CONFIRMED');
          const okTf = a.status === 'OK';
          const na = <span className="ic-muted">N/A</span>;
          return (
            <tr key={tf} className={okTf ? '' : 'ic-dim'}>
              <th title={TF_ROLE[tf]}>{tf}</th>
              <td>{okTf ? a.trend : na}</td>
              <td>{a.strength === null ? na : <><b>{a.strength}%</b> <Badge tone={dirTone(a.dir)}>{a.strengthClass}</Badge></>}</td>
              <td>{a.bull === null ? na : <><Pct v={a.bull} /> / <Pct v={a.bear} /> / <Pct v={a.neutral} /></>}</td>
              <td>{a.coverage}%</td>
              <td>{okTf ? a.swings.filter(s => s.label).slice(-4).map(s => s.label).join(' ') || '—' : na}</td>
              <td>{bos ? <span className={'ic-t-' + (bos.dir === 'BULLISH' ? 'bull' : 'bear')} title={bos.evidence}>{bos.dir === 'BULLISH' ? '▲' : '▼'} {fmtPx(bos.level)}</span> : okTf ? '—' : na}</td>
              <td>{ch ? <span className={'ic-t-' + (ch.dir === 'BULLISH' ? 'bull' : 'bear')} title={ch.evidence}>{ch.dir === 'BULLISH' ? '▲' : '▼'} {fmtPx(ch.level)}</span> : okTf ? '—' : na}</td>
              <td>{okTf ? a.liquidity.filter(l => l.status === 'UNTAKEN').length + ' untaken' : na}</td>
              <td>{okTf ? a.sweeps.length : na}</td>
              <td>{okTf ? a.levels.slice(0, 2).map(l => (l.kind === 'SUPPORT' ? 'S ' : 'R ') + fmtPx(l.price)).join(' · ') || '—' : na}</td>
              <td>{okTf ? a.orderBlocks.filter(x => x.status === 'ACTIVE' || x.status === 'RETESTED_HELD').length : na}</td>
              <td>{okTf ? a.fvgs.filter(x => x.status !== 'FILLED').length : na}</td>
              <td>{t?.usable && t.raw.rsi !== null ? 'RSI ' + t.raw.rsi.toFixed(1) : na}</td>
              <td>{okTf ? a.volatility : na}</td>
              <td title={a.confirmationWhy}>{a.confirmation}</td>
              <td title={a.quality.note + ' · ' + a.source}><Badge tone={a.status === 'OK' ? 'good' : a.status === 'STALE' ? 'warn' : 'bad'}>{a.status}</Badge> <span className="ic-small">{isoUtc(a.quality.lastCloseT !== null ? a.quality.lastCloseT * 1000 : null)}</span>{a.reason ? <div className="ic-small ic-muted">{a.reason}</div> : null}</td>
              <td title={a.maStrategy?.detail}>{maStrategyText(a.maStrategy)}</td>
            </tr>
          );
        })}</tbody>
      </table></div>
      <Panel title="Method and bands" open={false}>
        <p className="ic-small">Strategy Builder engine on closed candles only. H3 is aggregated from closed H1 candles (never an H4 or H1 substitute); M1 never overrides higher-timeframe structure. Components: {Object.values(COMPONENT_LABEL).join(', ')}.</p>
        <p className="ic-small">Bands: 85–100 Very strong · 70–84 Strong · 55–69 Moderate · 40–54 Weak · 0–39 Very weak. {STRENGTH_NOTE}</p>
        <p className="ic-small">Sources: {TFS.map(tf => tf + ' — ' + (w.sources[tf] ?? 'unavailable')).join(' · ')}</p>
      </Panel>
    </>
  );
}

/* ---------------------------------------------------------------- technical */
function Technical({ snap }: { snap: IntelSnap }) {
  const w = snap.current;
  const tfs = TFS.filter(tf => snap.settings.tfs.includes(tf));
  const [tf, setTf] = useState<Tf>(tfs.includes('H1') ? 'H1' : tfs[0] ?? 'H1');
  const [group, setGroup] = useState<TechGroup | 'ALL'>('ALL');
  if (!w) return null;
  const t = w.tech[tf];
  const groups = TECH_GROUPS.filter(g => snap.settings.groups.includes(g));
  const rows = t ? t.readings.filter(r => groups.includes(r.group) && (group === 'ALL' || r.group === group)) : [];
  return (
    <>
      <div className="ic-row" role="toolbar" aria-label="Timeframe">
        {tfs.map(x => <button key={x} type="button" className={`ic-chip${x === tf ? ' on' : ''}`} onClick={() => setTf(x)}>{x}</button>)}
        <span className="ic-sep" />
        {(['ALL', ...groups] as const).map(g => <button key={g} type="button" className={`ic-chip${g === group ? ' on' : ''}`} onClick={() => setGroup(g)}>{g === 'ALL' ? 'All groups' : g}</button>)}
      </div>
      {!t || !t.usable ? <div className="ic-warn" role="status">{tf}: {t?.reason ?? 'No data.'} No reading is interpreted. EMA 20/50 strategy: {maStrategyText(t?.maStrategy)}.</div> : (
        <>
          <p className="ic-small ic-muted">{tf}: {t.bull} bullish · {t.bear} bearish · {t.neutral} neutral trend & momentum readings. Every row is taken on closed candles ({w.sources[tf] ?? 'source N/A'}).</p>
          <div className="ic-scroll"><table className="ic-table">
            <thead><tr><th>Group</th><th>Reading</th><th>Value</th><th>Interpretation</th><th>Evidence</th><th>TF</th><th>Timestamp</th><th>Confirmation</th></tr></thead>
            <tbody>{rows.map(r => <tr key={r.id}><td className="ic-muted">{r.group}</td><td>{r.label}</td><td className="ic-mono">{r.value}</td><td>{r.interpretation}</td><td>{r.dir === 'N/A' ? <span className="ic-muted">N/A</span> : <Badge tone={dirTone(r.dir)}>{r.dir}</Badge>}</td><td>{r.tf}</td><td className="ic-small">{isoUtc(r.at)}</td><td className="ic-small">{r.confirmation}</td></tr>)}</tbody>
          </table></div>
        </>
      )}
    </>
  );
}

/* ---------------------------------------------------------------- liquidity & structure */
function Liquidity({ snap }: { snap: IntelSnap }) {
  const w = snap.current;
  const [tfFilter, setTf] = useState<string>('ALL');
  if (!w) return null;
  const an = w.analysis;
  const ref = an.price?.value ?? w.tech.M15?.raw.close ?? w.tech.H1?.raw.close ?? null;
  const atr = an.tfs.H1.indicators.atr;
  const rel = (p: number): string => (ref === null || !atr ? 'N/A' : Math.abs(p - ref) <= atr ? 'HIGH (≤ 1 H1 ATR)' : Math.abs(p - ref) <= 3 * atr ? 'MEDIUM (≤ 3 ATR)' : 'LOW');
  type Row = { k: string; price: number; tf: string; at: number | null; status: string; note: string };
  const rows: Row[] = [];
  for (const l of an.liquidity) rows.push({ k: LIQ_LABEL[l.kind] + (l.side === 'BUY_SIDE' ? ' · BSL' : ' · SSL'), price: l.price, tf: l.tf, at: l.t * 1000, status: l.status, note: l.note });
  for (const tf of TFS) {
    const a = an.tfs[tf];
    if (a.status !== 'OK') continue;
    for (const s of a.sweeps.slice(-3)) rows.push({ k: 'Sweep · ' + (s.side === 'BUY_SIDE' ? 'buy-side' : 'sell-side'), price: s.level, tf, at: (s.t + TF_SEC[tf]) * 1000, status: 'CONFIRMED (closed candle)', note: s.evidence });
    for (const e of a.events.filter(x => x.status === 'CONFIRMED').slice(-2)) rows.push({ k: e.type + ' · ' + e.dir.toLowerCase(), price: e.level, tf, at: (e.t + TF_SEC[tf]) * 1000, status: 'CONFIRMED (closed candle)', note: e.evidence });
    for (const l of a.levels.slice(0, 3)) rows.push({ k: l.kind === 'SUPPORT' ? 'Support' : 'Resistance', price: l.price, tf, at: l.lastT * 1000, status: l.touches + ' touches', note: 'Price level touched ' + l.touches + ' times (Strategy Builder level rule).' });
  }
  const tfs = ['ALL', ...new Set(rows.map(r => r.tf))];
  const shown = rows.filter(r => tfFilter === 'ALL' || r.tf === tfFilter).sort((a, b) => (ref === null ? 0 : Math.abs(a.price - ref) - Math.abs(b.price - ref)));
  return (
    <>
      <div className="ic-row">{tfs.map(x => <button key={x} type="button" className={`ic-chip${x === tfFilter ? ' on' : ''}`} onClick={() => setTf(x)}>{x === 'ALL' ? 'All' : x}</button>)}<span className="ic-small ic-muted">Reference price {ref === null ? 'N/A' : fmtPx(ref, w.inst.digits)} · sorted by distance</span></div>
      <div className="ic-scroll"><table className="ic-table">
        <thead><tr><th>Level</th><th>Price</th><th>TF</th><th>Detected</th><th>Relevance</th><th>Status / confirmation</th><th>Evidence</th></tr></thead>
        <tbody>{shown.slice(0, 80).map((r, i) => <tr key={i}><td>{r.k}</td><td className="ic-mono">{fmtPx(r.price)}</td><td>{r.tf}</td><td className="ic-small">{isoUtc(r.at)}</td><td className="ic-small">{rel(r.price)}</td><td className="ic-small">{r.status}</td><td className="ic-small ic-muted">{r.note}</td></tr>)}</tbody>
      </table></div>
      <Panel title="Detection rules" open={false}>
        <ul className="ic-small">
          <li>PDH / PDL and PWH / PWL: the previous completed day's and week's high and low from verified D1 candles.</li>
          <li>Swings: pivot highs / lows with the Strategy Builder's pivot strength; EQH / EQL: two swings within its ATR tolerance.</li>
          <li>BSL / SSL: untaken buy-side levels above and sell-side levels below price; a sweep is a wick beyond a level with a close back inside.</li>
          <li>BOS / CHOCH: a candle close beyond a swing by the minimum ATR distance; only closed candles confirm.</li>
          <li>Relevance: distance from the reference price in H1 ATR (≤ 1 high, ≤ 3 medium, otherwise low).</li>
        </ul>
      </Panel>
    </>
  );
}

/* ---------------------------------------------------------------- fundamentals */
function FundamentalsView({ snap, store }: { snap: IntelSnap; store: IntelStore }) {
  const f = snap.current?.fund;
  if (!f) return null;
  const groups = [['CONFIRMED NEWS', 'Confirmed news (official / reporting)'], ['OPINION / ANALYSIS', 'Opinion, analysis and forecasts'], ['UNVERIFIED', 'Unverified']] as const;
  return (
    <>
      <div className="ic-row"><span className="ic-small ic-muted">From the News &amp; Economic Intelligence service · calendar {f.calendarAt ? 'retrieved ' + ago(f.calendarAt, snap.now) : 'not loaded'} · headlines {f.feedAt ? 'retrieved ' + ago(f.feedAt, snap.now) : 'not loaded'}. Filter: impact {snap.settings.impacts.join('/')}, next {snap.settings.lookaheadH} h{snap.settings.topics.length ? ', topics ' + snap.settings.topics.join(', ') : ''}.</span><button type="button" className="ic-btn" onClick={() => store.nav('news')}>Open News &amp; Calendar</button></div>
      <Panel title={`Economic events (${f.events.length})`}>
        {f.calendarError ? <div className="ic-warn">Calendar: {f.calendarError}</div> : null}
        {!f.events.length && !f.calendarError ? <p className="ic-muted">No relevant event in the window.</p> : null}
        {f.events.length ? <div className="ic-scroll"><table className="ic-table">
          <thead><tr><th>Time (UTC)</th><th>Event</th><th>Country / currency</th><th>Impact</th><th>Actual / forecast / previous</th><th>Relevance</th><th>Relationship (general, not a forecast)</th><th>Source</th></tr></thead>
          <tbody>{f.events.map(e => <tr key={e.id} className={e.at < snap.now ? 'ic-dim' : ''}><td className="ic-small">{e.allDay ? 'All day ' + isoUtc(e.at).slice(0, 10) : isoUtc(e.at)}</td><td>{e.title}<div className="ic-small ic-muted">{e.topic}</div></td><td>{e.country} · {e.currency ?? '—'}</td><td><Badge tone={e.impact === 'High' ? 'bad' : e.impact === 'Medium' ? 'warn' : 'muted'}>{e.impact}</Badge></td><td className="ic-mono ic-small">{e.actual ?? '—'} / {e.forecast ?? '—'} / {e.previous ?? '—'}</td><td>{e.relevance}</td><td className="ic-small ic-muted">{e.relationship}</td><td className="ic-small">{e.link ? <a href={e.link} target="_blank" rel="noopener noreferrer">{e.source}</a> : e.source} · retrieved {isoUtc(e.retrievedAt)}</td></tr>)}</tbody>
        </table></div> : null}
      </Panel>
      {f.feedError ? <div className="ic-warn">Headlines: {f.feedError}</div> : null}
      {groups.map(([k, label]) => {
        const list = f.headlines.filter(h => h.kind === k);
        return (
          <Panel key={k} title={`${label} (${list.length})`} open={k === 'CONFIRMED NEWS'}>
            {!list.length ? <p className="ic-muted">None related to {snap.current?.inst.id}.</p> : <ul className="ic-news">{list.map(h => (
              <li key={h.id}>
                {h.link ? <a href={h.link} target="_blank" rel="noopener noreferrer">{h.title}</a> : <span>{h.title}</span>}
                <div className="ic-small ic-muted">{h.publisher} · {isoUtc(h.at)} · {h.topic} · countries {h.countries.join(', ') || '—'} · instruments {h.instruments.join(', ') || '—'} · relevance {h.relevance} · <Badge tone={k === 'CONFIRMED NEWS' ? 'good' : k === 'UNVERIFIED' ? 'bad' : 'warn'}>{h.verification}</Badge></div>
              </li>
            ))}</ul>}
          </Panel>
        );
      })}
      <p className="ic-small ic-muted">Market relationships shown are general tendencies. A release can move markets either way; nothing here is a guaranteed reaction.</p>
    </>
  );
}

/* ---------------------------------------------------------------- sentiment */
function Sentiment({ snap }: { snap: IntelSnap }) {
  const st = snap.settings;
  const span = readingSpan(Object.values(snap.core).flatMap(c => CORE_TFS.map(tf => c[tf])));
  const cs = currencyStrength(snap.universe, snap.core);
  const vs = volatilityShare(snap.universe, snap.core);
  const w = snap.current;
  const b = w ? breadth(snap.universe, snap.core, 'H4', w.inst.cls) : null;
  return (
    <>
      <p className="ic-small ic-muted">Measured from the app's engine readings (H4) across the watchlist{span.newest ? `, ${isoUtc(span.oldest)} – ${isoUtc(span.newest)}` : ' — not loaded yet (they load while this page is open)'}. {snap.corePending ? `${snap.corePending} readings pending.` : ''}</p>
      {st.sentBreadth ? <Panel title="Market breadth (measured)">
        <div className="ic-scroll"><table className="ic-table"><thead><tr><th>Class</th><th>Bullish</th><th>Bearish</th><th>Neutral</th><th></th><th>Coverage</th><th>Source</th></tr></thead>
          <tbody>{ASSET_CLASSES.map(c => { const x = breadth(snap.universe, snap.core, 'H4', c); return <tr key={c}><td>{c}</td><td><Pct v={x.bull} /></td><td><Pct v={x.bear} /></td><td><Pct v={x.neutral} /></td><td><ShareBar bull={x.bull} bear={x.bear} neutral={x.neutral} /></td><td>{x.n} of {x.of}</td><td className="ic-small ic-muted">H4 engine direction</td></tr>; })}</tbody></table></div>
      </Panel> : null}
      {st.sentCurrency ? <Panel title="Currency strength (measured)">
        {!cs.length ? <p className="ic-muted">UNAVAILABLE — no FX pair reading yet.</p> : <table className="ic-table"><thead><tr><th>Currency</th><th>Score (−1…+1)</th><th>Pairs</th></tr></thead><tbody>{cs.map(c => <tr key={c.ccy}><td>{c.ccy}</td><td className={c.score > 0 ? 'ic-t-bull' : c.score < 0 ? 'ic-t-bear' : ''}>{c.score >= 0 ? '+' : ''}{c.score.toFixed(2)}</td><td>{c.pairs}</td></tr>)}</tbody></table>}
        <p className="ic-small ic-muted">Each pair's H4 direction adds +1 to the base and −1 to the quote (reverse when bearish); the score is the mean over the currency's pairs.</p>
      </Panel> : null}
      {st.sentVolatility ? <Panel title="Volatility sentiment (measured)"><p>{vs.high === null ? <span className="ic-muted">UNAVAILABLE</span> : <><b>{vs.high}%</b> of {vs.n} instruments read high H4 volatility.</>}</p></Panel> : null}
      <Panel title="News sentiment">
        {w?.fund ? <p>{w.fund.headlines.filter(h => h.kind === 'CONFIRMED NEWS').length} confirmed, {w.fund.headlines.filter(h => h.kind === 'OPINION / ANALYSIS').length} opinion, {w.fund.headlines.filter(h => h.kind === 'UNVERIFIED').length} unverified headlines related to {w.inst.id}.</p> : <p className="ic-muted">No instrument loaded.</p>}
        <p className="ic-small ic-muted">Counts only: a bullish / bearish percentage is never derived from headlines alone.</p>
      </Panel>
      <Panel title="Not connected">
        <ul className="ic-small">{SENTIMENT_UNAVAILABLE.map(u => <li key={u.id}><b>{u.label}: UNAVAILABLE.</b> {u.why}</li>)}</ul>
      </Panel>
      <Panel title="Interpretation (separate from measurement)">
        {b && b.n && w ? <Items items={[{ kind: 'INTERPRETATION', text: `${w.inst.cls} breadth ${b.bull !== null && b.bear !== null && b.bull > b.bear ? 'leans bullish' : b.bull !== null && b.bear !== null && b.bear > b.bull ? 'leans bearish' : 'is balanced'} (${b.bull}% / ${b.bear}%), ${w.brief.dir === 'NONE' ? 'while ' + w.inst.id + ' has no dominant direction' : (w.brief.dir === (b.bull !== null && b.bear !== null && b.bull > b.bear ? 'BULLISH' : 'BEARISH') ? 'in line with ' : 'against ') + w.inst.id + "'s own " + w.brief.dir.toLowerCase() + ' evidence'}. Breadth describes engine readings, not positioning.`, refs: [{ kind: 'breadth', label: 'H4 breadth', at: span.newest, source: 'Shared timeframe analysis' }] }]} /> : <p className="ic-muted">No interpretation without measured breadth.</p>}
      </Panel>
    </>
  );
}

/* ---------------------------------------------------------------- scenarios */
function Scenarios({ list }: { list: readonly Scenario[] }) {
  const tone = (f: Scenario['fit']): Tone => (f === 'SUPPORTED' ? 'good' : f === 'PARTLY SUPPORTED' ? 'warn' : 'muted');
  return (
    <>
      <p className="ic-small ic-muted">Conditional frameworks built from the current evidence — not predictions, price targets or probabilities.</p>
      <div className="ic-grid2">{list.map(s => (
        <Panel key={s.id} title={s.label} right={<Badge tone={tone(s.fit)}>{s.fit}</Badge>} open={s.fit !== 'NOT SUPPORTED'}>
          <h5>Supporting evidence</h5><Items items={s.supporting} empty="None in the current data." />
          <h5>Conflicting evidence</h5><Items items={s.conflicting} empty="None in the current data." />
          <h5>Technical conditions</h5><Items items={s.technical} empty="N/A" />
          <h5>Economic developments</h5><Items items={s.economic} empty="N/A" />
          <h5>Confirmation</h5><ul className="ic-small">{s.confirmation.map((c, i) => <li key={i}>{c}</li>)}</ul>
          <h5>Invalidation</h5><ul className="ic-small">{s.invalidation.map((c, i) => <li key={i}>{c}</li>)}</ul>
          <h5>Limitations</h5><ul className="ic-small ic-muted">{s.limitations.map((c, i) => <li key={i}>{c}</li>)}</ul>
        </Panel>
      ))}</div>
    </>
  );
}

/* ---------------------------------------------------------------- comparison */
function Compare({ snap, store }: { snap: IntelSnap; store: IntelStore }) {
  const [a, b] = snap.comparePair;
  const opts = snap.universe.filter(i => i.symbol);
  const c = snap.comparison;
  return (
    <>
      <div className="ic-row">
        {PRESET_PAIRS.map(([x, y]) => <button key={x + y} type="button" className={`ic-chip${a === x && b === y ? ' on' : ''}`} onClick={() => store.setComparePair(x, y)}>{x} / {y}</button>)}
      </div>
      <div className="ic-row">
        <select aria-label="First instrument" value={a} onChange={e => store.setComparePair(e.target.value, b)}>{opts.map(i => <option key={i.id} value={i.id}>{i.id}</option>)}</select>
        <span>vs</span>
        <select aria-label="Second instrument" value={b} onChange={e => store.setComparePair(a, e.target.value)}>{opts.map(i => <option key={i.id} value={i.id}>{i.id}</option>)}</select>
        <button type="button" className="ic-btn gold" disabled={snap.compareRun.loading} onClick={() => void store.runCompare()}>{snap.compareRun.loading ? 'Analysing both…' : 'Compare'}</button>
      </div>
      {snap.compareRun.error ? <div className="ic-warn" role="alert">{snap.compareRun.error}</div> : null}
      {c ? <>
        {c.warnings.map((w, i) => <div key={i} className="ic-warn" role="alert">⚠ {w}</div>)}
        <div className="ic-scroll"><table className="ic-table"><thead><tr><th></th><th>{a} <span className="ic-small ic-muted">{isoUtc(c.aAt)}</span></th><th>{b} <span className="ic-small ic-muted">{isoUtc(c.bAt)}</span></th></tr></thead>
          <tbody>{c.rows.map(r => <tr key={r.k}><th>{r.k}</th><td>{r.a}</td><td>{r.b}</td></tr>)}</tbody></table></div>
      </> : <p className="ic-muted">Choose two instruments and run the comparison. Both are analysed with the same engine and settings.</p>}
    </>
  );
}

/* ---------------------------------------------------------------- reports */
function Reports({ snap, store }: { snap: IntelSnap; store: IntelStore }) {
  const [kind, setKind] = useState<ReportKind>('instrument');
  const [tfs, setTfs] = useState<Tf[]>(['D1', 'H4', 'H1']);
  const [cls, setCls] = useState<AssetClass>('Metals');
  const [err, setErr] = useState<string | null>(null);
  const [view, setView] = useState<string | null>(null);
  const shown: Report | undefined = snap.reports.find(r => r.id === view) ?? snap.reports[0];
  return (
    <>
      <div className="ic-row">
        <label className="ic-field"><span>Report</span><select value={kind} onChange={e => setKind(e.target.value as ReportKind)}>{(Object.keys(REPORT_KIND_LABEL) as ReportKind[]).map(k => <option key={k} value={k}>{REPORT_KIND_LABEL[k]}</option>)}</select></label>
        {kind === 'tf' || kind === 'mtf' ? <span className="ic-row">{TFS.map(tf => <button key={tf} type="button" className={`ic-chip${tfs.includes(tf) ? ' on' : ''}`} onClick={() => setTfs(kind === 'tf' ? [tf] : tfs.includes(tf) ? tfs.filter(x => x !== tf) : [...tfs, tf])}>{tf}</button>)}</span> : null}
        {kind === 'class' ? <select aria-label="Asset class" value={cls} onChange={e => setCls(e.target.value as AssetClass)}>{ASSET_CLASSES.map(c => <option key={c} value={c}>{c}</option>)}</select> : null}
        <button type="button" className="ic-btn gold" onClick={() => { const e = store.generateReport(kind, TFS.filter(t => tfs.includes(t)), cls); setErr(e); if (!e) setView(null); }}>Generate report</button>
        <span className="ic-small ic-muted">{kind === 'class' || kind === 'all' ? 'Uses the shared core readings — open the Global overview first to load them.' : 'Built from the validated analysis of ' + snap.selected + '.'}</span>
      </div>
      {err ? <div className="ic-warn" role="alert">{err}</div> : null}
      <div className="ic-split">
        <div className="ic-list">
          <h4>Report history ({snap.reports.length})</h4>
          {!snap.reports.length ? <p className="ic-muted">No reports yet.</p> : <ul>{snap.reports.map(r => <li key={r.id}><button type="button" className={`ic-link${shown?.id === r.id ? ' on' : ''}`} onClick={() => setView(r.id)}>{r.title}</button><div className="ic-small ic-muted">{isoUtc(r.at)} · {r.engineVersion}</div></li>)}</ul>}
        </div>
        <div className="ic-report">
          {shown ? <>
            <div className="ic-row"><h3>{shown.title}</h3><button type="button" className="ic-btn" onClick={() => store.exportReport(shown.id, 'md')}>Export .md</button><button type="button" className="ic-btn" onClick={() => store.exportReport(shown.id, 'json')}>Export .json</button></div>
            <p className="ic-small ic-muted">Generated {isoUtc(shown.at)} · intelligence engine {shown.engineVersion}{shown.strategyEngineVersion ? ' · structure engine ' + shown.strategyEngineVersion : ''} · {shown.id}</p>
            {shown.sections.map((s, i) => <Panel key={i} title={`${i + 1}. ${s.title}`} open={i < 2 || i === 13}><ul className="ic-small">{(s.lines.length ? s.lines : ['N/A']).map((l, j) => <li key={j}>{l}</li>)}</ul></Panel>)}
            <Panel title="Inputs" open={false}><ul className="ic-small">{shown.inputs.map((l, j) => <li key={j}>{l}</li>)}</ul></Panel>
          </> : null}
        </div>
      </div>
    </>
  );
}

/* ---------------------------------------------------------------- history */
function History({ snap, store }: { snap: IntelSnap; store: IntelStore }) {
  const [q, setQ] = useState('');
  const [inst, setInst] = useState('');
  const [pick, setPick] = useState<string[]>([]);
  const list = useMemo(() => searchHistory(snap.history, q, inst), [snap.history, q, inst]);
  const ids = [...new Set(snap.history.map(r => r.instrument))];
  const picked = pick.map(id => snap.history.find(r => r.id === id)).filter((r): r is HistoryRecord => !!r);
  const ft = followThrough(snap.history, store.priceOf, snap.now);
  const timeline = inst ? changes(snap.history, inst) : [];
  return (
    <>
      <div className="ic-row">
        <input type="search" placeholder="Search assessment, session, reasoning…" value={q} onChange={e => setQ(e.target.value)} aria-label="Search history" />
        <select aria-label="Instrument filter" value={inst} onChange={e => setInst(e.target.value)}><option value="">All instruments</option>{ids.map(i => <option key={i} value={i}>{i}</option>)}</select>
        <button type="button" className="ic-btn" onClick={() => store.exportHistory()} disabled={!snap.history.length}>Export history</button>
        <span className="ic-small ic-muted">{snap.history.length} record(s) in this browser · append-only · never recomputed when the engine changes</span>
      </div>
      {snap.historyError ? <div className="ic-warn">{snap.historyError}</div> : null}
      {picked.length === 2 ? <Panel title="Compare two records" right={<button type="button" className="ic-link" onClick={() => setPick([])}>Clear</button>}>
        <table className="ic-table"><thead><tr><th></th><th>{picked[0]?.instrument}</th><th>{picked[1]?.instrument}</th></tr></thead><tbody>{diffRecords(picked[0] as HistoryRecord, picked[1] as HistoryRecord).map(r => <tr key={r.k} className={r.changed ? 'ic-changed' : ''}><th>{r.k}</th><td>{r.a}</td><td>{r.b}</td></tr>)}</tbody></table>
      </Panel> : <p className="ic-small ic-muted">Tick two records to compare them.</p>}
      <div className="ic-scroll"><table className="ic-table">
        <thead><tr><th></th><th>Time (UTC)</th><th>Instrument</th><th>Session</th><th>Assessment</th><th>Strength</th><th>Coverage</th><th>Engine</th><th>Summary</th></tr></thead>
        <tbody>{list.slice(0, 200).map(r => (
          <tr key={r.id}>
            <td><input type="checkbox" aria-label={'Select record ' + r.id} checked={pick.includes(r.id)} onChange={e => setPick(e.target.checked ? [...pick, r.id].slice(-2) : pick.filter(x => x !== r.id))} /></td>
            <td className="ic-small">{isoUtc(r.at)}</td><td>{r.instrument}</td><td className="ic-small">{r.session}</td>
            <td><Badge tone={classTone(r.classification)}>{r.classification}</Badge></td><td>{r.strength === null ? 'N/A' : r.strength + '%'}</td><td>{r.coverage}%</td>
            <td className="ic-small">{r.engineVersion}{r.engineVersion !== INTEL_ENGINE_VERSION ? <Badge tone="warn" title="Recorded by an older engine — kept as recorded, not recomputed">older engine</Badge> : null}</td>
            <td className="ic-small ic-muted" title={r.technical + '\n' + r.fundamental}>{r.reasoning}</td>
          </tr>
        ))}</tbody>
      </table></div>
      {inst ? <Panel title={`Assessment changes — ${inst} (${timeline.length})`}>{timeline.length ? <ul className="ic-small">{timeline.map((c, i) => <li key={i}>{isoUtc(c.at)}: {c.from} → {c.to}</li>)}</ul> : <p className="ic-muted">No change recorded.</p>}</Panel> : null}
      <Panel title="Follow-through review (validated records)" open={false}>
        <p className="ic-small">Validated records (verified live price, coverage at or above the minimum, not insufficient data) at least 4 h old, compared with the current live price. {ft.rows.length ? `${ft.consistent} moved in the direction of the recorded evidence, ${ft.inconsistent} against it, ${ft.neutral} had no dominant direction.` : 'No validated record is old enough, or no live price is available.'}</p>
        <p className="ic-small ic-muted">A description of later price movement — not an accuracy, performance or profit statistic.</p>
        {ft.rows.length ? <table className="ic-table"><thead><tr><th>Record</th><th>Instrument</th><th>Recorded direction</th><th>Move since</th></tr></thead><tbody>{ft.rows.slice(-30).map(r => <tr key={r.id}><td className="ic-small">{isoUtc(r.at)}</td><td>{r.instrument}</td><td>{r.dir}</td><td className={r.consistent === null ? '' : r.consistent ? 'ic-t-bull' : 'ic-t-bear'}>{r.movePct >= 0 ? '+' : ''}{r.movePct.toFixed(2)}%</td></tr>)}</tbody></table> : null}
      </Panel>
    </>
  );
}

/* ---------------------------------------------------------------- assistant */
const QUICK = ['What is the market condition?', 'What is the higher-timeframe trend?', 'Where is liquidity?', 'What do the indicators show?', 'Which evidence conflicts?', 'What data is missing?', 'What would invalidate the assessment?', 'What does sentiment show?'];
function Assistant({ snap, store }: { snap: IntelSnap; store: IntelStore }) {
  const [q, setQ] = useState('');
  const send = (text: string) => { if (text.trim()) { store.ask(text); setQ(''); } };
  return (
    <>
      <p className="ic-small ic-muted">Answers come only from the data loaded in this centre (analysis of {snap.current ? snap.current.inst.id + ' at ' + isoUtc(snap.current.brief.at) : 'no instrument yet'}). No language model is called; missing data is stated, never filled in. No trade instructions are given.</p>
      <div className="ic-row">{QUICK.map(x => <button key={x} type="button" className="ic-chip" onClick={() => send(x)}>{x}</button>)}</div>
      <div className="ic-chat" aria-live="polite">
        {!snap.answers.length ? <p className="ic-muted">Ask a question about the loaded instrument.</p> : snap.answers.map((a, i) => (
          <div key={i} className="ic-qa">
            <div className="ic-ask">{a.q}</div>
            <div className={`ic-ans${a.missing ? ' ic-missing' : ''}`}>
              <Items items={a.items} />
              {a.load ? <button type="button" className="ic-btn" onClick={() => store.select(a.load as string)}>Load {a.load}</button> : null}
              <div className="ic-small ic-muted">Answered {isoUtc(a.at)} · sources: {a.refs.length ? a.refs.map(r => `${r.tf ? r.tf + ' ' : ''}${r.label.replace(/^(D1|H4|H3|H1|M15|M5|M1) /, '')} (${isoUtc(r.at)})`).join('; ') : 'none — see the answer'}</div>
            </div>
          </div>
        ))}
      </div>
      <form className="ic-row" onSubmit={e => { e.preventDefault(); send(q); }}>
        <input type="text" value={q} onChange={e => setQ(e.target.value)} placeholder="Ask about the loaded data…" aria-label="Question" maxLength={300} />
        <button type="submit" className="ic-btn gold">Ask</button>
        {snap.answers.length ? <button type="button" className="ic-btn" onClick={() => store.clearAnswers()}>Clear</button> : null}
      </form>
    </>
  );
}

/* ---------------------------------------------------------------- health */
function Health({ items }: { items: readonly HealthItem[] }) {
  return (
    <>
      <p className="ic-small ic-muted">Statuses come from operations this centre performed. A service that has not run reads IDLE, never OK.</p>
      <div className="ic-scroll"><table className="ic-table">
        <thead><tr><th>Service</th><th>Status</th><th>Last success</th><th>Latest error</th><th>Freshness</th><th>Response</th><th>Missing data</th><th>Limits</th></tr></thead>
        <tbody>{items.map(h => <tr key={h.id}><td>{h.label}</td><td><Badge tone={healthTone(h.state)}>{h.state}</Badge></td><td className="ic-small">{isoUtc(h.lastOkAt)}</td><td className="ic-small">{h.lastError || '—'}</td><td className="ic-small">{h.freshness}</td><td className="ic-small">{h.ms === null ? '—' : Math.round(h.ms) + ' ms'}</td><td className="ic-small">{h.missing}</td><td className="ic-small ic-muted">{h.limits}</td></tr>)}</tbody>
      </table></div>
    </>
  );
}

/* ---------------------------------------------------------------- settings */
function SettingsView({ snap, store }: { snap: IntelSnap; store: IntelStore }) {
  const s = snap.settings;
  const set = (p: Partial<IntelSettings>) => store.updateSettings(p);
  const toggle = <T,>(list: readonly T[], v: T): T[] => (list.includes(v) ? list.filter(x => x !== v) : [...list, v]);
  return (
    <div className="ic-grid2">
      <Panel title="Defaults & display">
        <label className="ic-field"><span>Default instrument</span><select value={s.defaultInstrument} onChange={e => set({ defaultInstrument: e.target.value })}>{snap.universe.filter(i => i.symbol).map(i => <option key={i.id} value={i.id}>{i.id}</option>)}</select></label>
        <label className="ic-field"><span>Default asset class</span><select value={s.defaultClass} onChange={e => set({ defaultClass: e.target.value as IntelSettings['defaultClass'] })}><option value="ALL">All</option>{ASSET_CLASSES.map(c => <option key={c} value={c}>{c}</option>)}</select></label>
        <div className="ic-field"><span>Timeframes shown</span><div className="ic-row">{TFS.map(tf => <button key={tf} type="button" className={`ic-chip${s.tfs.includes(tf) ? ' on' : ''}`} aria-pressed={s.tfs.includes(tf)} onClick={() => set({ tfs: toggle(s.tfs, tf) })}>{tf}</button>)}</div></div>
        <div className="ic-field"><span>Indicator groups shown</span><div className="ic-row">{TECH_GROUPS.map(g => <button key={g} type="button" className={`ic-chip${s.groups.includes(g) ? ' on' : ''}`} aria-pressed={s.groups.includes(g)} onClick={() => set({ groups: toggle(s.groups, g) })}>{g}</button>)}</div></div>
      </Panel>
      <Panel title="Freshness & refresh">
        <label className="ic-field"><span>Quote counts as LIVE up to (s)</span><input type="number" min={5} max={120} value={s.quoteLiveSec} onChange={e => set({ quoteLiveSec: Math.round(Number(e.target.value)) })} /></label>
        <label className="ic-field"><span>DELAYED up to (s), then STALE</span><input type="number" min={10} max={900} value={s.quoteDelayedSec} onChange={e => set({ quoteDelayedSec: Math.round(Number(e.target.value)) })} /></label>
        <label className="ic-field"><span>Automatic refresh</span><select value={s.refreshSec} onChange={e => set({ refreshSec: Number(e.target.value) })}>{REFRESH_CHOICES.map(v => <option key={v} value={v}>{v ? (v >= 60 ? v / 60 + ' min' : v + ' s') : 'Off (manual)'}</option>)}</select></label>
        <p className="ic-small ic-muted">Candle timeframes are stale after the Strategy Builder's freshness periods; stale timeframes are never interpreted.</p>
      </Panel>
      <Panel title="Fundamentals">
        <div className="ic-field"><span>Impact levels</span><div className="ic-row">{['High', 'Medium', 'Low'].map(i => <button key={i} type="button" className={`ic-chip${s.impacts.includes(i) ? ' on' : ''}`} aria-pressed={s.impacts.includes(i)} onClick={() => set({ impacts: toggle(s.impacts, i) })}>{i}</button>)}</div></div>
        <label className="ic-field"><span>Look-ahead window</span><select value={s.lookaheadH} onChange={e => set({ lookaheadH: Number(e.target.value) })}>{LOOKAHEAD_H.map(h => <option key={h} value={h}>{h} h</option>)}</select></label>
        <div className="ic-field"><span>News categories (none = all)</span><div className="ic-row">{FUND_TOPICS.map(t => <button key={t} type="button" className={`ic-chip${s.topics.includes(t) ? ' on' : ''}`} aria-pressed={s.topics.includes(t)} onClick={() => set({ topics: toggle(s.topics, t) })}>{t}</button>)}</div></div>
      </Panel>
      <Panel title="Sentiment sources">
        {([['sentBreadth', 'Market breadth'], ['sentCurrency', 'Currency strength'], ['sentVolatility', 'Volatility share']] as const).map(([k, label]) => <label key={k} className="ic-check"><input type="checkbox" checked={s[k]} onChange={e => set({ [k]: e.target.checked } as Partial<IntelSettings>)} /> {label}</label>)}
        <p className="ic-small ic-muted">Positioning, risk-appetite and public sentiment sources are not connected and cannot be enabled.</p>
      </Panel>
      <Panel title="Reports, notifications & retention">
        <label className="ic-field"><span>Default export format</span><select value={s.reportFormat} onChange={e => set({ reportFormat: e.target.value as 'md' | 'json' })}><option value="md">Markdown</option><option value="json">JSON</option></select></label>
        <label className="ic-check"><input type="checkbox" checked={s.reportDetail} onChange={e => set({ reportDetail: e.target.checked })} /> Detailed reports (all readings, scenario conditions)</label>
        <label className="ic-check"><input type="checkbox" checked={s.notifyClassChange} onChange={e => set({ notifyClassChange: e.target.checked })} /> Notify in the app when an assessment changes</label>
        <label className="ic-field"><span>Keep history for</span><select value={s.retentionDays} onChange={e => set({ retentionDays: Number(e.target.value) })}>{RETENTION_DAYS.map(d => <option key={d} value={d}>{d} days</option>)}</select></label>
        <label className="ic-field"><span>Maximum records</span><select value={s.retentionMax} onChange={e => set({ retentionMax: Number(e.target.value) })}>{RETENTION_MAX.map(d => <option key={d} value={d}>{d}</option>)}</select></label>
        <p className="ic-small ic-muted">No email or Telegram integration exists; notifications use the app's own notifier.</p>
      </Panel>
      <Panel title="Strength scoring & MTF weights (Strategy Builder)">
        <p className="ic-small">These belong to the Strategy Builder, whose engine this centre uses — one source of truth. Minimum coverage {snap.strategyWeights.minCoverage}%.</p>
        <table className="ic-table"><tbody>{TFS.map(tf => <tr key={tf}><th>{tf}</th><td>{snap.strategyWeights.tf[tf]}%</td></tr>)}</tbody></table>
        <p className="ic-small ic-muted">Components: {Object.entries(snap.strategyWeights.comp).map(([k, v]) => k + ' ' + v + '%').join(' · ')}</p>
        {snap.strategyNote ? <div className="ic-warn">{snap.strategyNote}</div> : null}
        <button type="button" className="ic-btn" onClick={() => store.nav('gold')}>Edit in Strategy Builder</button>
      </Panel>
      <Panel title={`Change log (${snap.log.length})`} open={false}>
        {!snap.log.length ? <p className="ic-muted">No change yet.</p> : <ul className="ic-small">{[...snap.log].reverse().map((e, i) => <li key={i}>{isoUtc(e.at)} · {e.key}: {e.from} → {e.to} · {e.engineVersion}</li>)}</ul>}
      </Panel>
    </div>
  );
}

export const INTEL_CSS = `
.ic-root{--ic-bg:#0A0E16;--ic-bg2:#10151F;--ic-card:#141A26;--ic-bd:#1A2130;--ic-gold:#E0B45C;--ic-bull:#2ECC8F;--ic-bear:#F0616D;--ic-warn:#F0B45C;--ic-neu:#8B95A7;--ic-tx:#F4F6FA;--ic-tx2:#9AA4B5;
  background:var(--ic-bg);color:var(--ic-tx);border:1px solid var(--ic-bd);border-radius:12px;padding:14px;font-size:13px;line-height:1.45;min-width:0}
.ic-root *{box-sizing:border-box}
.ic-head{display:grid;grid-template-columns:1fr auto;gap:10px 16px;align-items:start;margin-bottom:10px}
.ic-title h2{margin:0;font-size:17px;letter-spacing:.12em;color:var(--ic-gold);font-weight:700}
.ic-sub{display:block;color:var(--ic-tx2);font-size:11.5px;margin-top:2px}
.ic-hctl{display:flex;gap:8px;align-items:flex-end;flex-wrap:wrap;justify-content:flex-end}
.ic-status{grid-column:1/-1;display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:6px;margin:0}
.ic-status>div{background:var(--ic-bg2);border:1px solid var(--ic-bd);border-radius:8px;padding:6px 8px;min-width:0}
.ic-status dt{color:var(--ic-tx2);font-size:10.5px;text-transform:uppercase;letter-spacing:.06em}
.ic-status dd{margin:2px 0 0;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ic-tabs{display:flex;gap:4px;overflow-x:auto;border-bottom:1px solid var(--ic-bd);margin:4px 0 12px;padding-bottom:6px;scrollbar-width:thin}
.ic-tab{background:transparent;border:1px solid transparent;color:var(--ic-tx2);padding:6px 10px;border-radius:7px;cursor:pointer;white-space:nowrap;font:inherit;font-size:12.5px}
.ic-tab:hover{color:var(--ic-tx);background:var(--ic-bg2)}
.ic-tab.on{color:var(--ic-gold);border-color:var(--ic-bd);background:var(--ic-card)}
.ic-body{min-width:0}
.ic-panel{background:var(--ic-card);border:1px solid var(--ic-bd);border-radius:10px;margin-bottom:10px;min-width:0}
.ic-panel>summary{cursor:pointer;list-style:none;display:flex;justify-content:space-between;align-items:center;gap:8px;padding:9px 12px;font-weight:600}
.ic-panel>summary::-webkit-details-marker{display:none}
.ic-panel>summary::before{content:'▸';color:var(--ic-tx2);margin-right:6px;transition:transform .15s}
.ic-panel[open]>summary::before{transform:rotate(90deg)}
.ic-ptitle{flex:1}
.ic-pbody{padding:0 12px 10px;min-width:0}
.ic-pbody h5{margin:10px 0 4px;color:var(--ic-tx2);font-size:11px;text-transform:uppercase;letter-spacing:.06em}
.ic-badge{display:inline-block;padding:1px 7px;border-radius:999px;font-size:11px;font-weight:700;letter-spacing:.03em;border:1px solid currentColor;white-space:nowrap;line-height:1.5}
.ic-badge{align-self:flex-start;justify-self:start;width:max-content;max-width:100%}
.ic-bull,.ic-good{color:var(--ic-bull)}.ic-bear,.ic-bad{color:var(--ic-bear)}.ic-warn.ic-badge,.ic-badge.ic-warn{color:var(--ic-warn)}
.ic-neutral{color:var(--ic-neu)}.ic-muted.ic-badge{color:var(--ic-tx2)}.ic-gold{color:var(--ic-gold)}
.ic-t-bull{color:var(--ic-bull)}.ic-t-bear{color:var(--ic-bear)}.ic-t-warn{color:var(--ic-warn)}.ic-t-neutral{color:var(--ic-tx)}
.ic-muted{color:var(--ic-tx2)}.ic-small{font-size:11.5px}.ic-mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.ic-btn{background:var(--ic-bg2);color:var(--ic-tx);border:1px solid var(--ic-bd);border-radius:7px;padding:6px 11px;cursor:pointer;font:inherit;font-size:12.5px;white-space:nowrap}
.ic-btn:hover{border-color:var(--ic-gold)}
.ic-btn.gold{background:var(--ic-gold);color:#141A26;border-color:var(--ic-gold);font-weight:700}
.ic-btn:disabled{opacity:.55;cursor:default}
.ic-link{background:none;border:0;color:var(--ic-gold);cursor:pointer;font:inherit;padding:0;text-align:left}
.ic-link.on{text-decoration:underline}
.ic-chip{background:var(--ic-bg2);border:1px solid var(--ic-bd);color:var(--ic-tx2);border-radius:999px;padding:3px 10px;font:inherit;font-size:12px;cursor:pointer}
.ic-chip.on{color:var(--ic-gold);border-color:var(--ic-gold)}
.ic-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:10px;min-width:0}
.ic-sep{width:1px;height:18px;background:var(--ic-bd)}
.ic-field{display:flex;flex-direction:column;gap:3px;margin-bottom:8px}
.ic-field>span{color:var(--ic-tx2);font-size:11px}
.ic-check{display:flex;gap:6px;align-items:center;margin:4px 0}
.ic-root select,.ic-root input[type=text],.ic-root input[type=search],.ic-root input[type=number]{background:var(--ic-bg2);color:var(--ic-tx);border:1px solid var(--ic-bd);border-radius:7px;padding:6px 8px;font:inherit;font-size:12.5px;max-width:100%}
.ic-root input[type=text],.ic-root input[type=search]{flex:1;min-width:180px}
.ic-root a{color:var(--ic-gold)}
.ic-scroll{overflow-x:auto;max-width:100%}
.ic-table{width:100%;border-collapse:collapse;font-size:12px}
.ic-table th,.ic-table td{border-bottom:1px solid var(--ic-bd);padding:5px 7px;text-align:left;vertical-align:top}
.ic-table thead th{color:var(--ic-tx2);font-weight:600;font-size:11px;text-transform:uppercase;letter-spacing:.04em;white-space:nowrap;background:var(--ic-bg2)}
.ic-table tbody th{color:var(--ic-tx2);font-weight:600;white-space:nowrap}
.ic-mtf td{white-space:nowrap}
.ic-dim{opacity:.6}.ic-sel{background:rgba(224,180,92,.07)}.ic-changed td{color:var(--ic-warn)}.ic-stale{color:var(--ic-tx2)}
.ic-items{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:5px}
.ic-item{display:grid;grid-template-columns:96px 1fr;gap:2px 8px;align-items:start}
.ic-kind{font-size:10px;text-transform:uppercase;letter-spacing:.06em;color:var(--ic-tx2);padding-top:2px}
.ic-k-fact .ic-kind{color:var(--ic-gold)}.ic-k-limitation .ic-kind{color:var(--ic-warn)}.ic-k-hypothesis .ic-kind{color:#B9A3F0}
.ic-refs{grid-column:2;display:flex;flex-wrap:wrap;gap:4px 10px;color:var(--ic-tx2);font-size:10.5px}
.ic-summary{display:grid;grid-template-columns:minmax(220px,1fr) 2fr;gap:12px;background:var(--ic-card);border:1px solid var(--ic-bd);border-radius:10px;padding:12px;margin-bottom:10px}
.ic-class{display:flex;flex-direction:column;gap:6px;min-width:0}
.ic-class>.ic-badge{font-size:14px;padding:4px 12px;align-self:flex-start;white-space:normal}
.ic-why .ic-item{grid-template-columns:1fr}.ic-why .ic-kind{display:none}.ic-why .ic-refs{grid-column:1}
.ic-kv{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:6px;margin:0}
.ic-kv>div{background:var(--ic-bg2);border:1px solid var(--ic-bd);border-radius:8px;padding:6px 8px;min-width:0}
.ic-kv dt{color:var(--ic-tx2);font-size:10.5px;text-transform:uppercase;letter-spacing:.05em}
.ic-kv dd{margin:2px 0 0;font-weight:600;overflow-wrap:anywhere}
.ic-q h4{margin:8px 0 4px;font-size:12.5px;color:var(--ic-gold)}
.ic-mtfhead{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:10px}
.ic-mtfhead>div{background:var(--ic-card);border:1px solid var(--ic-bd);border-radius:8px;padding:7px 10px;display:flex;flex-direction:column;gap:3px;min-width:120px;flex:1}
.ic-share{display:flex;height:6px;border-radius:3px;overflow:hidden;background:var(--ic-bd);min-width:80px;width:100%}
.ic-sb-bull{background:var(--ic-bull)}.ic-sb-bear{background:var(--ic-bear)}.ic-sb-neu{background:var(--ic-neu);opacity:.5}
.ic-run{background:var(--ic-card);border:1px solid var(--ic-bd);border-radius:10px;padding:10px 12px;margin-bottom:10px;display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.ic-run.ic-err{border-color:var(--ic-bear)}
.ic-warn:not(.ic-badge){background:rgba(240,180,92,.08);border:1px solid rgba(240,180,92,.4);color:var(--ic-warn);border-radius:8px;padding:7px 10px;margin-bottom:10px;font-size:12px}
.ic-grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:10px;align-items:start}
.ic-grid2>.ic-panel{margin-bottom:0}
.ic-news{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:7px}
.ic-split{display:grid;grid-template-columns:240px 1fr;gap:12px;min-width:0}
.ic-list ul{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
.ic-list h4,.ic-report h3{margin:0 0 6px;font-size:13px}
.ic-report{min-width:0}
.ic-chat{display:flex;flex-direction:column;gap:10px;margin-bottom:10px;max-height:520px;overflow-y:auto}
.ic-ask{align-self:flex-end;background:var(--ic-bg2);border:1px solid var(--ic-bd);border-radius:10px 10px 2px 10px;padding:6px 10px;max-width:80%}
.ic-ans{background:var(--ic-card);border:1px solid var(--ic-bd);border-radius:10px 10px 10px 2px;padding:8px 10px;margin-top:6px}
.ic-ans.ic-missing{border-color:rgba(240,180,92,.4)}
.ic-qa{display:flex;flex-direction:column}
.ic-notice{color:var(--ic-tx2);font-size:11px;margin:10px 0 0}
.ic-pright{display:inline-flex;gap:6px;align-items:center;flex-wrap:wrap;justify-content:flex-end;font-weight:400;font-size:11px;color:var(--ic-tx2)}
.ic-stamp{display:inline-flex;gap:4px;align-items:center;flex-wrap:wrap;color:var(--ic-tx2);font-size:11px}
.ic-stamp b{color:var(--ic-tx);font-weight:600}
.ic-viewtitle{margin:0 0 10px;font-size:14px;color:var(--ic-gold);letter-spacing:.04em}
.ic-srcrow{margin:8px 0 0;justify-content:flex-end}
@media (max-width:760px){
  .ic-root{padding:10px}
  .ic-head{grid-template-columns:1fr}
  .ic-hctl{justify-content:flex-start}
  .ic-summary{grid-template-columns:1fr}
  .ic-split{grid-template-columns:1fr}
  .ic-item{grid-template-columns:1fr}.ic-refs{grid-column:1}
  .ic-grid2{grid-template-columns:1fr}
  .ic-pright{justify-content:flex-start}
  .ic-srcrow{justify-content:flex-start}
}
@media (min-width:761px) and (max-width:1100px){
  .ic-status{grid-template-columns:repeat(auto-fit,minmax(110px,1fr))}
  .ic-pright{flex-basis:100%;justify-content:flex-start}
}
`;
