/*
 * MANUAL TRADING CENTRE — educational analysis and PAPER-TRADING workstation.
 *
 * Every balance, position and result on this screen is simulated and labelled
 * PAPER / DEMO. Scenarios are recorded in the paper ledger (src/paper/ledger.ts)
 * and are never sent to a broker: this module imports no bridge or order code.
 * The chart, indicators, smart-money overlays and the timeframe matrix are the
 * Chart Desk's (src/chartdesk) on the page's verified candle data layer.
 */
import { useMemo, useState, useSyncExternalStore } from 'react';
import { ChartPane } from '../chartdesk/ChartPane.tsx';
import type { PriceLevel } from '../chartdesk/render.ts';
import { TF } from '../chartdesk/timeframes.ts';
import type { MatrixRow } from '../strategy/matrix.ts';
import { dominantSession, sessionStates } from '../command/sessions.ts';
import { MANUAL_TFS } from '../paper/config.ts';
import { contractOf, scenarioMetrics, validateScenario, FILL_MODEL } from '../paper/math.ts';
import { historyCsv, RESET_PHRASE } from '../paper/ledger.ts';
import { PAPER_ENGINE_VERSION, PAPER_NOTICE, type PaperDir, type PaperPosition, type PositionStatus, type ScenarioInput } from '../paper/types.ts';
import { SIGNAL_METHOD } from '../paper/signals.ts';
import { ago, download, fin, PaperBadge, pct, Pill, px, Sparkline, stateTone, tone, usd, when } from '../paper/ui.tsx';
import { MC_CHART_TYPES, MC_LAYERS, MC_OVERLAYS, MC_TAB_LABEL, MC_TABS, type McSnap, type McStore } from './store.ts';

const CT_LABEL: Readonly<Record<string, string>> = { candles: 'Candles', ohlc: 'OHLC bars', line: 'Line', heikin: 'Heikin Ashi' };
const STATUS_LABEL: Readonly<Record<PositionStatus, string>> = { WAITING: 'WAITING FOR ENTRY', OPEN: 'OPEN', TARGET_REACHED: 'TARGET REACHED', INVALIDATED: 'INVALIDATED', CLOSED: 'CLOSED', EXPIRED: 'EXPIRED' };

export interface McNav { settings(): void }

export function ManualCentre({ store, nav }: { store: McStore; nav: McNav }) {
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const digits = snap.desk.active.inst?.digits ?? 5;
  const [draft, setDraft] = useState<Draft>(() => blankDraft(snap));
  const levels = useMemo(() => chartLevels(snap, draft, digits), [snap.ledger, snap.symbol, draft, digits]);
  return (
    <div className="mp" data-paper-centre="manual">
      <Header snap={snap} store={store} nav={nav} />
      <div className="mp-notice" role="note"><PaperBadge /> {PAPER_NOTICE}</div>
      {snap.ledger.integrity === 'BROKEN' && <div className="pp-bad" role="alert"><b>Paper ledger integrity problem.</b> {snap.ledger.integrityNote}</div>}
      {snap.ledger.persistNote && <div className="pp-warn" role="status">{snap.ledger.persistNote}</div>}
      <Summary snap={snap} />
      <div className="mp-main">
        <section className="pp-card mp-chart" aria-label="Chart">
          <ChartToolbar snap={snap} store={store} />
          <div className="mp-chart-host">
            <ChartPane store={store.desk} pane={snap.desk.active} active tool={null} selectedId={null} single referenceMount={() => {}} levels={levels} />
          </div>
          <DataFlags snap={snap} />
        </section>
        <InstrumentPanel snap={snap} />
        <ScenarioBuilder snap={snap} store={store} draft={draft} setDraft={setDraft} />
      </div>
      <div className="mp-row3">
        <MtfMatrix snap={snap} />
        <RiskPanel snap={snap} draft={draft} />
        <Assistant snap={snap} />
      </div>
      <nav className="mp-tabs" role="tablist" aria-label="Paper records">
        {MC_TABS.map(t => <button key={t} type="button" role="tab" aria-selected={snap.tab === t} className={`pp-btn${snap.tab === t ? ' on' : ''}`} onClick={() => store.setTab(t)}>{MC_TAB_LABEL[t]}{t === 'positions' ? ` (${snap.ledger.portfolio.openCount + snap.ledger.portfolio.waitingCount})` : ''}</button>)}
      </nav>
      <div className="mp-tabbody">
        {snap.tab === 'positions' && <Positions snap={snap} store={store} />}
        {snap.tab === 'portfolio' && <Portfolio snap={snap} store={store} />}
        {snap.tab === 'history' && <History snap={snap} store={store} />}
        {snap.tab === 'audit' && <Audit snap={snap} />}
        {snap.tab === 'settings' && <PaperSettings snap={snap} store={store} nav={nav} />}
      </div>
      {snap.flash && <div className={`pp-flash ${snap.flash.tone}`} role="status" aria-live="polite">{snap.flash.text}</div>}
    </div>
  );
}

/* ---------------- header ---------------- */
function Header({ snap, store, nav }: { snap: McSnap; store: McStore; nav: McNav }) {
  const inst = snap.desk.active.inst, ser = snap.desk.active.series;
  const session = dominantSession(sessionStates(snap.now));
  const dataState = ser.status === 'OK' ? (snap.quote?.state ?? 'UNAVAILABLE') : ser.status;
  const last = Math.max(snap.quote?.at ?? 0, (ser.fetchedAt ?? 0));
  const groups = [...new Set(snap.desk.instruments.map(i => i.group))];
  return (
    <header className="mp-head">
      <div className="mp-title">
        <h2>MANUAL TRADING CENTRE</h2>
        <PaperBadge big />
      </div>
      <div className="mp-controls">
        <label className="pp-field mp-inst"><span>Instrument</span>
          <select value={snap.symbol} onChange={e => store.select(e.target.value)} aria-label="Instrument">
            {groups.map(g => <optgroup key={g} label={g}>{snap.desk.instruments.filter(i => i.group === g).map(i => <option key={i.id} value={i.id}>{i.id} · {i.name}</option>)}</optgroup>)}
          </select>
        </label>
        <div className="mp-meta">
          <span><small>Asset class</small><b>{inst?.group ?? 'N/A'}</b></span>
          <span><small>Session</small><b>{session}</b></span>
          <span><small>Data</small><Pill t={stateTone(dataState)} title={ser.error || ser.note || snap.quote?.provider}>{dataState}</Pill></span>
          <span><small>Paper ledger</small><Pill t={snap.ledger.integrity === 'OK' ? 'good' : 'bad'}>{snap.ledger.integrity === 'OK' ? (snap.ledger.persisted ? 'RECORDING' : 'THIS VISIT ONLY') : 'READ-ONLY'}</Pill></span>
          <span><small>Last update</small><b>{last ? ago(last, snap.now) : 'N/A'}</b></span>
        </div>
        <div className="mp-tfs" role="group" aria-label="Timeframe">
          {MANUAL_TFS.map(tf => <button key={tf} type="button" className={`pp-btn sm${snap.tf === tf ? ' on' : ''}`} aria-pressed={snap.tf === tf} title={TF[tf].label} onClick={() => store.setTf(tf)}>{tf}</button>)}
        </div>
        <div className="pp-row">
          <button type="button" className="pp-btn" onClick={() => store.refresh()}>Refresh</button>
          <button type="button" className="pp-btn" onClick={() => nav.settings()}>Settings</button>
        </div>
      </div>
    </header>
  );
}

