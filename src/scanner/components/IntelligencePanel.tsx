import { useEffect, useRef } from 'react';
import type { ScannerRow } from '../model.ts';
import { eatTime, fmt, VOLATILITY_METHOD_DETAIL } from '../model.ts';
import { priceAction, stochastic } from '../priceaction.ts';
import { indicatorVotes } from '../setupscore.ts';
import type { TfAnalysis, Timeframe } from '../types.ts';
import { MTF_TIMEFRAMES } from '../types.ts';
import { maStrategyText, type MaStrategy } from '../../../server/lib/mastrategy.js';
import { Card, KV, Meter, Pill, dirLabel, dirTone } from './ui.tsx';

type AState = 'idle' | 'loading' | 'ready' | 'failed' | 'unsupported';

function Unavailable({ state, what }: { state: AState; what: string }) {
  if (state === 'loading' || state === 'idle') return <p className="msx-note">Loading verified {what}…</p>;
  if (state === 'unsupported') return <p className="msx-note">Intraday candles for this index CFD are available only through Exness MT5 in the PC app. Nothing is estimated here.</p>;
  return <p className="msx-note">No verified {what}. Nothing is estimated.</p>;
}

export function IntelligencePanel({ row, tf, analysis, analysisState, expiresAt, now, onClose, onOpenAnalyzer, onOpenProScalper = null }: {
  row: ScannerRow; tf: Timeframe;
  analysis: (tf: Timeframe) => TfAnalysis | null; analysisState: (tf: Timeframe) => AState;
  expiresAt: number | null; now: number; onClose: () => void; onOpenAnalyzer: () => void;
  /** Opens the same instrument in Pro Scalper (shared candles and indicator library); null when unsupported. */
  onOpenProScalper?: (() => void) | null;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
    const esc = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [row.inst.symbol, onClose]);

  const { inst, reading, score } = row;
  const d = inst.digits;
  const a0 = analysis(tf);
  const strategyFor = (t: Timeframe, local?: MaStrategy | null) => {
    if (local?.available || local?.reason === 'STALE_DATA' || local?.reason === 'INVALID_CLOSES') return local;
    return reading?.maStrategies?.[t] ?? (reading?.maStrategyTimeframe === t ? reading.maStrategy : null) ?? local;
  };
  const trendStrategy = strategyFor(tf, a0?.maStrategy);
  const a = a0 && a0.status !== 'UNAVAILABLE' && a0.status !== 'INVALID_DATA' ? a0 : null;
  const st = analysisState(tf), stale = a?.status === 'STALE' || a?.stale === true;
  const pa = a && !stale ? priceAction(a) : null;
  const stoch = a?.chart && !stale ? stochastic(a.chart) : null;
  const votes = indicatorVotes(a && !stale ? a : null);
  const h4 = analysis('H4'), d1 = analysis('D1');
  const directional = reading?.ok && !reading.dailyOnly && (reading.side === 'BUY' || reading.side === 'SELL');
  const previewBlocked = !directional ? (reading?.dailyOnly ? 'Daily context only — the engine gives no intraday setup for this market here.' : reading?.ok ? 'The engine reads WAIT — no setup to preview.' : row.status === 'INVALID_DATA' ? 'Invalid candle data — no setup preview is shown.' : row.status === 'STALE' ? 'Data is stale — no setup preview is shown for old candles.' : 'No validated engine reading.')
    : row.status === 'INVALID_DATA' ? 'Invalid candle data — no setup preview is shown.'
    : row.status === 'STALE' ? 'Data is stale — no setup preview is shown for old candles.'
    : !row.quoteFresh ? 'No fresh live price — the setup preview is withheld until prices are current.' : '';
  const expired = expiresAt !== null && now >= expiresAt;

  /* Multi-timeframe: conflicts between the higher (D1, H4) and lower (H1, M15, M5) frames, and with the engine side. */
  const mtf = MTF_TIMEFRAMES.map(t => ({ tf: t, a: analysis(t), state: analysisState(t) }));
  const dirs = mtf.map(m => (m.a && m.a.status === 'AVAILABLE' && !m.a.stale ? m.a.direction ?? 'NEUTRAL' : null));
  const hi = dirs.slice(0, 2).filter((x): x is NonNullable<typeof x> => !!x && x !== 'NEUTRAL');
  const lo = dirs.slice(2).filter((x): x is NonNullable<typeof x> => !!x && x !== 'NEUTRAL');
  const conflicts: string[] = [];
  if (hi.includes('BULLISH') && hi.includes('BEARISH')) conflicts.push('D1 and H4 disagree.');
  if (hi.length && lo.length && hi.every(x => x === hi[0]) && lo.some(x => x !== hi[0])) conflicts.push(`Lower timeframes read against the ${String(hi[0]).toLowerCase()} higher-timeframe direction.`);
  if (directional) {
    const against = mtf.filter((_m, i) => dirs[i] === (reading.side === 'BUY' ? 'BEARISH' : 'BULLISH')).map(m => m.tf);
    if (against.length) conflicts.push(`${against.join(', ')} read${against.length === 1 ? 's' : ''} against the engine's ${reading.side}.`);
  }

  return (
    <div className="msx-overlay" role="presentation" onClick={onClose}>
      <div className="msx-panel" role="dialog" aria-modal="true" aria-labelledby="msxPanelTitle" tabIndex={-1} ref={ref} id="msxPanel" data-symbol={inst.symbol}
        onClick={(e) => e.stopPropagation()}>
        <div className="msx-panel-head">
          <div>
            <h2 id="msxPanelTitle">{inst.display} <span className="msx-panel-sub">{inst.name} · {inst.assetClass}</span></h2>
            <div className="msx-panel-meta mono">
              {fmt(row.quote.price, d)} {row.quoteFresh ? <span className="t-good">live</span> : <span className="t-muted">not current</span>}
              {' · '}{tf} analysis{a?.analysedAt ? ` · last close ${eatTime(a.analysedAt)}` : ''}
            </div>
          </div>
          <button type="button" className="msx-btn msx-btn-icon" onClick={onClose} aria-label="Close analysis" id="msxPanelClose">✕</button>
        </div>

        <div className="msx-panel-body">
          <Card title="Setup score" className="msx-score-card" aside={<Pill tone={score.tone}>{score.cls}</Pill>}>
            <div className="msx-score-top">
              <b className={`msx-score-num t-${score.tone}`}>{score.score ?? '—'}</b><span className="msx-score-of">/100</span>
              <span className="msx-score-side">{score.side}</span>
            </div>
            {score.overrides.length > 0 && (
              <ul className="msx-overrides" aria-label="Failed checks">{score.overrides.map(o => <li key={o}>{o}</li>)}</ul>
            )}
            <div className="msx-components">
              {score.components.map(c => (
                <div key={c.key} className="msx-comp" data-component={c.key}>
                  <div className="msx-comp-head"><span>{c.label}</span><b className="mono">{c.points}/{c.weight}</b></div>
                  <Meter value={c.points} max={c.weight} tone={c.points >= c.weight * 0.7 ? 'good' : c.points >= c.weight * 0.4 ? 'gold' : 'muted'} />
                  <div className="msx-comp-detail">{c.detail}</div>
                </div>
              ))}
            </div>
            <p className="msx-note">Weighted quality score layered on the engine's decision — not a probability of profit. The engine alone decides BUY / SELL / WAIT and the levels.</p>
          </Card>

          <Card title="Trade setup preview" className="msx-preview" id="msxPreview">
            {previewBlocked ? <p className="msx-note" data-preview="blocked">{previewBlocked}</p> : reading && (
              <div data-preview="shown">
                <div className="msx-kv-grid">
                  <KV k="Instrument" v={inst.display} />
                  <KV k="Direction" v={reading.side} tone={reading.side === 'BUY' ? 'good' : 'bad'} />
                  <KV k="Entry" v={fmt(reading.entry, d)} />
                  <KV k="Stop loss" v={fmt(reading.stopLoss, d)} tone="bad" />
                  <KV k="TP1" v={fmt(reading.tp1, d)} tone="good" />
                  <KV k="TP2" v={fmt(reading.tp2, d)} tone="good" />
                  <KV k="TP3" v={reading.tp3 !== null ? fmt(reading.tp3, d) : 'Not provided by the engine'} mono={reading.tp3 !== null} />
                  <KV k="R:R (TP1)" v={score.rr !== null ? `1:${score.rr.toFixed(2)}` : '—'} />
                  <KV k="Confidence" v={`${score.score ?? '—'}/100 setup${reading.confidence !== null ? ` · engine ${Math.round(reading.confidence)}%` : ''}`} />
                  <KV k="Timeframe" v={reading.engineTf || 'M1 / M5 / H1 engine'} />
                  <KV k="Generated" v={eatTime(reading.generatedAt ?? reading.candleAt, true)} />
                  <KV k="Entry window" v={expiresAt === null ? 'Unknown' : expired ? `Expired ${eatTime(expiresAt)}` : `Until ${eatTime(expiresAt)}`} tone={expired ? 'muted' : 'gold'} />
                </div>
                <div className="msx-just">
                  <b>Justification</b>
                  <p>{reading.votes ? `Engine timeframes: ${reading.votes}. ` : ''}{score.components.filter(c => c.points > 0).map(c => `${c.label}: ${c.detail}`).join('. ')}.</p>
                  <b>Invalidation</b>
                  <p>The setup is void if price trades through the stop reference {fmt(reading.stopLoss, d)}, if the engine withdraws the {reading.side}, or once the entry window has passed.</p>
                </div>
                <p className="msx-note">Informational reference levels only — not an order. This page cannot place, modify or close trades.</p>
              </div>
            )}
          </Card>

          <div className="msx-panel-grid">
            <Card title="Trend">
              {a ? (<>
                <KV k="EMA 20" v={fmt(a.ema20, d)} tone={a.price != null && a.ema20 != null ? (a.price > a.ema20 ? 'good' : 'bad') : 'muted'} />
                <KV k="EMA 50" v={fmt(a.ema50, d)} tone={a.price != null && a.ema50 != null ? (a.price > a.ema50 ? 'good' : 'bad') : 'muted'} />
                <KV k="EMA 20/50 strategy" v={maStrategyText(trendStrategy)} tone={trendStrategy?.available ? (trendStrategy.direction === 'BUY' ? 'good' : trendStrategy.direction === 'SELL' ? 'bad' : 'muted') : 'muted'} mono={false} />
                <KV k="EMA 200" v={a.ema200 != null ? fmt(a.ema200, d) : `Needs 200 candles (have ${a.candleCount ?? 0})`} tone={a.price != null && a.ema200 != null ? (a.price > a.ema200 ? 'good' : 'bad') : 'muted'} />
                <KV k="Trend" v={dirLabel(a.trend)} tone={dirTone(a.trend)} mono={false} />
                <KV k="Structure" v={a.structure || '—'} mono={false} />
                <KV k="HTF direction" v={`H4 ${h4 && h4.status === 'AVAILABLE' ? dirLabel(h4.direction) : 'n/a'} · D1 ${d1 && d1.status === 'AVAILABLE' ? dirLabel(d1.direction) : 'n/a'}`} mono={false} />
                <KV k="Resistance" v={a.resistance?.length ? a.resistance.map(v => fmt(v, d)).join(' · ') : '—'} />
                <KV k="Support" v={a.support?.length ? a.support.map(v => fmt(v, d)).join(' · ') : '—'} />
              </>) : <><Unavailable state={st} what={`${tf} candles`} />{trendStrategy ? <KV k="EMA 20/50 strategy" v={maStrategyText(trendStrategy)} mono={false} /> : null}</>}
            </Card>
            <Card title="Momentum">
              {a ? (<>
                <KV k="RSI (14)" v={a.rsi != null ? a.rsi.toFixed(1) : '—'} tone={a.rsi == null ? 'muted' : a.rsi >= 70 || a.rsi <= 30 ? 'gold' : a.rsi >= 55 ? 'good' : a.rsi <= 45 ? 'bad' : 'muted'} />
                <KV k="MACD line" v={a.macd?.line != null ? a.macd.line.toFixed(Math.min(d + 1, 6)) : '—'} />
                <KV k="MACD signal" v={a.macd?.signal != null ? a.macd.signal.toFixed(Math.min(d + 1, 6)) : '—'} />
                <KV k="MACD histogram" v={a.macd?.histogram != null ? a.macd.histogram.toFixed(Math.min(d + 1, 6)) : '—'} tone={dirTone(a.macd?.histogram != null ? (a.macd.histogram > 0 ? 'BULLISH' : a.macd.histogram < 0 ? 'BEARISH' : 'NEUTRAL') : null)} />
                <KV k="Stochastic (14,3,3)" v={stoch ? `%K ${stoch.k.toFixed(1)} · %D ${stoch.d.toFixed(1)}` : '—'} tone={stoch ? (stoch.k >= 80 || stoch.k <= 20 ? 'gold' : 'muted') : 'muted'} />
                <KV k="Strength" v={`${votes.bull} bullish · ${votes.bear} bearish of ${votes.available}${typeof a.biasScore === 'number' ? ` · bias ${a.biasScore > 0 ? '+' : ''}${a.biasScore}` : ''}`} mono={false} />
              </>) : <Unavailable state={st} what={`${tf} candles`} />}
            </Card>
            <Card title="Volatility">
              {a ? (<>
                <KV k="ATR (14)" v={fmt(a.atr, d)} />
                <KV k="BB upper" v={fmt(a.bb?.upper, d)} />
                <KV k="BB middle" v={fmt(a.bb?.mid, d)} />
                <KV k="BB lower" v={fmt(a.bb?.lower, d)} />
                <KV k="Class" v={a.volatility?.label === 'ELEVATED' ? 'High' : a.volatility?.label === 'SUBDUED' ? 'Low' : a.volatility?.label === 'NORMAL' ? 'Normal' : 'Unavailable'} tone={a.volatility?.label === 'ELEVATED' ? 'gold' : 'muted'} mono={false} />
                {typeof a.volatility?.percentile === 'number' && <KV k="ATR percentile" v={`${a.volatility.percentile.toFixed(0)} of 100 (vs last ${a.volatility.baseline ?? '—'})`} mono={false} />}
                {a.volatility?.detail && <p className="msx-note">{a.volatility.detail}{typeof a.analysedAt === 'number' ? ` Measured on candles closed by ${eatTime(a.analysedAt)}.` : ''}</p>}
                <p className="msx-note">Method: {VOLATILITY_METHOD_DETAIL}</p>
              </>) : <Unavailable state={st} what={`${tf} candles`} />}
            </Card>
            <Card title="Price action">
              {pa ? (<>
                <KV k="Breakout" v={pa.breakout === 'UP' ? 'Upside' : pa.breakout === 'DOWN' ? 'Downside' : 'None'} tone={dirTone(pa.breakout)} mono={false} />
                <KV k="Pullback" v={pa.pullback === 'UP' ? 'To EMA 20 in uptrend' : pa.pullback === 'DOWN' ? 'To EMA 20 in downtrend' : 'None'} tone={dirTone(pa.pullback)} mono={false} />
                <KV k="Reversal" v={pa.reversal ? `${dirLabel(pa.reversal)} engulfing` : 'None'} tone={dirTone(pa.reversal)} mono={false} />
                <KV k="Candle confirmation" v={pa.candle ? dirLabel(pa.candle) : 'None'} tone={dirTone(pa.candle)} mono={false} />
                <KV k="Structure change" v={pa.structureChange ? dirLabel(pa.structureChange) : 'None'} tone={dirTone(pa.structureChange)} mono={false} />
              </>) : stale ? <p className="msx-note">Stale candles — price action is not read from old data.</p> : <Unavailable state={st} what={`${tf} candles`} />}
            </Card>
          </div>

          <Card title="Multi-timeframe" className="msx-mtf" aside={conflicts.length ? <Pill tone="gold">{`${conflicts.length} conflict${conflicts.length === 1 ? '' : 's'}`}</Pill> : <Pill tone="muted">No conflict detected</Pill>}>
            <table className="msx-mtf-table">
              <thead><tr><th scope="col">TF</th><th scope="col">Direction</th><th scope="col">Trend</th><th scope="col" className="r">RSI</th><th scope="col">MACD</th><th scope="col">EMA 20/50 strategy</th><th scope="col">Data</th></tr></thead>
              <tbody>
                {mtf.map(m => {
                  const x = m.a && m.a.status !== 'UNAVAILABLE' && m.a.status !== 'INVALID_DATA' ? m.a : null;
                  const h = x?.macd?.histogram ?? null;
                  const strategy = strategyFor(m.tf, m.a?.maStrategy);
                  return (
                    <tr key={m.tf} data-mtf={m.tf}>
                      <td className="mono">{m.tf}</td>
                      <td>{x && !x.stale && x.status !== 'STALE' ? <span className={`t-${dirTone(x.direction)}`}>{dirLabel(x.direction)}</span> : '—'}</td>
                      <td>{x ? dirLabel(x.trend) : '—'}</td>
                      <td className="r mono">{x?.rsi != null ? x.rsi.toFixed(1) : '—'}</td>
                      <td>{h !== null ? <span className={`t-${h > 0 ? 'good' : h < 0 ? 'bad' : 'muted'}`}>{h > 0 ? '▲' : h < 0 ? '▼' : '–'}</span> : '—'}</td>
                      <td title={strategy?.detail}>{maStrategyText(strategy)}</td>
                      <td className="t-muted">{m.a?.status === 'INVALID_DATA' ? 'Invalid data' : x ? (x.stale || x.status === 'STALE' ? 'Stale' : 'Fresh') : m.state === 'loading' || m.state === 'idle' ? 'Loading…' : m.state === 'unsupported' ? 'PC + Exness only' : 'Unavailable'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {conflicts.length > 0 && <ul className="msx-conflicts">{conflicts.map(c => <li key={c}>{c}</li>)}</ul>}
          </Card>

          <div className="msx-panel-actions">
            <button type="button" className="msx-btn msx-btn-gold" onClick={onOpenAnalyzer} id="msxOpenAnalyzer">Open in Signal Analyzer</button>
            {onOpenProScalper && <button type="button" className="msx-btn" onClick={onOpenProScalper} id="msxOpenProScalper">Open in Pro Scalper</button>}
            {inst.tv && <a className="msx-btn" href={`https://www.tradingview.com/chart/?symbol=${encodeURIComponent(inst.tv)}`} target="_blank" rel="noopener noreferrer">TradingView chart ↗</a>}
          </div>
          <p className="msx-note">Source: {row.cell.source || 'unavailable'}. Analysis only — the scanner never places, modifies or closes orders.</p>
        </div>
      </div>
    </div>
  );
}
