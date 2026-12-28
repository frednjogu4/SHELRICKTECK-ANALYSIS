/*
 * Pro Scalper — AI Scalping Intelligence Centre (analysis and simulation only).
 * Every number on this page comes from the store's reading, which comes from
 * closed provider candles through the shared engines. Nothing here can place,
 * modify or close an order; hypothetical levels are labelled as such.
 */
import { useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { maStrategyText } from '../marketstate/analysis.ts';
import type { MsTf } from '../marketstate/types.ts';
import { MS_TFS } from '../marketstate/types.ts';
import {
  DEFAULT_SETTINGS, EMA200_MODE_LABEL, FACTORS, FACTOR_LABEL, HTFS, PERIOD_RULES, PS_ENGINE, SIGNAL_TFS, TF_LABEL, TF_ROLE,
  type Ema200Mode, type FactorId, type Periods, type PsSettings
} from './config.ts';
import { DOLLAR_TARGETS, METHOD, bandOf, type Direction, type SignalRead, type TargetsRead, type TfRow } from './engine.ts';
import { readingsOf, type IndReading } from './indicators.ts';
import { ema200Of, macdOf, momVolOf, psarOf, structureOf } from './panels.ts';
import { PsChart } from './Chart.tsx';
import type { BoardEntry, HistEntry, PsCore, PsSnapshot, PsStore } from './store.ts';
import { boardReadingOf, type BoardKind } from './board.ts';
import { techRank, type TechCard } from './technical.ts';
import { Badge, Card, KV, StatusChip, ago, candleTime, dirTone, num, px, signed, when } from './ui.tsx';

type Tab = 'markets' | 'dashboard' | 'indicators' | 'structure' | 'history' | 'settings' | 'method';
const TABS: readonly [Tab, string][] = [['markets', 'Market direction'], ['dashboard', 'Dashboard'], ['indicators', 'Indicators'], ['structure', 'Structure & momentum'], ['history', 'Signal history'], ['settings', 'Settings'], ['method', 'Method']];
const DISCLAIMER = 'Analysis and simulation only — not a trading instruction. Confidence measures evidence agreement; it is not a probability of profit. No order can be placed from this page.';

const dirClass = (d: Direction) => (d === 'BUY' ? 'bull' : d === 'SELL' ? 'bear' : d === 'WAIT' ? 'neutral' : 'muted');

export function ProScalper({ store }: { store: PsStore }) {
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const [tab, setTab] = useState<Tab>('dashboard');
  const core = snap.core, r = snap.reading, live = snap.live, st = snap.settings;
  const digits = core?.inst?.digits ?? 2;
  return (
    <div className="ps2" data-ps-root="">
      <TopBar snap={snap} store={store} digits={digits} />
      {snap.note && <div className="ps2-note" role="status">{snap.note}</div>}
      <nav className="ps2-tabs" role="tablist" aria-label="Pro Scalper sections">
        {TABS.map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{label}{id === 'history' ? <span className="n">{snap.history.length}</span> : id === 'markets' ? <span className="n">{snap.board.total}</span> : null}</button>)}
      </nav>
      <div className="ps2-body">
        {tab === 'markets' ? <MarketsTab snap={snap} store={store} onOpen={sym => { store.setSymbol(sym); setTab('dashboard'); }} />
          : !core || !r || !live ? <div className="ps2-empty">{snap.instruments.length ? 'Choose an instrument.' : 'No instrument with intraday candle history is available in this app.'}</div>
          : tab === 'dashboard' ? <Dashboard core={core} r={r} snap={snap} store={store} digits={digits} />
            : tab === 'indicators' ? <IndicatorsTab core={core} st={st} digits={digits} now={live.now} />
              : tab === 'structure' ? <StructureTab core={core} st={st} digits={digits} now={live.now} />
                : tab === 'history' ? <HistoryTab snap={snap} store={store} digits={digits} />
                  : tab === 'settings' ? <SettingsTab snap={snap} store={store} />
                    : <MethodTab st={st} />}
      </div>
      <footer className="ps2-foot">{DISCLAIMER} Engine {PS_ENGINE}.</footer>
    </div>
  );
}

