import { ENGINES, HOUSE_ENGINE_ID, houseLabel } from '../engines.ts';
import type { Briefing, BriefLine, Opportunity, OpportunityResult, Sentiment, WatchRow } from '../model.ts';
import { ageText, alignment, fmtPrice, matrixCell } from '../model.ts';
import type { EngineTf, MatrixCell, TfAnalysis } from '../types.ts';
import { MATRIX_TIMEFRAMES } from '../types.ts';
import { countdown, eatClock } from '../sessions.ts';
import { maStrategyText } from '../../../server/lib/mastrategy.js';
import { Badge, cellLabel, cellTone, Empty, Skeleton, type Tone } from './ui.tsx';

/* ------------------------------------------------------------ briefing */

function Lines({ title, lines, onOpen, empty }: { title: string; lines: readonly BriefLine[]; onOpen: (s: string) => void; empty: string }) {
  return (
    <div className="mcc-brief-block">
      <h3>{title}</h3>
      {lines.length ? <ul>{lines.map((l, i) => <li key={i}>{l.symbol ? <button type="button" className="mcc-link" onClick={() => onOpen(l.symbol as string)}>{l.text}</button> : l.text}</li>)}</ul> : <p className="mcc-mute">{empty}</p>}
    </div>
  );
}

export function BriefingPanel({ b, ready, onOpen }: { b: Briefing; ready: boolean; onOpen: (s: string) => void }) {
  if (!ready) return <Skeleton lines={5} />;
  const trendTone: Tone = b.overallTrend === 'Bullish' ? 'good' : b.overallTrend === 'Bearish' ? 'bad' : 'muted';
  return (
    <div className="mcc-brief">
      <div className="mcc-brief-top">
        <div><span className="k">Overall trend</span><Badge tone={trendTone}>{b.overallTrend}</Badge></div>
        <div><span className="k">Strength score</span><b>{b.strength === null ? '—' : b.strength + ' / 100'}</b></div>
        <div><span className="k">Volatility</span><b>{b.volatility}</b></div>
        <div><span className="k">Dominant session</span><b>{b.session}</b></div>
      </div>
      <p className="mcc-brief-key"><span className="k">Key observation</span>{b.keyObservation}</p>
      <div className="mcc-brief-grid">
        <Lines title="Strongest bullish" lines={b.strongestBullish} onOpen={onOpen} empty="No market with a clear bullish majority." />
        <Lines title="Strongest bearish" lines={b.strongestBearish} onOpen={onOpen} empty="No market with a clear bearish majority." />
        <Lines title="Key levels" lines={b.levels} onOpen={onOpen} empty="No support / resistance read yet." />
        <Lines title="Breakouts" lines={b.breakouts} onOpen={onOpen} empty="No close beyond the H1 Bollinger bands." />
        <Lines title="Reversal risk" lines={b.reversals} onOpen={onOpen} empty="No overbought / oversold reading against the trend." />
        <Lines title="Timeframe conflicts" lines={b.conflicts} onOpen={onOpen} empty="No D1 / H1 conflict." />
        <Lines title="Upcoming events" lines={b.events} onOpen={onOpen} empty="No high-impact release in the next 24 h." />
        <Lines title="Trading opportunities" lines={b.opportunities} onOpen={onOpen} empty="No qualified opportunity right now." />
      </div>
      <div className="mcc-brief-block"><h3>Momentum</h3><p>{b.momentum}</p></div>
      {b.riskWarning.length ? <div className="mcc-brief-risk" role="note"><b>Risk warning</b><ul>{b.riskWarning.map((r, i) => <li key={i}>{r}</li>)}</ul></div> : null}
      <p className="mcc-note">{b.basis} Generated {eatClock(b.at, true)} EAT by deterministic rules over the analyses above — no language model wrote these sentences.</p>
    </div>
  );
}

/* ------------------------------------------------------------ sentiment */

