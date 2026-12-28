/*
 * Universal Market Execution Intelligence matrix (Market Command Centre).
 *
 * A compact, analysis-only view over the shared pure core in
 * server/lib/universalmarket.js: market regime, six strategy modules
 * (momentum / mean-reversion / trend-following / pairs / breakout / grid),
 * unified BUY/SELL scores, and the AUTO-selected strategy's entry / stop /
 * targets for the selected instrument and timeframe.
 *
 * This panel changes no engine decision: the house S1 decision, the gated
 * trendcore scanner (SIGNALS_ONLY) and the Strategy Builder MTF analysis all
 * remain authoritative in their own panels. Live execution stays locked —
 * `executionReadiness` in the core always reports executionAuthorized:false,
 * and this panel never opens an order path. Scores are model ratings, not
 * probabilities of profit. Pairs needs a second instrument's candles, which
 * the single-chart surface does not have, so it honestly reports unavailable
 * here instead of inventing a spread.
 */
import { useMemo, useState } from 'react';
import { evaluateUniversalMarket, validateUniversalConfig, UNIVERSAL_STRATEGIES, type UniversalEvaluation, type UniversalSignal } from '../../../server/lib/universalmarket.js';
import type { ChartState } from '../store.ts';
import { eatClock, eatDate } from '../sessions.ts';
import type { Tone } from './ui.tsx';

const CFG = validateUniversalConfig();

export interface UniversalDashboardOptions {
  readonly strategyId?: string;
  readonly nowSec?: number;
}

export interface UniversalTile {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly pct: string;
  readonly tone: Tone;
  readonly note: string;
}

export type UniversalDashboardModel =
  | { readonly kind: 'loading'; readonly detail: string }
  | { readonly kind: 'error'; readonly detail: string }
  | { readonly kind: 'insufficient'; readonly detail: string }
  | { readonly kind: 'ready'; readonly periodLine: string; readonly signalLine: string | null; readonly tiles: readonly UniversalTile[] };

const REASON_TEXT: Readonly<Record<string, string>> = {
  STALE_DATA: 'candle data is stale — no fresh confirmed reading',
  SPREAD_TOO_WIDE_FOR_INSTRUMENT: 'spread exceeds this instrument’s configured maximum',
  STRATEGY_DISABLED_BY_DEFAULT: 'disabled by default until its out-of-sample validation is reviewed',
  GRID_DISABLED_BY_DEFAULT: 'grid is disabled by default (fixed step, no size escalation)',
  NO_FRESH_BREAK_ON_LAST_CLOSED_BAR: 'no Donchian break on the last closed bar',
  EMA_SEPARATION_TOO_SMALL: 'EMA separation too small to call a trend',
  NO_TREND_ALIGNMENT: 'price, EMAs and slope do not align',
  MOMENTUM_NOT_ALIGNED: 'RSI, MACD and ROC do not agree',
  CONFLICTING_STRATEGIES_WITHIN_SCORE_GAP: 'buy and sell strategies conflict within the score gap — abstaining',
};

function humanReason(r: string): string {
  if (REASON_TEXT[r]) return REASON_TEXT[r];
  if (r.startsWith('SCORE_BELOW_MINIMUM')) return 'unified score below the strategy minimum';
  if (r.startsWith('INSUFFICIENT_DATA')) return r;
  if (r.includes(':REGIME_UNSUITABLE_')) return 'regime unsuitable for this strategy: ' + r.split('_REGIME_UNSUITABLE_')[1]!.replaceAll('_', ' ');
  if (r.startsWith('SCORE_BELOW_AUTO')) return 'score below the AUTO-selection minimum';
  return r.toLowerCase().replaceAll('_', ' ');
}

const fmtPrice = (v: number | null | undefined, digits: number): string =>
  typeof v === 'number' && Number.isFinite(v) ? v.toFixed(Math.max(0, Math.min(10, digits))) : '—';

const fmtScore = (v: number | null | undefined): string =>
  typeof v === 'number' && Number.isFinite(v) ? String(Math.round(v * 10) / 10) : '—';

function chosenSignal(ev: UniversalEvaluation, strategyId: string): UniversalSignal | null {
  if (strategyId === 'AUTO') return ev.signal;
  return ev.strategies.find(s => s.strategyId === strategyId) ?? null;
}