/* ---------------- summary ---------------- */
function Summary({ snap }: { snap: McSnap }) {
  const pf = snap.ledger.portfolio, perf = snap.ledger.performance;
  const cards: [string, string, string, string][] = [
    ['Virtual balance', usd(pf.balance), '', `Start ${usd(pf.startingBalance)} + realised simulated results`],
    ['Available funds', usd(pf.available), '', 'Balance + negative unrealised − planned loss reserved by open scenarios'],
    ['Open positions', String(pf.openCount), '', `${pf.waitingCount} waiting for their entry level`],
    ['Unrealised P/L', pf.unrealised === null ? 'N/A' : usd(pf.unrealised, true), tone(pf.unrealised), pf.unrealised === null ? 'An open position has no current verified quote' : 'Marked on verified quotes, after exit costs'],
    ['Realised P/L', usd(perf.realised, true), tone(perf.realised), 'Closed paper positions in this portfolio period'],
    ['Historical results', perf.trades ? `${perf.wins}W · ${perf.losses}L` : 'No results yet', '', perf.trades ? `Win rate ${pct(perf.winRate === null ? null : perf.winRate * 100, 0)} · profit factor ${perf.profitFactor === null ? 'N/A' : perf.profitFactor.toFixed(2)}` : 'Recorded when paper positions close']
  ];
  return (
    <div className="mp-cards" aria-label="Paper portfolio summary">
      {cards.map(([k, v, t, hint]) => <div key={k} className="pp-card mp-sum" title={hint}><small>{k} <span className="pp-badge">SIM</span></small><b className={t}>{v}</b><span className="pp-note">{hint}</span></div>)}
    </div>
  );
}

/* ---------------- chart ---------------- */
function ChartToolbar({ snap, store }: { snap: McSnap; store: McStore }) {
  const cfg = snap.desk.active.cfg;
  return (
    <div className="mp-toolbar">
      <div className="pp-row" role="group" aria-label="Chart type">
        {MC_CHART_TYPES.map(t => <button key={t} type="button" className={`pp-btn sm${cfg.chartType === t ? ' on' : ''}`} aria-pressed={cfg.chartType === t} onClick={() => store.setChartType(t)}>{CT_LABEL[t]}</button>)}
      </div>
      <details className="mp-dd"><summary className="pp-btn sm">Indicators</summary>
        <div className="mp-ddbody">{MC_OVERLAYS.map(o => <label key={o.id} className="pp-switch"><input type="checkbox" checked={store.overlayOn(o.id)} onChange={() => store.toggleOverlay(o.id)} />{o.label}</label>)}</div>
      </details>
      <details className="mp-dd"><summary className="pp-btn sm">Structure &amp; zones</summary>
        <div className="mp-ddbody">
          {MC_LAYERS.map(l => <label key={l.id} className="pp-switch"><input type="checkbox" checked={!!cfg.smc[l.id]} onChange={() => store.toggleLayer(l.id)} />{l.label}</label>)}
          <p className="pp-note">Trendlines and other drawings: use the drawing tools on the Chart Desk; they are saved per instrument and timeframe there.</p>
        </div>
      </details>
    </div>
  );
}

function DataFlags({ snap }: { snap: McSnap }) {
  const ser = snap.desk.active.series, q = snap.quote;
  const flags: [string, string][] = [];
  if (ser.status !== 'OK') flags.push([ser.status === 'STALE' || ser.status === 'LOADING' || ser.status === 'QUEUED' ? 'warn' : 'bad', `Candles ${ser.status}: ${ser.error || ser.note || snap.desk.active.sourceReason || 'waiting for data'}`]);
  if (ser.stale) flags.push(['warn', 'The last closed candle is older than expected while the market is open: data is STALE.']);
  if (q && q.state !== 'LIVE') flags.push([q.state === 'DELAYED' || q.state === 'CLOSED' ? 'warn' : 'bad', `Quote ${q.state}${q.at ? ' · ' + ago(q.at, snap.now) : ''}: ${q.provider}`]);
  if (ser.derivation) flags.push(['', ser.derivation]);
  return (
    <div className="mp-flags" aria-live="polite">
      <span className="pp-note">{ser.feed ? `Candles: ${ser.feed}` : 'No candle source yet'} · {ser.closedCount} closed · {ser.volume === 'NONE' ? 'no volume from this provider' : ser.volume === 'TICK' ? 'tick volume' : 'volume'}</span>
      {flags.map(([t, f], i) => <div key={i} className={t === 'bad' ? 'pp-bad' : t === 'warn' ? 'pp-warn' : 'pp-note'}>{f}</div>)}
    </div>
  );
}

function chartLevels(snap: McSnap, d: Draft, digits: number): PriceLevel[] {
  const out: PriceLevel[] = [];
  for (const p of snap.ledger.positions) {
    if (p.symbol !== snap.symbol || (p.status !== 'OPEN' && p.status !== 'WAITING')) continue;
    const e = p.entryFill ?? snap.ledger.scenarios.get(p.scenarioId)?.entry ?? null;
    if (fin(e)) out.push({ price: e, label: `PAPER ${p.id.slice(-4)} entry`, color: '#E0B45C' });
    out.push({ price: p.stop, label: 'PAPER stop', color: '#F0616D', dash: true });
    out.push({ price: p.target, label: 'PAPER target', color: '#3FB68B', dash: true });
  }
  if (d.symbol === snap.symbol) {
    const n = (s: string) => { const v = Number(s); return s.trim() && Number.isFinite(v) && v > 0 ? Number(v.toFixed(digits)) : null; };
    const e = n(d.entry), s = n(d.stop), t = n(d.target);
    if (e !== null) out.push({ price: e, label: 'Draft entry', color: '#8B95A7', dash: true });
    if (s !== null) out.push({ price: s, label: 'Draft invalidation', color: '#F0616D', dash: true });
    if (t !== null) out.push({ price: t, label: 'Draft target', color: '#3FB68B', dash: true });
  }
  return out.slice(0, 12);
}

