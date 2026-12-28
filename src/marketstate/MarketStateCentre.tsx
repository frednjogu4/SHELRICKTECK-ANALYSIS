/*
 * Market State Intelligence Centre (React + TypeScript).
 * Informational analysis and education only: every value is computed from
 * closed provider candles by the engines named in analysis.ts and is shown
 * with its source and freshness. Missing data shows N/A / UNAVAILABLE — never
 * an estimate. There is no order, bridge or broker control anywhere here.
 */
import { useMemo, useState, useSyncExternalStore } from 'react';
import { avgRange } from '../chartdesk/indicators.ts';
import type { Bar } from '../chartdesk/types.ts';
import { countdown } from '../command/sessions.ts';
import type { LiqLevel, TfAnalysis } from './analysis.ts';
import { RULES } from './analysis.ts';
import { MsChart } from './Chart.tsx';
import type { AlertPrefs, MsThresholds } from './config.ts';
import { ALERT_KINDS, ALERT_LABEL, DEFAULT_THRESHOLDS, LAYERS, LAYER_LABEL, THRESHOLD_RULES } from './config.ts';
import type { MsCore, MsLive, MsSnapshot, MsStore } from './store.ts';
import { distanceOf } from './store.ts';
import type { MsTf, OverallState } from './types.ts';
import { MS_TF, MS_TFS, REGIME_LABEL } from './types.ts';
import { Badge, Card, Icon, KV, Meter, StatusChip, ago, dirTone, num, px, signed, when, type Tone } from './ui.tsx';
import { maStrategyText } from '../../server/lib/mastrategy.js';