/** Pure view-model for the panel (unit-tested without rendering). */
export function universalDashboardModel(chart: ChartState, digits: number, opts?: UniversalDashboardOptions): UniversalDashboardModel {
  const bars = chart.bars;
  if (chart.state === 'failed' || chart.state === 'unsupported') {
    return { kind: 'error', detail: chart.detail || 'Candle history is unavailable for this market right now.' };
  }
  if (!bars.length) {
    return chart.state === 'loading' || chart.state === 'idle'
      ? { kind: 'loading', detail: 'Loading closed candles for ' + chart.symbol + ' · ' + chart.tf + '…' }
      : { kind: 'error', detail: chart.detail || 'No candles are available for this market right now.' };
  }
  const strategyId = opts?.strategyId && UNIVERSAL_STRATEGIES.includes(opts.strategyId as never) ? opts.strategyId : 'AUTO';
  let ev: UniversalEvaluation;
  try {
    ev = evaluateUniversalMarket({
      symbol: chart.symbol,
      timeframe: chart.tf,
      candles: bars.map(b => ({ time: b.t, open: b.o, high: b.h, low: b.l, close: b.c })),
      source: 'mcc-chart',
      spec: { digits },
      ...(opts?.nowSec !== undefined ? { nowSec: opts.nowSec } : {}),
      config: CFG,
    });
  } catch (e) {
    return { kind: 'error', detail: 'Universal market calculation failed: ' + String((e as Error)?.message || e).slice(0, 140) };
  }
  if (ev.status === 'ERROR') {
    return { kind: 'error', detail: 'Universal market monitor unavailable: ' + ev.rejectionReasons.join('; ') };
  }
  if (ev.status === 'INSUFFICIENT') {
    return {
      kind: 'insufficient',
      detail: 'Not enough closed candles for the universal strategy matrix (' + bars.length + ' available). No signal is inferred.',
    };
  }
  const sig = chosenSignal(ev, strategyId);
  const shownSide = sig ? sig.side : 'WAIT';
  const toneForSide = (side: string): Tone => side === 'BUY' ? 'good' : side === 'SELL' ? 'bad' : 'muted';
  const regimeTone: Tone = ev.marketRegime.startsWith('STRONG_BULLISH') ? 'good'
    : ev.marketRegime.startsWith('STRONG_BEARISH') ? 'bad'
    : ev.marketRegime === 'BREAKOUT' ? 'gold'
    : ev.marketRegime === 'HIGH_VOLATILITY' || ev.marketRegime === 'LOW_LIQUIDITY' ? 'warn'
    : 'muted';
  const matrixLine = [...ev.strategies, ...(ev.pairs ? [ev.pairs] : [])]
    .map(s => s.strategyId + ' ' + s.side + (s.side !== 'WAIT' ? ' ' + fmtScore(s.score) : ''))
    .join(' · ');
  const reasons = sig ? sig.rejectionReasons : ev.rejectionReasons;
  const signalLine = shownSide === 'WAIT'
    ? 'Why WAIT: ' + (reasons.length ? reasons.slice(0, 3).map(humanReason).join('; ') : 'no strategy met its conditions on the last closed bar') + '.'
    : (sig?.evidence[0] ?? null);
  const tiles: UniversalTile[] = [
    {
      id: 'decision', label: strategyId === 'AUTO' ? 'Auto decision' : 'Selected strategy',
      value: shownSide,
      pct: sig ? sig.strategyId + (sig.confirmation === 'CONFIRMED' ? ' · confirmed (closed bar)' : '') : 'no strategy selected',
      tone: toneForSide(shownSide),
      note: sig && sig.side !== 'WAIT' ? 'score ' + fmtScore(sig.score) + ' / 100 — a model rating, not a profit probability' : 'abstaining beats forcing a trade',
    },
    {
      id: 'regime', label: 'Market regime', value: ev.marketRegime.replaceAll('_', ' '),
      pct: 'ADX ' + fmtScore(typeof ev.metrics.adx === 'number' ? ev.metrics.adx : null) + ' · separation ' + fmtScore(typeof ev.metrics.sepAtr === 'number' ? ev.metrics.sepAtr : null) + ' ATR',
      tone: regimeTone,
      note: ev.regimeEvidence[ev.regimeEvidence.length - 1] ?? '',
    },
    {
      id: 'buyscore', label: 'BUY score', value: fmtScore(ev.buyScore), pct: 'trend · momentum · structure · breaks · volume · entry',
      tone: ev.buyScore !== null && ev.buyScore >= 60 ? 'good' : 'muted', note: 'unified evidence 0–100, unavailable parts abstain',
    },
    {
      id: 'sellscore', label: 'SELL score', value: fmtScore(ev.sellScore), pct: 'same components, bearish side',
      tone: ev.sellScore !== null && ev.sellScore >= 60 ? 'bad' : 'muted', note: 'conflicting evidence lowers both — that is the point',
    },
    {
      id: 'entry', label: 'Entry / zone', value: sig && sig.side !== 'WAIT' ? fmtPrice(sig.entry, digits) : '—',
      pct: sig && sig.entryZone ? fmtPrice(sig.entryZone[0], digits) + ' – ' + fmtPrice(sig.entryZone[1], digits) : 'no actionable plan',
      tone: 'muted', note: sig?.invalidation ? 'invalidates: ' + sig.invalidation : 'last closed bar reference',
    },
    {
      id: 'stop', label: 'Stop loss', value: sig && sig.side !== 'WAIT' ? fmtPrice(sig.stopLoss, digits) : '—',
      pct: sig && sig.riskReward !== null ? 'risk : reward 1 : ' + fmtScore(sig.riskReward) : '—',
      tone: sig && sig.side !== 'WAIT' ? 'warn' : 'muted', note: (CFG.risk.atrStopMult) + '× ATR from entry (planned, simulated fills only)',
    },
    {
      id: 'targets', label: 'Targets (TP1 · TP2)', value: sig && sig.side !== 'WAIT' && sig.takeProfits.length ? fmtPrice(sig.takeProfits[0], digits) : '—',
      pct: sig && sig.side !== 'WAIT' && sig.takeProfits.length > 1 ? 'TP2 ' + fmtPrice(sig.takeProfits[1], digits) : '—',
      tone: 'good', note: 'take-profits from the signal plan — analysis reference only',
    },
    {
      id: 'matrix', label: 'Strategy matrix', value: ev.strategies.filter(s => s.side !== 'WAIT').length + ' active',
      pct: matrixLine, tone: 'info',
      note: 'pairs needs a second instrument — unavailable on the single-chart surface',
    },
    {
      id: 'freshness', label: 'Data freshness', value: ev.freshness?.stale ? 'STALE' : 'closed bars',
      pct: ev.freshness?.lastClosedAt ? eatClock(ev.freshness.lastClosedAt * 1000) + ' · ' + eatDate(ev.freshness.lastClosedAt * 1000) + ' EAT' : '—',
      tone: ev.freshness?.stale ? 'warn' : 'muted',
      note: (ev.freshness?.closedBars ?? bars.length) + ' closed bars · forming candle excluded · execution LOCKED (analysis only)',
    },
  ];
  const periodLine = chart.symbol + ' · ' + chart.tf + ' · regime-first auto-selection over ' + UNIVERSAL_STRATEGIES.length
    + ' strategies · ' + (ev.freshness?.closedBars ?? bars.length) + ' closed bars · ANALYSIS ONLY — scores are model ratings, not broker performance';
  return { kind: 'ready', periodLine, signalLine, tiles };
}

