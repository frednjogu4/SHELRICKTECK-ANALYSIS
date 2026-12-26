/*
 * SETTINGS & AUTOMATION CENTRE — the single configuration of the paper
 * simulation, the market scanner, the multi-timeframe signal engine and the
 * paper automation, plus the real-state status monitor and the emergency stop.
 *
 * Paper only: every automated action is a simulated position in the paper
 * ledger. This module imports no bridge, broker or order code.
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import type React from 'react';
import {
  CATEGORIES, DOLLAR_PRESETS, INDICATOR_LABEL, MANUAL_TFS, SIGNAL_TF_LABEL, SIGNAL_TFS, STRATEGY_LABEL,
  type IndicatorId, type SignalTf, type StrategyMode
} from '../paper/config.ts';
import type { ScanRow } from '../paper/automation.ts';
import type { TfSignal } from '../paper/signals.ts';
import { SIGNAL_METHOD } from '../paper/signals.ts';
import { PAPER_NOTICE } from '../paper/types.ts';
import { ago, download, fin, PaperBadge, Pill, px, stateTone, when } from '../paper/ui.tsx';
import { SC_SECTIONS, type ScSection, type ScSnap, type ScStore } from './store.ts';
/* MEGA PRO phase 2: the ONE risk policy, read at build time from the bridge policy files (JSON only;
   no network, no bridge or order code). Read-only here: it is changed only in the PC-local app. */
import { riskPolicyView } from '../../server/lib/riskpolicy.js';

export interface ScNav { manual(symbol: string | null): void; security(): void; connections(): void }

/* ---------- generic path helpers (typed at the call sites) ---------- */
type Path = readonly string[];
function getIn(o: unknown, p: Path): unknown { let v: unknown = o; for (const k of p) v = v && typeof v === 'object' ? (v as Record<string, unknown>)[k] : undefined; return v; }
function setIn<T>(o: T, p: Path, val: unknown): T {
  if (!p.length) return val as T;
  const [k, ...rest] = p as [string, ...string[]];
  const cur = (o as Record<string, unknown>)[k];
  return { ...(o as object), [k]: setIn(cur, rest, val) } as T;
}

export function SettingsCentre({ store, nav }: { store: ScStore; nav: ScNav }) {
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot);
  return (
    <div className="sc" data-paper-centre="settings">
      <header className="sc-head">
        <div className="sc-title"><h2>SETTINGS &amp; AUTOMATION CENTRE</h2><PaperBadge big /></div>
        <p className="pp-note">{PAPER_NOTICE} One central configuration: the scanner, the signal engine, paper automation and the Manual Trading Centre read it; every change is validated and recorded.</p>
        <Emergency snap={snap} store={store} />
        <StatusStrip snap={snap} />
        {snap.loadNote && <div className="pp-warn" role="status">{snap.loadNote}</div>}
      </header>
      <div className="sc-body">
        <nav className="sc-nav" aria-label="Settings sections">
          {SC_SECTIONS.map(([id, label]) => <button key={id} type="button" className={`sc-navbtn${snap.section === id ? ' on' : ''}`} aria-current={snap.section === id ? 'page' : undefined} onClick={() => store.setSection(id)}>{label}</button>)}
        </nav>
        <div className="sc-content">
          <PaperSection snap={snap} store={store} nav={nav} />
        </div>
      </div>
      {snap.flash && <div className={`pp-flash ${snap.flash.tone}`} role="status" aria-live="polite">{snap.flash.text}</div>}
    </div>
  );
}

export function PaperSection({ snap, store, nav }: { snap: ScSnap; store: ScStore; nav: ScNav }) {
  const s: ScSection = snap.section;
  switch (s) {
    case 'general': return <General snap={snap} store={store} />;
    case 'marketData': return <MarketData snap={snap} store={store} />;
    case 'scanner': return <Scanner snap={snap} store={store} />;
    case 'mtf': return <MtfSignals snap={snap} store={store} />;
    case 'indicators': return <Indicators snap={snap} store={store} />;
    case 'confidence': return <Confidence snap={snap} store={store} />;
    case 'strategy': return <Strategy snap={snap} store={store} />;
    case 'automation': return <Automation snap={snap} store={store} />;
    case 'sltp': return <SlTp snap={snap} store={store} />;
    case 'targets': return <Targets snap={snap} store={store} />;
    case 'notifications': return <Notifications snap={snap} store={store} />;
    case 'monitoring': return <Monitoring snap={snap} store={store} nav={nav} />;
    case 'security': return <Security snap={snap} nav={nav} />;
    case 'riskLimits': return <RiskLimits />;
    case 'history': return <AutoHistory snap={snap} store={store} />;
    case 'backup': return <Backup snap={snap} store={store} />;
  }
}

/* ---------- field controls ---------- */
function Toggle({ snap, store, path, label, hint, disabled }: { snap: ScSnap; store: ScStore; path: Path; label: string; hint?: string; disabled?: boolean }) {
  const on = getIn(snap.cfg, path) === true;
  return (
    <label className="sc-toggle">
      <input type="checkbox" role="switch" checked={on} disabled={disabled} aria-checked={on} onChange={e => store.save(c => setIn(c, path, e.target.checked), label)} />
      <span><b>{label}</b><Pill t={on ? 'good' : ''}>{on ? 'ON' : 'OFF'}</Pill>{hint && <small>{hint}</small>}</span>
    </label>
  );
}
function NumField({ snap, store, path, label, step, unit, hint }: { snap: ScSnap; store: ScStore; path: Path; label: string; step?: number; unit?: string; hint?: string }) {
  const v = getIn(snap.cfg, path);
  const [text, setText] = useState(String(v));
  useEffect(() => { setText(String(v)); }, [v]);
  const commit = () => { const n = Number(text); if (String(n) === String(v)) return; if (!text.trim() || !Number.isFinite(n) || !store.save(c => setIn(c, path, n), label)) setText(String(v)); };
  return (
    <label className="pp-field"><span>{label}{unit ? ` (${unit})` : ''}</span>
      <input inputMode="decimal" step={step} value={text} onChange={e => setText(e.target.value)} onBlur={commit} onKeyDown={e => { if (e.key === 'Enter') commit(); }} />
      {hint && <small className="pp-note">{hint}</small>}
    </label>
  );
}
function Choice<T extends string | number>({ snap, store, path, label, options }: { snap: ScSnap; store: ScStore; path: Path; label: string; options: readonly (readonly [T, string])[] }) {
  const v = getIn(snap.cfg, path) as T;
  return (
    <label className="pp-field"><span>{label}</span>
      <select value={String(v)} onChange={e => { const o = options.find(x => String(x[0]) === e.target.value); if (o) store.save(c => setIn(c, path, o[0]), label); }}>
        {options.map(([k, l]) => <option key={String(k)} value={String(k)}>{l}</option>)}
      </select>
    </label>
  );
}
function Card({ title, children, right }: { title: string; children: React.ReactNode; right?: React.ReactNode }) {
  return <section className="pp-card sc-card"><h3>{title}<span className="grow" />{right}</h3>{children}</section>;
}