export function SentimentPanels({ list }: { list: readonly Sentiment[] }) {
  return (
    <div className="mcc-senti-grid">
      {list.map(s => {
        const tone: Tone = s.dominant === 'BULLISH' ? 'good' : s.dominant === 'BEARISH' ? 'bad' : 'muted';
        return (
          <article key={s.id} className="mcc-senti" data-group={s.id} aria-label={s.label + ' technical sentiment'}>
            <header><h3>{s.label}</h3><Badge tone={tone}>{s.dominant === 'UNKNOWN' ? 'No data' : s.dominant.charAt(0) + s.dominant.slice(1).toLowerCase()}</Badge></header>
            {s.cells ? <>
              <div className="mcc-senti-bar" role="img" aria-label={`Bullish ${s.bullishPct}%, neutral ${s.neutralPct}%, bearish ${s.bearishPct}%`}>
                <i className="b" style={{ width: (s.bullishPct ?? 0) + '%' }} /><i className="n" style={{ width: (s.neutralPct ?? 0) + '%' }} /><i className="s" style={{ width: (s.bearishPct ?? 0) + '%' }} />
              </div>
              <dl>
                <div><dt>Bullish</dt><dd className="up">{s.bullishPct}%</dd></div>
                <div><dt>Neutral</dt><dd>{s.neutralPct}%</dd></div>
                <div><dt>Bearish</dt><dd className="down">{s.bearishPct}%</dd></div>
                <div><dt>Trend strength</dt><dd>{s.strength === null ? '—' : s.strength + '%'}</dd></div>
                <div><dt>Momentum</dt><dd>{s.momentum}</dd></div>
                <div><dt>MTF alignment</dt><dd>{s.alignedPct === null ? '—' : s.alignedPct + '% aligned'}</dd></div>
              </dl>
            </> : <p className="mcc-mute">{s.members.length ? 'Waiting for D1 / H4 / H1 analyses.' : 'No market of this group has a provider here.'}</p>}
            <footer>{s.members.join(' · ')} · {s.cells}/{s.expected} timeframe readings</footer>
          </article>
        );
      })}
      <p className="mcc-note wide">Calculated technical sentiment: the share of D1 / H4 / H1 trend readings that are bullish, bearish or neutral, computed by this app from candle data. It is not positioning, order-flow or COT data.</p>
    </div>
  );
}

/* ------------------------------------------------------------ opportunities */

function OppCard({ o, now, onView, onChart }: { o: Opportunity; now: number; onView: (s: string) => void; onChart: (s: string) => void }) {
  const d = o.digits;
  const left = o.expiresAt !== null ? o.expiresAt - now : null;
  return (
    <article className={'mcc-opp ' + (o.side === 'BUY' ? 'buy' : 'sell')} data-opportunity={o.display}>
      <header>
        <button type="button" className="mcc-link sym" onClick={() => onChart(o.symbol)}>{o.display}</button>
        <Badge tone={o.side === 'BUY' ? 'good' : 'bad'}>{o.side}</Badge>
        <span className="mcc-mute">{o.timeframe}</span>
      </header>
      <dl className="mcc-opp-grid">
        <div><dt>Price</dt><dd>{fmtPrice(o.price, d)}</dd></div>
        <div><dt>Entry zone</dt><dd>{fmtPrice(o.entryLow, d)} – {fmtPrice(o.entryHigh, d)}</dd></div>
        <div><dt>Stop loss</dt><dd className="down">{fmtPrice(o.stopLoss, d)}</dd></div>
        <div><dt>TP1</dt><dd className="up">{fmtPrice(o.tp1, d)}</dd></div>
        <div><dt>TP2</dt><dd className="up">{fmtPrice(o.tp2, d)}</dd></div>
        <div><dt>TP3</dt><dd className="up">{fmtPrice(o.tp3, d)}</dd></div>
        <div><dt>Confidence</dt><dd>{o.confidence === null ? '—' : o.confidence + '%'}{o.setupScore !== null ? ' · score ' + o.setupScore : ''}</dd></div>
        <div><dt>Reward : risk</dt><dd>1 : {o.rr.toFixed(2)}</dd></div>
        <div><dt>Age</dt><dd>{ageText(o.ageMs)}</dd></div>
        <div><dt>Expires</dt><dd>{left === null ? '—' : left <= 0 ? 'Expired' : 'in ' + countdown(left)}</dd></div>
      </dl>
      <p className="mcc-opp-why">{o.justification}</p>
      <footer>
        <span className="mcc-mute">{o.source} · <span data-engine={HOUSE_ENGINE_ID} title={houseLabel()}>House decision · S1</span></span>
        <button type="button" className="mcc-btn primary sm" onClick={() => onView(o.symbol)}>VIEW ANALYSIS</button>
      </footer>
    </article>
  );
}