/* ---------------- instrument ---------------- */
function InstrumentPanel({ snap }: { snap: McSnap }) {
  const inst = snap.desk.active.inst, q = snap.desk.active.quote, d = inst?.digits ?? 5, pq = snap.quote;
  const chg = fin(q.price) && fin(snap.daily.prevClose) ? q.price - snap.daily.prevClose : null;
  return (
    <section className="pp-card mp-inst-panel" aria-label="Instrument">
      <h3>{inst?.id ?? snap.symbol}<span className="grow" /><Pill t={stateTone(pq?.state ?? 'UNAVAILABLE')}>{pq?.state ?? 'UNAVAILABLE'}</Pill></h3>
      <div className="mp-price">{px(q.price, d)}{fin(chg) && <span className={tone(chg)}> {chg > 0 ? '+' : ''}{chg.toFixed(d)} ({pct(chg / (snap.daily.prevClose as number) * 100)})</span>}</div>
      <dl className="pp-kv">
        <dt>Name</dt><dd>{inst?.name ?? 'N/A'}</dd>
        <dt>Asset class</dt><dd>{inst?.group ?? 'N/A'}</dd>
        <dt>Day high</dt><dd>{px(snap.daily.high, d)}</dd>
        <dt>Day low</dt><dd>{px(snap.daily.low, d)}</dd>
        <dt>Previous close</dt><dd>{px(snap.daily.prevClose, d)}</dd>
        <dt>Daily change</dt><dd className={tone(chg)}>{fin(chg) ? `${chg.toFixed(d)} · ${pct(chg / (snap.daily.prevClose as number) * 100)}` : 'N/A'}</dd>
        <dt>Spread</dt><dd>N/A <small>(public feed has no bid/ask; the paper cost model assumes {snap.cfg.paper.costs.spreadPips} pips)</small></dd>
        <dt>Session</dt><dd>{dominantSession(sessionStates(snap.now))}{snap.desk.active.marketOpen ? '' : ' · market closed'}</dd>
        <dt>Provider</dt><dd>{pq?.provider ?? 'N/A'}</dd>
        <dt>Timestamp</dt><dd>{when(pq?.at, snap.cfg)}</dd>
      </dl>
      {snap.daily.status !== 'OK' && <p className="pp-note">Daily figures: {snap.daily.status === 'LOADING' || snap.daily.status === 'QUEUED' ? 'loading D1 candles…' : `D1 candles ${snap.daily.status}${snap.daily.feed ? ' — ' + snap.daily.feed : ''}`}.</p>}
    </section>
  );
}

/* ---------------- matrix ---------------- */
const dirTone = (s: string) => (/BULL|UP/.test(s) ? 'good' : /BEAR|DOWN/.test(s) ? 'bad' : '');
function MtfMatrix({ snap }: { snap: McSnap }) {
  const m = snap.desk.mtf;
  const rows: readonly MatrixRow[] = m.symbol === snap.symbol && m.view ? m.view.rows : [];
  return (
    <section className="pp-card" aria-label="Multi-timeframe matrix">
      <h3>Multi-timeframe matrix<span className="grow" /><Pill t={stateTone(m.status === 'READY' ? 'OK' : m.status)}>{m.status}</Pill></h3>
      {m.error && <div className="pp-warn">{m.error}</div>}
      {rows.length ? (
        <div className="pp-scroll" style={{ maxHeight: 300 }}>
          <table className="pp-table">
            <thead><tr><th>TF</th><th>Trend</th><th>Strength</th><th>Structure</th><th>Momentum</th></tr></thead>
            <tbody>{rows.map(r => (
              <tr key={r.tf} title={r.reason ?? r.confirmationWhy}>
                <td>{r.tf}</td>
                <td className={dirTone(r.trend)}>{r.status === 'OK' || r.status === 'STALE' ? r.trend : 'N/A'}</td>
                <td>{r.strength === null ? 'N/A' : `${Math.round(r.strength)} / 100`}</td>
                <td>{r.lastBreak ? `${r.lastBreak.type} ${r.lastBreak.dir.toLowerCase()}` : (r.structure ?? 'N/A')}</td>
                <td className={dirTone(r.momentum)}>{r.momentum}</td>
              </tr>))}
            </tbody>
          </table>
        </div>
      ) : <div className="pp-empty">{m.status === 'LOADING' ? 'Reading D1 → M1 candles within the request budget…' : 'No matrix yet for this instrument.'}</div>}
      {m.view && m.symbol === snap.symbol && <p className="pp-note">Overall: <b>{m.view.overall.classification}</b> · {m.view.overall.aligned} aligned / {m.view.overall.opposed} opposed{m.view.overall.htfConflict ? <> · <span className="warn">Conflict: {m.view.overall.htfConflict}</span></> : ''}. Each timeframe is computed on its own closed candles (H3 from closed H1); conflicts are shown, not resolved. Engine {m.view.engineVersion}.</p>}
    </section>
  );
}

/* ---------------- scenario builder ---------------- */
interface Draft { symbol: string; dir: PaperDir; mode: 'MARKET' | 'LEVEL'; entry: string; stop: string; target: string; lots: string; description: string; evidence: string; expiry: string }
function blankDraft(snap: McSnap): Draft {
  return { symbol: snap.symbol, dir: 'BUY', mode: 'MARKET', entry: '', stop: '', target: '', lots: String(snap.cfg.paper.defaultLots), description: '', evidence: '', expiry: String(snap.cfg.paper.expiryHours) };
}
function draftInput(d: Draft, snap: McSnap): ScenarioInput {
  const ref = snap.quote?.price ?? null;
  const entry = d.mode === 'MARKET' && fin(ref) ? ref : Number(d.entry);
  return { symbol: snap.symbol, timeframe: snap.tf, dir: d.dir, entryMode: d.mode, entry, stop: Number(d.stop), target: Number(d.target), lots: Number(d.lots), description: d.description, evidence: d.evidence, expiryHours: Number(d.expiry) };
}