/* ---------- emergency stop & status ---------- */
export function Emergency({ snap, store }: { snap: ScSnap; store: ScStore }) {
  const em = snap.cfg.automation.emergency;
  const [confirm, setConfirm] = useState(false);
  if (em.active) return (
    <div className="sc-emergency active" role="alert">
      <b>EMERGENCY STOP ACTIVE</b> since {when(em.at, snap.cfg)} — {em.reason}. Scanning and paper entries are halted.
      <button type="button" className="pp-btn" onClick={() => store.clearEmergency()}>Clear emergency stop</button>
    </div>
  );
  return (
    <div className="sc-emergency">
      {!confirm
        ? <button type="button" className="pp-btn danger sc-estop" onClick={() => setConfirm(true)}>■ Emergency stop</button>
        : <span className="pp-row"><span>Halt scanning and paper automation, and end all automated paper positions at verified prices?</span>
            <button type="button" className="pp-btn danger" onClick={() => { setConfirm(false); store.emergencyStop('Emergency stop from the Settings & Automation Centre'); }}>Confirm emergency stop</button>
            <button type="button" className="pp-btn" onClick={() => setConfirm(false)}>Keep running</button></span>}
      <span className="pp-note">Halts the paper scanner and paper automation instantly. It does not touch any broker account (there is no broker path here).</span>
    </div>
  );
}
export function StatusStrip({ snap }: { snap: ScSnap }) {
  const s = snap.status;
  const items: [string, string][] = [
    ['Scanner', s.scanner], ['Signal engine', s.signalEngine], ['Technical analysis', s.technical], ['MTF signals', s.mtf], ['Paper automation', s.paper],
    ['Simulated SL', s.sl], ['Simulated TP', s.tp], ['Notifications', s.notifications], ['Market data', s.feed]
  ];
  return (
    <div className="sc-status" aria-label="Status monitor">
      {items.map(([k, v]) => <div key={k} className="sc-st"><small>{k}</small><Pill t={stateTone(v)}>{v}</Pill></div>)}
      <div className="sc-st"><small>Last scan</small><b>{ago(s.lastScan, snap.now)}</b></div>
      <div className="sc-st"><small>Last signal</small><b>{s.lastSignal ? `${s.lastSignal.signal} ${s.lastSignal.symbol} ${SIGNAL_TF_LABEL[s.lastSignal.tf]} · ${ago(s.lastSignal.at, snap.now)}` : 'none'}</b></div>
      <div className="sc-st"><small>Last paper position</small><b>{s.lastPosition ? `${s.lastPosition.dir === 'BUY' ? 'Long' : 'Short'} ${s.lastPosition.symbol} · ${ago(s.lastPosition.at, snap.now)}` : 'none'}</b></div>
      <div className="sc-st wide"><small>Simulation</small><b>{s.simulation}</b></div>
    </div>
  );
}