export function UniversalMarketPanel({ chart, digits }: { chart: ChartState; digits: number }) {
  const lastT = chart.bars.length ? chart.bars[chart.bars.length - 1]?.t ?? 0 : 0;
  const [strategyId, setStrategyId] = useState('AUTO');
  const model = useMemo(
    () => universalDashboardModel(chart, digits, { strategyId, nowSec: Math.floor(Date.now() / 1000) }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- bars identity changes every cycle; key on its content instead
    [chart.symbol, chart.tf, chart.state, chart.bars.length, lastT, digits, strategyId],
  );
  const controls = (
    <div className="mcc-note" data-universal-controls="1">
      <label style={{ whiteSpace: 'nowrap' }}>Strategy:{' '}
        <select value={strategyId} onChange={e => setStrategyId(e.target.value)} aria-label="Strategy">
          <option value="AUTO">AUTO (regime-selected)</option>
          {UNIVERSAL_STRATEGIES.map(id => <option key={id} value={id}>{id}</option>)}
        </select>
      </label>
      <span style={{ marginLeft: 10 }}>Mean-reversion / pairs / grid stay disabled until their validation review — selecting one shows exactly why it abstains.</span>
    </div>
  );
  if (model.kind === 'loading') return <div className="mcc-empty" role="status"><span>{model.detail}</span>{controls}</div>;
  if (model.kind === 'error') return <div className="mcc-empty" role="alert"><b>Universal market monitor unavailable</b><span>{model.detail}</span>{controls}</div>;
  if (model.kind === 'insufficient') return <div className="mcc-empty" role="status"><b>Universal market monitor</b><span>{model.detail}</span>{controls}</div>;
  return (
    <div data-universal-monitor={`${chart.symbol}|${chart.tf}|${chart.bars.length}`}>
      {controls}
      <div className="mcc-kpis" role="list" aria-label="Universal market strategy matrix">
        {model.tiles.map(t => (
          <div key={t.id} role="listitem" className={'mcc-kpi t-' + t.tone} data-universal-tile={t.id}>
            <span className="mcc-kpi-label">{t.label}</span>
            <span className="mcc-kpi-row"><b className="mcc-kpi-value">{t.value}</b></span>
            <span className="mcc-kpi-pct">{t.pct}</span>
            <span className="mcc-kpi-note">{t.note}</span>
          </div>
        ))}
      </div>
      {model.signalLine ? <p className="mcc-note" role="note">{model.signalLine}</p> : null}
      <p className="mcc-note">{model.periodLine}</p>
    </div>
  );
}