/* ---------------- Market Direction board ---------------- */
type BoardFilter = 'all' | 'buy' | 'sell' | 'confirmed';
const KIND_LABEL: Readonly<Record<BoardKind, string>> = {
  'BUY': 'BUY', 'SELL': 'SELL', 'LEANING BUY': 'LEANING BUY', 'LEANING SELL': 'LEANING SELL', 'WAIT': 'WAIT', 'INSUFFICIENT DATA': 'INSUFFICIENT DATA', 'STALE': 'STALE', 'QUEUED': 'QUEUED'
};
function MarketsTab({ snap, store, onOpen }: { snap: PsSnapshot; store: PsStore; onOpen: (symbol: string) => void }) {
  const b = snap.board, now = snap.live?.now ?? Date.now();
  const [f, setF] = useState<BoardFilter>('all');
  const [q, setQ] = useState('');
  const [view, setView] = useState<'cards' | 'table'>(store.hasTechnical ? 'cards' : 'table');
  const count = (k: BoardKind) => b.entries.filter(e => e.reading.kind === k).length;
  const tech = new Map(b.entries.map(e => [e.symbol, store.technical(e.symbol)] as const));
  const sideOf = (e: BoardEntry): 'BUY' | 'SELL' | null => {
    if (view === 'table') return e.reading.side;
    const t = tech.get(e.symbol);
    return t?.state === 'BUY' || t?.lean === 'up' ? 'BUY' : t?.state === 'SELL' || t?.lean === 'down' ? 'SELL' : null;
  };
  const confirmedOf = (e: BoardEntry) => (view === 'table' ? e.reading.confirmed : tech.get(e.symbol)?.state === 'BUY' || tech.get(e.symbol)?.state === 'SELL');
  const rows = b.entries.filter(e => (f === 'all' || (f === 'buy' && sideOf(e) === 'BUY') || (f === 'sell' && sideOf(e) === 'SELL') || (f === 'confirmed' && confirmedOf(e)))
    && (!q.trim() || `${e.symbol} ${e.name} ${e.category} ${e.reading.kind} ${tech.get(e.symbol)?.state ?? ''}`.toLowerCase().includes(q.trim().toLowerCase())));
  const cards = view === 'cards' ? [...rows].sort((x, y) => { const a = tech.get(x.symbol), c = tech.get(y.symbol); return (a ? techRank(a) : 9999) - (c ? techRank(c) : 9999) || x.symbol.localeCompare(y.symbol); }) : rows;
  return (
    <div className="ps2-grid">
      <Card id="board" cls="ps2-wide" title={`Market direction · ${b.total} markets · ${TF_LABEL[snap.settings.signalTf]} signal`} right={<Badge tone="gold">Analysis only</Badge>}>
        <div className="ps2-board-sum" aria-label="Summary">
          <span className="ps2-chip t-bull"><b>{count('BUY')}</b> BUY</span>
          <span className="ps2-chip t-bull lean"><b>{count('LEANING BUY')}</b> leaning BUY</span>
          <span className="ps2-chip t-bear"><b>{count('SELL')}</b> SELL</span>
          <span className="ps2-chip t-bear lean"><b>{count('LEANING SELL')}</b> leaning SELL</span>
          <span className="ps2-chip t-neutral"><b>{count('WAIT')}</b> WAIT</span>
          <span className="ps2-chip t-muted"><b>{count('INSUFFICIENT DATA') + count('STALE')}</b> no current data</span>
          <span className="ps2-chip t-muted"><b>{count('QUEUED')}</b> queued</span>
        </div>
        <div className="ps2-row ps2-board-tools">
          {store.hasTechnical && <div className="ps2-seg" role="group" aria-label="Layout">
            {([['cards', 'Signal cards'], ['table', 'Table']] as ['cards' | 'table', string][]).map(([id, l]) => <button key={id} type="button" aria-pressed={view === id} onClick={() => setView(id)}>{l}</button>)}
          </div>}
          <div className="ps2-seg" role="group" aria-label="Show">
            {([['all', 'All'], ['buy', 'Bullish'], ['sell', 'Bearish'], ['confirmed', 'Confirmed only']] as [BoardFilter, string][]).map(([id, l]) => <button key={id} type="button" aria-pressed={f === id} onClick={() => setF(id)}>{l}</button>)}
          </div>
          <input className="ps2-input ps2-grow" type="search" placeholder="Search market…" value={q} onChange={e => setQ(e.target.value)} aria-label="Search markets" />
          <span className="ps2-small">{b.evaluated} of {b.total} read · {b.scanning.length ? `loading ${b.scanning.join(', ')}` : 'up to date'} · {b.used}/{b.budget} candle requests this minute</span>
        </div>
        {view === 'cards' ? <div className="ps2-tgrid">
          {cards.length ? cards.map(e => <TechCardView key={e.symbol} e={e} t={tech.get(e.symbol) ?? null} now={now} onOpen={onOpen} />) : <div className="ps2-empty">{b.entries.length ? 'No market matches this filter.' : 'No instrument with intraday candle history is available in this app.'}</div>}
        </div> : <div className="ps2-scroll">
          <table className="ps2-table ps2-board">
            <thead><tr><th>Market</th><th>Direction</th><th>Confidence</th><th>Price</th><th>Move 1h</th><th>Move 4h</th><th>Trend</th><th>Higher timeframes</th><th>Why</th><th>Updated</th></tr></thead>
            <tbody>
              {rows.length ? rows.map(e => <BoardRow key={e.symbol} e={e} now={now} onOpen={onOpen} />)
                : <tr><td colSpan={10} className="ps2-empty">{b.entries.length ? 'No market matches this filter.' : 'No instrument with intraday candle history is available in this app.'}</td></tr>}
            </tbody>
          </table>
        </div>}
        <p className="ps2-small">
          {view === 'cards' && <><b>Signal cards:</b> TECHNICAL SIGNAL and CONFIDENCE are the app's M1 / M5 / H1 scan reading, exactly as on the Gold page (confidence of a BUY / SELL follows the price since it was read). The line under each card is this page's own {TF_LABEL[snap.settings.signalTf]} reading. </>}
          <b className="t-bull">BUY</b> / <b className="t-bear">SELL</b> = every filter passed (as on the Dashboard). <b>LEANING BUY / LEANING SELL</b> = the price movement and indicators favour that side with confidence ≥ {b.leanMin}, but not every filter passed — <b>not confirmed</b>. WAIT = no clear direction. INSUFFICIENT DATA / STALE = no current candles, so no direction is shown.
          Every reading comes from the same engine, settings and closed candles as the Dashboard; markets are read in turn within the request budget (Settings). Moves use closed 15M candles. Click a market to open its full analysis.
        </p>
      </Card>
    </div>
  );
}
function BoardRow({ e, now, onOpen }: { e: BoardEntry; now: number; onOpen: (symbol: string) => void }) {
  const r = e.reading;
  return (
    <tr className={(e.selected ? 'sel ' : '') + 'ps2-click'} onClick={() => onOpen(e.symbol)}>
      <th scope="row"><button type="button" className="ps2-link" onClick={ev => { ev.stopPropagation(); onOpen(e.symbol); }} aria-label={`Open ${e.symbol} analysis`}>{e.symbol}</button><small>{e.name}{e.category ? ` · ${e.category}` : ''}{e.selected ? ' · on Dashboard' : ''}</small></th>
      <td><span className={'ps2-dirpill t-' + r.tone + (r.confirmed ? ' conf' : r.side ? ' lean' : '')}>{KIND_LABEL[r.kind]}</span>{r.side && !r.confirmed ? <small>not confirmed</small> : r.confirmed ? <small>confirmed</small> : null}{e.loading ? <small className="t-gold">loading…</small> : null}</td>
      <td className="mono">{e.confidence ?? 'N/A'}<small>{e.band ?? ''}</small></td>
      <td className="mono">{px(e.price, e.digits)}<small className={e.quoteState === 'LIVE' ? 't-bull' : e.quoteState === 'DELAYED' ? 't-warn' : 't-muted'}>{e.quoteState}{e.quoteAt ? ` · ${ago(e.quoteAt, now)}` : ''}</small></td>
      <td className={'mono ' + moveTone(e.move.h1)}>{e.move.h1 === null ? 'N/A' : signed(e.move.h1, 2) + '%'}</td>
      <td className={'mono ' + moveTone(e.move.h4)}>{e.move.h4 === null ? 'N/A' : signed(e.move.h4, 2) + '%'}</td>
      <td className={'t-' + dirTone(e.trend.split(' ')[0])}>{e.trend}<small>{TF_LABEL[e.tf]}</small></td>
      <td className="ps2-small">{e.htf}</td>
      <td className="ps2-why-cell">{r.why}</td>
      <td className="ps2-small">{e.evaluatedAt ? ago(e.evaluatedAt, now) : '—'}{e.candleT ? <small>candle {candleTime(e.candleT, now)}</small> : null}</td>
    </tr>
  );
}
function TechCardView({ e, t, now, onOpen }: { e: BoardEntry; t: TechCard | null; now: number; onOpen: (symbol: string) => void }) {
  const tone = !t ? 'muted' : t.tone === 'buy' ? 'bull' : t.tone === 'sell' ? 'bear' : t.tone === 'wait' ? 'neutral' : 'muted';
  const sig = t?.signal ?? '—', conf = t?.confidence ?? null, r = e.reading;
  const strategy = maStrategyText(t?.maStrategy);
  return (
    <article className={'ps2-tcard t-' + tone + (e.selected ? ' sel' : '')} onClick={() => onOpen(e.symbol)}>
      <header><button type="button" className="ps2-link" onClick={ev => { ev.stopPropagation(); onOpen(e.symbol); }} aria-label={`Open ${e.symbol} analysis`}>{e.symbol}</button><small>{e.name}</small><span className="ps2-grow" /><span className={'ps2-tbadge t-' + tone}>{t?.badge ?? 'N/A'}</span></header>
      <div className="ps2-tlabel">TECHNICAL SIGNAL</div>
      <div className={'ps2-tsig t-' + tone}>{sig}{t?.lean ? <small className={t.lean === 'up' ? 't-bull' : 't-bear'}>{t.lean === 'up' ? '▲ lean up' : '▼ lean down'}</small> : null}</div>
      <div className="ps2-tconf"><span>CONFIDENCE</span><b className="mono">{conf === null ? '—' : conf + '%'}</b></div>
      <div className="ps2-tbar"><i className={'t-' + tone} style={{ width: (conf ?? 0) + '%' }} /></div>
      <p className="ps2-treason">{t ? (t.note || t.reason) : 'The app provides no technical scan here.'}</p>
      {strategy !== 'N/A' && <p className="ps2-small" data-strategy="ema20-50">EMA 20/50 strategy{t?.maStrategyTimeframe ? ` (${t.maStrategyTimeframe})` : ''}: <b>{strategy}</b></p>}
      <footer>
        <span>Pro Scalper {TF_LABEL[e.tf]}: <b className={'t-' + r.tone}>{r.kind}</b>{e.confidence !== null ? ` · ${e.confidence}` : ''}{r.side && !r.confirmed ? ' (not confirmed)' : ''}</span>
        <span>{px(e.price, e.digits)} · {t?.updatedAt ? 'checked ' + ago(t.updatedAt, now) : 'not read yet'}</span>
      </footer>
    </article>
  );
}
const moveTone = (v: number | null) => (v === null ? 't-muted' : v > 0 ? 't-bull' : v < 0 ? 't-bear' : '');

/* ---------------- top bar ---------------- */
function TopBar({ snap, store, digits }: { snap: PsSnapshot; store: PsStore; digits: number }) {
  const live = snap.live, st = snap.settings;
  const q = live?.quote;
  return (
    <header className="ps2-top" aria-label="Instrument and data status">
      <div className="ps2-brand"><b>Pro Scalper</b><span>AI Scalping Intelligence · analysis only</span></div>
      <label className="ps2-field"><span>Instrument</span>
        <select value={st.symbol} onChange={e => store.setSymbol(e.target.value)} aria-label="Instrument">
          {snap.instruments.map(i => <option key={i.symbol} value={i.symbol}>{i.symbol} · {i.name}</option>)}
        </select>
      </label>
      <div className="ps2-price">
        <span className="mono big">{px(live?.price ?? null, digits)}</span>
        <span className={'mono ' + (live?.change == null ? 't-muted' : live.change >= 0 ? 't-bull' : 't-bear')} title={live?.prevClose ? `vs previous daily close ${px(live.prevClose, digits)}` : 'Previous daily close unavailable'}>{live?.change == null ? 'N/A' : signed(live.change, 2) + '%'}</span>
        {live?.spread != null && <span className="mono t-dim" title="Verified two-sided quote (ask − bid)">spread {px(live.spread, digits)}</span>}
      </div>
      <div className="ps2-seg" role="group" aria-label="Signal timeframe">
        {SIGNAL_TFS.map(tf => <button key={tf} type="button" aria-pressed={st.signalTf === tf} onClick={() => store.setSignalTf(tf)}>{TF_LABEL[tf]}</button>)}
      </div>
      <div className="ps2-meta">
        <KV k="Session" v={live?.session ?? 'N/A'} />
        <KV k="Provider" v={live?.provider ?? 'N/A'} />
        <KV k="Candles" v={live?.lastUpdate ? ago(live.lastUpdate, live.now) : 'never'} note={live?.lastUpdate ? when(live.lastUpdate, live.now) : undefined} />
        <KV k="Price" v={q ? `${q.state}${q.at ? ' · ' + ago(q.at, live?.now ?? 0) : ''}` : 'N/A'} tone={q?.state === 'LIVE' ? 'bull' : q?.state === 'DELAYED' ? 'warn' : 'bear'} />
      </div>
      {live && <StatusChip s={live.topStatus} why={live.status[st.signalTf].why} />}
      <button type="button" className="ps2-btn" onClick={() => store.refresh()} disabled={!!live?.loading}>{live?.loading ? 'Loading…' : 'Refresh candles'}</button>
      {snap.canOpenMarketState && <button type="button" className="ps2-btn ghost" onClick={() => store.openMarketState()}>Open in Market State</button>}
    </header>
  );
}