/* ---------- sections ---------- */
function General({ snap, store }: { snap: ScSnap; store: ScStore }) {
  const insts = store.hub.instruments();
  return (
    <Card title="General">
      <div className="pp-grid3">
        <Choice snap={snap} store={store} path={['general', 'timeDisplay']} label="Times shown in" options={[['local', 'Device local time'], ['utc', 'UTC']]} />
        <Choice snap={snap} store={store} path={['general', 'density']} label="Display density" options={[['comfortable', 'Comfortable'], ['compact', 'Compact']]} />
        <Choice snap={snap} store={store} path={['general', 'defaultInstrument']} label="Default instrument (Manual Trading Centre)" options={insts.map(i => [i.id, `${i.id} · ${i.name}`] as const)} />
        <Choice snap={snap} store={store} path={['general', 'defaultTimeframe']} label="Default timeframe" options={MANUAL_TFS.map(t => [t, t] as const)} />
      </div>
      <p className="pp-note">App sign-in, broker connections and account protections are separate and unchanged (Connections &amp; tools, Security). This centre configures analysis and the paper simulation only.</p>
    </Card>
  );
}
function MarketData({ snap, store }: { snap: ScSnap; store: ScStore }) {
  return (
    <Card title="Market data">
      <div className="pp-grid3">
        <Choice snap={snap} store={store} path={['marketData', 'source']} label="Candle source" options={[['auto', 'Automatic (app history, else MT5 bridge)'], ['app', 'App history only'], ['mt5', 'MT5 bridge only (PC app)']]} />
        <NumField snap={snap} store={store} path={['marketData', 'staleMultiplier']} label="Stale after" unit="× the timeframe period" hint="2–10. A signal on stale candles is always WAIT." />
        <Choice snap={snap} store={store} path={['marketData', 'historyBars']} label="Candles read per timeframe" options={[[300, '300'], [500, '500'], [1000, '1000']]} />
      </div>
      <p className="pp-note">Feed now: <Pill t={stateTone(snap.status.feed)}>{snap.status.feed}</Pill> · {snap.status.budget}. Delayed or cached data is never labelled live; missing data shows N/A.</p>
    </Card>
  );
}
function Scanner({ snap, store }: { snap: ScSnap; store: ScStore }) {
  const c = snap.cfg.scanner, insts = store.hub.instruments();
  const visible = insts.filter(i => c.categories.length === 0 || (c.categories as readonly string[]).includes(i.group));
  const toggleInst = (id: string) => store.save(x => ({ ...x, scanner: { ...x.scanner, instruments: x.scanner.instruments.includes(id) ? x.scanner.instruments.filter(s => s !== id) : [...x.scanner.instruments, id].slice(0, 8) } }), 'Scanner instruments');
  const toggleCat = (g: string) => store.save(x => ({ ...x, scanner: { ...x.scanner, categories: (x.scanner.categories as readonly string[]).includes(g) ? x.scanner.categories.filter(k => k !== g) : [...x.scanner.categories, g as typeof CATEGORIES[number]] } }), 'Scanner categories');
  return (
    <>
      <Card title="Market scanner" right={<span className="pp-row">
        <button type="button" className="pp-btn sm" disabled={!c.enabled || c.paused} onClick={() => store.save(x => ({ ...x, scanner: { ...x.scanner, paused: true } }), 'Scanner paused')}>Pause</button>
        <button type="button" className="pp-btn sm" disabled={!c.enabled || !c.paused} onClick={() => store.save(x => ({ ...x, scanner: { ...x.scanner, paused: false } }), 'Scanner resumed')}>Resume</button>
        <button type="button" className="pp-btn sm" disabled={!c.enabled} onClick={() => store.scanNow()}>Scan now</button></span>}>
        <div className="sc-toggles">
          <Toggle snap={snap} store={store} path={['scanner', 'enabled']} label="Scanner" hint="Reads candles for the chosen instruments while the app is open and visible." />
          <Toggle snap={snap} store={store} path={['scanner', 'technical']} label="Technical analysis" />
          <Toggle snap={snap} store={store} path={['scanner', 'mtf']} label="Multi-timeframe analysis" />
          <Toggle snap={snap} store={store} path={['scanner', 'notify']} label="Signal notifications" />
        </div>
        <div className="pp-grid3">
          <NumField snap={snap} store={store} path={['scanner', 'intervalSec']} label="Scan interval" unit="seconds" hint="60–3600; requests stay within the app's history budget." />
          <NumField snap={snap} store={store} path={['scanner', 'minConfidence']} label="Minimum confidence" unit="%" hint="50–100. Below it a signal never opens a paper position." />
        </div>
        <div className="sc-sub">Categories</div>
        <div className="pp-row">{CATEGORIES.map(g => <button key={g} type="button" className={`pp-btn sm${(c.categories as readonly string[]).includes(g) ? ' on' : ''}`} aria-pressed={(c.categories as readonly string[]).includes(g)} onClick={() => toggleCat(g)}>{g}</button>)}</div>
        <div className="sc-sub">Instruments ({c.instruments.length} / 8)</div>
        <div className="pp-row">{visible.map(i => <button key={i.id} type="button" className={`pp-btn sm${c.instruments.includes(i.id) ? ' on' : ''}`} aria-pressed={c.instruments.includes(i.id)} title={i.appCandles ? 'Public candle history available' : 'Needs the MT5 bridge for candles'} onClick={() => toggleInst(i.id)}>{i.id}{i.appCandles ? '' : ' (MT5)'}</button>)}</div>
      </Card>
      <ScanTable snap={snap} store={store} />
    </>
  );
}
function ScanTable({ snap, store, nav }: { snap: ScSnap; store: ScStore; nav?: ScNav }) {
  const [open, setOpen] = useState<string | null>(null);
  const inst = (id: string) => store.hub.inst(id);
  return (
    <Card title="Scanner results" right={<Pill t={snap.status.scanning ? 'warn' : ''}>{snap.status.scanning ? 'SCANNING' : 'IDLE'}</Pill>}>
      {snap.rows.length ? (
        <div className="pp-scroll"><table className="pp-table">
          <thead><tr><th>Instrument</th><th>Price</th><th>Last scan</th><th>Trend</th><th>Signal ({SIGNAL_TF_LABEL[snap.cfg.strategy.entryTf]})</th><th>Confidence</th><th>Freshness</th><th>Status</th><th>Entry check</th></tr></thead>
          <tbody>{snap.rows.map(r => {
            const failed = r.entryCheck.find(x => !x.ok), d = inst(r.symbol)?.digits ?? 5;
            return [
              <tr key={r.symbol}>
                <td><button type="button" className="sc-link" onClick={() => { store.setFocus(r.symbol); store.setSection('mtf'); }}>{r.symbol}</button></td>
                <td title={r.priceState}>{px(r.price, d)} <Pill t={stateTone(r.priceState)}>{r.priceState}</Pill></td>
                <td>{ago(r.lastScan, snap.now)}</td>
                <td className={r.trend === 'BULLISH' ? 'good' : r.trend === 'BEARISH' ? 'bad' : ''}>{r.trend}</td>
                <td className={r.signal?.signal === 'BUY' ? 'good' : r.signal?.signal === 'SELL' ? 'bad' : 'warn'}>{r.signal?.signal ?? 'N/A'}</td>
                <td>{r.signal?.confidence !== null && r.signal?.confidence !== undefined ? `${r.signal.confidence} % · ${r.signal.band}` : 'N/A'}</td>
                <td><Pill t={stateTone(r.freshness)}>{r.freshness}</Pill></td>
                <td><Pill t={stateTone(r.status)}>{r.status}</Pill>{r.note && <div className="pp-note">{r.note}</div>}</td>
                <td>{r.entryCheck.length ? <button type="button" className="sc-link" aria-expanded={open === r.symbol} onClick={() => setOpen(open === r.symbol ? null : r.symbol)}>{failed ? `✕ ${failed.step}` : '✓ all checks passed'}</button> : '—'}</td>
              </tr>,
              open === r.symbol ? <tr key={r.symbol + '-c'}><td colSpan={9}><ul className="sc-checks">{r.entryCheck.map((x, i) => <li key={i} className={x.ok ? 'good' : 'bad'}>{x.ok ? '✓' : '✕'} <b>{x.step}</b> — {x.detail}</li>)}</ul>{nav && <button type="button" className="pp-btn sm" onClick={() => nav.manual(r.symbol)}>Open in Manual Trading Centre</button>}</td></tr> : null
            ];
          })}</tbody>
        </table></div>
      ) : <div className="pp-empty">Choose instruments in Scanner.</div>}
      <p className="pp-note">Signals are computed only from verified closed candles; stale or missing data gives WAIT. An automated paper entry needs every check, including a LIVE quote.</p>
    </Card>
  );
}
function MtfSignals({ snap, store }: { snap: ScSnap; store: ScStore }) {
  const focus = snap.focus && snap.rows.some(r => r.symbol === snap.focus) ? snap.focus : snap.rows[0]?.symbol ?? null;
  const row: ScanRow | undefined = snap.rows.find(r => r.symbol === focus);
  const d = focus ? store.hub.inst(focus)?.digits ?? 5 : 5;
  const [detail, setDetail] = useState<SignalTf | null>(null);
  return (
    <>
      <Card title="Timeframes and thresholds">
        <div className="pp-scroll"><table className="pp-table"><thead><tr><th>Timeframe</th><th>Enabled</th><th>Minimum confidence (%)</th></tr></thead>
          <tbody>{SIGNAL_TFS.map(tf => <tr key={tf}><td>{SIGNAL_TF_LABEL[tf]}</td>
            <td><Toggle snap={snap} store={store} path={['timeframes', tf, 'enabled']} label={SIGNAL_TF_LABEL[tf]} /></td>
            <td><NumField snap={snap} store={store} path={['timeframes', tf, 'minConfidence']} label={`${SIGNAL_TF_LABEL[tf]} threshold`} /></td></tr>)}</tbody></table></div>
        <p className="pp-note">Each timeframe is analysed independently on its own closed candles (2H is built from closed 1H candles). Conflicts are shown, never forced to agree; 1M never overrides higher-timeframe structure.</p>
      </Card>
      <Card title={`Signals · ${focus ?? 'no instrument'}`} right={<select aria-label="Instrument" value={focus ?? ''} onChange={e => store.setFocus(e.target.value)}>{snap.rows.map(r => <option key={r.symbol} value={r.symbol}>{r.symbol}</option>)}</select>}>
        {row && Object.keys(row.tfs).length ? (
          <>
            <div className="pp-scroll"><table className="pp-table">
              <thead><tr><th>TF</th><th>Signal</th><th>Strength</th><th>Confidence</th><th>Trend</th><th>Indicators</th><th>Support / resistance</th><th>Candle closed</th><th>Valid until</th><th>Data</th><th /></tr></thead>
              <tbody>{SIGNAL_TFS.map(tf => { const s: TfSignal | undefined = row.tfs[tf]; if (!s) return <tr key={tf}><td>{SIGNAL_TF_LABEL[tf]}</td><td colSpan={10} className="pp-note">{snap.cfg.timeframes[tf].enabled ? 'Not read in this scan.' : 'Disabled.'}</td></tr>;
                return <tr key={tf}>
                  <td>{SIGNAL_TF_LABEL[tf]}</td><td className={s.signal === 'BUY' ? 'good' : s.signal === 'SELL' ? 'bad' : 'warn'}>{s.signal}</td>
                  <td>{s.strength === null ? 'N/A' : `${s.strength} / 100`}</td><td>{s.confidence === null ? 'N/A' : `${s.confidence} % · ${s.band}`}</td>
                  <td>{s.trend}</td><td>{s.bull}▲ {s.bear}▼ of {s.voted} · agreement {s.agreement ?? 'N/A'} %</td>
                  <td>{px(s.support, d)} / {px(s.resistance, d)}</td><td>{s.lastClosedT ? when(s.lastClosedT * 1000, snap.cfg) : 'N/A'}</td><td>{s.nextReviewT ? when(s.nextReviewT * 1000, snap.cfg) : 'N/A'}</td>
                  <td><Pill t={stateTone(s.quality)}>{s.quality}</Pill></td>
                  <td><button type="button" className="sc-link" onClick={() => setDetail(detail === tf ? null : tf)}>{detail === tf ? 'Hide' : 'Why'}</button></td>
                </tr>; })}</tbody>
            </table></div>
            <p className="pp-note">Alignment: <b>{row.alignment.text}</b></p>
            {detail && row.tfs[detail] && <Contributors s={row.tfs[detail] as TfSignal} />}
          </>
        ) : <div className="pp-empty">{snap.cfg.scanner.enabled ? 'No scan results yet for this instrument.' : 'Enable the scanner to compute signals.'}</div>}
        <p className="pp-note">{SIGNAL_METHOD}</p>
      </Card>
    </>
  );
}
function Contributors({ s }: { s: TfSignal }) {
  return (
    <div className="sc-contrib">
      <b>{SIGNAL_TF_LABEL[s.tf as SignalTf] ?? s.tf}: contributing indicators</b> · data quality <Pill t={stateTone(s.quality)}>{s.quality}</Pill> {s.qualityNote}
      <ul>{s.contributors.map(c => <li key={c.id} className={c.vote === 1 ? 'good' : c.vote === -1 ? 'bad' : ''}><b>{c.label}</b> {c.vote === null ? '(no data — does not vote)' : c.vote === 1 ? 'bullish' : c.vote === -1 ? 'bearish' : 'neutral'} · {c.value} — {c.why}</li>)}</ul>
      {s.reasons.length > 0 && <p className="pp-note">{s.reasons.join(' ')}</p>}
    </div>
  );
}
function Indicators({ snap, store }: { snap: ScSnap; store: ScStore }) {
  const ids = Object.keys(INDICATOR_LABEL) as IndicatorId[];
  const params: Partial<Record<IndicatorId, [string, string][]>> = {
    sma: [['period', 'Period']], rsi: [['period', 'Period'], ['overbought', 'Overbought'], ['oversold', 'Oversold']], macd: [['fast', 'Fast'], ['slow', 'Slow'], ['signal', 'Signal']],
    bollinger: [['period', 'Period'], ['k', 'Deviations']], atr: [['period', 'Period']], adx: [['period', 'Period'], ['trendMin', 'Trend minimum']], stochastic: [['k', '%K'], ['d', '%D'], ['smooth', 'Smoothing']],
    psar: [['step', 'Step'], ['max', 'Maximum']], volume: [['period', 'Average period']], supportResistance: [['lookback', 'Lookback']], breakout: [['lookback', 'Lookback']]
  };
  const ema = snap.cfg.indicators.ema.periods;
  return (
    <Card title="Indicators">
      <div className="sc-ind">
        {ids.map(id => (
          <div key={id} className="sc-indrow">
            <Toggle snap={snap} store={store} path={['indicators', id, 'enabled']} label={INDICATOR_LABEL[id]} />
            <div className="pp-row">
              {id === 'ema' && ema.map((p, i) => <EmaField key={i} i={i} p={p} store={store} />)}
              {(params[id] ?? []).map(([k, l]) => <NumField key={k} snap={snap} store={store} path={['indicators', id, k]} label={l} />)}
            </div>
          </div>
        ))}
      </div>
      <p className="pp-note">Each signal lists the indicators that contributed, the agreement % and the data quality (VALID / STALE / UNAVAILABLE). Volume votes only when the provider sends volume. Confidence is not a probability of profit.</p>
    </Card>
  );
}
function EmaField({ i, p, store }: { i: number; p: number; store: ScStore }) {
  const [t, setT] = useState(String(p));
  useEffect(() => { setT(String(p)); }, [p]);
  const commit = () => { const n = Number(t); if (n === p) return; if (!store.save(c => ({ ...c, indicators: { ...c.indicators, ema: { ...c.indicators.ema, periods: c.indicators.ema.periods.map((x, k) => (k === i ? n : x)) } } }), 'EMA period')) setT(String(p)); };
  return <label className="pp-field"><span>EMA {i + 1}</span><input inputMode="numeric" value={t} onChange={e => setT(e.target.value)} onBlur={commit} onKeyDown={e => { if (e.key === 'Enter') commit(); }} /></label>;
}
function Confidence({ snap, store }: { snap: ScSnap; store: ScStore }) {
  const b = snap.cfg.confidence.bands;
  return (
    <Card title="Confidence">
      <div className="pp-scroll"><table className="pp-table"><thead><tr><th>Band</th><th>From (%)</th><th>To (%)</th></tr></thead>
        <tbody>{b.map((x, i) => <tr key={x.label}><td>{x.label}</td><td><BandField i={i} v={x.min} store={store} /></td><td>{i < b.length - 1 ? (b[i + 1] as { min: number }).min - 1 : 100}</td></tr>)}</tbody></table></div>
      <div className="pp-grid3">
        <NumField snap={snap} store={store} path={['confidence', 'minAgreement']} label="Minimum agreement" unit="%" hint="Below it the signal is WAIT (evidence conflicts)." />
        <NumField snap={snap} store={store} path={['confidence', 'minIndicators']} label="Minimum voting indicators" hint="Below it the signal is WAIT (confirmation missing)." />
      </div>
      <p className="pp-note">Per-timeframe thresholds are under MTF signals. WAIT whenever evidence conflicts, data is stale, confirmation is missing or conditions are unclear. Confidence classifies the evidence; it is not a probability of profit.</p>
    </Card>
  );
}
function BandField({ i, v, store }: { i: number; v: number; store: ScStore }) {
  const [t, setT] = useState(String(v));
  useEffect(() => { setT(String(v)); }, [v]);
  const commit = () => { const n = Number(t); if (n === v) return; if (!store.save(c => ({ ...c, confidence: { ...c.confidence, bands: c.confidence.bands.map((x, k) => (k === i ? { ...x, min: n } : x)) } }), 'Confidence band')) setT(String(v)); };
  return <input className="sc-inline" inputMode="numeric" aria-label={`Band ${i + 1} start`} value={t} onChange={e => setT(e.target.value)} onBlur={commit} onKeyDown={e => { if (e.key === 'Enter') commit(); }} />;
}
function Strategy({ snap, store }: { snap: ScSnap; store: ScStore }) {
  const tfs = SIGNAL_TFS.map(t => [t, SIGNAL_TF_LABEL[t]] as const);
  return (
    <Card title="Strategy">
      <div className="pp-grid3">
        <Choice snap={snap} store={store} path={['strategy', 'mode']} label="Strategy" options={(Object.keys(STRATEGY_LABEL) as StrategyMode[]).map(m => [m, STRATEGY_LABEL[m]] as const)} />
        <Choice snap={snap} store={store} path={['strategy', 'entryTf']} label="Entry timeframe" options={tfs} />
        <Choice snap={snap} store={store} path={['strategy', 'alignTf']} label="Alignment timeframe" options={tfs} />
      </div>
      <Toggle snap={snap} store={store} path={['strategy', 'requireAlignment']} label="Require higher-timeframe alignment" hint="The alignment timeframe's trend must match the direction." />
      <ul className="pp-note">
        <li><b>{STRATEGY_LABEL.trend}</b>: a validated signal in the direction of the aligned trend.</li>
        <li><b>{STRATEGY_LABEL.breakout}</b>: additionally needs a breakout and retest in the signal direction.</li>
        <li><b>{STRATEGY_LABEL.reversal}</b>: additionally needs a recent CHOCH in the signal direction.</li>
      </ul>
    </Card>
  );
}
function Automation({ snap, store }: { snap: ScSnap; store: ScStore }) {
  const em = snap.cfg.automation.emergency.active;
  return (
    <Card title="Paper-trading automation" right={<PaperBadge />}>
      <div className="pp-warn">Simulated only: automated entries are virtual positions in the paper ledger with a simulated stop loss and take profit. No order is sent to any broker.</div>
      <div className="sc-toggles">
        <Toggle snap={snap} store={store} path={['automation', 'enabled']} label="Paper automation" disabled={em} hint={em ? 'Clear the emergency stop first.' : 'Needs an enabled simulated SL and TP.'} />
        <Toggle snap={snap} store={store} path={['automation', 'signals']} label="Automatic signal generation" />
        <Toggle snap={snap} store={store} path={['automation', 'buy']} label="Simulated long entries" />
        <Toggle snap={snap} store={store} path={['automation', 'sell']} label="Simulated short entries" />
        <Toggle snap={snap} store={store} path={['automation', 'monitor']} label="Position monitoring" hint="Marks automated paper positions on verified quotes." />
        <Toggle snap={snap} store={store} path={['automation', 'autoTp']} label="Automatic take profit (simulated)" />
        <Toggle snap={snap} store={store} path={['automation', 'autoSl']} label="Automatic stop loss (simulated)" />
        <Toggle snap={snap} store={store} path={['automation', 'paused']} label="Pause paper automation" />
      </div>
      <div className="pp-grid3">
        <NumField snap={snap} store={store} path={['automation', 'lots']} label="Size per paper position" unit="lots" />
        <NumField snap={snap} store={store} path={['automation', 'maxOpen']} label="Maximum open automated positions" hint="1–10" />
        <NumField snap={snap} store={store} path={['automation', 'cooldownMin']} label="Cool-down per instrument" unit="minutes" />
        <NumField snap={snap} store={store} path={['automation', 'expiryHours']} label="Expiry" unit="hours" />
      </div>
      <ol className="pp-note">
        <li>Validated, current signal on the entry timeframe ({SIGNAL_TF_LABEL[snap.cfg.strategy.entryTf]}).</li>
        <li>Timeframe enabled; confidence ≥ the timeframe threshold and the scanner minimum.</li>
        <li>Simulation rules: side enabled, strategy gate, alignment, open-position limit, one position per instrument, cool-down.</li>
        <li>A LIVE verified quote (a delayed quote never opens an automated entry).</li>
        <li>Simulated SL / TP computed and validated against price precision; the ledger refuses a second entry from the same signal event.</li>
        <li>Monitoring closes at the target, the stop or expiry; the result (net of assumed costs) is recorded and you are notified.</li>
      </ol>
    </Card>
  );
}
function SlTp({ snap, store }: { snap: ScSnap; store: ScStore }) {
  const sl = snap.cfg.sltp.sl, tp = snap.cfg.sltp.tp;
  return (
    <>
      <Card title="Simulated stop loss">
        <Toggle snap={snap} store={store} path={['sltp', 'sl', 'enabled']} label="Simulated stop loss" />
        <div className="pp-grid3">
          <Choice snap={snap} store={store} path={['sltp', 'sl', 'mode']} label="Method" options={[['atr', 'ATR multiple'], ['fixed', 'Fixed pips'], ['percent', 'Percentage'], ['strategy', 'Beyond support / resistance'], ['dollar', 'Dollar amount']]} />
          {sl.mode === 'atr' && <NumField snap={snap} store={store} path={['sltp', 'sl', 'atrMult']} label="ATR multiple" />}
          {sl.mode === 'fixed' && <NumField snap={snap} store={store} path={['sltp', 'sl', 'fixedPips']} label="Distance" unit="pips" />}
          {sl.mode === 'percent' && <NumField snap={snap} store={store} path={['sltp', 'sl', 'percent']} label="Distance" unit="%" />}
          {sl.mode === 'dollar' && <NumField snap={snap} store={store} path={['sltp', 'sl', 'dollar']} label="Maximum simulated loss" unit="USD, after costs" />}
        </div>
      </Card>
      <Card title="Simulated take profit">
        <Toggle snap={snap} store={store} path={['sltp', 'tp', 'enabled']} label="Simulated take profit" />
        <div className="pp-grid3">
          <Choice snap={snap} store={store} path={['sltp', 'tp', 'mode']} label="Method" options={[['rr', 'Risk : reward'], ['fixed', 'Fixed pips'], ['percent', 'Percentage'], ['dollar', 'Dollar target (Profit targets)'], ['strategy', 'At support / resistance']]} />
          {tp.mode === 'rr' && <NumField snap={snap} store={store} path={['sltp', 'tp', 'rr']} label="Reward multiple" unit="R" />}
          {tp.mode === 'fixed' && <NumField snap={snap} store={store} path={['sltp', 'tp', 'fixedPips']} label="Distance" unit="pips" />}
          {tp.mode === 'percent' && <NumField snap={snap} store={store} path={['sltp', 'tp', 'percent']} label="Distance" unit="%" />}
        </div>
        <p className="pp-note">Levels are rounded to the instrument's price precision away from the entry (a target never moves closer through rounding). Each paper position shows entry, stop, target, maximum loss, target value, R:R, current result and its exit condition.</p>
      </Card>
    </>
  );
}
function Targets({ snap, store }: { snap: ScSnap; store: ScStore }) {
  const ps = snap.cfg.targets.perStrategy;
  return (
    <Card title="Dollar profit targets (simulated, net of assumed costs)">
      {(Object.keys(STRATEGY_LABEL) as StrategyMode[]).map(m => (
        <div key={m} className="sc-target">
          <b>{STRATEGY_LABEL[m]}</b>
          <div className="pp-row">
            {DOLLAR_PRESETS.map(v => <button key={v} type="button" className={`pp-btn sm${ps[m] === v ? ' on' : ''}`} aria-pressed={ps[m] === v} onClick={() => store.save(c => ({ ...c, targets: { perStrategy: { ...c.targets.perStrategy, [m]: v } } }), 'Dollar target')}>${v}</button>)}
            <NumField snap={snap} store={store} path={['targets', 'perStrategy', m]} label="Custom" unit="USD" />
          </div>
        </div>
      ))}
      <p className="pp-note">Used when the take-profit method is “Dollar target”. The target level is computed from the simulated fill, size and assumed costs and rounded so that reaching it really yields at least the amount: the position closes only when a verified quote reaches that level (never on a rounded display price). The result is recorded net of costs, the portfolio is updated and you are notified.</p>
    </Card>
  );
}
function Notifications({ snap, store }: { snap: ScSnap; store: ScStore }) {
  return (
    <Card title="Notifications">
      <div className="sc-toggles">
        <Toggle snap={snap} store={store} path={['notifications', 'inApp']} label="In-app notifications" />
        <Toggle snap={snap} store={store} path={['notifications', 'browser']} label="Browser notifications" hint="Shown only if the browser permission is granted." />
        <Toggle snap={snap} store={store} path={['notifications', 'sound']} label="Sound" />
        <Toggle snap={snap} store={store} path={['notifications', 'onSignal']} label="New signals" />
        <Toggle snap={snap} store={store} path={['notifications', 'onEntry']} label="Paper entries" />
        <Toggle snap={snap} store={store} path={['notifications', 'onExit']} label="Paper exits (target, stop, expiry)" />
        <Toggle snap={snap} store={store} path={['notifications', 'onError']} label="Errors" />
        <Toggle snap={snap} store={store} path={['notifications', 'onStale']} label="Stale market data" />
      </div>
      <p className="pp-note">Email and Telegram are not offered: the app has no authorised integration for them. Delivery is reported only when it actually happens.</p>
    </Card>
  );
}
function Monitoring({ snap, store, nav }: { snap: ScSnap; store: ScStore; nav: ScNav }) {
  const auto = snap.ledger.positions.filter(p => p.origin === 'AUTOMATION' && (p.status === 'OPEN' || p.status === 'WAITING'));
  return (
    <>
      <ScanTable snap={snap} store={store} nav={nav} />
      <Card title="Automated paper positions" right={<button type="button" className="pp-btn sm" onClick={() => nav.manual(null)}>Open Manual Trading Centre</button>}>
        {auto.length ? (
          <div className="pp-scroll"><table className="pp-table"><thead><tr><th>ID</th><th>Instrument</th><th>Direction</th><th>Entry</th><th>Stop</th><th>Target</th><th>Current</th><th>Result (sim)</th><th>Exit condition</th></tr></thead>
            <tbody>{auto.map(p => { const mk = snap.ledger.marks.get(p.id), d = p.assumptions.contract.digits; return <tr key={p.id}>
              <td>{p.id.slice(-8)}</td><td>{p.symbol}</td><td>{p.dir === 'BUY' ? 'Long' : 'Short'}</td><td>{px(p.entryFill, d)}</td><td>{px(p.stop, d)}</td><td>{px(p.target, d)}</td>
              <td>{mk && fin(mk.price) ? px(mk.price, d) : 'N/A'}{mk?.note ? ' ⚠' : ''}</td><td className={mk?.unrealised ? (mk.unrealised > 0 ? 'good' : 'bad') : ''}>{mk?.unrealised === null || mk?.unrealised === undefined ? 'N/A' : `USD ${mk.unrealised.toFixed(2)}`}</td>
              <td>Target {px(p.target, d)} · stop {px(p.stop, d)} · expiry {when(p.expiresAt, snap.cfg)}</td></tr>; })}</tbody></table></div>
        ) : <div className="pp-empty">No automated paper positions are open.</div>}
      </Card>
    </>
  );
}
function Security({ snap, nav }: { snap: ScSnap; nav: ScNav }) {
  return (
    <Card title="Security">
      <dl className="pp-kv">
        <dt>App sign-in &amp; account protection</dt><dd>Unchanged and separate from this centre</dd>
        <dt>Broker connections</dt><dd>Unchanged; this centre has no broker or order access</dd>
        <dt>Settings audit trail</dt><dd><Pill t={snap.auditVerified ? 'good' : 'bad'}>{snap.auditVerified ? 'VERIFIED' : 'NOT VERIFIED'}</Pill></dd>
        <dt>Paper ledger</dt><dd><Pill t={snap.ledger.integrity === 'OK' ? 'good' : 'bad'}>{snap.ledger.integrity === 'OK' ? 'CHAIN VERIFIED' : 'CHAIN BROKEN'}</Pill></dd>
        <dt>Where data is kept</dt><dd>This device's browser storage ({snap.ledger.persisted ? 'available' : 'unavailable — this visit only'})</dd>
        <dt>Backups</dt><dd>Contain settings only — no passwords, tokens or keys</dd>
      </dl>
      <div className="pp-row" style={{ marginTop: 8 }}>
        <button type="button" className="pp-btn sm" onClick={() => nav.security()}>Open Security &amp; audit</button>
        <button type="button" className="pp-btn sm" onClick={() => nav.connections()}>Open Connections &amp; tools</button>
      </div>
    </Card>
  );
}
type RiskLimitRow = { id: string; label: string; value: number | null; unit: string; note: string };
export function RiskLimits() {
  const v = riskPolicyView() as { authority: string; source: string; limits: RiskLimitRow[]; advisoryEngines: string[]; realAutomation: string };
  const fmt = (r: RiskLimitRow) => r.value === null ? 'Fail-closed' : r.unit === ': 1' ? '1 : ' + r.value : r.value + (r.unit ? (r.unit.startsWith('%') ? '' : ' ') + r.unit : '');
  return (
    <Card title="Risk limits — one policy" right={<Pill t="good">READ-ONLY</Pill>}>
      <p className="pp-note">Enforced by the {v.authority} on every automatic order (DEMO and REAL). Every other risk engine in the app reads these same values and can never be looser. Owner limits are changed only in the PC-local app.</p>
      <table className="pp-table" data-risk-policy="">
        <thead><tr><th>Limit</th><th>Value</th><th>Notes</th></tr></thead>
        <tbody>{v.limits.map(r => <tr key={r.id} data-limit={r.id}><td>{r.label}</td><td><b>{fmt(r)}</b></td><td>{r.note}</td></tr>)}</tbody>
      </table>
      <dl className="pp-kv" style={{ marginTop: 8 }}>
        <dt>REAL automation</dt><dd>{v.realAutomation}</dd>
        <dt>Source</dt><dd>{v.source}</dd>
        <dt>Engines that read it</dt><dd>{v.advisoryEngines.join(' · ')}</dd>
      </dl>
    </Card>
  );
}
function AutoHistory({ snap, store }: { snap: ScSnap; store: ScStore }) {
  const [kind, setKind] = useState<'all' | 'auto' | 'settings'>('all');
  const trail = [...store.hub.settings.auditTrail()].reverse().filter(e => kind === 'all' || (kind === 'auto' ? e.type === 'AUTOMATION_EVENT' : e.type !== 'AUTOMATION_EVENT')).slice(0, 300);
  const summary = (e: (typeof trail)[number]): string => {
    const p = e.payload as Record<string, unknown>;
    if (e.type === 'AUTOMATION_EVENT') return [p.event, p.symbol, p.dir, p.status, p.tf, p.confidence !== undefined ? `${p.confidence} %` : '', p.realised !== undefined && p.realised !== null ? `USD ${Number(p.realised).toFixed(2)}` : '', p.reason].filter(Boolean).join(' · ');
    const ch = Array.isArray(p.changes) ? p.changes as { path: string; before: string; after: string }[] : [];
    return ch.slice(0, 4).map(c => `${c.path}: ${c.before} → ${c.after}`).join('; ') + (ch.length > 4 ? ` (+${ch.length - 4})` : '');
  };
  return (
    <Card title="Automation history" right={<span className="pp-row">
      <select aria-label="Filter" value={kind} onChange={e => setKind(e.target.value as typeof kind)}><option value="all">All records</option><option value="auto">Automation events</option><option value="settings">Settings changes</option></select>
      <button type="button" className="pp-btn sm" onClick={() => download(`settings-audit-${new Date(snap.now).toISOString().slice(0, 10)}.json`, JSON.stringify(store.hub.settings.auditTrail(), null, 2), 'application/json')}>Export</button></span>}>
      {trail.length ? <div className="pp-scroll"><table className="pp-table"><thead><tr><th>#</th><th>Time</th><th>Type</th><th>Details</th></tr></thead>
        <tbody>{trail.map(e => <tr key={e.seq + e.hash}><td>{e.seq}</td><td>{when(e.at, snap.cfg)}</td><td>{e.type.replace(/_/g, ' ')}</td><td>{summary(e)}</td></tr>)}</tbody></table></div> : <div className="pp-empty">No records yet.</div>}
      <p className="pp-note">Append-only and hash-chained (capped at the newest 2000 records). Trail {snap.auditVerified ? 'verified' : 'not verified'}.</p>
    </Card>
  );
}
function Backup({ snap, store }: { snap: ScSnap; store: ScStore }) {
  const [text, setText] = useState('');
  const restore = () => { const r = store.hub.settings.restore(text); if (r.ok) { store.flash('Settings restored and recorded. Scanner and paper automation stay OFF; an active emergency stop is kept.'); setText(''); } else store.flash(r.errors.join(' '), 'bad'); };
  const fromFile = (f: File | undefined) => { if (!f) return; if (f.size > 200_000) { store.flash('The backup is larger than 200 KB.', 'bad'); return; } void f.text().then(setText); };
  return (
    <Card title="Backup / restore">
      <div className="pp-row">
        <button type="button" className="pp-btn" onClick={() => download(`shelricktech-settings-${new Date(snap.now).toISOString().slice(0, 10)}.json`, store.hub.settings.exportJson(), 'application/json')}>Download settings backup</button>
        <button type="button" className="pp-btn" onClick={() => download(`paper-ledger-${new Date(snap.now).toISOString().slice(0, 10)}.json`, store.hub.ledger.exportJson(), 'application/json')}>Download paper ledger</button>
      </div>
      <div className="sc-sub">Restore settings</div>
      <input type="file" accept="application/json,.json" aria-label="Settings backup file" onChange={e => fromFile(e.target.files?.[0])} />
      <label className="pp-field"><span>…or paste the backup</span><textarea value={text} onChange={e => setText(e.target.value)} rows={5} /></label>
      <button type="button" className="pp-btn primary" disabled={!text.trim()} onClick={restore}>Restore settings</button>
      <p className="pp-note">The backup is read as data only and validated; invalid fields fall back to defaults. A restore never switches the scanner or paper automation on and never clears an active emergency stop.</p>
    </Card>
  );
}