function ScenarioBuilder({ snap, store, draft, setDraft }: { snap: McSnap; store: McStore; draft: Draft; setDraft: (d: Draft) => void }) {
  const inst = snap.desk.active.inst, digits = inst?.digits ?? 5;
  const d = draft.symbol === snap.symbol ? draft : { ...draft, symbol: snap.symbol, entry: '', stop: '', target: '' };
  const set = (patch: Partial<Draft>) => setDraft({ ...d, ...patch });
  const ref = snap.quote && fin(snap.quote.price) && (snap.quote.state === 'LIVE' || snap.quote.state === 'DELAYED') ? snap.quote.price : null;
  const input = draftInput(d, snap);
  const spec = contractOf(snap.symbol, digits);
  const touched = d.stop.trim() !== '' && d.target.trim() !== '';
  const errors = touched ? validateScenario(input, ref, spec) : [];
  const m = touched && !errors.length && spec && ref !== null ? scenarioMetrics(input, ref, spec, snap.cfg.paper.costs, snap.ledger.portfolio.balance, () => null) : null;
  const ro = snap.ledger.integrity === 'BROKEN';
  return (
    <section className="pp-card mp-scenario" aria-label="Scenario builder">
      <h3>Scenario builder<span className="grow" /><span className="pp-badge">SIMULATED</span></h3>
      <div className="pp-grid2">
        <label className="pp-field"><span>Instrument</span><input value={snap.symbol} readOnly aria-readonly="true" /></label>
        <label className="pp-field"><span>Timeframe</span><input value={snap.tf} readOnly aria-readonly="true" /></label>
      </div>
      <div className="pp-row mp-dir" role="group" aria-label="Direction of the hypothesis">
        <button type="button" className={`pp-btn${d.dir === 'BUY' ? ' on' : ''}`} aria-pressed={d.dir === 'BUY'} onClick={() => set({ dir: 'BUY' })}>▲ Long hypothesis</button>
        <button type="button" className={`pp-btn${d.dir === 'SELL' ? ' on' : ''}`} aria-pressed={d.dir === 'SELL'} onClick={() => set({ dir: 'SELL' })}>▼ Short hypothesis</button>
      </div>
      <div className="pp-row" role="group" aria-label="Entry">
        <button type="button" className={`pp-btn sm${d.mode === 'MARKET' ? ' on' : ''}`} aria-pressed={d.mode === 'MARKET'} onClick={() => set({ mode: 'MARKET' })}>At the verified price</button>
        <button type="button" className={`pp-btn sm${d.mode === 'LEVEL' ? ' on' : ''}`} aria-pressed={d.mode === 'LEVEL'} onClick={() => set({ mode: 'LEVEL' })}>Wait for an entry level</button>
      </div>
      <div className="pp-grid2">
        <label className="pp-field"><span>Reference price ({snap.quote?.state ?? 'N/A'})</span><input value={px(ref, digits)} readOnly aria-readonly="true" /></label>
        <label className="pp-field"><span>Entry</span><input inputMode="decimal" value={d.mode === 'MARKET' ? px(ref, digits) : d.entry} readOnly={d.mode === 'MARKET'} onChange={e => set({ entry: e.target.value })} aria-label="Entry level" /></label>
        <label className="pp-field"><span>Invalidation (stop)</span><input inputMode="decimal" value={d.stop} onChange={e => set({ stop: e.target.value })} aria-label="Invalidation level" /></label>
        <label className="pp-field"><span>Target</span><input inputMode="decimal" value={d.target} onChange={e => set({ target: e.target.value })} aria-label="Target level" /></label>
        <label className="pp-field"><span>Size (lots, virtual)</span><input inputMode="decimal" value={d.lots} onChange={e => set({ lots: e.target.value })} /></label>
        <label className="pp-field"><span>Expiry (hours)</span><input inputMode="numeric" value={d.expiry} onChange={e => set({ expiry: e.target.value })} /></label>
      </div>
      <label className="pp-field"><span>Description (the hypothesis)</span><textarea maxLength={600} value={d.description} onChange={e => set({ description: e.target.value })} /></label>
      <label className="pp-field"><span>Supporting evidence</span><textarea maxLength={1200} value={d.evidence} onChange={e => set({ evidence: e.target.value })} placeholder="e.g. H4 bullish structure, retest of the M15 order block" /></label>
      {ref === null && <div className="pp-warn">No live or delayed verified quote for {snap.symbol}: a scenario cannot be created from missing or stale data.</div>}
      {errors.length > 0 && <ul className="mp-errs" role="alert">{errors.map((e, i) => <li key={i}>{e}</li>)}</ul>}
      {m && (
        <dl className="pp-kv">
          <dt>Simulated risk</dt><dd className="bad">{usd(m.riskUsd)} ({pct(m.riskPct)})</dd>
          <dt>Simulated reward</dt><dd className="good">{usd(m.rewardUsd)}</dd>
          <dt>R:R</dt><dd>{m.rr === null ? 'N/A' : `1 : ${m.rr.toFixed(2)}`}</dd>
          <dt>Distance from price</dt><dd>{m.distance.toFixed(digits)} ({pct(m.distancePct)})</dd>
          <dt>Target / stop move</dt><dd>{pct(m.targetMovePct)} / {pct(m.stopMovePct)}</dd>
          <dt>Max exposure (notional)</dt><dd>{usd(m.exposureUsd)} ({pct(m.exposurePct)} of balance)</dd>
          <dt>Assumed costs</dt><dd>{usd(m.costsUsd)}</dd>
        </dl>
      )}
      <button type="button" className="pp-btn primary" disabled={ro || ref === null || !touched || errors.length > 0} onClick={() => { if (store.createScenario(input)) setDraft({ ...d, stop: '', target: '', entry: '', description: '', evidence: '' }); }}>Create paper scenario</button>
      <p className="pp-note">Recorded in the paper ledger only. It is never sent to a broker.</p>
    </section>
  );
}

/* ---------------- risk ---------------- */
function RiskPanel({ snap, draft }: { snap: McSnap; draft: Draft }) {
  const pf = snap.ledger.portfolio, perf = snap.ledger.performance, digits = snap.desk.active.inst?.digits ?? 5;
  const spec = contractOf(snap.symbol, digits);
  const ref = snap.quote && fin(snap.quote.price) ? snap.quote.price : null;
  const input = draftInput(draft.symbol === snap.symbol ? draft : { ...draft, stop: '', target: '' }, snap);
  const valid = spec && ref !== null && draft.stop.trim() && draft.target.trim() && !validateScenario(input, ref, spec).length;
  const m = valid ? scenarioMetrics(input, ref as number, spec, snap.cfg.paper.costs, pf.balance, () => null) : null;
  return (
    <section className="pp-card" aria-label="Risk">
      <h3>Risk<span className="grow" /><span className="pp-badge">SIM</span></h3>
      <dl className="pp-kv">
        <dt>Virtual balance</dt><dd>{usd(pf.balance)}</dd>
        <dt>Scenario max loss</dt><dd className="bad">{m ? usd(m.riskUsd) : 'N/A'}</dd>
        <dt>Scenario potential gain</dt><dd className="good">{m ? usd(m.rewardUsd) : 'N/A'}</dd>
        <dt>Scenario R:R</dt><dd>{m && m.rr !== null ? `1 : ${m.rr.toFixed(2)}` : 'N/A'}</dd>
        <dt>Scenario exposure</dt><dd>{m ? `${usd(m.exposureUsd)} (${pct(m.exposurePct)})` : 'N/A'}</dd>
        <dt>Portfolio exposure</dt><dd>{usd(pf.exposure)} ({pct(pf.balance > 0 ? pf.exposure / pf.balance * 100 : null)})</dd>
        <dt>Reserved planned loss</dt><dd>{usd(pf.marginReserve)}</dd>
        <dt>Max drawdown</dt><dd>{usd(perf.maxDrawdown)} ({pct(perf.maxDrawdownPct)})</dd>
        <dt>Closed results</dt><dd>{perf.trades} · avg win {usd(perf.avgWin)} · avg loss {usd(perf.avgLoss)}</dd>
      </dl>
      <details className="mp-assume"><summary>Assumptions used in these calculations</summary>
        <ul className="pp-note">
          {(m ? m.lines : [spec ? `Contract assumption: ${spec.label}.` : 'No contract assumptions for this instrument.', `Costs: spread ${snap.cfg.paper.costs.spreadPips} pips, slippage ${snap.cfg.paper.costs.slippagePips} pips per fill, commission USD ${snap.cfg.paper.costs.commissionPerLot} per lot.`]).map((l, i) => <li key={i}>{l}</li>)}
          <li>{FILL_MODEL}</li>
          <li>Available funds = balance + negative unrealised P/L − the planned loss reserved by open and waiting scenarios. No leverage or margin model is simulated.</li>
          <li>Drawdown is measured on the closed-trade equity curve plus current unrealised P/L.</li>
        </ul>
      </details>
    </section>
  );
}