/** Phase 3D: which engine decides, and which views are method-specific. */
function EngineNote() {
  return (
    <details className="mcc-note wide" data-engine-note>
      <summary>Engines: one house decision, other views are method-specific</summary>
      <ul>{ENGINES.map(e => <li key={e.id} data-engine-role={e.role}><b>{e.short}</b> {e.name} — {e.role === 'house' ? 'HOUSE DECISION (the only engine that can lead to an order)' : 'method-specific view, may disagree, never triggers orders'} · {e.where}</li>)}</ul>
    </details>
  );
}

export function Opportunities({ res, now, ready, onView, onChart }: { res: OpportunityResult; now: number; ready: boolean; onView: (s: string) => void; onChart: (s: string) => void }) {
  if (!ready) return <Skeleton lines={4} />;
  if (!res.list.length) {
    return (
      <div className="mcc-noopp" role="status">
        <b>NO QUALIFIED OPPORTUNITIES</b>
        <span>{res.directional ? res.directional + ' directional reading' + (res.directional === 1 ? '' : 's') + ' did not pass validation.' : 'The engine has no BUY / SELL reading on the watchlist right now.'}</span>
        {res.excluded.length ? <details><summary>Why readings were not listed</summary><ul>{res.excluded.slice(0, 8).map(e => <li key={e.symbol}><b>{e.symbol}</b> — {e.reason}</li>)}</ul></details> : null}
        <EngineNote />
      </div>
    );
  }
  return (
    <div className="mcc-opps">
      {res.list.map(o => <OppCard key={o.symbol} o={o} now={now} onView={onView} onChart={onChart} />)}
      <EngineNote />
      {res.excluded.length ? <details className="mcc-note wide"><summary>{res.excluded.length} reading{res.excluded.length === 1 ? '' : 's'} excluded</summary><ul>{res.excluded.slice(0, 8).map(e => <li key={e.symbol}><b>{e.symbol}</b> — {e.reason}</li>)}</ul></details> : null}
    </div>
  );
}

/* ------------------------------------------------------------ MTF matrix */

export interface MatrixProps {
  readonly symbols: readonly string[];
  readonly rows: readonly WatchRow[];
  readonly analysis: (s: string, tf: EngineTf) => TfAnalysis | null;
  readonly state: (s: string, tf: EngineTf) => string;
  readonly focus: string | null;
  readonly onFocus: (s: string | null) => void;
  readonly onChart: (s: string) => void;
}