/* ---------------- dashboard ---------------- */
function Dashboard({ core, r, snap, store, digits }: { core: PsCore; r: NonNullable<PsSnapshot['reading']>; snap: PsSnapshot; store: PsStore; digits: number }) {
  const s = r.signal, live = snap.live as NonNullable<PsSnapshot['live']>, st = snap.settings;
  const cTf = st.chartTf as MsTf;
  return (
    <div className="ps2-grid">
      <SignalPanel s={s} t={r.targets} digits={digits} now={live.now} leanMin={st.board.leanMin} />
      <ConfidencePanel s={s} />
      <div className="ps2-wide">
        <PsChart symbol={core.symbol} series={core.series[cTf]} analysis={core.analyses[cTf]} context={core.context} settings={st} digits={digits}
          lastPrice={live.price} live={live.quote.state === 'LIVE'} targets={r.targets} signalTfLabel={TF_LABEL[s.tf]}
          onTf={tf => store.setChartTf(tf)} onLayer={(l, on) => store.setLayer(l, on)} />
      </div>
      <Matrix rows={r.rows} digits={digits} now={live.now} signalTf={s.tf} />
      <Explanation s={s} />
      <TargetsPanel t={r.targets} s={s} digits={digits} lots={st.targets.lots} />
      {snap.lastAlert && <div className="ps2-wide ps2-note">Last notification: {snap.lastAlert}</div>}
    </div>
  );
}

function SignalPanel({ s, t, digits, now, leanMin }: { s: SignalRead; t: TargetsRead; digits: number; now: number; leanMin: number }) {
  const expired = s.validUntil !== null && now / 1000 > s.validUntil;
  const md = boardReadingOf(s, leanMin, Math.floor(now / 1000));
  return (
    <Card id="signal" title={`Signal · ${TF_LABEL[s.tf]}`} cls="ps2-signal" right={<Badge tone="muted">Analysis only</Badge>}>
      <div className="ps2-sig-top">
        <div className={'ps2-dir t-' + dirClass(s.direction)} aria-live="polite">{s.direction}</div>
        <div className="ps2-sig-conf">
          <span className="mono">{s.confidence ?? 'N/A'}</span>
          <small>{s.band ?? 'No score'}{s.direction === 'WAIT' && s.lean ? ` · leans ${s.lean}` : ''}</small>
        </div>
      </div>
      <p className="ps2-headline">{s.headline}</p>
      <dl className="ps2-kvs two">
        <KV k="Market direction" v={`${md.kind}${md.confirmed ? ' · confirmed' : md.side ? ' · not confirmed' : ''}`} tone={md.tone} note={md.why} />
        <KV k="Quality" v={s.quality} tone={s.quality === 'GOOD' ? 'bull' : s.quality === 'DEGRADED' ? 'warn' : 'bear'} note={`Coverage ${Math.round(s.coverage * 100)}% of the configured weight`} />
        <KV k="Trend" v={s.trend} tone={dirTone(s.trend.split(' ')[0])} />
        <KV k="Momentum" v={s.momentum} />
        <KV k="Volatility" v={s.volatility} />
        <KV k="HTF alignment" v={s.htfAlignment} />
        <KV k="Entry zone (hyp.)" v={t.available ? `${px(t.entryLow, digits)} – ${px(t.entryHigh, digits)}` : 'N/A'} />
        <KV k="Invalidation (hyp.)" v={t.available ? px(t.invalidation, digits) : 'N/A'} tone={t.available ? 'bear' : undefined} />
        <KV k="Targets (hyp.)" v={t.available ? t.targets.map(x => `${x.label} ${px(x.price, digits)}`).join(' · ') : 'N/A'} tone={t.available ? 'bull' : undefined} />
        <KV k="Candle" v={candleTime(s.candleT, now)} note="Open time of the newest closed signal-timeframe candle used" />
        <KV k="Computed" v={when(s.computedAt, now)} />
        <KV k="Valid until" v={s.validUntil ? when(s.validUntil * 1000, now) : 'N/A'} tone={expired ? 'bear' : undefined} note="One signal-timeframe candle after the newest closed candle (+30 s)" />
      </dl>
    </Card>
  );
}