export const SETTINGS_CENTRE_CSS = `
#settingsAutomationCentre{padding:0;background:transparent;border:0;box-shadow:none}
#settingsAutomationCentre>.sc-sr{position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0;padding:0}
.sc{display:flex;flex-direction:column;gap:12px;color:#E6EAF2;min-width:0}
.sc-head{display:flex;flex-direction:column;gap:10px;background:#0C1119;border:1px solid #1A2130;border-radius:12px;padding:12px}
.sc-title{display:flex;gap:12px;align-items:center;flex-wrap:wrap}.sc-title h2{margin:0;font-size:16px;letter-spacing:.12em}
.sc-emergency{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.sc-emergency.active{border:2px solid #F0616D;background:rgba(240,97,109,.1);border-radius:8px;padding:8px 10px;color:#F6B6BC}
.sc-estop{font-weight:800;letter-spacing:.04em}
.sc-status{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:6px}
.sc-st>.pp-pill{align-self:flex-start;width:auto}
.sc-st{background:#10151F;border:1px solid #1A2130;border-radius:8px;padding:6px 8px;display:flex;flex-direction:column;gap:3px;min-width:0}
.sc-st small{color:#8B95A7;font-size:10.5px;text-transform:uppercase;letter-spacing:.04em}.sc-st b{font:600 11.5px ui-monospace,Consolas,monospace;overflow-wrap:anywhere}
.sc-st.wide{grid-column:span 2}
.sc-body{display:grid;grid-template-columns:200px minmax(0,1fr);gap:12px;align-items:start}
.sc-nav{display:flex;flex-direction:column;gap:2px;position:sticky;top:8px}
.sc-navbtn{appearance:none;text-align:left;background:transparent;border:1px solid transparent;color:#C9CFDA;padding:7px 10px;border-radius:7px;font:600 12.5px inherit;cursor:pointer}
.sc-navbtn:hover{background:#10151F}.sc-navbtn.on{background:rgba(224,180,92,.1);border-color:rgba(224,180,92,.5);color:#E0B45C}
.sc-content{display:flex;flex-direction:column;gap:12px;min-width:0}
.sc-card{display:flex;flex-direction:column;gap:10px}
.sc-toggles{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:8px}
.sc-toggle{display:flex;gap:10px;align-items:flex-start;background:#0C1119;border:1px solid #1A2130;border-radius:8px;padding:8px;cursor:pointer}
.sc-toggle input{width:18px;height:18px;accent-color:#E0B45C;margin-top:2px}
.sc-toggle span{display:flex;flex-wrap:wrap;gap:6px;align-items:center;font-size:12.5px}.sc-toggle small{flex-basis:100%;color:#8B95A7;font-size:11px}
.pp-table .sc-toggle{background:none;border:0;padding:0}
.sc-sub{font-size:11.5px;color:#9AA4B5;text-transform:uppercase;letter-spacing:.05em}
.sc-link{appearance:none;background:none;border:0;color:#E0B45C;cursor:pointer;font:inherit;padding:0;text-decoration:underline dotted}
.sc-checks{margin:0;padding-left:16px;font-size:12px;line-height:1.55}
.sc-contrib{background:#0C1119;border-radius:8px;padding:8px;font-size:12px}.sc-contrib ul{margin:6px 0 0;padding-left:16px;line-height:1.5}
.sc-ind{display:flex;flex-direction:column;gap:8px}.sc-indrow{display:grid;grid-template-columns:260px minmax(0,1fr);gap:10px;align-items:start}
.sc-indrow .pp-field{width:110px}
.sc-target{display:flex;flex-direction:column;gap:6px;padding:8px 0;border-bottom:1px solid #151B27}.sc-target .pp-field{width:140px}
.sc-inline{width:70px;background:#0C1119;border:1px solid #2A3345;color:#E6EAF2;border-radius:6px;padding:4px 6px;font:12px ui-monospace,Consolas,monospace}
@media (max-width:900px){.sc-body{grid-template-columns:1fr}.sc-nav{position:static;flex-direction:row;flex-wrap:wrap}.sc-indrow{grid-template-columns:1fr}.sc-st.wide{grid-column:auto}}
`;