/* ---------------- assistant ---------------- */
function Assistant({ snap }: { snap: McSnap }) {
  const ser = snap.desk.active.series, intel = snap.desk.intel, sig = snap.signal, m = snap.desk.mtf;
  const facts: string[] = [];
  facts.push(`${snap.symbol} quote: ${snap.quote?.state ?? 'UNAVAILABLE'}${snap.quote && fin(snap.quote.price) ? ` at ${snap.quote.price} (${ago(snap.quote.at, snap.now)})` : ''}.`);
  facts.push(`${snap.tf}: ${ser.closedCount} closed candles, status ${ser.status}${ser.feed ? `, from ${ser.feed}` : ''}.`);
  if (sig && sig.quality === 'VALID') facts.push(`Indicators voting on ${snap.tf}: ${sig.bull} bullish, ${sig.bear} bearish of ${sig.voted} (agreement ${sig.agreement ?? 'N/A'} %).`);
  if (m.view && m.symbol === snap.symbol) facts.push(`Timeframes: ${m.view.overall.counts.bullish} bullish, ${m.view.overall.counts.bearish} bearish, ${m.view.overall.counts.neutral} neutral, ${m.view.overall.counts.conflicting} conflicting, ${m.view.overall.counts.insufficient} without enough data.`);
  const interp: { t: string; text: string }[] = [];
  if (intel?.ok) for (const l of intel.lines.slice(0, 6)) interp.push({ t: l.tone === 'bull' ? 'good' : l.tone === 'bear' ? 'bad' : '', text: `${l.topic}: ${l.text}` });
  if (sig) interp.push({ t: sig.signal === 'BUY' ? 'good' : sig.signal === 'SELL' ? 'bad' : 'warn', text: `Technical reading ${sig.signal}${sig.confidence !== null ? ` · confidence ${sig.confidence} % (${sig.band})` : ''}. ${sig.reasons[0] ?? ''}` });
  const unc: string[] = [...(intel?.caveats ?? [])];
  if (ser.stale) unc.push('Candles are stale: any reading may be out of date.');
  if (m.view?.overall.htfConflict) unc.push(`Timeframes disagree: ${m.view.overall.htfConflict}.`);
  if (snap.quote?.state !== 'LIVE') unc.push(`The quote is ${snap.quote?.state ?? 'unavailable'}.`);
  unc.push('Confidence measures agreement of the evidence, not a probability of profit. Simulated results do not predict real outcomes.');
  return (
    <section className="pp-card" aria-label="Educational assistant">
      <h3>Educational assistant<span className="grow" /><Pill>rules-based · no AI model</Pill></h3>
      <h4 className="mp-h4">Verified facts</h4>
      <ul className="mp-list">{facts.map((f, i) => <li key={i}>{f}</li>)}</ul>
      <h4 className="mp-h4">Interpretation</h4>
      {interp.length ? <ul className="mp-list">{interp.map((x, i) => <li key={i} className={x.t}>{x.text}</li>)}</ul> : <p className="pp-note">Not enough verified data for an interpretation.</p>}
      <h4 className="mp-h4">Uncertainty</h4>
      <ul className="mp-list warn">{unc.slice(0, 6).map((u, i) => <li key={i}>{u}</li>)}</ul>
      <details className="mp-assume"><summary>Method</summary><p className="pp-note">{intel?.method ?? ''} {SIGNAL_METHOD}</p></details>
    </section>
  );
}

/* ---------------- positions ---------------- */
function Positions({ snap, store }: { snap: McSnap; store: McStore }) {
  const rows = snap.ledger.positions.filter(p => p.status === 'OPEN' || p.status === 'WAITING');
  return (
    <section className="pp-card" aria-label="Paper position monitor">
      <h3>Position monitor<span className="grow" /><span className="pp-badge">PAPER / DEMO</span></h3>
      {rows.length ? (
        <div className="pp-scroll">
          <table className="pp-table">
            <thead><tr><th>ID</th><th>Instrument</th><th>Direction</th><th>Reference</th><th>Entry</th><th>Current</th><th>Target</th><th>Invalidation</th><th>P/L (sim)</th><th>Status</th><th>Created</th><th /></tr></thead>
            <tbody>{rows.map(p => <PositionRow key={p.id} p={p} snap={snap} store={store} />)}</tbody>
          </table>
        </div>
      ) : <div className="pp-empty">No open paper positions. Create one with the scenario builder.</div>}
    </section>
  );
}
function PositionRow({ p, snap, store }: { p: PaperPosition; snap: McSnap; store: McStore }) {
  const d = p.assumptions.contract.digits, sc = snap.ledger.scenarios.get(p.scenarioId), mk = snap.ledger.marks.get(p.id);
  return (
    <tr>
      <td title={p.origin === 'AUTOMATION' ? 'Opened by paper automation' : 'Manual scenario'}>{p.id.slice(-8)}{p.origin === 'AUTOMATION' ? ' ⚙' : ''}</td>
      <td>{p.symbol}</td>
      <td className={p.dir === 'BUY' ? 'good' : 'bad'}>{p.dir === 'BUY' ? 'Long' : 'Short'}</td>
      <td>{px(sc?.reference.price, d)}</td>
      <td>{p.entryFill === null ? `${px(sc?.entry, d)} (level)` : px(p.entryFill, d)}</td>
      <td title={mk?.note ?? mk?.provider ?? ''}>{mk && fin(mk.price) ? px(mk.price, d) : 'N/A'}{mk?.note ? <span className="warn"> ⚠</span> : ''}</td>
      <td>{px(p.target, d)}</td>
      <td>{px(p.stop, d)}</td>
      <td className={tone(mk?.unrealised)}>{p.status === 'WAITING' ? '—' : mk?.unrealised === null || mk?.unrealised === undefined ? 'N/A' : usd(mk.unrealised, true)}</td>
      <td><Pill t={stateTone(p.status)}>{STATUS_LABEL[p.status]}</Pill>{mk?.note && <div className="pp-note warn">{mk.note}</div>}</td>
      <td>{when(p.createdAt, snap.cfg)}</td>
      <td><button type="button" className="pp-btn sm" onClick={() => store.closePosition(p.id)}>{p.status === 'WAITING' ? 'Cancel scenario' : 'End simulation'}</button></td>
    </tr>
  );
}

