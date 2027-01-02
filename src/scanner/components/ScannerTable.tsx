import type { KeyboardEvent } from 'react';
import type { ScannerRow } from '../model.ts';
import { fmt } from '../model.ts';
import type { SignalCell, Timeframe, Tone } from '../types.ts';
import { Meter, Pill, dirLabel, dirTone } from './ui.tsx';

type AnalysisState = 'idle' | 'loading' | 'ready' | 'failed' | 'unsupported';

const cellTone: Record<SignalCell['kind'], string> = {
  buy: 'buy', sell: 'sell', 'lean-up': 'lean lean-up', 'lean-down': 'lean lean-dn', wait: 'wait',
  stale: 'gray', nodata: 'gray', unavailable: 'gray', 'scan-failed': 'gray', scanning: 'gray'
};

/** The engine's own signal state, worded exactly as the app has always worded it. */
function SignalBadge({ cell, symbol, onRetry }: { cell: SignalCell; symbol: string; onRetry: () => void }) {
  return (
    <>
      <span className={`badge msx-sig ${cellTone[cell.kind]}`} title={cell.title || undefined}>
        {cell.text}
        {cell.live ? <span {...cell.live}>{cell.liveText}</span> : cell.liveText ? <span className="score-unavailable" title="Trade confidence is unavailable">{cell.liveText}</span> : null}
        {cell.retry ? (
          <button type="button" className="btn sm ghost msig-retry" aria-label={`Retry scan for ${symbol}`} onClick={(e) => { e.stopPropagation(); onRetry(); }}>Retry</button>
        ) : null}
      </span>
      {cell.source ? <div className="tiny faint msx-src">{`source: ${cell.source}`}</div> : null}
    </>
  );
}

function Missing({ state, tf }: { state: AnalysisState; tf: Timeframe }) {
  if (state === 'loading' || state === 'idle') return <span className="msx-skel" aria-label="Loading">···</span>;
  if (state === 'unsupported') return <span className="t-muted" title="Index CFD: intraday candles only through Exness MT5 in the PC app">n/a</span>;
  return <span className="t-muted" title={`No verified ${tf} candles`}>—</span>;
}

