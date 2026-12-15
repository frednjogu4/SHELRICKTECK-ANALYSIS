/* Timeframe Strength Matrix card on the Sniper Entry page (read-only). */
import { Fragment, useState, useSyncExternalStore } from 'react';
import type { MatrixStore } from './matrixmount.tsx';
import type { MatrixRow, MatrixView } from './matrix.ts';
import type { Confirmation, Dir, EvidenceState, SeriesStatus, Tf } from './types.ts';
import { ago, useNow } from './components/bits.tsx';

const tone = (d: Dir | EvidenceState | string): string => d.includes('BULL') ? 'bull' : d.includes('BEAR') ? 'bear' : d.includes('CONFLICT') || d === 'STALE' ? 'warn' : 'neu';
const dirLabel = (d: Dir) => d === 'INSUFFICIENT' ? 'N/A' : d;
const pct = (v: number | null) => v === null ? 'N/A' : v + '%';
const hms = (ms: number) => new Date(ms).toISOString().slice(11, 19) + ' UTC';
const statusTone = (s: SeriesStatus) => s === 'OK' ? 'bull' : s === 'STALE' || s === 'INSUFFICIENT' ? 'warn' : 'bear';
const confTone = (c: Confirmation) => c === 'CONFIRMED' ? 'bull' : c === 'DEVELOPING' ? 'gold' : c === 'STALE' ? 'warn' : 'neu';
const age = (sec: number | null) => sec === null ? '' : sec < 3600 ? Math.round(sec / 60) + ' min' : sec < 172800 ? Math.round(sec / 3600) + ' h' : Math.round(sec / 86400) + ' d';

function Pill({ t, children, title }: { t: string; children: string; title?: string | undefined }) {
  return <span className={'sdm-pill sdm-' + t} title={title}>{children}</span>;
}
function Bar({ bull, bear, label }: { bull: number | null; bear: number | null; label: string }) {
  if (bull === null || bear === null) return <div className="sdm-bar sdm-bar-na" role="img" aria-label={label + ': N/A'} />;
  const n = Math.max(0, 100 - bull - bear);
  return (
    <div className="sdm-bar" role="img" aria-label={`${label}: bullish ${bull}%, bearish ${bear}%, unresolved ${n}%`}>
      <i className="b" style={{ width: bull + '%' }} /><i className="n" style={{ width: n + '%' }} /><i className="s" style={{ width: bear + '%' }} />
    </div>
  );
}

function Summary({ v }: { v: MatrixView }) {
  const o = v.overall, c = o.counts;
  return (
    <div className="sdm-summary" data-sdm="summary">
      <div className="sdm-cell sdm-wide"><span className="sdm-k">Weighted bias · all seven timeframes</span><b className={'sdm-big sdm-t-' + tone(o.classification)} data-sdm="overall">{o.classification}</b><Bar bull={o.bull} bear={o.bear} label="Weighted evidence" /></div>
      <div className="sdm-cell"><span className="sdm-k">Bullish evidence</span><b className="sdm-t-bull" data-sdm="bull">{pct(o.bull)}</b></div>
      <div className="sdm-cell"><span className="sdm-k">Bearish evidence</span><b className="sdm-t-bear" data-sdm="bear">{pct(o.bear)}</b></div>
      <div className="sdm-cell"><span className="sdm-k">Unresolved</span><b>{pct(o.neutral)}</b></div>
      <div className="sdm-cell"><span className="sdm-k">Weighted coverage</span><b data-sdm="coverage">{o.coverage}%</b></div>
      <div className="sdm-cell"><span className="sdm-k">Bull / bear / neutral / conflict / N/A</span><b data-sdm="counts"><span className="sdm-t-bull">{c.bullish}</span> / <span className="sdm-t-bear">{c.bearish}</span> / {c.neutral} / <span className="sdm-t-warn">{c.conflicting}</span> / {c.insufficient}</b></div>
      <div className="sdm-cell"><span className="sdm-k">Aligned / opposed</span><b>{o.aligned} / {o.opposed}</b></div>
      <div className="sdm-cell"><span className="sdm-k">Confirmation</span><Pill t={confTone(o.confirmation)}>{o.confirmation}</Pill></div>
      <div className="sdm-cell"><span className="sdm-k">Data quality</span><b>{o.quality}</b></div>
      <div className="sdm-cell sdm-posture">
        <span className="sdm-k">Structure posture</span>
        <b className={'sdm-t-' + tone(v.posture.classification)} data-sdm="posture">{v.posture.classification}</b>
        <ul className="sdm-why">{[...new Set([...o.why, ...v.posture.why])].slice(0, 4).map((w, i) => <li key={i}>{w}</li>)}</ul>
        {o.htfConflict && <p className="sdm-warnline" data-sdm="htfConflict">Higher-timeframe conflict: {o.htfConflict}</p>}
      </div>
    </div>
  );
}