const STATE_TONE: Readonly<Record<OverallState, Tone>> = { BULLISH: 'bull', BEARISH: 'bear', RANGING: 'neutral', VOLATILE: 'warn', TRANSITIONAL: 'gold', UNKNOWN: 'muted' };
const LIQ_TONE: Readonly<Record<string, Tone>> = { UNTESTED: 'gold', SWEPT: 'warn', MITIGATED: 'neutral', INVALIDATED: 'muted' };
const jump = (id: string) => { try { document.getElementById('ms2-' + id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch { /* no layout */ } };

export function MarketStateCentre({ store }: { store: MsStore }) {
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const { core, live, prefs } = snap;
  const tf = prefs.tf;
  const digits = core?.inst?.digits ?? 2;
  return (
    <div className="ms2" data-ms-centre="1">
      <Header snap={snap} store={store} />
      {!core || !live ? <div className="ms2-empty">{snap.instruments.length ? 'Select an instrument.' : 'No instrument with intraday candle history is available in this session.'}</div> : (
        <>
          <Overview core={core} live={live} tf={tf} digits={digits} />
          <Matrix core={core} live={live} tf={tf} digits={digits} onSelect={t => store.setTf(t)} />
          <ChartCard core={core} live={live} snap={snap} store={store} digits={digits} />
          <div className="ms2-grid">
            <TrendCard core={core} live={live} tf={tf} digits={digits} />
            <StructureCard core={core} live={live} tf={tf} digits={digits} />
            <LiquidityCard core={core} live={live} tf={tf} digits={digits} />
            <VolatilityCard core={core} live={live} tf={tf} digits={digits} />
            <MomentumCard core={core} live={live} tf={tf} />
            <SrCard core={core} live={live} tf={tf} digits={digits} />
            <RegimeCard core={core} snap={snap} store={store} tf={tf} />
            <SessionsCard core={core} live={live} digits={digits} />
            <ConfluenceCard core={core} live={live} />
            <CommentaryCard snap={snap} tf={tf} />
            <AlertsCard snap={snap} store={store} />
            <DataCard core={core} live={live} snap={snap} store={store} />
          </div>
          <p className="ms2-foot">Informational analysis only — descriptions of past and current price behaviour, not trading instructions, signals to act on or a probability of profit. Strength and confidence values are evidence measures. Times are Nairobi time (EAT); candle times in UTC where stated.</p>
        </>
      )}
    </div>
  );
}

function Header({ snap, store }: { snap: MsSnapshot; store: MsStore }) {
  const { live, core, prefs } = snap;
  const q = live?.quote;
  return (
    <header className="ms2-top">
      <div className="ms2-titlebar">
        <div>
          <h2>Market State Intelligence Centre</h2>
          <p className="ms2-sub">Seven-timeframe market description from closed candles — trend, structure, liquidity, volatility, momentum, regime and sessions. Analysis and education only; not trading instructions.</p>
        </div>
        <div className="ms2-controls">
          <label className="ms2-field"><span>Instrument</span>
            <select className="mono" value={prefs.symbol} onChange={e => store.setSymbol(e.target.value)} aria-label="Instrument">
              {snap.instruments.map(i => <option key={i.symbol} value={i.symbol}>{i.symbol} — {i.name}</option>)}
            </select>
          </label>
          <button type="button" className="ms2-btn" onClick={() => store.refresh()} disabled={!!live?.loading}>{live?.loading ? 'Loading…' : 'Refresh data'}</button>
        </div>
      </div>
      <div className="ms2-feedline" role="status" aria-live="polite">
        <span className={'ms2-status t-' + (q?.state === 'LIVE' ? 'bull' : q?.state === 'DELAYED' ? 'warn' : q?.state === 'STALE' ? 'warn' : 'bear')}><i aria-hidden="true" />Price {q?.state ?? 'UNAVAILABLE'}</span>
        <span>{q?.price != null ? `Last tick ${ago(q.at, live?.now ?? 0)}` : 'No verified price received yet'}</span>
        <span>Candles: {core ? [...new Set(MS_TFS.map(t => core.series[t].source?.replace(/ · built from closed 1H$/, '')).filter(Boolean))].join(' / ') || 'not received yet' : '—'}</span>
        <span>Analysis {core ? when(core.computedAt, live?.now ?? core.computedAt) : '—'}</span>
        {live?.loading && <span className="t-warn">Requesting candles…</span>}
        {snap.note && <span className="t-warn">{snap.note}</span>}
      </div>
    </header>
  );
}

function liqNearest(levels: readonly LiqLevel[], close: number | null) {
  if (close === null) return { above: undefined, below: undefined };
  const open = levels.filter(l => l.status === 'UNTESTED');
  return {
    above: open.filter(l => l.price > close).sort((a, b) => a.price - b.price)[0],
    below: open.filter(l => l.price < close).sort((a, b) => b.price - a.price)[0]
  };
}

function Overview({ core, live, tf, digits }: { core: MsCore; live: MsLive; tf: MsTf; digits: number }) {
  const a = core.analyses[tf], L = MS_TF[tf].label, o = core.overall;
  const price = live.quote.price;
  const liq = liqNearest([...a.liquidity, ...core.context], a.ind.close);
  const lastSweep = a.smc?.sweeps[a.smc.sweeps.length - 1];
  const freshest = Math.max(0, ...MS_TFS.map(t => core.series[t].fetchedAt ?? 0));
  return (
    <section className="ms2-overview" id="ms2-overview" aria-label="Market overview">
      <div className="ms2-state">
        <div className="ms2-state-label">Market state</div>
        <div className={'ms2-state-badge t-' + STATE_TONE[o.state]} data-ms-state={o.state}>{o.state}</div>
        <ul className="ms2-reasons">{o.reasons.map((r, i) => <li key={i}>{r}</li>)}</ul>
        <div className="ms2-conf">{o.confidence !== null ? <>Alignment confidence <b className="mono">{o.confidence}%</b> — {o.confidenceNote}</> : o.confidenceNote}</div>
      </div>
      <dl className="ms2-ov-grid">
        <KV k="Instrument" v={<span className="mono">{core.symbol}</span>} />
        <KV k="Price" v={<span className="mono">{px(price, digits)}</span>} tone={live.quote.state === 'LIVE' ? undefined : 'warn'} note={`Price stream ${live.quote.state}`} />
        <KV k="Change vs prior daily close" v={<span className="mono">{live.change === null ? 'N/A' : signed(live.change, 2) + '%' + (live.quote.price === null ? ' (last close)' : '')}</span>} tone={live.change === null ? 'muted' : live.change >= 0 ? 'bull' : 'bear'} note={live.change === null ? undefined : live.quote.price === null ? 'No live price: from the newest closed 1M / 5M candle' : 'Live price vs the prior closed daily candle'} />
        <KV k="Today high / low" v={<span className="mono">{px(live.daily.high, digits)} / {px(live.daily.low, digits)}</span>} note="Forming daily candle from the provider, extended by fresh live ticks" />
        <KV k="Session" v={core.sessions.current} />
        <KV k={`Direction (${L})`} v={<Badge tone={dirTone(a.trend.dir)}>{a.ok ? a.trend.dir : 'UNKNOWN'}</Badge>} />
        <KV k={`Regime (${L})`} v={REGIME_LABEL[a.regime.id]} />
        <KV k={`Trend strength (${L})`} v={<Meter value={a.trend.strength} tone={dirTone(a.trend.dir)} label={`Trend strength ${L}`} />} />
        <KV k={`Volatility (${L})`} v={<>{a.volatility.cls} · {a.volatility.trend.toLowerCase()}</>} />
        <KV k={`Pressure (${L})`} v={a.momentum.pressure.buyers === null ? 'N/A' : <span>{a.momentum.pressure.side} <span className="mono">{a.momentum.pressure.buyers}/{a.momentum.pressure.sellers}</span></span>} tone={dirTone(a.momentum.pressure.side)} note="Indicator-derived, not exchange order flow" />
        <KV k="Liquidity" v={<span>{liq.above ? `BSL ${px(liq.above.price, digits)}` : 'no untested BSL'} · {liq.below ? `SSL ${px(liq.below.price, digits)}` : 'no untested SSL'}{lastSweep ? ` · last sweep ${lastSweep.side === 'BUY_SIDE' ? 'buy-side' : 'sell-side'}` : ''}</span>} />
        <KV k={`Structure (${L})`} v={<span className="mono">{a.structure.word}</span>} tone={dirTone(a.structure.bias)} />
        <KV k="MTF alignment" v={<Badge tone={dirTone(core.confluence.alignment)}>{core.confluence.alignment}</Badge>} />
        <KV k="Last update" v={freshest ? when(freshest, live.now) : 'N/A'} note="Newest candle response" />
      </dl>
    </section>
  );
}

function Matrix({ core, live, tf, digits, onSelect }: { core: MsCore; live: MsLive; tf: MsTf; digits: number; onSelect: (t: MsTf) => void }) {
  return (
    <Card id="matrix" icon="matrix" title="Timeframe matrix" wide right={<span className="ms2-muted">Select a timeframe to update the chart and every per-timeframe panel</span>}>
      <div className="ms2-tablewrap">
        <table className="ms2-table ms2-matrix">
          <thead><tr><th>TF</th><th>Trend</th><th>Direction</th><th>Strength</th><th>Structure</th><th>Liquidity side</th><th>Momentum</th><th>Volatility</th><th>RSI</th><th>EMA alignment</th><th>EMA 20/50 strategy</th><th>MACD</th><th>Support</th><th>Resistance</th><th>Phase</th><th>Data</th></tr></thead>
          <tbody>
            {MS_TFS.map(t => {
              const a = core.analyses[t], s = live.status[t];
              const liq = liqNearest(a.liquidity, a.ind.close);
              const dA = liq.above && a.ind.close !== null && a.ind.atr ? (liq.above.price - a.ind.close) / a.ind.atr : null;
              const dB = liq.below && a.ind.close !== null && a.ind.atr ? (a.ind.close - liq.below.price) / a.ind.atr : null;
              const side = dA === null && dB === null ? 'N/A' : dB === null || (dA !== null && dA <= dB) ? `Buy-side above (${num(dA, 1)} ATR)` : `Sell-side below (${num(dB, 1)} ATR)`;
              const sup = a.sr.find(x => x.kind === 'SUPPORT'), res = a.sr.find(x => x.kind === 'RESISTANCE');
              return (
                <tr key={t} className={t === tf ? 'sel' : undefined} data-ms-tf={t} aria-selected={t === tf} onClick={() => onSelect(t)}>
                  <th scope="row"><button type="button" className="ms2-tfbtn" aria-pressed={t === tf} onClick={e => { e.stopPropagation(); onSelect(t); }}>{MS_TF[t].label}</button>{MS_TF[t].from && <span className="ms2-derived" title="Built from closed 1H candles">built from 1H</span>}</th>
                  {a.ok ? <>
                    <td>{a.trend.word}</td>
                    <td><Badge tone={dirTone(a.trend.dir)}>{a.trend.dir}</Badge></td>
                    <td><Meter value={a.trend.strength} tone={dirTone(a.trend.dir)} label={`${MS_TF[t].label} trend strength`} /></td>
                    <td className="mono">{a.structure.word}</td>
                    <td>{side}</td>
                    <td className={'t-' + dirTone(a.momentum.pressure.side)}>{a.trend.momentum === 'UNKNOWN' ? 'N/A' : a.trend.momentum.toLowerCase()} · {a.momentum.pressure.side.toLowerCase()}</td>
                    <td>{a.volatility.cls}</td>
                    <td className="mono">{num(a.ind.rsi, 1)}</td>
                    <td>{a.trend.emaAlign}</td>
                    <td title={a.maStrategy?.detail}>{maStrategyText(a.maStrategy)}</td>
                    <td className={'t-' + dirTone(a.momentum.macdState)}>{a.momentum.macdState}</td>
                    <td className="mono">{px(sup?.price, digits)}</td>
                    <td className="mono">{px(res?.price, digits)}</td>
                    <td>{a.phase.toLowerCase()}</td>
                  </> : <><td colSpan={9} className="ms2-muted">UNAVAILABLE — {a.reason}</td><td title={a.maStrategy?.detail}>{maStrategyText(a.maStrategy)}</td><td colSpan={4} className="ms2-muted">—</td></>}
                  <td><StatusChip s={s.status} why={s.why} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function ChartCard({ core, live, snap, store, digits }: { core: MsCore; live: MsLive; snap: MsSnapshot; store: MsStore; digits: number }) {
  const tf = snap.prefs.tf, a = core.analyses[tf], s = core.series[tf];
  return (
    <Card id="chart" icon="chart" title={`Chart · ${core.symbol} · ${MS_TF[tf].label}`} wide right={<StatusChip s={live.status[tf].status} why={live.status[tf].why} />}>
      <div className="ms2-chips" role="group" aria-label="Chart timeframe">
        {MS_TFS.map(t => <button key={t} type="button" className={'ms2-chip' + (t === tf ? ' on' : '')} aria-pressed={t === tf} onClick={() => store.setTf(t)}>{MS_TF[t].label}</button>)}
      </div>
      <div className="ms2-chips ms2-layers" role="group" aria-label="Chart layers">
        {LAYERS.map(l => <label key={l} className={'ms2-toggle' + (snap.prefs.layers[l] ? ' on' : '')}><input type="checkbox" checked={snap.prefs.layers[l]} onChange={e => store.setLayer(l, e.target.checked)} />{LAYER_LABEL[l]}</label>)}
      </div>
      <MsChart symbol={core.symbol} series={s} analysis={a} context={core.context} layers={snap.prefs.layers} digits={digits} lastPrice={live.quote.price} live={live.quote.state === 'LIVE'} />
      <p className="ms2-muted">Same instrument, provider and closed candles as every metric on this page ({s.source ?? 'no source'}; {s.closed.length} closed candles{s.derived ? `, ${s.derived.complete} complete 2H buckets built from 1H, ${s.derived.dropped} incomplete dropped` : ''}).</p>
    </Card>
  );
}

function TrendCard({ core, live, tf, digits }: { core: MsCore; live: MsLive; tf: MsTf; digits: number }) {
  const a = core.analyses[tf], t = a.trend, L = MS_TF[tf].label;
  const row = (label: string, x: TfAnalysis) => <KV k={label} v={x.ok ? <><Badge tone={dirTone(x.trend.word)}>{x.trend.word}</Badge> <span className="mono">{x.trend.strength ?? 'N/A'}</span></> : 'UNAVAILABLE'} />;
  return (
    <Card id="trend" icon="trend" title={`Trend · ${L}`} right={<StatusChip s={live.status[tf].status} why={live.status[tf].why} />}>
      <dl className="ms2-kvs">
        {row('Primary (1D)', core.analyses.D1)}
        {row('Secondary (4H)', core.analyses.H4)}
        {row('Short-term (15M)', core.analyses.M15)}
      </dl>
      {!a.ok ? <div className="ms2-empty">UNAVAILABLE — {a.reason}<br />EMA 20/50 strategy: {maStrategyText(a.maStrategy)}</div> : <>
        <dl className="ms2-kvs">
          <KV k="Direction" v={<Badge tone={dirTone(t.dir)}>{t.word}</Badge>} />
          <KV k="Strength" v={<Meter value={t.strength} tone={dirTone(t.dir)} label={`Trend strength ${L}`} />} />
          <KV k="Net vote" v={<span className="mono">{signed(t.net, 2)}</span>} />
          <KV k="Consistency" v={t.consistency === null ? 'N/A' : t.consistency + '% of last 20 closes'} />
          <KV k="Momentum" v={t.momentum.toLowerCase()} />
          <KV k="Acceleration" v={t.acceleration.toLowerCase()} />
          <KV k="Exhaustion" v={t.exhaustion ?? 'none'} tone={t.exhaustion ? 'warn' : undefined} />
          <KV k="Reversal possibility" v={t.reversal} tone={t.reversal === 'ELEVATED' ? 'warn' : undefined} note={t.reversalWhy} />
          <KV k="EMA alignment" v={t.emaAlign} note={t.emaAlignDetail} />
          <KV k="EMA 20/50 strategy" v={maStrategyText(a.maStrategy)} note={a.maStrategy?.detail} />
        </dl>
        <div className="ms2-tablewrap"><table className="ms2-table compact"><tbody>
          {([['EMA 9', a.ind.ema9], ['EMA 20', a.ind.ema20], ['EMA 50', a.ind.ema50], ['EMA 100', a.ind.ema100], ['EMA 200', a.ind.ema200], ['SMA 50', a.ind.sma50], ['SMA 200', a.ind.sma200], ['ADX 14', a.ind.adx]] as [string, number | null][]).map(([k, v]) => (
            <tr key={k}><th scope="row">{k}</th><td className="mono">{k.startsWith('ADX') ? num(v, 1) : px(v, digits)}</td><td className="ms2-muted">{v === null ? 'not enough closed candles' : k.startsWith('ADX') ? '' : a.ind.close !== null ? (a.ind.close >= v ? 'price above' : 'price below') : ''}</td></tr>
          ))}
        </tbody></table></div>
        <ul className="ms2-votes">{t.votes.map(v => <li key={v.name} className={'t-' + (v.value > 0 ? 'bull' : v.value < 0 ? 'bear' : 'neutral')}><b>{v.value > 0 ? '+1' : v.value < 0 ? '−1' : '0'}</b> {v.name}: {v.detail}</li>)}</ul>
      </>}
      <div className="ms2-subhead">Strength by timeframe</div>
      <div className="ms2-meters">{MS_TFS.map(x => <div key={x} className="ms2-meterrow"><span className="mono">{MS_TF[x].label}</span><Meter value={core.analyses[x].trend.strength} tone={dirTone(core.analyses[x].trend.dir)} label={`${MS_TF[x].label} trend strength`} /><span className={'t-' + dirTone(core.analyses[x].trend.dir)}>{core.analyses[x].ok ? core.analyses[x].trend.word.toLowerCase() : 'unavailable'}</span></div>)}</div>
    </Card>
  );
}

const utc = (t: number) => new Date(t * 1000).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';

function StructureCard({ core, live, tf, digits }: { core: MsCore; live: MsLive; tf: MsTf; digits: number }) {
  const a = core.analyses[tf], st = a.structure, L = MS_TF[tf].label, sec = MS_TF[tf].sec;
  const range = a.smc?.range;
  return (
    <Card id="structure" icon="structure" title={`Market structure · ${L}`} right={<StatusChip s={live.status[tf].status} why={live.status[tf].why} />}>
      {!a.ok ? <div className="ms2-empty">UNAVAILABLE — {a.reason}</div> : <>
        <dl className="ms2-kvs">
          <KV k="Swing sequence" v={<span className="mono">{st.word}</span>} tone={dirTone(st.bias)} />
          <KV k="Last swing high" v={st.lastHigh ? <span className="mono">{st.lastHigh.label ?? 'first'} {px(st.lastHigh.price, digits)} · {utc(st.lastHigh.t)}</span> : 'N/A'} />
          <KV k="Last swing low" v={st.lastLow ? <span className="mono">{st.lastLow.label ?? 'first'} {px(st.lastLow.price, digits)} · {utc(st.lastLow.t)}</span> : 'N/A'} />
          <KV k="Structure bias" v={<Badge tone={dirTone(st.bias)}>{st.bias}</Badge>} />
          <KV k="MSS" v={st.mss ? `${st.mss.bos.dir.toLowerCase()} — CHOCH ${utc(st.mss.choch.t)} then BOS ${utc(st.mss.bos.t)}` : 'none confirmed'} />
          <KV k="Range state" v={range ? `${range.state.replace(/_/g, ' ').toLowerCase()}${range.high !== null && range.low !== null ? ` ${px(range.low, digits)}–${px(range.high, digits)}` : ''}` : 'N/A'} note={range?.evidence} />
        </dl>
        <div className="ms2-subhead">Latest event</div>
        {st.latest ? (
          <div className={'ms2-event t-' + dirTone(st.latest.dir)}>
            <b>{st.latest.type}</b> {st.latest.dir.toLowerCase()} · {L} · level <span className="mono">{px(st.latest.level, digits)}</span> · close <span className="mono">{px(st.latest.close, digits)}</span>
            <div className="ms2-muted">Detected at the close of the {utc(st.latest.t)} candle ({utc(st.latest.t + sec)}) · <b>{st.latest.status}</b>{st.latest.initial ? ' · first break (establishes the structure)' : ''}</div>
            <div className="ms2-muted">{st.latest.evidence}</div>
          </div>
        ) : <div className="ms2-muted">No confirmed BOS / CHOCH in the loaded candles.</div>}
        <div className="ms2-subhead">Recent confirmed events</div>
        <ul className="ms2-list">{st.events.slice(-6).reverse().map(e => <li key={e.id}><Badge tone={dirTone(e.dir)}>{e.type}</Badge> <span className="mono">{px(e.level, digits)}</span> · {utc(e.t)}</li>)}{!st.events.length && <li className="ms2-muted">None.</li>}</ul>
        <p className="ms2-muted">Confirmation rule: {st.rule} The forming candle is excluded, so no event is shown before its candle has closed.</p>
      </>}
    </Card>
  );
}

function LiquidityCard({ core, live, tf, digits }: { core: MsCore; live: MsLive; tf: MsTf; digits: number }) {
  const [showSpent, setShowSpent] = useState(false);
  const a = core.analyses[tf], L = MS_TF[tf].label;
  const close = live.quote.price ?? a.ind.close;
  const all = [...a.liquidity, ...core.context].filter(l => showSpent || l.status !== 'INVALIDATED');
  const rows = close === null ? all : [...all].sort((x, y) => Math.abs(x.price - close) - Math.abs(y.price - close));
  const sweeps = a.smc?.sweeps.slice(-5).reverse() ?? [];
  return (
    <Card id="liquidity" icon="liquidity" title={`Liquidity · ${L} + day / week / session`} wide right={<StatusChip s={live.status[tf].status} why={live.status[tf].why} />}>
      <label className="ms2-inline"><input type="checkbox" checked={showSpent} onChange={e => setShowSpent(e.target.checked)} /> Show invalidated levels</label>
      <div className="ms2-tablewrap"><table className="ms2-table compact">
        <thead><tr><th>Price</th><th>Type</th><th>TF</th><th>Distance</th><th>Status</th><th>Basis</th></tr></thead>
        <tbody>{rows.slice(0, 16).map(l => {
          const d = distanceOf(l.price, close, a.ind.atr);
          return <tr key={l.id} title={l.note}><td className="mono">{px(l.price, digits)}{l.bottom !== undefined ? `–${px(l.bottom, digits)}` : ''}</td><td>{l.kind} <span className={'t-' + (l.side === 'BUY-SIDE' ? 'bear' : 'bull')}>{l.side === 'BUY-SIDE' ? 'BSL' : 'SSL'}</span></td><td>{l.tf}</td><td className="mono">{d.abs === null ? 'N/A' : `${signed(d.abs, digits)} (${num(d.atr, 1)} ATR)`}</td><td><Badge tone={LIQ_TONE[l.status] ?? 'muted'}>{l.status}</Badge></td><td className={l.basis === 'INFERRED' ? 't-warn' : undefined}>{l.basis}</td></tr>;
        })}{!rows.length && <tr><td colSpan={6} className="ms2-muted">No liquidity levels in the loaded candles.</td></tr>}</tbody>
      </table></div>
      <div className="ms2-subhead">Recent sweeps ({L})</div>
      <ul className="ms2-list">{sweeps.map(s => <li key={s.id}>{s.side === 'BUY_SIDE' ? 'Buy-side' : 'Sell-side'} sweep of <span className="mono">{px(s.level, digits)}</span> (extreme {px(s.extreme, digits)}) · {utc(s.t)}</li>)}{!sweeps.length && <li className="ms2-muted">None in the loaded candles.</li>}</ul>
      <p className="ms2-muted">DETECTED = observed price extremes. INFERRED = equal-high/low pools and order blocks, where resting orders are only assumed. The app has no order-book data. Zones are drawn on the chart with the Liquidity / OB-FVG layers.</p>
    </Card>
  );
}

function VolatilityCard({ core, live, tf, digits }: { core: MsCore; live: MsLive; tf: MsTf; digits: number }) {
  const a = core.analyses[tf], v = a.volatility, L = MS_TF[tf].label;
  const d1 = core.series.D1.closed;
  const adr = useMemo(() => { const l = avgRange(d1 as readonly Bar[], 14); const x = l[l.length - 1]; return typeof x === 'number' ? x : null; }, [d1]);
  const tone: Tone = v.cls === 'EXTREME' || v.cls === 'HIGH' ? 'warn' : v.cls === 'UNKNOWN' ? 'muted' : 'neutral';
  return (
    <Card id="volatility" icon="volatility" title={`Volatility · ${L}`} right={<StatusChip s={live.status[tf].status} why={live.status[tf].why} />}>
      {!a.ok ? <div className="ms2-empty">UNAVAILABLE — {a.reason}</div> : <>
        <div className="ms2-pair"><Badge tone={tone}>{v.cls}</Badge><Badge tone={v.trend === 'ABNORMAL' ? 'bear' : v.trend === 'EXPANDING' ? 'warn' : 'neutral'}>{v.trend}</Badge></div>
        <dl className="ms2-kvs">
          <KV k="ATR 14" v={<span className="mono">{px(v.atr, digits)} ({num(v.atrPct, 3)}%)</span>} />
          <KV k="ATR percentile" v={v.atrPctile === null ? 'N/A' : v.atrPctile + '%'} />
          <KV k="ATR change" v={v.atrChange === null ? 'N/A' : signed(v.atrChange * 100, 1) + '% over ' + core.th.volLookback + ' candles'} />
          <KV k="Bollinger width" v={v.bbWidthPct === null ? 'N/A' : `${num(v.bbWidthPct, 2)}% (pctile ${v.bbPctile ?? 'N/A'})`} />
          <KV k="Historical vol. (20)" v={v.hv === null ? 'N/A' : `${num(v.hv, 3)}% per candle (pctile ${v.hvPctile ?? 'N/A'})`} />
          <KV k="Newest candle range" v={v.rangeAtr === null ? 'N/A' : num(v.rangeAtr, 2) + ' ATR'} />
          <KV k="ADR 14 (daily)" v={<span className="mono">{px(adr, digits)}</span>} />
        </dl>
        <p className="ms2-muted">{v.why} Thresholds: VERY LOW &lt; {core.th.volVeryLow}, LOW &lt; {core.th.volLow}, HIGH ≥ {core.th.volHigh}, EXTREME ≥ {core.th.volExtreme} (percentiles; editable under Data &amp; settings).</p>
      </>}
      <div className="ms2-subhead">By timeframe</div>
      <ul className="ms2-list cols">{MS_TFS.map(x => <li key={x}><span className="mono">{MS_TF[x].label}</span> {core.analyses[x].volatility.cls} · {core.analyses[x].volatility.trend.toLowerCase()}</li>)}</ul>
    </Card>
  );
}

function MomentumCard({ core, live, tf }: { core: MsCore; live: MsLive; tf: MsTf }) {
  const a = core.analyses[tf], m = a.momentum, L = MS_TF[tf].label, p = m.pressure;
  return (
    <Card id="momentum" icon="momentum" title={`Momentum & pressure · ${L}`} right={<StatusChip s={live.status[tf].status} why={live.status[tf].why} />}>
      {!a.ok ? <div className="ms2-empty">UNAVAILABLE — {a.reason}</div> : <>
        <dl className="ms2-kvs">
          <KV k="RSI 14" v={<span className="mono">{num(m.rsi, 1)}</span>} />
          <KV k="MACD 12/26/9" v={<span className="mono">{a.ind.macd === null ? 'N/A' : `${a.ind.macd.toPrecision(4)} / ${a.ind.macdSignal?.toPrecision(4) ?? 'N/A'} / hist ${a.ind.macdHist?.toPrecision(4) ?? 'N/A'}`}</span>} tone={dirTone(m.macdState)} />
          <KV k="Stochastic 14/3/3" v={<span className="mono">%K {num(m.stochK, 1)} · %D {num(m.stochD, 1)}</span>} />
          <KV k="ROC 12" v={<span className="mono">{m.roc === null ? 'N/A' : signed(m.roc, 3) + '%'}</span>} />
          <KV k="ADX / +DI / −DI" v={<span className="mono">{num(m.adx, 1)} / {num(m.plusDi, 1)} / {num(m.minusDi, 1)}</span>} />
          <KV k="Candle momentum" v={<span className="mono">{m.candle === null ? 'N/A' : signed(m.candle, 2)}</span>} note="Mean signed body / range of the last 10 closed candles" />
          <KV k="Volume" v={m.volume} />
        </dl>
        <div className="ms2-subhead">Buyer / seller pressure (indicator-derived)</div>
        {p.buyers === null ? <div className="ms2-muted">UNAVAILABLE — fewer than four components could be evaluated.</div> : (
          <div className="ms2-pressure" role="img" aria-label={`Buyers ${p.buyers}, sellers ${p.sellers}`}>
            <div className="b" style={{ width: p.buyers + '%' }}>Buyers {p.buyers}</div><div className="s" style={{ width: (p.sellers ?? 0) + '%' }}>Sellers {p.sellers}</div>
          </div>
        )}
        <ul className="ms2-list">{p.components.map(c => <li key={c.name}><span className="mono">{signed(c.value, 2)}</span> {c.name} — {c.detail}</li>)}</ul>
        <p className="ms2-muted">Calculated from candle prices only (see Methodology). It is not exchange order flow, volume delta or depth of market.</p>
      </>}
    </Card>
  );
}

function SrCard({ core, live, tf, digits }: { core: MsCore; live: MsLive; tf: MsTf; digits: number }) {
  const a = core.analyses[tf], L = MS_TF[tf].label;
  const ref = live.quote.price ?? a.ind.close;
  const dyn: [string, number | null][] = [['EMA 20', a.ind.ema20], ['EMA 50', a.ind.ema50], ['EMA 200', a.ind.ema200]];
  const ctx = core.context.filter(l => /^(PDH|PDL|PWH|PWL)$/.test(l.kind) || l.tf === 'Session');
  const d = (p: number) => { const x = distanceOf(p, ref, a.ind.atr); return x.abs === null ? 'N/A' : `${signed(x.abs, digits)} · ${num(x.atr, 1)} ATR · ${signed(x.pct, 2)}%`; };
  return (
    <Card id="sr" icon="levels" title={`Support & resistance · ${L}`} right={<StatusChip s={live.status[tf].status} why={live.status[tf].why} />}>
      {!a.ok ? <div className="ms2-empty">UNAVAILABLE — {a.reason}</div> : <div className="ms2-tablewrap"><table className="ms2-table compact">
        <thead><tr><th>Level</th><th>Kind</th><th>Strength</th><th>Touches / reactions</th><th>Distance</th></tr></thead>
        <tbody>
          {a.sr.map(s => <tr key={s.price + s.kind}><td className="mono">{px(s.price, digits)}</td><td className={'t-' + (s.kind === 'SUPPORT' ? 'bull' : 'bear')}>{s.kind.toLowerCase()}</td><td>{s.strength}</td><td className="mono">{s.touches} / {s.reactions}</td><td className="mono">{d(s.price)}</td></tr>)}
          {!a.sr.length && <tr><td colSpan={5} className="ms2-muted">No swing levels in the loaded candles.</td></tr>}
          {dyn.map(([k, v]) => <tr key={k}><td className="mono">{px(v, digits)}</td><td>dynamic {k}</td><td>—</td><td>—</td><td className="mono">{v === null ? 'N/A' : d(v)}</td></tr>)}
          {ctx.map(l => <tr key={l.id}><td className="mono">{px(l.price, digits)}</td><td>{l.kind}</td><td>{l.tf}</td><td>{l.status.toLowerCase()}</td><td className="mono">{d(l.price)}</td></tr>)}
        </tbody>
      </table></div>}
      <p className="ms2-muted">Strength from touches and reactions (Methodology). Distances are from the {live.quote.price !== null ? 'latest price' : 'last closed candle'}.</p>
    </Card>
  );
}

function RegimeCard({ core, snap, store, tf }: { core: MsCore; snap: MsSnapshot; store: MsStore; tf: MsTf }) {
  const [confirm, setConfirm] = useState(false);
  const a = core.analyses[tf], r = a.regime, L = MS_TF[tf].label;
  const lastChange = snap.regimes.find(x => x.tf === tf);
  return (
    <Card id="regime" icon="regime" title={`Market regime · ${L}`} right={<Badge tone={r.quality === 'GOOD' ? 'bull' : r.quality === 'DEGRADED' ? 'warn' : 'bear'}>Data {r.quality}</Badge>}>
      <div className="ms2-regime" data-ms-regime={r.id}>{REGIME_LABEL[r.id]}</div>
      <div className="ms2-muted">{r.confidence !== null ? <>Confidence <b className="mono">{r.confidence}%</b> — {r.confidenceNote}</> : r.confidenceNote}</div>
      <div className="ms2-muted">Last change: {lastChange ? `${lastChange.from ? REGIME_LABEL[lastChange.from] : 'first observation'} → ${REGIME_LABEL[lastChange.to]} at ${when(lastChange.at, snap.live?.now ?? lastChange.at)}` : 'none recorded in this browser yet'}</div>
      <div className="ms2-two">
        <div><div className="ms2-subhead">Supporting</div><ul className="ms2-list">{r.supporting.map((x, i) => <li key={i} className="t-bull">{x}</li>)}</ul></div>
        <div><div className="ms2-subhead">Conflicting</div><ul className="ms2-list">{r.conflicting.map((x, i) => <li key={i} className="t-bear">{x}</li>)}{!r.conflicting.length && <li className="ms2-muted">None evaluated against.</li>}</ul></div>
      </div>
      <div className="ms2-subhead">All timeframes</div>
      <ul className="ms2-list cols">{MS_TFS.map(x => <li key={x}><span className="mono">{MS_TF[x].label}</span> {REGIME_LABEL[core.analyses[x].regime.id]}</li>)}</ul>
      <div className="ms2-subhead">Regime history ({core.symbol})</div>
      <ul className="ms2-list ms2-scroll">{snap.regimes.slice(0, 20).map((x, i) => <li key={i}><span className="mono">{MS_TF[x.tf].label}</span> {x.from ? REGIME_LABEL[x.from] : 'first observation'} → <b>{REGIME_LABEL[x.to]}</b> · {when(x.at, snap.live?.now ?? x.at)}</li>)}{!snap.regimes.length && <li className="ms2-muted">No regime recorded yet.</li>}</ul>
      {snap.regimes.length > 0 && (confirm
        ? <span className="ms2-confirm">Clear the regime history of {core.symbol}? <button type="button" className="ms2-btn danger" onClick={() => { store.clearRegimes(); setConfirm(false); }}>Yes, clear</button><button type="button" className="ms2-btn ghost" onClick={() => setConfirm(false)}>Keep</button></span>
        : <button type="button" className="ms2-btn ghost" onClick={() => setConfirm(true)}>Clear regime history</button>)}
      <p className="ms2-muted">Rule-based classification from the indicator calculations (Methodology). No AI model replaces or overrides them.</p>
    </Card>
  );
}

function SessionsCard({ core, live, digits }: { core: MsCore; live: MsLive; digits: number }) {
  const s = core.sessions;
  return (
    <Card id="sessions" icon="sessions" title="Sessions" right={<span className="ms2-muted">{s.current}</span>}>
      <div className="ms2-tablewrap"><table className="ms2-table compact">
        <thead><tr><th>Session</th><th>Status</th><th>Latest window H / L</th><th>Range vs avg</th><th>Trend</th><th>H / L status</th></tr></thead>
        <tbody>{s.sessions.map(x => (
          <tr key={x.id}>
            <th scope="row">{x.label} <span className="ms2-muted">{x.state.utcOffset}</span></th>
            <td><Badge tone={x.state.status === 'OPEN' ? 'bull' : 'muted'}>{x.state.status}</Badge> <span className="ms2-muted">{x.state.status === 'OPEN' ? 'closes in ' : 'opens in '}{countdown(x.state.countdownMs)}</span></td>
            <td className="mono">{x.high === null ? 'N/A' : `${px(x.high, digits)} / ${px(x.low, digits)}`}{x.forming ? ' (in progress)' : ''}</td>
            <td>{x.volatility.toLowerCase()}{x.range !== null && x.avgRange ? <span className="ms2-muted mono"> {num(x.range / x.avgRange, 2)}×</span> : ''}</td>
            <td className={'t-' + dirTone(x.trend)}>{x.trend.toLowerCase()}</td>
            <td>{x.highStatus ?? 'N/A'} / {x.lowStatus ?? 'N/A'}</td>
          </tr>
        ))}</tbody>
      </table></div>
      <p className="ms2-muted">Overlap now: {s.overlaps.length ? s.overlaps.join(' + ') : 'none'}. Session hours are local exchange-city hours with daylight-saving rules applied (Sydney 07–16, Tokyo 09–18, London 08–17, New York 08–17 local), from closed 15M candles. Clock {when(live.now, live.now)}.</p>
    </Card>
  );
}

function ConfluenceCard({ core, live }: { core: MsCore; live: MsLive }) {
  const c = core.confluence, ok = MS_TFS.filter(t => core.analyses[t].ok).length;
  const stale = MS_TFS.filter(t => live.status[t].status === 'STALE' || live.status[t].status === 'CACHED');
  const status = ok === 7 && !stale.length ? 'COMPLETE · 7 of 7 timeframes' : `PARTIAL · ${ok} of 7 analysable${c.missing.length ? ` (${c.missing.map(t => MS_TF[t].label).join(', ')} unavailable)` : ''}${stale.length ? `; ${stale.map(t => MS_TF[t].label).join(', ')} not fresh` : ''}`;
  return (
    <Card id="confluence" icon="confluence" title="Multi-timeframe confluence">
      <div className="ms2-dirrow">{c.rows.map(r => <span key={r.tf} className={'ms2-dir t-' + dirTone(r.dir)}><b>{MS_TF[r.tf].label}</b>{r.dir ?? 'N/A'}</span>)}</div>
      <dl className="ms2-kvs ms2-summary">
        <KV k="OVERALL ALIGNMENT" v={<>{c.alignment} <span className="ms2-muted mono">({c.bull}▲ {c.bear}▼ {c.neutral}• · weighted {signed(c.score, 2)})</span></>} tone={dirTone(c.alignment)} />
        <KV k="HIGHER TFs (1D/4H/2H)" v={c.htf} tone={dirTone(c.htf)} />
        <KV k="LOWER TFs (15M/5M/1M)" v={c.ltf} tone={dirTone(c.ltf)} />
        <KV k="MARKET CONDITION" v={core.overall.state} tone={STATE_TONE[core.overall.state]} />
        <KV k="ANALYSIS STATUS" v={status} tone={ok === 7 && !stale.length ? 'bull' : 'warn'} />
      </dl>
      <p className="ms2-muted">{c.htfInfluence} {c.ltfMomentum}</p>
      {c.conflicts.length > 0 && <><div className="ms2-subhead">Conflicts</div><ul className="ms2-list">{c.conflicts.map(x => <li key={x}>{x}</li>)}</ul></>}
    </Card>
  );
}

function CommentaryCard({ snap, tf }: { snap: MsSnapshot; tf: MsTf }) {
  return (
    <Card id="commentary" icon="commentary" title={`Analyst commentary · ${MS_TF[tf].label}`} wide right={<span className="ms2-muted">Generated {snap.commentaryAt ? when(snap.commentaryAt, snap.live?.now ?? snap.commentaryAt) : 'N/A'}</span>}>
      <ol className="ms2-qa">{snap.commentary.map((c, i) => (
        <li key={i}><b>{c.q}</b><p>{c.a}</p><span className="ms2-refs">Evidence: {c.refs.map(r => <button key={r} type="button" className="ms2-link" onClick={() => jump(r)}>{r}</button>)}</span></li>
      ))}</ol>
      <p className="ms2-muted">Evidence-based text generated by fixed rules from the metrics on this page and timestamped with the analysis it describes. No external language model is called, and the text cannot change any calculated value. Informational only — not a trading instruction.</p>
    </Card>
  );
}

function AlertsCard({ snap, store }: { snap: MsSnapshot; store: MsStore }) {
  const [confirm, setConfirm] = useState(false);
  const [onlyThis, setOnlyThis] = useState(true);
  const p = snap.prefs.alerts;
  const set = (next: Partial<AlertPrefs>) => store.setAlertPrefs({ ...p, ...next });
  const list = snap.alerts.filter(a => !onlyThis || a.symbol === snap.prefs.symbol);
  return (
    <Card id="alerts" icon="alerts" title="Alerts" right={<span className="ms2-muted">{list.length} in history</span>}>
      <div className="ms2-subhead">Alert on</div>
      <div className="ms2-chips">{ALERT_KINDS.map(k => <label key={k} className={'ms2-toggle' + (p.enabled[k] ? ' on' : '')}><input type="checkbox" checked={p.enabled[k]} onChange={e => set({ enabled: { ...p.enabled, [k]: e.target.checked } })} />{ALERT_LABEL[k]}</label>)}</div>
      <div className="ms2-subhead">Timeframes</div>
      <div className="ms2-chips">{MS_TFS.map(t => <label key={t} className={'ms2-toggle' + (p.tfs[t] ? ' on' : '')}><input type="checkbox" checked={p.tfs[t]} onChange={e => set({ tfs: { ...p.tfs, [t]: e.target.checked } })} />{MS_TF[t].label}</label>)}</div>
      <label className="ms2-inline"><input type="checkbox" checked={p.notify} onChange={e => set({ notify: e.target.checked })} /> Also notify through the app's notification settings (Settings &amp; Control Centre policy applies)</label>
      <div className="ms2-subhead">History <label className="ms2-inline small"><input type="checkbox" checked={onlyThis} onChange={e => setOnlyThis(e.target.checked)} /> {snap.prefs.symbol} only</label></div>
      <ul className="ms2-list ms2-scroll ms2-alerts">{list.slice(0, 40).map(a => <li key={a.id}><b>{a.title}</b><span className="ms2-muted"> · {when(a.at, snap.live?.now ?? a.at)}{a.candleT ? ` · candle ${utc(a.candleT)}` : ''}</span><div className="ms2-muted">{a.detail}</div></li>)}{!list.length && <li className="ms2-muted">No alerts yet. The first analysis of an instrument is the baseline; alerts are raised when a later closed candle changes something.</li>}</ul>
      {snap.alerts.length > 0 && (confirm
        ? <span className="ms2-confirm">Clear the whole alert history? <button type="button" className="ms2-btn danger" onClick={() => { store.clearAlerts(); setConfirm(false); }}>Yes, clear</button><button type="button" className="ms2-btn ghost" onClick={() => setConfirm(false)}>Keep</button></span>
        : <button type="button" className="ms2-btn ghost" onClick={() => setConfirm(true)}>Clear alert history</button>)}
      <p className="ms2-muted">Alerts describe what closed candles did while this view is open. They are not instructions and never trigger any transaction.</p>
    </Card>
  );
}

function ThresholdForm({ store, th }: { store: MsStore; th: MsThresholds }) {
  const [draft, setDraft] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(th).map(([k, v]) => [k, String(v)])));
  const [errs, setErrs] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);
  const save = (vals: Record<string, string>) => {
    const t = Object.fromEntries(Object.entries(vals).map(([k, v]) => [k, v.trim() === '' ? NaN : Number(v)])) as unknown as MsThresholds;
    const e = store.setThresholds(t);
    setErrs(e); setSaved(!e.length);
  };
  return (
    <form className="ms2-form" onSubmit={e => { e.preventDefault(); save(draft); }}>
      <div className="ms2-formgrid">{(Object.keys(THRESHOLD_RULES) as (keyof MsThresholds)[]).map(k => (
        <label key={k}><span>{THRESHOLD_RULES[k].label}</span><input className="mono" inputMode="decimal" value={draft[k] ?? ''} onChange={e => { setDraft({ ...draft, [k]: e.target.value }); setSaved(false); }} aria-label={THRESHOLD_RULES[k].label} /></label>
      ))}</div>
      {errs.length > 0 && <ul className="ms2-errs" role="alert">{errs.map(x => <li key={x}>{x}</li>)}</ul>}
      {saved && <div className="t-bull" role="status">Saved — the analysis now uses these thresholds.</div>}
      <div className="ms2-actions">
        <button type="submit" className="ms2-btn primary">Save thresholds</button>
        <button type="button" className="ms2-btn ghost" onClick={() => { const d = Object.fromEntries(Object.entries(DEFAULT_THRESHOLDS).map(([k, v]) => [k, String(v)])); setDraft(d); save(d); }}>Reset to defaults</button>
      </div>
    </form>
  );
}

function DataCard({ core, live, snap, store }: { core: MsCore; live: MsLive; snap: MsSnapshot; store: MsStore }) {
  const st = snap.stats;
  return (
    <Card id="data" icon="data" title="Data quality, methodology & settings" wide>
      <div className="ms2-tablewrap"><table className="ms2-table compact">
        <thead><tr><th>TF</th><th>Series</th><th>Data</th><th>Closed candles</th><th>Rejected rows</th><th>Gaps</th><th>Newest closed candle</th><th>Received</th><th>Source</th></tr></thead>
        <tbody>{MS_TFS.map(t => { const s = core.series[t]; const last = s.closed[s.closed.length - 1]; return (
          <tr key={t}><th scope="row">{MS_TF[t].label}</th><td>{s.status}</td><td><StatusChip s={live.status[t].status} why={live.status[t].why} /></td><td className="mono">{s.closed.length}</td><td className="mono">{s.rejected}</td><td className="mono">{s.gaps}</td><td className="mono">{last ? utc(last.t) : 'N/A'}</td><td>{s.fetchedAt ? when(s.fetchedAt, live.now) : 'N/A'}</td><td>{s.source ?? 'N/A'}{s.derived ? ` (${s.derived.complete} buckets, ${s.derived.shortened} closure-shortened, ${s.derived.dropped} dropped)` : ''}{s.reason ? <div className="ms2-muted">{s.reason}</div> : null}</td></tr>
        ); })}</tbody>
      </table></div>
      <p className="ms2-muted">Requests this session: {st.requests} · cache hits {st.cacheHits} · shared in-flight {st.deduped} · failures {st.failures} · last latency {st.lastLatencyMs === null ? 'N/A' : st.lastLatencyMs + ' ms'}. Six requests load all seven timeframes (2H is built from 1H); a timeframe is requested again only after a newer candle of it can have closed. Gaps include market closures.</p>
      <p className="ms2-muted">Structure / liquidity settings: Strategy Builder (swing sensitivity {core.cfg.swingStrength}, close confirmation {core.cfg.bosCloseConfirm ? 'on' : 'off'}, BOS ≥ {core.cfg.bosMinAtr} ATR, CHOCH ≥ {core.cfg.chochMinAtr} ATR, equal levels ≤ {core.cfg.equalTolAtr} ATR, minimum {core.cfg.minBars} closed candles, stale after {core.cfg.freshnessPeriods} periods).{core.cfgNote ? ' ' + core.cfgNote : ''}</p>
      <details className="ms2-details"><summary><Icon name="data" /> Methodology — how every value is calculated</summary><ul className="ms2-list">{RULES.map(r => <li key={r.name}><b>{r.name}.</b> {r.rule}</li>)}</ul></details>
      <details className="ms2-details"><summary><Icon name="settings" /> Classification thresholds</summary><ThresholdForm key={JSON.stringify(core.th)} store={store} th={core.th} /></details>
    </Card>
  );
}