export function ScannerTable({ rows, tf, selected, analysisState, onSelect, onRetry, onPin, emptyText }: {
  rows: readonly ScannerRow[]; tf: Timeframe; selected: string | null;
  analysisState: (symbol: string) => AnalysisState;
  onSelect: (symbol: string) => void; onRetry: () => void; onPin: ((symbol: string) => void) | null; emptyText: string;
}) {
  const key = (e: KeyboardEvent<HTMLTableRowElement>, symbol: string) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(symbol); } };
  return (
    <section className="msx-card msx-table-card" aria-label="Scanner results">
      <div className="msx-table-wrap">
        <table className="msx-table" id="mktTable">
          <thead>
            <tr>
              <th scope="col">Instrument</th><th scope="col" className="r">Price</th><th scope="col">Trend</th><th scope="col">TF</th>
              <th scope="col" className="r">RSI</th><th scope="col" className="r">MACD</th><th scope="col">EMA</th><th scope="col" className="r">ATR</th>
              <th scope="col">Signal</th><th scope="col">Confidence</th><th scope="col" className="r">R:R</th><th scope="col">Status</th><th scope="col" className="r">Action</th>
            </tr>
          </thead>
          <tbody id="mktBody">
            {rows.map(r => {
              const a = r.analysis && r.analysis.status !== 'UNAVAILABLE' && r.analysis.status !== 'INVALID_DATA' ? r.analysis : null;
              const st = a ? 'ready' : analysisState(r.inst.symbol);
              const d = r.inst.digits;
              const rsi = a?.rsi ?? null;
              const rsiTone: Tone = rsi === null ? 'muted' : rsi >= 70 || rsi <= 30 ? 'gold' : rsi >= 55 ? 'good' : rsi <= 45 ? 'bad' : 'muted';
              const h = a?.macd?.histogram ?? null;
              const score = r.score.score;
              const engineConf = r.reading?.confidence;
              return (
                <tr key={r.inst.symbol} data-symbol={r.inst.symbol} className={`${selected === r.inst.symbol ? 'sel ' : ''}msx-row-${r.statusTone}`} tabIndex={0}
                  onClick={() => onSelect(r.inst.symbol)} onKeyDown={(e) => key(e, r.inst.symbol)} aria-label={`${r.inst.display}: open analysis`}>
                  <td data-label="Instrument">
                    <div className="msx-inst-wrap">
                    {onPin && (
                      <button type="button" className={`msx-pin watch-pin${r.pinned ? ' on' : ''}`} data-sym={r.inst.symbol} aria-pressed={r.pinned}
                        aria-label={`${r.pinned ? 'Unpin' : 'Pin'} ${r.inst.display} ${r.pinned ? 'from' : 'to'} watchlist`} title={r.pinned ? 'Pinned to Watchlist' : 'Pin to Watchlist'}
                        onClick={(e) => { e.stopPropagation(); onPin(r.inst.symbol); }}>{r.pinned ? '★' : '☆'}</button>
                    )}
                    <div className="msx-inst">
                      <b>{r.inst.display}</b>
                      <span className="msx-inst-sub">{r.inst.assetClass} · <span data-mstat={r.inst.symbol} className={`t-${r.market.tone}`} title={r.market.detail}>{r.market.label}</span></span>
                    </div>
                    </div>
                  </td>
                  <td data-label="Price" className="r mono" data-px={r.inst.symbol}>
                    <span className={r.quoteFresh ? '' : 't-muted'} title={r.quote.price === null ? 'No live price' : r.quoteFresh ? 'Live price' : 'Last price is older than 2 minutes — not current'}>{fmt(r.quote.price, d)}</span>
                    {r.quote.changePct !== null && <span className={`msx-chg t-${r.quote.changePct >= 0 ? 'good' : 'bad'}`}>{`${r.quote.changePct >= 0 ? '+' : ''}${r.quote.changePct.toFixed(2)}%`}</span>}
                  </td>
                  <td data-label="Trend">{a ? <span className={`t-${dirTone(a.trend)}`}>{dirLabel(a.trend)}</span> : <Missing state={st} tf={tf} />}</td>
                  <td data-label="TF" className="mono">{tf}</td>
                  <td data-label="RSI" className="r mono">{rsi !== null ? <span className={`t-${rsiTone}`}>{rsi.toFixed(1)}</span> : a ? '—' : <Missing state={st} tf={tf} />}</td>
                  <td data-label="MACD" className="r mono">{h !== null ? <span className={`t-${h > 0 ? 'good' : h < 0 ? 'bad' : 'muted'}`} title={`Histogram ${h}`}>{h > 0 ? '▲ Bull' : h < 0 ? '▼ Bear' : 'Flat'}</span> : a ? '—' : <Missing state={st} tf={tf} />}</td>
                  <td data-label="EMA">{a ? <span className={`t-${r.emaState.tone}`}>{r.emaState.label}</span> : <Missing state={st} tf={tf} />}</td>
                  <td data-label="ATR" className="r mono">{a?.atr != null ? <span title={r.volatility ? a.volatility?.detail : `Volatility class unavailable: ${a.stale || a.status === 'STALE' ? 'the analysis is stale' : a.volatility?.detail || 'not measured'}`}>{fmt(a.atr, d)}<span className={`msx-vol t-${r.volatility === 'ELEVATED' ? 'gold' : 'muted'}`}>{r.volatility === 'ELEVATED' ? 'High' : r.volatility === 'SUBDUED' ? 'Low' : r.volatility === 'NORMAL' ? 'Norm' : 'n/a'}</span></span> : a ? '—' : <Missing state={st} tf={tf} />}</td>
                  <td data-label="Signal" data-msig={r.inst.symbol}><SignalBadge cell={r.cell} symbol={r.inst.symbol} onRetry={onRetry} /></td>
                  <td data-label="Confidence" title={`Setup score (weighted, not a probability).${typeof engineConf === 'number' ? ` Engine confidence ${Math.round(engineConf)}%.` : ''}`}>
                    {score !== null ? <span className="msx-conf"><b className={`mono t-${r.score.tone}`}>{score}</b><Meter value={score} tone={r.score.tone} /></span> : <span className="t-muted">—</span>}
                  </td>
                  <td data-label="R:R" className="r mono">{r.score.rr !== null ? `1:${r.score.rr.toFixed(2)}` : '—'}</td>
                  <td data-label="Status"><Pill tone={r.statusTone} title={r.statusDetail}>{r.status}</Pill>{r.volumeNote ? <div className="t-muted" style={{ fontSize: 11, marginTop: 2 }}>{r.volumeNote}</div> : null}</td>
                  <td data-label="Action" className="r">
                    <button type="button" className="msx-btn msx-btn-sm msx-view" data-view-analysis={r.inst.symbol} onClick={(e) => { e.stopPropagation(); onSelect(r.inst.symbol); }}>View Analysis</button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {rows.length === 0 && <div className="msx-empty" id="mktEmpty"><b>No markets match</b>{emptyText}</div>}
    </section>
  );
}