/* ---------------- portfolio ---------------- */
function Portfolio({ snap, store }: { snap: McSnap; store: McStore }) {
  const pf = snap.ledger.portfolio, perf = snap.ledger.performance;
  const [phrase, setPhrase] = useState('');
  const [bal, setBal] = useState(String(snap.cfg.paper.startingBalance));
  const broken = snap.ledger.integrity === 'BROKEN';
  return (
    <section className="pp-card" aria-label="Virtual portfolio">
      <h3>Virtual portfolio<span className="grow" /><span className="pp-badge">PAPER / DEMO</span></h3>
      <div className="mp-pf">
        <dl className="pp-kv">
          <dt>Starting balance</dt><dd>{usd(pf.startingBalance)}</dd>
          <dt>Current balance</dt><dd>{usd(pf.balance)}</dd>
          <dt>Equity</dt><dd>{pf.equity === null ? 'N/A' : usd(pf.equity)}</dd>
          <dt>Available</dt><dd>{usd(pf.available)}</dd>
          <dt>Exposure</dt><dd>{usd(pf.exposure)}</dd>
          <dt>Realised P/L</dt><dd className={tone(perf.realised)}>{usd(perf.realised, true)}</dd>
          <dt>Unrealised P/L</dt><dd className={tone(pf.unrealised)}>{pf.unrealised === null ? 'N/A' : usd(pf.unrealised, true)}</dd>
          <dt>Max drawdown</dt><dd>{usd(perf.maxDrawdown)} ({pct(perf.maxDrawdownPct)})</dd>
          <dt>Period started</dt><dd>{when(pf.startedAt, snap.cfg)}</dd>
        </dl>
        <div><Sparkline points={perf.equity} /><p className="pp-note">Simulated equity after each closed paper position (this portfolio period).</p></div>
      </div>
      <details className="mp-reset"><summary className="pp-btn danger sm">{broken ? 'Start a new ledger…' : 'Reset virtual portfolio…'}</summary>
        <div className="pp-grid2">
          <label className="pp-field"><span>New starting balance (USD)</span><input inputMode="decimal" value={bal} onChange={e => setBal(e.target.value)} /></label>
          <label className="pp-field"><span>Type <b>{RESET_PHRASE}</b> to confirm</span><input value={phrase} onChange={e => setPhrase(e.target.value)} autoComplete="off" /></label>
        </div>
        <p className="pp-note">{broken ? 'The unverified ledger is kept under a backup key and stays exportable.' : 'Open and waiting positions must be ended first. Earlier records stay in the history and the audit trail.'}</p>
        <button type="button" className="pp-btn danger" disabled={phrase !== RESET_PHRASE} onClick={() => { const ok = broken ? store.startNewLedger(phrase, Number(bal)) : store.reset(phrase, Number(bal)); if (ok) setPhrase(''); }}>{broken ? 'Start new ledger' : 'Reset portfolio'}</button>
      </details>
    </section>
  );
}