function Detail({ r }: { r: MatrixRow }) {
  return (
    <div className="sdm-detail">
      <p><b>{r.tf}</b> · weight {r.weight}% · {r.alignment}</p>
      <p>Confirmation: <Pill t={confTone(r.confirmation)}>{r.confirmation}</Pill> {r.confirmationWhy}</p>
      <table className="sdm-comp">
        <caption>How {r.tf} strength was scored. Only evaluated components carry weight.</caption>
        <thead><tr><th scope="col">Component</th><th scope="col">Weight</th><th scope="col">Evidence</th><th scope="col">Reading</th></tr></thead>
        <tbody>
          {r.components.map(c => (
            <tr key={c.id} data-sdm-component={c.id}>
              <th scope="row">{c.label}</th><td>{c.weight}</td><td><Pill t={tone(c.state)}>{c.state}</Pill></td>
              <td><span>{c.value}</span>{c.explanation && <small> {c.explanation}</small>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="sdm-muted">Data: {r.note} {r.source ? `Source: ${r.source}.` : 'No source answered.'}</p>
    </div>
  );
}

function Row({ r, open, onToggle }: { r: MatrixRow; open: boolean; onToggle(): void }) {
  const id = 'sdm-detail-' + r.tf;
  const na = r.bull === null;
  return (
    <Fragment>
      <tr data-sdm-row={r.tf} data-dir={r.dir} data-status={r.status} className={open ? 'sdm-open' : ''}>
        <th scope="row"><button type="button" className="sdm-tf" aria-expanded={open} aria-controls={id} onClick={onToggle}>{r.tf}</button><small className="sdm-w">{r.weight}%</small></th>
        <td><Pill t={tone(r.dir)}>{dirLabel(r.dir)}</Pill></td>
        <td data-sdm-strength>{r.strength === null ? <span className="sdm-muted">N/A</span> : <><b className={'sdm-t-' + tone(r.dir)}>{r.strength}%</b> <small className="sdm-muted">{r.strengthClass}</small></>}</td>
        <td className="sdm-barcell"><Bar bull={r.bull} bear={r.bear} label={r.tf + ' evidence'} /><small className="sdm-muted">{na ? 'N/A' : `${r.bull} / ${r.bear} / ${r.neutral}`}</small></td>
        <td className={'sdm-t-' + (r.trend === 'UPTREND' ? 'bull' : r.trend === 'DOWNTREND' ? 'bear' : 'neu')}>{r.trend === 'UNKNOWN' ? 'N/A' : r.trend}</td>
        <td className="sdm-nowrap">{r.structure ?? <span className="sdm-muted">N/A</span>}</td>
        <td className="sdm-break">{r.lastBreak ? <><span className={'sdm-t-' + tone(r.lastBreak.dir)}>{r.lastBreak.text}</span><small className="sdm-muted">{r.lastBreak.when.slice(5)}</small>{r.lastBreak.status === 'PROVISIONAL' && <small className="sdm-t-warn">provisional (forming candle)</small>}</> : <span className="sdm-muted">None</span>}</td>
        <td><Pill t={tone(r.momentum)}>{r.momentum === 'UNAVAILABLE' ? 'N/A' : r.momentum}</Pill></td>
        <td data-sdm-coverage className="sdm-cov">{r.coverage}%{r.unavailable ? <small className="sdm-muted">{r.unavailable} of 7 n/a</small> : null}</td>
        <td className="sdm-data"><Pill t={statusTone(r.status)} title={r.reason ?? undefined}>{r.status === 'UNAVAILABLE' ? 'NO DATA' : r.status === 'INSUFFICIENT' ? 'TOO FEW' : r.status}</Pill>{r.lastCloseT !== null && <small className="sdm-muted" title={`${r.closed} closed candles`}>{age(r.ageSec)} old</small>}</td>
      </tr>
      {open && <tr className="sdm-detailrow" id={id}><td colSpan={10}><Detail r={r} /></td></tr>}
      {!open && r.reason && r.status !== 'OK' && <tr className="sdm-reasonrow"><td colSpan={10}>{r.tf}: {r.reason}</td></tr>}
    </Fragment>
  );
}

export function MatrixCard({ store, clock, onRefresh }: { store: MatrixStore; clock: () => number; onRefresh(): void }) {
  const s = useSyncExternalStore(store.subscribe, store.get);
  const now = useNow(1000, clock);
  const [open, setOpen] = useState<Tf | null>(null);
  const v = s.view && s.view.symbol === s.symbol ? s.view : null;
  const state = s.busy && !v ? 'LOADING' : s.status === 'ERROR' || (v && v.rows.every(r => r.status === 'UNAVAILABLE')) ? 'UNAVAILABLE' : v ? (v.overall.classification === 'INSUFFICIENT DATA' ? 'INSUFFICIENT DATA' : 'READY') : s.running ? 'LOADING' : 'PAUSED';
  const left = Math.max(0, Math.ceil((s.nextAt - now) / 1000));
  return (
    <div className="sdm" data-sdm-state={state}>
      <div className="sd-card-head sdm-head">
        <div>
          <h2 id="sdMatrixTitle">Timeframe strength matrix</h2>
          <p className="sd-sub"><b data-sdm="symbol">{s.symbol || '—'}</b> · D1 · H4 · H3 · H1 · M15 · M5 · M1 · closed candles only · evidence strength, not a probability</p>
        </div>
        <div className="sdm-actions">
          <Pill t={state === 'READY' ? 'bull' : state === 'UNAVAILABLE' ? 'bear' : state === 'INSUFFICIENT DATA' ? 'warn' : 'neu'}>{state}</Pill>
          <button type="button" className="sdm-btn" data-sdm="refresh" disabled={s.busy} onClick={onRefresh}>{s.busy ? 'Reading…' : 'Refresh matrix'}</button>
        </div>
      </div>
      <p className="sdm-meta" data-sdm="meta" role="status" aria-live="polite">
        {s.busy ? `Reading closed candles for seven timeframes of ${s.symbol}…` : !s.running ? 'Paused while Sniper Entry is not on screen.' : (s.lastAt ? `Last analysis ${hms(s.lastAt)} · ${ago(s.lastAt, now)} · ` : '') + `next in ${left} s`}
        {v && <> · Feed: {v.feed} · Settings {v.configVersion} (Strategy Builder) · engine {v.engineVersion}</>}
      </p>
      {s.status === 'ERROR' && <p className="sdm-warnline" role="alert" data-sdm="error">The matrix could not be built: {s.error} Nothing is inferred; press Refresh matrix to retry.</p>}
      {v && v.notes.map((n, i) => <p className="sdm-warnline" key={i}>{n}</p>)}
      {!v && s.status !== 'ERROR' && <p className="sdm-empty" data-sdm="empty">{s.running ? 'Reading verified closed candles…' : 'The matrix loads when Sniper Entry is open.'}</p>}
      {v && <Summary v={v} />}
      {v && (
        <div className="sdm-scroll" tabIndex={0} aria-label="Timeframe strength matrix table, scrolls sideways on small screens">
          <table className="sdm-table" data-sdm="table">
            <caption className="sdm-sr">Strength by timeframe for {v.symbol}. Open a timeframe for its scored components.</caption>
            <thead><tr><th scope="col">TF · weight</th><th scope="col">Direction</th><th scope="col">Strength</th><th scope="col">Bull / bear / unresolved</th><th scope="col">Trend</th><th scope="col">Structure</th><th scope="col">Last BOS / CHOCH</th><th scope="col">Momentum</th><th scope="col">Coverage</th><th scope="col">Data</th></tr></thead>
            <tbody>{v.rows.map(r => <Row key={r.tf} r={r} open={open === r.tf} onToggle={() => setOpen(open === r.tf ? null : r.tf)} />)}</tbody>
          </table>
        </div>
      )}
      <p className="sdm-foot">Read-only. Strength is the share of the weighted evidence (trend, structure, BOS / CHOCH, liquidity, order blocks / FVG, momentum, candle) that points one way. It is not a probability of profit and not an instruction. Timeframe weights {v ? v.rows.map(r => `${r.tf} ${r.weight}`).join(' · ') : 'D1 25 · H4 20 · H3 15 · H1 15 · M15 10 · M5 10 · M1 5'}; a direction is called STRONG only when no higher timeframe (D1 / H4 / H3) opposes it. H3 is built from closed H1 candles. A missing reading counts toward neither side.</p>
    </div>
  );
}