export function Matrix({ symbols, rows, analysis, state, focus, onFocus, onChart }: MatrixProps) {
  const disp = (s: string) => rows.find(r => r.inst.symbol === s)?.inst.display ?? s;
  const cellOf = (s: string, tf: EngineTf): MatrixCell => {
    const st = state(s, tf);
    if (st === 'unsupported') return 'UNAVAILABLE';
    return matrixCell(analysis(s, tf), st === 'loading' || st === 'idle');
  };
  const f = focus ? rows.find(r => r.inst.symbol === focus) : null;
  return (
    <div className="mcc-matrix">
      <div className="mcc-table-wrap">
        <table className="mcc-mtable" aria-label="Multi-timeframe trend matrix">
          <thead><tr><th scope="col">Market</th>{MATRIX_TIMEFRAMES.map(tf => <th key={tf} scope="col">{tf}</th>)}<th scope="col">Alignment</th></tr></thead>
          <tbody>
            {symbols.map(s => {
              const cells = MATRIX_TIMEFRAMES.map(tf => cellOf(s, tf));
              const al = alignment(cells);
              return (
                <tr key={s} className={focus === s ? 'sel' : ''}>
                  <th scope="row"><button type="button" className="mcc-link" onClick={() => onFocus(focus === s ? null : s)} aria-expanded={focus === s}>{disp(s)}</button></th>
                  {cells.map((c, i) => {
                    const tf = MATRIX_TIMEFRAMES[i] as EngineTf;
                    const a = analysis(s, tf);
                    return (
                      <td key={tf}>
                        <button type="button" className={'mcc-cell ' + cellTone(c) + (a?.status === 'STALE' ? ' stale' : '')} data-state={state(s, tf)} onClick={() => onFocus(s)} title={`${disp(s)} ${tf}: ${cellLabel(c)}${a && a.trend ? ' · trend ' + a.trend.toLowerCase() : ''}${a && typeof a.biasScore === 'number' ? ' · bias ' + a.biasScore : ''}${a?.status === 'STALE' ? ' · stale: ' + String(a.detail || 'last candle stale').slice(0, 120) : ''}${state(s, tf) === 'unsupported' ? ' · no ' + tf + ' candle provider for this market on this surface' : ''}${state(s, tf) === 'failed' && a?.detail ? ' · ' + String(a.detail).slice(0, 120) : ''}`}
                          aria-label={`${disp(s)} ${tf} ${cellLabel(c)}`}>{c === 'LOADING' ? '…' : c === 'UNAVAILABLE' ? '—' : c === 'BULLISH' ? '▲' : c === 'BEARISH' ? '▼' : c === 'CONFLICT' ? '!' : '◆'}</button>
                      </td>
                    );
                  })}
                  <td className={'al ' + (al.dir === 'BULLISH' ? 'up' : al.dir === 'BEARISH' ? 'down' : '')}>{al.label}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="mcc-legend" aria-hidden="true"><span><i className="mcc-cell bull" />Bullish</span><span><i className="mcc-cell bear" />Bearish</span><span><i className="mcc-cell neutral" />Neutral</span><span><i className="mcc-cell conflict" />Conflicting (trend vs engine vote)</span></div>
      {f && f.inst.symbol ? (
        <div className="mcc-mdetail" role="region" aria-label={f.inst.display + ' timeframe detail'}>
          <header><b>{f.inst.display}</b> — timeframe detail <button type="button" className="mcc-link" onClick={() => onChart(f.inst.symbol as string)}>Show on chart</button><button type="button" className="mcc-link" onClick={() => onFocus(null)} aria-label="Close detail">✕</button></header>
          <div className="mcc-table-wrap">
            <table className="mcc-dtable">
              <thead><tr><th>TF</th><th>Trend</th><th>Engine vote</th><th>Bias</th><th>RSI</th><th>MACD hist</th><th>ATR</th><th>EMA 20/50 strategy</th><th>Last candle</th></tr></thead>
              <tbody>
                {MATRIX_TIMEFRAMES.map(tf => {
                  const a = analysis(f.inst.symbol as string, tf);
                  const st = state(f.inst.symbol as string, tf);
                  if (!a || a.status === 'UNAVAILABLE') return <tr key={tf}><th>{tf}</th><td colSpan={6} className="mcc-mute">{st === 'loading' || st === 'idle' ? 'Loading…' : a?.detail ?? 'No analysis available.'}</td><td title={a?.maStrategy?.detail}>{maStrategyText(a?.maStrategy)}</td><td className="mcc-mute">—</td></tr>;
                  return (
                    <tr key={tf}>
                      <th>{tf}</th><td>{a.trend ?? '—'}</td><td>{a.direction === 'BULLISH' ? 'BUY' : a.direction === 'BEARISH' ? 'SELL' : 'WAIT'}</td>
                      <td>{typeof a.biasScore === 'number' ? a.biasScore : '—'}</td><td>{typeof a.rsi === 'number' ? a.rsi.toFixed(1) : '—'}</td>
                      <td>{a.macd && typeof a.macd.histogram === 'number' ? a.macd.histogram.toFixed(f.inst.digits + 1) : '—'}</td>
                      <td>{fmtPrice(a.atr ?? null, f.inst.digits)}</td>
                      <td title={a.maStrategy?.detail}>{maStrategyText(a.maStrategy)}</td>
                      <td>{typeof a.analysedAt === 'number' ? eatClock(a.analysedAt) + ' EAT' : '—'}{a.status === 'STALE' ? ' (stale)' : ''}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
      {!symbols.length ? <Empty title="No market to show" /> : null}
    </div>
  );
}