function ConfidencePanel({ s }: { s: SignalRead }) {
  return (
    <Card id="confidence" title="Confidence contributors" right={<Badge tone="gold">Not a probability</Badge>}>
      <div className="ps2-confbar" role="meter" aria-label="Confidence" aria-valuemin={0} aria-valuemax={100} aria-valuenow={s.confidence ?? undefined} aria-valuetext={s.confidence === null ? 'N/A' : `${s.confidence} ${s.band}`}>
        <div className={'fill t-' + (s.confidence === null ? 'muted' : s.confidence >= 70 ? 'bull' : s.confidence >= 55 ? 'gold' : 'warn')} style={{ width: (s.confidence ?? 0) + '%' }} />
        {[40, 55, 70, 85].map(x => <i key={x} style={{ left: x + '%' }} aria-hidden="true" />)}
      </div>
      <table className="ps2-table compact">
        <thead><tr><th>Factor</th><th>Weight</th><th>Value</th><th>Stance</th><th>Points</th></tr></thead>
        <tbody>
          {s.factors.map(f => (
            <tr key={f.id} title={f.evidence.join('; ')}>
              <td>{f.label}<small className="t-muted"> {f.tfs.map(t => TF_LABEL[t]).join('/')}</small></td>
              <td className="mono">{f.weight}</td>
              <td className="mono">{f.value === null ? 'N/A' : signed(f.value, 2)}</td>
              <td><Badge tone={f.stance === 'AGREES' ? 'bull' : f.stance === 'CONFLICTS' ? 'bear' : f.stance === 'QUALITY' ? 'gold' : 'muted'}>{f.stance}</Badge></td>
              <td className={'mono ' + (f.points > 0 ? 't-bull' : f.points < 0 ? 't-bear' : '')}>{f.available ? signed(f.points, 1) : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="ps2-small">Confidence = 100 × points ÷ available weight ({s.factors.filter(f => f.available).reduce((a, f) => a + f.weight, 0)} of {s.factors.reduce((a, f) => a + f.weight, 0)}; coverage {Math.round(s.coverage * 100)}%). Contradictions subtract at the configured penalty. Bands: 85+ Very Strong · 70 Strong · 55 Moderate · 40 Weak · below 40 Insufficient Agreement.</p>
    </Card>
  );
}

function Matrix({ rows, digits, now, signalTf }: { rows: readonly TfRow[]; digits: number; now: number; signalTf: string }) {
  return (
    <Card id="matrix" title="Timeframe matrix" cls="ps2-wide" right={<span className="ps2-small">Each timeframe uses its own closed candles · 2H built from closed 1H</span>}>
      <div className="ps2-scroll">
        <table className="ps2-table matrix">
          <thead><tr><th>TF</th><th>Data</th><th>Direction</th><th>Strength</th><th>EMA alignment</th><th>EMA 20/50 strategy</th><th>RSI</th><th>MACD</th><th>PSAR</th><th>ATR</th><th>Structure</th><th>Liquidity</th><th>Momentum</th><th>Volatility</th><th>Quality</th></tr></thead>
          <tbody>
            {rows.map(x => (
              <tr key={x.tf} className={x.tf === signalTf ? 'sel' : undefined}>
                <th scope="row"><b>{x.label}</b><small>{x.role}</small></th>
                <td><StatusChip s={x.status} why={x.statusWhy} /><small className="t-muted">{x.lastT ? candleTime(x.lastT, now) : ''}</small></td>
                <td className={'t-' + dirTone(x.dir)}>{x.usable ? x.trend : 'UNAVAILABLE'}</td>
                <td className="mono">{x.strength ?? 'N/A'}</td>
                <td className={'t-' + dirTone(x.emaAlign.startsWith('BULL') ? 'BULLISH' : x.emaAlign.startsWith('BEAR') ? 'BEARISH' : x.emaAlign)}>{x.emaAlign}</td>
                <td title={x.maStrategy?.detail}>{maStrategyText(x.maStrategy)}</td>
                <td className="mono">{num(x.rsi, 1)}</td>
                <td>{x.macd}</td>
                <td className={'t-' + dirTone(x.psar.state)}>{x.psar.state}{x.psar.flipAgo !== null ? <small> flip {x.psar.flipAgo}</small> : null}</td>
                <td className="mono">{px(x.atr, digits)}</td>
                <td>{x.structure}</td>
                <td className="ps2-small">{x.liquidity}</td>
                <td>{x.momentum}</td>
                <td>{x.volatility}</td>
                <td><Badge tone={x.quality === 'GOOD' ? 'bull' : x.quality === 'DEGRADED' ? 'warn' : 'bear'} title={x.qualityWhy}>{x.quality}</Badge></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function Explanation({ s }: { s: SignalRead }) {
  const title = s.direction === 'INSUFFICIENT DATA' ? 'Why INSUFFICIENT DATA' : `Why ${s.direction}`;
  return (
    <Card id="why" title={title} right={<Badge tone="muted">From the calculations above</Badge>}>
      <ul className="ps2-why">{s.why.map((w, i) => <li key={i}>{w}</li>)}</ul>
      {s.conflicts.length > 0 && <><h4>Timeframe conflicts</h4><ul className="ps2-why bad">{s.conflicts.map((c, i) => <li key={i}>{c}</li>)}</ul></>}
      {s.warnings.length > 0 && <><h4>Warnings</h4><ul className="ps2-why warn">{s.warnings.map((c, i) => <li key={i}>{c}</li>)}</ul></>}
      <h4>Filters</h4>
      <ul className="ps2-gates">
        {s.gates.map(g => <li key={g.id} className={g.pass === true ? 'ok' : g.pass === false ? 'no' : 'na'} title={g.detail}><b>{g.pass === true ? 'PASS' : g.pass === false ? 'FAIL' : 'N/A'}</b> {g.label}<small>{g.detail}</small></li>)}
      </ul>
    </Card>
  );
}

function TargetsPanel({ t, s, digits, lots }: { t: TargetsRead; s: SignalRead; digits: number; lots: number }) {
  return (
    <Card id="targets" title="Hypothetical entry & targets" right={<Badge tone="gold">HYPOTHETICAL · non-executing</Badge>}>
      {!t.available ? <p className="ps2-empty">{t.reason}</p> : <>
        <dl className="ps2-kvs two">
          <KV k="Side (analysis)" v={t.side ?? 'N/A'} tone={dirTone(t.side)} />
          <KV k="Entry zone" v={`${px(t.entryLow, digits)} – ${px(t.entryHigh, digits)}`} note="Newest close and 0.3 ATR toward a pullback" />
          <KV k="Invalidation" v={px(t.invalidation, digits)} tone="bear" note={t.invalidationBasis} />
          <KV k="Stop distance" v={`${px(t.stopDistance, digits)} (${num(t.stopAtr, 2)} ATR)`} />
          <KV k="Price now vs entry" v={t.fromPrice === null ? 'N/A (no live price)' : signed(t.fromPrice, digits)} />
          <KV k="Risk at invalidation" v={t.riskUsd === null ? 'UNAVAILABLE' : `USD ${t.riskUsd.toFixed(2)} at ${lots} lot`} />
        </dl>
        <p className="ps2-small">{t.invalidationBasis}</p>
        <table className="ps2-table compact">
          <thead><tr><th>Target</th><th>Price</th><th>R:R</th><th>Distance from price</th><th>Basis</th></tr></thead>
          <tbody>{t.targets.map(x => <tr key={x.label}><td>{x.label}</td><td className="mono">{px(x.price, digits)}</td><td className="mono">{x.rr.toFixed(2)}:1</td><td className="mono">{signed(x.distance, digits)} ({num(x.distanceAtr, 2)} ATR)</td><td className="ps2-small">{x.basis}</td></tr>)}</tbody>
        </table>
        <h4>USD target scenarios</h4>
        <table className="ps2-table compact">
          <thead><tr><th>Target</th><th>Price move</th><th>Target price</th><th>In ATR</th><th>R:R</th></tr></thead>
          <tbody>{t.dollars.map((d, i) => <tr key={i}><td>USD {d.usd}{i === DOLLAR_TARGETS.length ? ' (custom)' : ''}</td><td className="mono">{d.move === null ? 'N/A' : px(d.move, digits)}</td><td className="mono">{d.price === null ? 'N/A' : px(d.price, digits)}</td><td className="mono">{num(d.atr, 2)}</td><td className="mono">{d.rr === null ? 'N/A' : d.rr.toFixed(2) + ':1'}</td></tr>)}</tbody>
        </table>
        <p className="ps2-small">{t.spec} {t.dollars[0]?.note ?? ''}</p>
        <ul className="ps2-why">{t.supporting.map((x, i) => <li key={i}>{x}</li>)}</ul>
      </>}
      <p className="ps2-small">Study arithmetic for the {s.direction} reading on {TF_LABEL[s.tf]}. It is not sent anywhere and cannot place, modify or close an order.</p>
    </Card>
  );
}

/* ---------------- indicators ---------------- */
function TfPicker({ tf, set, label }: { tf: MsTf; set: (t: MsTf) => void; label: string }) {
  return <div className="ps2-seg" role="group" aria-label={label}>{MS_TFS.map(t => <button key={t} type="button" aria-pressed={tf === t} onClick={() => set(t)}>{TF_LABEL[t]}</button>)}</div>;
}

function fmtVal(r: IndReading, v: number | null, digits: number): string { return v === null ? 'N/A' : r.fmt === 'price' ? px(v, digits) : v.toFixed(r.fmt); }

function IndicatorsTab({ core, st, digits, now }: { core: PsCore; st: PsSettings; digits: number; now: number }) {
  const [tf, setTf] = useState<MsTf>(st.signalTf);
  const pack = core.packs[tf], s = core.series[tf], a = core.analyses[tf];
  const readings = useMemo(() => readingsOf(pack, st.periods, { ...st.rsi, adxTrend: core.th.adxTrend, adxRange: core.th.adxRange }, digits, st.ema200.period), [pack, st.periods, st.rsi, core.th, digits, st.ema200.period]);
  const e2 = useMemo(() => ema200Of(pack, st.ema200), [pack, st.ema200]);
  const md = useMemo(() => macdOf(pack, s.closed, a.smc?.swings ?? []), [pack, s.closed, a.smc]);
  const ps = useMemo(() => psarOf(pack, s.closed, st.psar), [pack, s.closed, st.psar]);
  const groups = ['Trend', 'Momentum', 'Volatility', 'Strength'] as const;
  return (
    <div className="ps2-grid three">
      <div className="ps2-wide ps2-row"><TfPicker tf={tf} set={setTf} label="Indicator timeframe" /><span className="ps2-small">{TF_LABEL[tf]} · {pack.n} closed candles · newest {candleTime(pack.lastT, now)} · shared indicator library</span></div>
      <p className="ps2-small ps2-wide" data-strategy="ema20-50">EMA 20/50 strategy: <b>{maStrategyText(a.maStrategy)}</b> · {a.maStrategy?.detail || 'Supplemental only; existing scores and gates are unchanged.'}</p>
      <Card id="ema200" title={`EMA ${e2.period} filter · ${TF_LABEL[tf]}`} right={<Badge tone={dirTone(e2.cls)}>{e2.cls}</Badge>}>
        <dl className="ps2-kvs">
          <KV k={`EMA ${e2.period}`} v={px(e2.value, digits)} />
          <KV k="Close" v={px(e2.close, digits)} />
          <KV k="Distance" v={e2.distance === null ? 'N/A' : `${signed(e2.distance, digits)} · ${signed(e2.distanceAtr, 2)} ATR · ${signed(e2.distancePct, 3)}%`} />
          <KV k="Slope" v={e2.slope === null ? 'N/A' : `${e2.slopeDir} (${signed(e2.slopeAtr, 2)} ATR / ${st.ema200.slopeBars})`} tone={dirTone(e2.slopeDir === 'RISING' ? 'BULLISH' : e2.slopeDir === 'FALLING' ? 'BEARISH' : 'N/A')} />
          <KV k="Confirmation" v={e2.cls === 'INSUFFICIENT DATA' ? 'N/A' : `${e2.confirmed ? 'CONFIRMED' : 'UNCONFIRMED'} · ${e2.closesOnSide} closes on side`} />
          <KV k="Conflict" v={e2.conflict ?? 'None'} tone={e2.conflict ? 'warn' : undefined} />
          <KV k="Filter mode" v={EMA200_MODE_LABEL[st.ema200.mode]} />
        </dl>
        <p className="ps2-small">{e2.why}</p>
      </Card>
      <Card id="macd" title={`MACD ${st.periods.macdFast}/${st.periods.macdSlow}/${st.periods.macdSignal} · ${TF_LABEL[tf]}`} right={<Badge tone={md.state.includes('BULL') ? 'bull' : md.state.includes('BEAR') ? 'bear' : 'muted'}>{md.state}</Badge>}>
        <dl className="ps2-kvs">
          <KV k="MACD line" v={px(md.line, digits + 1)} />
          <KV k="Signal" v={px(md.signal, digits + 1)} />
          <KV k="Histogram" v={`${px(md.hist, digits + 1)} (prev ${px(md.prevHist, digits + 1)})`} tone={md.hist === null ? undefined : md.hist >= 0 ? 'bull' : 'bear'} />
          <KV k="Zero line" v={md.zone} />
          <KV k="Signal cross" v={md.signalCross ? `${md.signalCross.dir} · ${md.signalCross.barsAgo} candles ago` : 'None in 60 candles'} tone={md.signalCross ? dirTone(md.signalCross.dir) : undefined} />
          <KV k="Zero cross" v={md.zeroCross ? `${md.zeroCross.dir} · ${md.zeroCross.barsAgo} candles ago` : 'None in 60 candles'} />
          <KV k="Divergence" v={md.divergence ? `${md.divergence.dir}` : 'None'} tone={md.divergence ? dirTone(md.divergence.dir) : undefined} />
        </dl>
        <p className="ps2-small">{md.divergence ? md.divergence.detail + ' ' : ''}{md.divergenceNote}</p>
      </Card>
      <Card id="psar" title={`Parabolic SAR ${st.psar.step}/${st.psar.max} · ${TF_LABEL[tf]}`} right={<Badge tone={dirTone(ps.state)}>{ps.state}</Badge>}>
        <dl className="ps2-kvs">
          <KV k="SAR" v={`${px(ps.value, digits)} (prev ${px(ps.prev, digits)})`} />
          <KV k="Price relation" v={ps.relation} tone={dirTone(ps.relation)} />
          <KV k="Latest flip" v={ps.flipAgo === null ? 'None in range' : `${ps.flipAgo} candles ago · ${candleTime(ps.flipT, now)}`} />
          <KV k="Confirmation" v={ps.state === 'N/A' ? 'N/A' : ps.confirmed ? 'CONFIRMED' : `UNCONFIRMED (${st.psar.confirmBars} needed)`} tone={ps.confirmed ? undefined : 'warn'} />
          <KV k="Flips (20 candles)" v={String(ps.flips20)} tone={ps.whipsaw ? 'warn' : undefined} />
          <KV k="False-reversal warning" v={ps.warning ?? 'None'} tone={ps.warning ? 'warn' : undefined} />
        </dl>
      </Card>
      <Card id="indicators" title={`All indicators · ${TF_LABEL[tf]}`} cls="ps2-wide">
        <div className="ps2-scroll">
          <table className="ps2-table">
            <thead><tr><th>Indicator</th><th>Current</th><th>Previous</th><th>Direction</th><th>Interpretation</th><th>TF</th><th>Calculated on</th></tr></thead>
            {groups.map(g => (
              <tbody key={g}>
                <tr className="grp"><th colSpan={7}>{g}</th></tr>
                {readings.filter(x => x.group === g).map(x => (
                  <tr key={x.key}>
                    <td>{x.label}</td>
                    <td className={'mono t-' + x.tone}>{fmtVal(x, x.current, digits)}</td>
                    <td className="mono">{fmtVal(x, x.previous, digits)}</td>
                    <td>{x.direction}</td>
                    <td className="ps2-small">{x.interpretation}</td>
                    <td>{TF_LABEL[x.tf]}</td>
                    <td className="ps2-small">{candleTime(x.candleT, now)}</td>
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </div>
      </Card>
    </div>
  );
}

/* ---------------- structure & momentum ---------------- */
function StructureTab({ core, st, digits, now }: { core: PsCore; st: PsSettings; digits: number; now: number }) {
  const [tf, setTf] = useState<MsTf>(st.signalTf);
  const a = core.analyses[tf], s = core.series[tf], pack = core.packs[tf];
  const sp = useMemo(() => structureOf(a, s, core.context), [a, s, core.context]);
  const mv = useMemo(() => momVolOf(a, pack, s.closed), [a, pack, s.closed]);
  return (
    <div className="ps2-grid">
      <div className="ps2-wide ps2-row"><TfPicker tf={tf} set={setTf} label="Structure timeframe" /><span className="ps2-small">Confirmed = a closed candle met the rule · Developing = the forming candle only (never scored)</span></div>
      <Card id="structure" title={`Structure & liquidity · ${TF_LABEL[tf]}`}>
        {!a.ok ? <p className="ps2-empty">UNAVAILABLE — {a.reason}</p> : <>
          <dl className="ps2-kvs two">
            <KV k="Swing labels" v={sp.word} tone={dirTone(sp.bias)} />
            <KV k="Structural bias" v={sp.bias} tone={dirTone(sp.bias)} />
            <KV k="Range / breakout" v={sp.breakout} />
          </dl>
          <h4>Confirmed BOS / CHOCH</h4>
          {sp.confirmed.length ? <table className="ps2-table compact"><thead><tr><th>Event</th><th>Level</th><th>Confirmed by candle</th></tr></thead><tbody>{sp.confirmed.slice(-6).reverse().map(e => <tr key={e.id}><td className={'t-' + dirTone(e.dir)}>{e.type} {e.dir}</td><td className="mono">{px(e.level, digits)}</td><td className="ps2-small">{candleTime(e.t, now)}</td></tr>)}</tbody></table> : <p className="ps2-small">No confirmed break in the loaded candles.</p>}
          <h4>Developing (forming candle — not confirmed)</h4>
          {sp.developing.length ? <ul className="ps2-why warn">{sp.developing.map((d, i) => <li key={i}>{d.kind}: {d.detail}</li>)}</ul> : <p className="ps2-small">Nothing developing beyond the latest swings.</p>}
          <h4>Swings</h4>
          <p className="ps2-small mono">{sp.swings.slice(-8).map(x => `${x.label} ${px(x.price, digits)}`).join(' · ') || 'None'}</p>
          <h4>Sweeps</h4>
          {sp.sweeps.length ? <ul className="ps2-why">{sp.sweeps.slice(-4).reverse().map((x, i) => <li key={i}>{x.side} sweep of {px(x.level, digits)} — {candleTime(x.t, now)}</li>)}</ul> : <p className="ps2-small">No sweep detected.</p>}
          <h4>Equal highs / lows (inferred pools)</h4>
          <p className="ps2-small">{sp.equal.length ? sp.equal.map(l => `${l.kind} ${px(l.price, digits)} (${l.status})`).join(' · ') : 'None detected.'}</p>
          <h4>Levels (previous day / week, sessions, swings)</h4>
          <table className="ps2-table compact"><thead><tr><th>Level</th><th>Price</th><th>Status</th><th>Basis</th></tr></thead><tbody>{sp.levels.slice(0, 14).map(l => <tr key={l.id}><td>{l.kind} <small className="t-muted">{l.tf}</small></td><td className="mono">{px(l.price, digits)}</td><td>{l.status}</td><td className="ps2-small">{l.basis}</td></tr>)}</tbody></table>
          <p className="ps2-small">{sp.rule}</p>
        </>}
      </Card>
      <Card id="momvol" title={`Momentum & volatility · ${TF_LABEL[tf]}`}>
        {!a.ok ? <p className="ps2-empty">UNAVAILABLE — {a.reason}</p> : <>
          <div className="ps2-pressure" role="img" aria-label={`Candle-based pressure estimate: buyers ${mv.buyers ?? 'N/A'}, sellers ${mv.sellers ?? 'N/A'}`}>
            <div className="b" style={{ width: (mv.buyers ?? 50) + '%' }}>{mv.buyers ?? 'N/A'}</div><div className="s">{mv.sellers ?? 'N/A'}</div>
          </div>
          <p className="ps2-small">Buying / selling pressure: <b>candle-based estimate</b> ({mv.side}) from {mv.components.length} indicator components — NOT exchange order flow or volume delta.</p>
          <dl className="ps2-kvs two">
            <KV k="RSI" v={num(mv.rsi, 1)} />
            <KV k="MACD histogram" v={px(mv.macdHist, digits + 1)} tone={mv.macdHist === null ? undefined : mv.macdHist >= 0 ? 'bull' : 'bear'} />
            <KV k="MACD state" v={mv.macdState} tone={dirTone(mv.macdState)} />
            <KV k="ATR" v={`${px(mv.atr, digits)} (${num(mv.atrPct, 3)}%)`} />
            <KV k="ATR percentile" v={mv.atrPctile === null ? 'N/A' : String(mv.atrPctile)} />
            <KV k="Volatility" v={`${mv.volClass} · ${mv.volTrend}`} />
            <KV k="Candle strength" v={mv.candleStrength === null ? 'N/A' : `${signed(mv.candleStrength * 100, 0)}% body/range`} tone={mv.candleStrength === null ? undefined : mv.candleStrength >= 0 ? 'bull' : 'bear'} />
            <KV k="Acceleration" v={mv.acceleration} />
            <KV k="Noise (1 − efficiency)" v={mv.noise === null ? 'N/A' : mv.noise.toFixed(2)} tone={mv.noise !== null && mv.noise > 0.7 ? 'warn' : undefined} note="0 = clean directional move, 1 = pure back-and-forth over 14 candles" />
            <KV k="Volume" v={mv.volume} />
          </dl>
          <p className="ps2-small">{mv.volWhy}</p>
          <table className="ps2-table compact"><thead><tr><th>Pressure component</th><th>Value</th><th>From</th></tr></thead><tbody>{mv.components.map(c => <tr key={c.name}><td>{c.name}</td><td className="mono">{signed(c.value, 2)}</td><td className="ps2-small">{c.detail}</td></tr>)}</tbody></table>
        </>}
      </Card>
    </div>
  );
}

/* ---------------- history ---------------- */
function HistoryTab({ snap, store, digits }: { snap: PsSnapshot; store: PsStore; digits: number }) {
  const [q, setQ] = useState('');
  const [dir, setDir] = useState<'ALL' | Direction>('ALL');
  const [sel, setSel] = useState<string[]>([]);
  const [confirm, setConfirm] = useState<'all' | 'sel' | null>(null);
  const now = snap.live?.now ?? Date.now();
  const list = snap.history.filter(h => (dir === 'ALL' || h.direction === dir) && (!q.trim() || `${h.symbol} ${h.direction} ${TF_LABEL[h.tf]} ${h.condition} ${h.htf} ${h.explanation.join(' ')} ${h.band ?? ''}`.toLowerCase().includes(q.trim().toLowerCase())));
  const pick = (id: string) => setSel(s => (s.includes(id) ? s.filter(x => x !== id) : [...s, id].slice(-2)));
  const cmp = sel.map(id => snap.history.find(h => h.id === id)).filter((h): h is HistEntry => !!h);
  return (
    <div className="ps2-grid">
      <Card id="history" title="Signal history" cls="ps2-wide" right={<span className="ps2-small">One entry per change of reading · stored in this browser</span>}>
        <div className="ps2-row">
          <input className="ps2-input" type="search" placeholder="Search instrument, direction, condition, explanation…" value={q} onChange={e => setQ(e.target.value)} aria-label="Search history" />
          <select className="ps2-input" value={dir} onChange={e => setDir(e.target.value as 'ALL' | Direction)} aria-label="Filter by direction">
            {['ALL', 'BUY', 'SELL', 'WAIT', 'INSUFFICIENT DATA'].map(d => <option key={d} value={d}>{d === 'ALL' ? 'All directions' : d}</option>)}
          </select>
          <span className="ps2-grow" />
          {confirm ? <span className="ps2-confirm" role="alert">Delete {confirm === 'all' ? `all ${snap.history.length}` : sel.length} entr{(confirm === 'all' ? snap.history.length : sel.length) === 1 ? 'y' : 'ies'}? This cannot be undone.
            <button type="button" className="ps2-btn danger" onClick={() => { store.deleteHistory(confirm === 'all' ? null : sel); setSel([]); setConfirm(null); }}>Confirm delete</button>
            <button type="button" className="ps2-btn ghost" onClick={() => setConfirm(null)}>Cancel</button></span>
            : <>
              <button type="button" className="ps2-btn ghost" disabled={!sel.length} onClick={() => setConfirm('sel')}>Delete selected…</button>
              <button type="button" className="ps2-btn ghost" disabled={!snap.history.length} onClick={() => setConfirm('all')}>Delete all…</button>
            </>}
        </div>
        {!list.length ? <p className="ps2-empty">{snap.history.length ? 'No entry matches the search.' : 'No signal recorded yet. Entries are added when the reading changes (BUY / SELL, and the WAIT that ends them).'}</p> :
          <div className="ps2-scroll"><table className="ps2-table">
            <thead><tr><th><span className="sr">Compare</span></th><th>Recorded</th><th>Instrument</th><th>TF</th><th>Direction</th><th>Confidence</th><th>EMA 20/50 strategy</th><th>Condition</th><th>Agreement</th><th>HTF</th><th>Quality</th><th>Explanation</th></tr></thead>
            <tbody>{list.slice(0, 200).map(h => (
              <tr key={h.id} className={sel.includes(h.id) ? 'sel' : undefined}>
                <td><input type="checkbox" checked={sel.includes(h.id)} onChange={() => pick(h.id)} aria-label={`Select ${h.symbol} ${h.direction} for comparison`} /></td>
                <td className="ps2-small">{when(h.at, now)}<br /><span className="t-muted">candle {candleTime(h.candleT, now)}</span></td>
                <td>{h.symbol}</td><td>{TF_LABEL[h.tf]}</td>
                <td className={'t-' + dirClass(h.direction)}><b>{h.direction}</b>{h.lean && h.direction === 'WAIT' ? <small> leans {h.lean}</small> : null}</td>
                <td className="mono">{h.confidence ?? 'N/A'}<small className="t-muted"> {h.band ?? ''}</small></td>
                <td className="ps2-small" title={h.maStrategy?.detail}>{h.maStrategy ? maStrategyText(h.maStrategy) : 'Not recorded'}</td>
                <td className="ps2-small">{h.condition}</td><td className="ps2-small">{h.agreement}</td><td className="ps2-small">{h.htf}</td><td>{h.quality}</td>
                <td className="ps2-small">{h.explanation[0] ?? ''}</td>
              </tr>))}</tbody>
          </table></div>}
        <p className="ps2-small">Select two entries to compare them. Engine and settings fingerprint are stored with each entry so a reading can be reproduced.</p>
      </Card>
      {cmp.length === 2 && <Compare a={cmp[0] as HistEntry} b={cmp[1] as HistEntry} digits={digits} now={now} />}
      <Card id="legacy" title="Classic Pro Scalper records" cls="ps2-wide" right={<Badge tone="muted">Read only</Badge>}>
        <p className="ps2-small">The classic view (one switch away) keeps its own browser records: {snap.legacy.audit.length} analysis events, {snap.legacy.paperOpen} open / {snap.legacy.paperSettled} settled paper setups. They are shown here unchanged and are never rewritten or deleted by this centre.</p>
        {snap.legacy.audit.length > 0 && <details><summary>Show classic analysis events</summary>
          <table className="ps2-table compact"><thead><tr><th>Recorded</th><th>Instrument</th><th>TF</th><th>Signal</th><th>Confidence</th><th>EMA 20/50 strategy</th><th>Note</th></tr></thead>
            <tbody>{snap.legacy.audit.slice(0, 50).map((x, i) => <tr key={i}><td className="ps2-small">{x.at}</td><td>{x.symbol}</td><td>{x.tf}</td><td>{x.signal}</td><td className="mono">{x.confidence ?? 'N/A'}</td><td className="ps2-small" title={x.maStrategy?.detail}>{x.maStrategy ? maStrategyText(x.maStrategy) : 'Not recorded'}</td><td className="ps2-small">{x.note}</td></tr>)}</tbody></table>
        </details>}
      </Card>
    </div>
  );
}

function Compare({ a, b, digits, now }: { a: HistEntry; b: HistEntry; digits: number; now: number }) {
  const row = (k: string, x: ReactNode, y: ReactNode) => <tr key={k}><th scope="row">{k}</th><td>{x}</td><td>{y}</td></tr>;
  const lv = (h: HistEntry) => (h.levels ? `${px(h.levels.entry, digits)} / ${px(h.levels.invalidation, digits)} / ${px(h.levels.t1, digits)} / ${px(h.levels.t2, digits)}` : 'N/A');
  return (
    <Card id="compare" title="Compare entries" cls="ps2-wide">
      <table className="ps2-table compact">
        <thead><tr><th /><th>{when(a.at, now)}</th><th>{when(b.at, now)}</th></tr></thead>
        <tbody>
          {row('Instrument / TF', `${a.symbol} ${TF_LABEL[a.tf]}`, `${b.symbol} ${TF_LABEL[b.tf]}`)}
          {row('Direction', a.direction, b.direction)}
          {row('Confidence', `${a.confidence ?? 'N/A'} ${a.band ?? ''}`, `${b.confidence ?? 'N/A'} ${b.band ?? ''}`)}
          {row('EMA 20/50 strategy', a.maStrategy ? maStrategyText(a.maStrategy) : 'Not recorded', b.maStrategy ? maStrategyText(b.maStrategy) : 'Not recorded')}
          {row('Close', px(a.close, digits), px(b.close, digits))}
          {row('Condition', a.condition, b.condition)}
          {row('Agreement', a.agreement, b.agreement)}
          {row('HTF', a.htf, b.htf)}
          {row('Quality', a.quality, b.quality)}
          {row('Entry / invalidation / 1R / 2R (hyp.)', lv(a), lv(b))}
          {FACTORS.map(f => { const x = a.factors.find(y => y.id === f), y = b.factors.find(z => z.id === f); return row(FACTOR_LABEL[f], x ? `${x.value === null ? 'N/A' : signed(x.value, 2)} → ${signed(x.points, 1)} pts` : 'N/A', y ? `${y.value === null ? 'N/A' : signed(y.value, 2)} → ${signed(y.points, 1)} pts` : 'N/A'); })}
          {row('Engine / settings', `${a.engine} · ${a.settings}`, `${b.engine} · ${b.settings}`)}
          {row('Explanation', <ul className="ps2-why">{a.explanation.map((x, i) => <li key={i}>{x}</li>)}</ul>, <ul className="ps2-why">{b.explanation.map((x, i) => <li key={i}>{x}</li>)}</ul>)}
        </tbody>
      </table>
    </Card>
  );
}

/* ---------------- settings ---------------- */
function NumIn({ label, value, onChange, step = 1, min, max, hint }: { label: string; value: number; onChange: (v: number) => void; step?: number; min?: number; max?: number; hint?: string }) {
  return <label className="ps2-num"><span>{label}</span><input type="number" value={Number.isFinite(value) ? value : ''} step={step} min={min} max={max} onChange={e => onChange(e.target.value === '' ? NaN : Number(e.target.value))} />{hint ? <small>{hint}</small> : null}</label>;
}
function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return <label className="ps2-check"><input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} />{label}</label>;
}

function SettingsTab({ snap, store }: { snap: PsSnapshot; store: PsStore }) {
  const [d, setD] = useState<PsSettings>(snap.settings);
  const [errs, setErrs] = useState<string[]>([]);
  const [saved, setSaved] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const dirty = JSON.stringify(d) !== JSON.stringify(snap.settings);
  const set = (p: Partial<PsSettings>) => { setD(x => ({ ...x, ...p })); setSaved(null); };
  const per = (k: keyof Periods, v: number) => set({ periods: { ...d.periods, [k]: v } });
  const w = (f: FactorId, v: number) => set({ confidence: { ...d.confidence, weights: { ...d.confidence.weights, [f]: v } } });
  const save = () => { const e = store.update(d); setErrs(e); setSaved(e.length ? null : `Saved ${new Date().toLocaleTimeString()} — the signal was recomputed with these settings.`); };
  const wsum = FACTORS.reduce((a, f) => a + (Number.isFinite(d.confidence.weights[f]) ? d.confidence.weights[f] : 0), 0);
  return (
    <div className="ps2-grid">
      <div className="ps2-wide ps2-row ps2-sticky">
        <button type="button" className="ps2-btn" disabled={!dirty} onClick={save}>Save settings</button>
        <button type="button" className="ps2-btn ghost" disabled={!dirty} onClick={() => { setD(snap.settings); setErrs([]); }}>Discard changes</button>
        {confirmReset ? <span className="ps2-confirm" role="alert">Reset every setting to the documented defaults?
          <button type="button" className="ps2-btn danger" onClick={() => { store.resetSettings(); setD({ ...DEFAULT_SETTINGS, mode: snap.settings.mode, symbol: snap.settings.symbol }); setConfirmReset(false); setErrs([]); setSaved('Defaults restored.'); }}>Confirm reset</button>
          <button type="button" className="ps2-btn ghost" onClick={() => setConfirmReset(false)}>Cancel</button></span>
          : <button type="button" className="ps2-btn ghost" onClick={() => setConfirmReset(true)}>Reset to defaults…</button>}
        <span className="ps2-small">{dirty ? 'Unsaved changes — nothing changes the strategy until you save.' : saved ?? 'Settings are validated and stored in this browser.'}</span>
      </div>
      {errs.length > 0 && <div className="ps2-wide ps2-errs" role="alert"><b>Not saved — fix these:</b><ul>{errs.map((e, i) => <li key={i}>{e}</li>)}</ul></div>}
      <Card id="set-general" title="Defaults & refresh">
        <label className="ps2-num"><span>Default instrument</span><select value={d.symbol} onChange={e => set({ symbol: e.target.value })}>{snap.instruments.map(i => <option key={i.symbol} value={i.symbol}>{i.symbol}</option>)}</select></label>
        <label className="ps2-num"><span>Default signal timeframe</span><select value={d.signalTf} onChange={e => set({ signalTf: e.target.value as PsSettings['signalTf'] })}>{SIGNAL_TFS.map(t => <option key={t} value={t}>{TF_LABEL[t]}</option>)}</select></label>
        <NumIn label="Refresh interval (s)" value={d.refreshSec} min={1} max={60} onChange={v => set({ refreshSec: v })} hint="How often live fields refresh. Candles are re-requested only when a newer candle can have closed." />
        <NumIn label="History entries kept" value={d.history.max} min={50} max={1000} onChange={v => set({ history: { ...d.history, max: v } })} />
        <Check label="Also record WAIT / INSUFFICIENT DATA changes" checked={d.history.recordWait} onChange={v => set({ history: { ...d.history, recordWait: v } })} />
      </Card>
      <Card id="set-board" title="Market direction board">
        <NumIn label="Clear-direction confidence" value={d.board.leanMin} min={10} max={90} onChange={v => set({ board: { ...d.board, leanMin: v } })} hint="When not every filter passes, a market shows LEANING BUY / SELL from this confidence; below it, WAIT. Confirmed BUY / SELL are unaffected." />
        <NumIn label="Candle requests per minute" value={d.board.budgetPerMin} min={2} max={60} onChange={v => set({ board: { ...d.board, budgetPerMin: v } })} hint="How fast the board reads other markets. Each market needs its signal, 15M and enabled higher-timeframe candles; cached candles are reused until a newer candle can have closed." />
      </Card>
      <Card id="set-periods" title="Indicator periods">
        <div className="ps2-form">{(Object.keys(PERIOD_RULES) as (keyof Periods)[]).map(k => <NumIn key={k} label={PERIOD_RULES[k].label} value={d.periods[k]} step={PERIOD_RULES[k].int ? 1 : 0.1} min={PERIOD_RULES[k].min} max={PERIOD_RULES[k].max} onChange={v => per(k, v)} />)}</div>
        <p className="ps2-small">EMA 9/20/50/100 and SMA 50/200 are fixed (the matrix compares them across timeframes). Trend, structure and volatility classes use the shared Market State thresholds.</p>
      </Card>
      <Card id="set-ema" title="EMA 200 filter">
        <label className="ps2-num"><span>Mode</span><select value={d.ema200.mode} onChange={e => set({ ema200: { ...d.ema200, mode: e.target.value as Ema200Mode } })}>{(Object.keys(EMA200_MODE_LABEL) as Ema200Mode[]).map(m => <option key={m} value={m}>{EMA200_MODE_LABEL[m]}</option>)}</select></label>
        <NumIn label="Period" value={d.ema200.period} min={50} max={400} onChange={v => set({ ema200: { ...d.ema200, period: v } })} />
        <NumIn label="NEAR band (ATR)" value={d.ema200.nearAtr} step={0.05} min={0} max={2} onChange={v => set({ ema200: { ...d.ema200, nearAtr: v } })} />
        <NumIn label="Confirmation closes" value={d.ema200.confirmBars} min={1} max={20} onChange={v => set({ ema200: { ...d.ema200, confirmBars: v } })} />
        <NumIn label="Slope lookback (candles)" value={d.ema200.slopeBars} min={2} max={50} onChange={v => set({ ema200: { ...d.ema200, slopeBars: v } })} />
      </Card>
      <Card id="set-rsi" title="RSI & PSAR">
        <div className="ps2-form">
          <NumIn label="RSI bullish from" value={d.rsi.bull} min={50} max={70} onChange={v => set({ rsi: { ...d.rsi, bull: v } })} />
          <NumIn label="RSI bearish below" value={d.rsi.bear} min={30} max={50} onChange={v => set({ rsi: { ...d.rsi, bear: v } })} />
          <NumIn label="RSI overbought" value={d.rsi.overbought} min={60} max={95} onChange={v => set({ rsi: { ...d.rsi, overbought: v } })} />
          <NumIn label="RSI oversold" value={d.rsi.oversold} min={5} max={40} onChange={v => set({ rsi: { ...d.rsi, oversold: v } })} />
          <NumIn label="PSAR acceleration step" value={d.psar.step} step={0.005} min={0.005} max={0.1} onChange={v => set({ psar: { ...d.psar, step: v } })} />
          <NumIn label="PSAR maximum" value={d.psar.max} step={0.01} min={0.05} max={0.5} onChange={v => set({ psar: { ...d.psar, max: v } })} />
          <NumIn label="PSAR confirmation candles" value={d.psar.confirmBars} min={1} max={10} onChange={v => set({ psar: { ...d.psar, confirmBars: v } })} />
          <NumIn label="PSAR whipsaw flips (20 candles)" value={d.psar.whipsawFlips} min={2} max={10} onChange={v => set({ psar: { ...d.psar, whipsawFlips: v } })} />
        </div>
      </Card>
      <Card id="set-conf" title="Confidence scoring">
        <div className="ps2-form">
          {FACTORS.map(f => <NumIn key={f} label={`${FACTOR_LABEL[f]} weight`} value={d.confidence.weights[f]} min={0} max={50} onChange={v => w(f, v)} />)}
        </div>
        <p className="ps2-small">Weights sum to {wsum} (documented default 100: 20/15/15/15/10/10/10/5). Scores are normalised over the weights that can be evaluated.</p>
        <div className="ps2-form">
          <NumIn label="Confidence threshold" value={d.confidence.threshold} min={40} max={100} onChange={v => set({ confidence: { ...d.confidence, threshold: v } })} />
          <NumIn label="Contradiction penalty (0–1)" value={d.confidence.penalty} step={0.05} min={0} max={1} onChange={v => set({ confidence: { ...d.confidence, penalty: v } })} />
          <NumIn label="Agreeing factors needed" value={d.confidence.minFactors} min={3} max={8} onChange={v => set({ confidence: { ...d.confidence, minFactors: v } })} />
          <NumIn label="Minimum evidence coverage (0.4–1)" value={d.confidence.minCoverage} step={0.05} min={0.4} max={1} onChange={v => set({ confidence: { ...d.confidence, minCoverage: v } })} />
        </div>
      </Card>
      <Card id="set-tf" title="Timeframe confirmation">
        <p className="ps2-small">Confirming higher timeframes (each must be available; 1M / 5M never represent the higher-timeframe bias):</p>
        <div className="ps2-row">{HTFS.map(h => <Check key={h} label={`${TF_LABEL[h]} · ${TF_ROLE[h]}`} checked={d.tfRules.htf[h]} onChange={v => set({ tfRules: { ...d.tfRules, htf: { ...d.tfRules.htf, [h]: v } } })} />)}</div>
        <Check label="Require higher-timeframe agreement" checked={d.tfRules.requireHtfAgreement} onChange={v => set({ tfRules: { ...d.tfRules, requireHtfAgreement: v } })} />
        <Check label="Require the 15M setup not to oppose" checked={d.tfRules.requireSetupAgreement} onChange={v => set({ tfRules: { ...d.tfRules, requireSetupAgreement: v } })} />
        <Check label="Require candle confirmation (body ≥ 30% in the direction)" checked={d.tfRules.requireCandle} onChange={v => set({ tfRules: { ...d.tfRules, requireCandle: v } })} />
      </Card>
      <Card id="set-filters" title="Volatility, spread & freshness filters">
        <Check label="Block EXTREME / ABNORMAL volatility" checked={d.volatility.blockExtreme} onChange={v => set({ volatility: { ...d.volatility, blockExtreme: v } })} />
        <Check label="Block VERY LOW volatility" checked={d.volatility.blockVeryLow} onChange={v => set({ volatility: { ...d.volatility, blockVeryLow: v } })} />
        <NumIn label="Maximum spread (ATR of the signal TF)" value={d.spread.maxAtr} step={0.05} min={0.01} max={2} onChange={v => set({ spread: { ...d.spread, maxAtr: v } })} />
        <Check label="Require a verified spread (WAIT without a two-sided quote)" checked={d.spread.requireVerified} onChange={v => set({ spread: { ...d.spread, requireVerified: v } })} />
        <Check label="Require a live or delayed price stream" checked={d.freshness.blockStaleQuote} onChange={v => set({ freshness: { blockStaleQuote: v } })} />
      </Card>
      <Card id="set-alerts" title="Alerts & hypothetical targets">
        <Check label="Notify on a new BUY / SELL (app notification policy)" checked={d.alerts.notify} onChange={v => set({ alerts: { ...d.alerts, notify: v } })} />
        <NumIn label="Notify from confidence" value={d.alerts.minConfidence} min={40} max={100} onChange={v => set({ alerts: { ...d.alerts, minConfidence: v } })} />
        <NumIn label="Scenario lot size" value={d.targets.lots} step={0.01} min={0.01} max={100} onChange={v => set({ targets: { ...d.targets, lots: v } })} />
        <NumIn label="Custom USD target" value={d.targets.custom} step={0.5} min={0.01} onChange={v => set({ targets: { ...d.targets, custom: v } })} />
        <NumIn label="ATR invalidation multiple" value={d.targets.atrStop} step={0.1} min={0.5} max={5} onChange={v => set({ targets: { ...d.targets, atrStop: v } })} />
        <NumIn label="Largest structural invalidation (ATR)" value={d.targets.maxStopAtr} step={0.5} min={1} max={10} onChange={v => set({ targets: { ...d.targets, maxStopAtr: v } })} />
        <p className="ps2-small">Notifications go through the app’s notification settings only; there is no Telegram, email or order path here.</p>
      </Card>
    </div>
  );
}

/* ---------------- method ---------------- */
function MethodTab({ st }: { st: PsSettings }) {
  return (
    <div className="ps2-grid">
      <Card id="method" title={`Method · ${PS_ENGINE}`} cls="ps2-wide">
        <dl className="ps2-method">{METHOD.map(m => <div key={m.name}><dt>{m.name}</dt><dd>{m.rule}</dd></div>)}</dl>
      </Card>
      <Card id="weights" title="Current weights & bands">
        <table className="ps2-table compact"><thead><tr><th>Factor</th><th>Weight</th><th>Default</th></tr></thead>
          <tbody>{FACTORS.map(f => <tr key={f}><td>{FACTOR_LABEL[f]}</td><td className="mono">{st.confidence.weights[f]}</td><td className="mono">{DEFAULT_SETTINGS.confidence.weights[f]}</td></tr>)}</tbody></table>
        <p className="ps2-small">{[90, 75, 60, 45, 20].map(x => `${x} → ${bandOf(x)}`).join(' · ')}</p>
      </Card>
      <Card id="safety" title="Safety">
        <ul className="ps2-why">
          <li>No order, bridge or broker function exists in this module; hypothetical levels are arithmetic shown on the page.</li>
          <li>WAIT is a valid result. A BUY / SELL needs {st.confidence.minFactors}+ agreeing factors on two or more timeframes — never a single indicator flip.</li>
          <li>Missing or stale data gives WAIT or INSUFFICIENT DATA; values that cannot be computed show N/A.</li>
          <li>Pressure is a candle-based estimate, not order flow. Confidence is not a probability.</li>
        </ul>
      </Card>
    </div>
  );
}