/* ---------------- history ---------------- */
function History({ snap, store }: { snap: McSnap; store: McStore }) {
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<'all' | PositionStatus>('all');
  const [origin, setOrigin] = useState<'all' | 'MANUAL' | 'AUTOMATION'>('all');
  const [open, setOpen] = useState<string | null>(null);
  const [cmp, setCmp] = useState<string[]>([]);
  const range = snap.cfg.paper.historyRange, cutoff = range === 'all' ? 0 : snap.now - ({ '7d': 7, '30d': 30, '90d': 90 } as const)[range] * 86_400_000;
  const all = [...snap.ledger.positions].sort((a, b) => b.createdAt - a.createdAt);
  const rows = all.filter(p => p.createdAt >= cutoff && (status === 'all' || p.status === status) && (origin === 'all' || p.origin === origin) && (!q.trim() || `${p.id} ${p.symbol} ${p.timeframe} ${snap.ledger.scenarios.get(p.scenarioId)?.description ?? ''} ${p.exitReason ?? ''}`.toLowerCase().includes(q.trim().toLowerCase())));
  const toggleCmp = (id: string) => setCmp(c => (c.includes(id) ? c.filter(x => x !== id) : [...c, id].slice(-3)));
  return (
    <section className="pp-card" aria-label="Simulation history">
      <h3>Simulation history<span className="grow" /><span className="pp-badge">PAPER / DEMO</span>
        <button type="button" className="pp-btn sm" onClick={() => download(`paper-history-${new Date(snap.now).toISOString().slice(0, 10)}.csv`, historyCsv(rows, snap.ledger.scenarios), 'text/csv')}>Export CSV</button>
        <button type="button" className="pp-btn sm" onClick={() => download(`paper-ledger-${new Date(snap.now).toISOString().slice(0, 10)}.json`, store.hub.ledger.exportJson(), 'application/json')}>Export JSON</button>
      </h3>
      <div className="pp-row mp-filters">
        <label className="pp-field"><span>Search</span><input value={q} onChange={e => setQ(e.target.value)} placeholder="ID, instrument, description…" /></label>
        <label className="pp-field"><span>Status</span><select value={status} onChange={e => setStatus(e.target.value as typeof status)}><option value="all">All</option>{(Object.keys(STATUS_LABEL) as PositionStatus[]).map(s => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}</select></label>
        <label className="pp-field"><span>Origin</span><select value={origin} onChange={e => setOrigin(e.target.value as typeof origin)}><option value="all">All</option><option value="MANUAL">Manual scenarios</option><option value="AUTOMATION">Paper automation</option></select></label>
        <span className="pp-note">Range: {range === 'all' ? 'all records' : `last ${range}`} (Paper settings) · {rows.length} of {all.length}</span>
      </div>
      {cmp.length >= 2 && <Compare ids={cmp} snap={snap} onClear={() => setCmp([])} />}
      {rows.length ? (
        <div className="pp-scroll">
          <table className="pp-table">
            <thead><tr><th>Compare</th><th>ID</th><th>Instrument</th><th>Dir</th><th>Origin</th><th>Entry</th><th>Exit</th><th>Result (sim)</th><th>Status</th><th>Created</th><th /></tr></thead>
            <tbody>{rows.map(p => {
              const d = p.assumptions.contract.digits;
              return [
                <tr key={p.id} className={open === p.id ? 'sel' : ''}>
                  <td><input type="checkbox" aria-label={`Compare ${p.id}`} checked={cmp.includes(p.id)} onChange={() => toggleCmp(p.id)} /></td>
                  <td>{p.id.slice(-8)}</td><td>{p.symbol} · {p.timeframe}</td><td className={p.dir === 'BUY' ? 'good' : 'bad'}>{p.dir === 'BUY' ? 'Long' : 'Short'}</td><td>{p.origin === 'AUTOMATION' ? 'Automation' : 'Manual'}</td>
                  <td>{px(p.entryFill, d)}</td><td>{px(p.exitFill, d)}</td><td className={tone(p.realised)}>{p.realised === null ? '—' : usd(p.realised, true)}</td>
                  <td><Pill t={stateTone(p.status)}>{STATUS_LABEL[p.status]}</Pill></td><td>{when(p.createdAt, snap.cfg)}</td>
                  <td><button type="button" className="pp-btn sm" aria-expanded={open === p.id} onClick={() => setOpen(open === p.id ? null : p.id)}>{open === p.id ? 'Hide' : 'Review'}</button></td>
                </tr>,
                open === p.id ? <tr key={p.id + '-r'}><td colSpan={11}><Review p={p} snap={snap} store={store} /></td></tr> : null
              ];
            })}</tbody>
          </table>
        </div>
      ) : <div className="pp-empty">No records match.</div>}
      <p className="pp-note">Records are append-only and hash-chained: a closed record never changes; notes are added as new records.</p>
    </section>
  );
}
function Review({ p, snap, store }: { p: PaperPosition; snap: McSnap; store: McStore }) {
  const sc = snap.ledger.scenarios.get(p.scenarioId), notes = snap.ledger.notes.get(p.id) ?? [];
  const [note, setNote] = useState('');
  const d = p.assumptions.contract.digits;
  return (
    <div className="mp-review">
      <dl className="pp-kv">
        <dt>Hypothesis</dt><dd>{sc?.description || '—'}</dd>
        <dt>Evidence</dt><dd>{sc?.evidence || '—'}</dd>
        <dt>Conditions at creation</dt><dd>{sc?.conditions || '—'}</dd>
        <dt>Reference</dt><dd>{px(sc?.reference.price, d)} · {sc?.reference.state} · {sc?.reference.provider} · {when(sc?.reference.at, snap.cfg)}</dd>
        <dt>Levels</dt><dd>entry {px(sc?.entry, d)} · stop {px(p.stop, d)} · target {px(p.target, d)} · {p.lots} lots</dd>
        <dt>Exit</dt><dd>{p.exitReason ?? '—'} {p.closedAt ? `· ${when(p.closedAt, snap.cfg)}` : ''}</dd>
        <dt>Methodology</dt><dd>{p.assumptions.fillModel}</dd>
        <dt>Contract / costs</dt><dd>{p.assumptions.contract.label} · spread {p.assumptions.costs.spreadPips} pips · slippage {p.assumptions.costs.slippagePips} · commission USD {p.assumptions.costs.commissionPerLot}/lot · {p.assumptions.conversion}</dd>
        <dt>Engine version</dt><dd>{p.assumptions.engine || PAPER_ENGINE_VERSION}</dd>
      </dl>
      {notes.length > 0 && <ul className="mp-list">{notes.map((n, i) => <li key={i}>{when(n.at, snap.cfg)} — {n.text}</li>)}</ul>}
      <div className="pp-row"><label className="pp-field" style={{ flex: 1 }}><span>Add a review note</span><input value={note} maxLength={600} onChange={e => setNote(e.target.value)} /></label>
        <button type="button" className="pp-btn sm" disabled={note.trim().length < 2} onClick={() => { if (store.addNote(p.id, note)) setNote(''); }}>Add note</button></div>
    </div>
  );
}
function Compare({ ids, snap, onClear }: { ids: string[]; snap: McSnap; onClear: () => void }) {
  const ps = ids.map(id => snap.ledger.positions.find(p => p.id === id)).filter((p): p is PaperPosition => !!p);
  const rowsDef: [string, (p: PaperPosition) => string][] = [
    ['Instrument', p => `${p.symbol} · ${p.timeframe}`], ['Direction', p => (p.dir === 'BUY' ? 'Long' : 'Short')], ['Origin', p => p.origin],
    ['Entry', p => px(p.entryFill, p.assumptions.contract.digits)], ['Stop', p => px(p.stop, p.assumptions.contract.digits)], ['Target', p => px(p.target, p.assumptions.contract.digits)],
    ['Exit', p => px(p.exitFill, p.assumptions.contract.digits)], ['Result', p => (p.realised === null ? '—' : usd(p.realised, true))], ['Status', p => STATUS_LABEL[p.status]],
    ['Duration', p => (p.openedAt && p.closedAt ? `${Math.round((p.closedAt - p.openedAt) / 60000)} min` : '—')]
  ];
  return (
    <div className="mp-compare">
      <div className="pp-row"><b>Compare {ps.length} records</b><button type="button" className="pp-btn sm" onClick={onClear}>Clear</button></div>
      <div className="pp-scroll"><table className="pp-table"><thead><tr><th /> {ps.map(p => <th key={p.id}>{p.id.slice(-8)}</th>)}</tr></thead>
        <tbody>{rowsDef.map(([k, f]) => <tr key={k}><td>{k}</td>{ps.map(p => <td key={p.id}>{f(p)}</td>)}</tr>)}</tbody></table></div>
    </div>
  );
}

/* ---------------- audit ---------------- */
function Audit({ snap }: { snap: McSnap }) {
  const evs = [...snap.ledger.events].reverse().slice(0, 200);
  return (
    <section className="pp-card" aria-label="Paper ledger audit trail">
      <h3>Audit trail<span className="grow" /><Pill t={snap.ledger.integrity === 'OK' ? 'good' : 'bad'}>{snap.ledger.integrity === 'OK' ? 'CHAIN VERIFIED' : 'CHAIN BROKEN'}</Pill></h3>
      <div className="pp-scroll"><table className="pp-table"><thead><tr><th>#</th><th>Time</th><th>Record</th><th>Portfolio period</th><th>Key</th><th>Hash</th></tr></thead>
        <tbody>{evs.map(e => <tr key={e.seq}><td>{e.seq}</td><td>{when(e.at, snap.cfg)}</td><td>{e.type}</td><td>{e.epoch}</td><td>{e.key ?? '—'}</td><td>{e.hash.slice(0, 10)}</td></tr>)}</tbody></table></div>
      <p className="pp-note">Showing the latest {evs.length} of {snap.ledger.events.length} records. Stored on this device ({snap.ledger.persisted ? 'browser storage' : 'this visit only'}); export JSON from the history tab for a full copy.</p>
    </section>
  );
}

/* ---------------- paper settings ---------------- */
function PaperSettings({ snap, store, nav }: { snap: McSnap; store: McStore; nav: McNav }) {
  const c = snap.cfg;
  const [f, setF] = useState(() => ({ start: String(c.paper.startingBalance), spread: String(c.paper.costs.spreadPips), slip: String(c.paper.costs.slippagePips), comm: String(c.paper.costs.commissionPerLot), lots: String(c.paper.defaultLots), expiry: String(c.paper.expiryHours), range: c.paper.historyRange, time: c.general.timeDisplay, density: c.general.density, inApp: c.notifications.inApp, browser: c.notifications.browser }));
  const [errs, setErrs] = useState<string[]>([]);
  const save = () => {
    const r = store.hub.settings.update(x => ({
      ...x,
      general: { ...x.general, timeDisplay: f.time, density: f.density },
      paper: { ...x.paper, startingBalance: Number(f.start), costs: { spreadPips: Number(f.spread), slippagePips: Number(f.slip), commissionPerLot: Number(f.comm) }, defaultLots: Number(f.lots), expiryHours: Number(f.expiry), historyRange: f.range },
      notifications: { ...x.notifications, inApp: f.inApp, browser: f.browser }
    }));
    setErrs(r.errors);
    if (r.ok) store.flash(r.changes.length ? `Saved ${r.changes.length} paper setting(s); recorded in the settings audit trail.` : 'No changes.');
  };
  return (
    <section className="pp-card" aria-label="Paper settings">
      <h3>Paper settings<span className="grow" /><button type="button" className="pp-btn sm" onClick={() => nav.settings()}>Open Settings &amp; Automation Centre</button></h3>
      <div className="pp-grid3">
        <label className="pp-field"><span>Starting balance (USD, applies at the next reset)</span><input inputMode="decimal" value={f.start} onChange={e => setF({ ...f, start: e.target.value })} /></label>
        <label className="pp-field"><span>Currency</span><input value="USD" readOnly aria-readonly="true" /></label>
        <label className="pp-field"><span>Default size (lots)</span><input inputMode="decimal" value={f.lots} onChange={e => setF({ ...f, lots: e.target.value })} /></label>
        <label className="pp-field"><span>Assumed spread (pips)</span><input inputMode="decimal" value={f.spread} onChange={e => setF({ ...f, spread: e.target.value })} /></label>
        <label className="pp-field"><span>Assumed slippage per fill (pips)</span><input inputMode="decimal" value={f.slip} onChange={e => setF({ ...f, slip: e.target.value })} /></label>
        <label className="pp-field"><span>Commission (USD per lot)</span><input inputMode="decimal" value={f.comm} onChange={e => setF({ ...f, comm: e.target.value })} /></label>
        <label className="pp-field"><span>Default scenario expiry (hours)</span><input inputMode="numeric" value={f.expiry} onChange={e => setF({ ...f, expiry: e.target.value })} /></label>
        <label className="pp-field"><span>History range</span><select value={f.range} onChange={e => setF({ ...f, range: e.target.value as typeof f.range })}><option value="7d">7 days</option><option value="30d">30 days</option><option value="90d">90 days</option><option value="all">All</option></select></label>
        <label className="pp-field"><span>Times shown in</span><select value={f.time} onChange={e => setF({ ...f, time: e.target.value as typeof f.time })}><option value="local">Device local time</option><option value="utc">UTC</option></select></label>
        <label className="pp-field"><span>Display density</span><select value={f.density} onChange={e => setF({ ...f, density: e.target.value as typeof f.density })}><option value="comfortable">Comfortable</option><option value="compact">Compact</option></select></label>
      </div>
      <div className="pp-row" style={{ marginTop: 8 }}>
        <label className="pp-switch"><input type="checkbox" checked={f.inApp} onChange={e => setF({ ...f, inApp: e.target.checked })} />In-app notifications</label>
        <label className="pp-switch"><input type="checkbox" checked={f.browser} onChange={e => setF({ ...f, browser: e.target.checked })} />Browser notifications (when permitted)</label>
      </div>
      {errs.length > 0 && <ul className="mp-errs" role="alert">{errs.map((e, i) => <li key={i}>{e}</li>)}</ul>}
      <div className="pp-row" style={{ marginTop: 8 }}><button type="button" className="pp-btn primary" onClick={save}>Save paper settings</button><span className="pp-note">Validated, then recorded with old and new values in the settings audit trail. Email and Telegram are not offered: no authorised integration exists.</span></div>
    </section>
  );
}

export const MANUAL_CENTRE_CSS = `
#view-trade.mp-host>.view-head{display:none}
#view-trade .mp-legacy-bar{display:flex;justify-content:flex-end;margin:10px 0 6px}
body.mp-mounted[data-view="trade"] .mob-order-bar{display:none!important}
.mp{display:flex;flex-direction:column;gap:12px;min-width:0;color:#E6EAF2}
.mp-head{display:flex;flex-direction:column;gap:10px;background:#0C1119;border:1px solid #1A2130;border-radius:12px;padding:12px}
.mp-title{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.mp-title h2{margin:0;font-size:17px;letter-spacing:.12em}
.mp-controls{display:flex;gap:12px;align-items:flex-end;flex-wrap:wrap}
.mp-inst{min-width:220px}
.mp-meta{display:flex;gap:14px;flex-wrap:wrap;font-size:12px}
.mp-meta span{display:flex;flex-direction:column;gap:2px}.mp-meta small{color:#8B95A7;font-size:10.5px;text-transform:uppercase;letter-spacing:.05em}
.mp-tfs{display:flex;gap:4px;flex-wrap:wrap}
.mp-notice{font-size:12px;color:#C9CFDA;display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.mp-cards{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:8px}
.mp-sum{display:flex;flex-direction:column;gap:4px}.mp-sum small{color:#8B95A7;font-size:11px;display:flex;gap:6px;align-items:center}.mp-sum b{font:700 16px ui-monospace,Consolas,monospace}
.mp-sum .pp-note{font-size:10.5px}
.mp-main{display:grid;grid-template-columns:minmax(0,1fr) 300px;grid-template-areas:"chart inst" "chart scen";gap:12px}
.mp-chart{grid-area:chart;display:flex;flex-direction:column;gap:8px}.mp-inst-panel{grid-area:inst}.mp-scenario{grid-area:scen;display:flex;flex-direction:column;gap:8px}
.mp-chart-host{position:relative;height:520px;flex:1 1 520px;min-height:320px;border:1px solid #1A2130;border-radius:8px;overflow:hidden;display:flex}
.mp-chart-host>*{flex:1;min-width:0}
.mp-toolbar{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.mp-dd{position:relative}.mp-dd>summary{list-style:none}.mp-dd>summary::-webkit-details-marker{display:none}
.mp-ddbody{position:absolute;z-index:30;top:calc(100% + 4px);left:0;min-width:220px;background:#10151F;border:1px solid #2A3345;border-radius:8px;padding:10px;display:flex;flex-direction:column;gap:6px;box-shadow:0 10px 26px rgba(0,0,0,.45)}
.mp-flags{display:flex;flex-direction:column;gap:6px}
.mp-price{font:700 22px ui-monospace,Consolas,monospace;margin:0 0 8px}.mp-price span{font-size:13px}
.mp-row3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}
.mp-tabs{display:flex;gap:6px;flex-wrap:wrap}
.mp-errs{margin:0;padding-left:18px;color:#F0616D;font-size:12px}
.mp-dir .pp-btn{flex:1}
.mp-h4{margin:8px 0 4px;font-size:11.5px;color:#C9CFDA}
.mp-list{margin:0;padding-left:18px;font-size:12px;line-height:1.5}
.mp-assume summary{cursor:pointer;font-size:12px;color:#9AA4B5;margin-top:8px}
.mp-pf{display:grid;grid-template-columns:320px minmax(0,1fr);gap:16px;align-items:start}
.mp-reset{margin-top:12px}.mp-reset>summary{list-style:none;display:inline-block}.mp-reset>summary::-webkit-details-marker{display:none}
.mp-reset[open]{border:1px solid rgba(240,97,109,.35);border-radius:8px;padding:10px}
.mp-filters{align-items:flex-end;margin-bottom:8px}
.mp-review{padding:8px;background:#0C1119;border-radius:8px;display:flex;flex-direction:column;gap:8px}
.mp-review .pp-kv dd{text-align:left;font-family:inherit}
.mp-compare{margin-bottom:10px;display:flex;flex-direction:column;gap:6px}
@media (max-width:1280px){.mp-cards{grid-template-columns:repeat(3,minmax(0,1fr))}.mp-row3{grid-template-columns:1fr 1fr}}
@media (max-width:980px){
  .mp-main{grid-template-columns:1fr;grid-template-areas:"chart" "inst" "scen"}
  .mp-row3{grid-template-columns:1fr}
  .mp-pf{grid-template-columns:1fr}
  .mp-chart-host{height:420px;flex:none}
}
@media (max-width:640px){
  .mp-cards{grid-template-columns:repeat(2,minmax(0,1fr))}
  .mp-chart-host{height:340px;flex:none}
  .mp-inst{min-width:0;width:100%}
  .mp-main{order:1}.mp-cards{order:2}.mp-tabs{order:3}.mp-tabbody{order:4}.mp-row3{order:5}
}
`;
