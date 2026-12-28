/*
 * MA Crossover Monitor dashboard (Market Command Centre).
 *
 * A compact, analysis-only performance monitor over the configured fast/slow
 * moving averages (EMA 9 / EMA 21 by default; blue fast, white slow on the
 * charts) computed by the shared pure core in server/lib/macrossover.js from
 * the chart's CLOSED candles for the selected instrument/timeframe.
 *
 * Everything shown is simulated: entries fill at the next bar's open after a
 * confirmed crossover, costs are configured in pips (instrument-aware via the
 * selected instrument's digits), and a losing simulation is never relabelled a
 * "false signal" — false means the documented follow-through test failed.
 * Nothing here fetches, orders or changes any engine decision.
 */
import { useMemo, useState } from 'react';
import { evaluateMaCrossover, pipSizeForDigits, validateMaConfig, type MaConfigInput, type MaEvaluation } from '../../../server/lib/macrossover.js';
import type { ChartState } from '../store.ts';
import { eatClock, eatDate } from '../sessions.ts';
import type { Tone } from './ui.tsx';

const BASE_CFG = validateMaConfig();

export interface MaDashboardOptions {
  readonly filters?: MaConfigInput['filters'];
  readonly costs?: MaConfigInput['costs'];
}

const FILTER_LABELS: readonly (readonly [keyof NonNullable<MaConfigInput['filters']>, string])[] = [
  ['sideways', 'Sideways gate'],
  ['adx', 'ADX sub-filter'],
  ['separation', 'Separation sub-filter'],
  ['slope', 'Slope guard'],
  ['repeatedCrossovers', 'Repeated-cross sub-filter'],
  ['priceSide', 'Price-side filter'],
];

export interface MaTile {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly pct: string;
  readonly tone: Tone;
  readonly note: string;
}

export type MaDashboardModel =
  | { readonly kind: 'loading'; readonly detail: string }
  | { readonly kind: 'error'; readonly detail: string }
  | { readonly kind: 'insufficient'; readonly detail: string }
  | { readonly kind: 'ready'; readonly periodLine: string; readonly signalLine: string | null; readonly tiles: readonly MaTile[] };

const REASON_TEXT: Readonly<Record<string, string>> = {
  SIDEWAYS_MARKET: 'sideways market — crossovers whipsaw here',
  PRICE_BELOW_SLOW_MA: 'price below the slow MA (no price-side confirmation)',
  PRICE_ABOVE_SLOW_MA: 'price above the slow MA (no price-side confirmation)',
};

function pipText(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return '—';
  const abs = Math.abs(v).toFixed(1).replace(/\.0$/, '');
  return (v > 0 ? '+' : '') + (v < 0 ? '-' : '') + abs + ' pips';
}
function toneForPips(v: number | null): Tone {
  if (v === null) return 'muted';
  return v > 0 ? 'good' : v < 0 ? 'bad' : 'muted';
}

/** Pure view-model for the panel (unit-tested without rendering). `opts` carries the user's filter/cost toggles. */
export function maDashboardModel(chart: ChartState, digits: number, opts?: MaDashboardOptions): MaDashboardModel {
  const CFG = validateMaConfig({ ...(opts?.filters ? { filters: opts.filters } : {}), ...(opts?.costs ? { costs: opts.costs } : {}) });
  const bars = chart.bars;
  if (chart.state === 'failed' || chart.state === 'unsupported') {
    return { kind: 'error', detail: chart.detail || 'Candle history is unavailable for this market right now.' };
  }
  if (!bars.length) {
    return chart.state === 'loading' || chart.state === 'idle'
      ? { kind: 'loading', detail: 'Loading closed candles for ' + chart.symbol + ' · ' + chart.tf + '…' }
      : { kind: 'error', detail: chart.detail || 'No candles are available for this market right now.' };
  }
  const pipSize = pipSizeForDigits(digits);
  let r: MaEvaluation;
  try {
    const livePrice = chart.analysis && typeof chart.analysis.price === 'number' && Number.isFinite(chart.analysis.price) && chart.analysis.price > 0
      ? chart.analysis.price : null;
    r = evaluateMaCrossover({
      candles: bars.map(b => ({ time: b.t, open: b.o, high: b.h, low: b.l, close: b.c })),
      config: CFG,
      ...(pipSize !== null ? { pipSize } : {}),
      ...(livePrice !== null ? { currentCandle: { close: livePrice } } : {}),
    });
  } catch (e) {
    return { kind: 'error', detail: 'MA crossover calculation failed: ' + String((e as Error)?.message || e).slice(0, 140) };
  }
  if (!r.available || !r.history) {
    return {
      kind: 'insufficient',
      detail: 'Not enough closed candles for the MA crossover monitor (' + bars.length + ' available; needs more than the slow period of ' + CFG.slowPeriod + '). No signal is inferred.',
    };
  }
  const h = r.history;
  const sig = r.signal;
  const dev = sig.developing;
  const pos = h.developingPosition;
  const lastTrade = h.trades[h.trades.length - 1] ?? null;
  const currentPips = pos ? pos.unrealizedNetPips : lastTrade ? lastTrade.netPips : null;
  const at = (t: number | null) => t === null ? '—' : eatClock(t) + ' · ' + eatDate(t);
  const lastConf = h.lastConfirmedSignal;

  const signalValue = sig.state === 'WAIT' ? 'WAIT' : sig.state;
  const signalTone: Tone = sig.confirmed ? (sig.state === 'BUY' ? 'good' : 'bad') : sig.filtered ? 'muted' : 'gold';
  const signalPct = sig.confirmed
    ? 'CONFIRMED crossover'
    : sig.filtered
      ? 'filtered — not confirmed'
      : dev
        ? 'developing — unconfirmed'
        : 'no fresh crossover';
  const signalNote = 'Trend ' + r.trend.direction + (r.trend.strength !== null ? ' · strength ' + r.trend.strength : '')
    + (r.sideways.atLastBar ? ' · SIDEWAYS MARKET' : '');

  let signalLine: string | null = null;
  if (sig.filtered) {
    signalLine = 'Latest crossover filtered: ' + sig.filtered.reasons.map(x => REASON_TEXT[x] ?? x).join('; ') + '. It is not presented as a confirmed opportunity.';
  } else if (dev) {
    signalLine = dev.detail;
  }

  const tiles: MaTile[] = [
    { id: 'signal', label: 'Current signal', value: signalValue, pct: signalPct, tone: signalTone, note: signalNote },
    {
      id: 'current', label: 'Current evaluation (simulated)',
      value: pipText(currentPips),
      pct: pos ? 'open simulated ' + pos.direction + ' position' : lastTrade ? 'last closed simulated trade' : 'no simulated position yet',
      tone: toneForPips(currentPips),
      note: pos ? 'since ' + at(pos.entryTime) + ' EAT · unrealised, net of costs' : lastTrade ? lastTrade.direction + ' exited ' + at(lastTrade.exitTime ?? null) + ' EAT' : 'flat — waiting for a confirmed crossover',
    },
    {
      id: 'cumulative', label: 'Cumulative result (simulated)',
      value: pipText(h.netPips), pct: h.netPips === null ? 'price result ' + (h.trades[h.trades.length - 1]?.netPrice?.toFixed(2) ?? '—') : 'net of spread, commission, slippage',
      tone: toneForPips(h.netPips),
      note: 'gross ' + pipText(h.grossPips) + ' · realised trades only',
    },
    {
      id: 'signals', label: 'Signals evaluated',
      value: String(h.signalsEvaluated),
      pct: h.taken + ' taken · ' + h.filtered + ' filtered',
      tone: 'muted',
      note: 'closed-candle crossovers · no look-ahead',
    },
    {
      id: 'winrate', label: 'Win rate (simulated)',
      value: h.winRate === null ? '—' : Math.round(h.winRate * 100) + '%',
      pct: h.wins + 'W · ' + h.losses + 'L' + (h.flats ? ' · ' + h.flats + ' flat' : ''),
      tone: h.winRate === null ? 'muted' : h.winRate >= 0.5 ? 'good' : 'bad',
      note: 'realised simulated trades',
    },
    {
      id: 'false', label: 'False signals',
      value: String(h.falseSignals),
      pct: h.falseSignalRate === null ? 'none decided yet' : Math.round(h.falseSignalRate * 100) + '% of decided',
      tone: h.falseSignals ? 'warn' : 'muted',
      note: 'follow-through failed (adverse ≥1×ATR before +0.5×ATR) — losses alone do not count',
    },
    {
      id: 'sideways', label: 'Sideways occurrences',
      value: String(h.sidewaysOccurrences),
      pct: h.sidewaysBars + ' sideways bars',
      tone: h.sidewaysOccurrences ? 'warn' : 'muted',
      note: h.filteredBySideways + ' crossovers filtered as whipsaws',
    },
    {
      id: 'drawdown', label: 'Max drawdown (simulated)',
      value: pipText(h.maxDrawdownPips === null ? null : -Math.abs(h.maxDrawdownPips)),
      pct: h.maxDrawdownPct === null ? '—' : '-' + h.maxDrawdownPct.toFixed(1) + '% of peak',
      tone: h.maxDrawdownPips ? 'bad' : 'muted',
      note: 'peak-to-trough on realised pips',
    },
    {
      id: 'last', label: 'Last confirmed signal',
      value: lastConf ? lastConf.direction : '—',
      pct: lastConf && lastConf.direction === 'BUY' ? 'fast above slow' : lastConf ? 'fast below slow' : 'none yet',
      tone: lastConf ? (lastConf.direction === 'BUY' ? 'good' : 'bad') : 'muted',
      note: lastConf ? at(lastConf.time) + ' EAT' : 'no confirmed crossover in this history',
    },
  ];

  const periodLine = chart.symbol + ' · ' + chart.tf + ' · ' + CFG.method + ' ' + CFG.fastPeriod + ' (fast, blue) / ' + CFG.method + ' ' + CFG.slowPeriod
    + ' (slow, white) · ' + h.sampleSize + ' closed bars · ' + (h.periodStart !== null ? eatDate(h.periodStart) : '—') + ' → ' + (h.periodEnd !== null ? eatDate(h.periodEnd) : '—')
    + ' · SIMULATED — analysis only, not broker performance';

  return { kind: 'ready', periodLine, signalLine, tiles };
}

export function MaCrossoverPanel({ chart, digits }: { chart: ChartState; digits: number }) {
  const lastT = chart.bars.length ? chart.bars[chart.bars.length - 1]?.t ?? 0 : 0;
  /* Session-local filter/cost controls (Phase 4/7): every filter is individually
     switchable and simulation costs are configurable in pips. Defaults match the
     engine defaults; nothing is persisted or sent anywhere. */
  const [filters, setFilters] = useState<NonNullable<MaConfigInput['filters']>>({ ...BASE_CFG.filters });
  const [costText, setCostText] = useState({ spread: '0', commission: '0', slippage: '0' });
  const costs = useMemo(() => {
    const num = (s: string) => { const v = Number(s); return Number.isFinite(v) && v >= 0 ? v : 0; };
    return { spreadPips: num(costText.spread), commissionPips: num(costText.commission), slippagePips: num(costText.slippage) };
  }, [costText]);
  const model = useMemo(
    () => maDashboardModel(chart, digits, { filters, costs }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- bars identity changes every cycle; key on its content instead
    [chart.symbol, chart.tf, chart.state, chart.bars.length, lastT, digits, filters, costs],
  );
  const controls = (
    <div className="mcc-note" data-ma-controls="1">
      <span>Filters: </span>
      {FILTER_LABELS.map(([key, label]) => (
        <label key={key} style={{ marginRight: 10, whiteSpace: 'nowrap' }}>
          <input type="checkbox" checked={filters[key] === true} onChange={e => setFilters(f => ({ ...f, [key]: e.target.checked }))} /> {label}
        </label>
      ))}
      <span style={{ marginLeft: 6 }}>Costs (pips, per trade): </span>
      {(['spread', 'commission', 'slippage'] as const).map(k => (
        <label key={k} style={{ marginRight: 8, whiteSpace: 'nowrap' }}>
          {k} <input type="number" min="0" step="0.1" value={costText[k]} style={{ width: 56 }}
            onChange={e => setCostText(c => ({ ...c, [k]: e.target.value }))} aria-label={k + ' pips'} />
        </label>
      ))}
    </div>
  );
  if (model.kind === 'loading') return <div className="mcc-empty" role="status"><span>{model.detail}</span>{controls}</div>;
  if (model.kind === 'error') return <div className="mcc-empty" role="alert"><b>MA crossover monitor unavailable</b><span>{model.detail}</span>{controls}</div>;
  if (model.kind === 'insufficient') return <div className="mcc-empty" role="status"><b>MA crossover monitor</b><span>{model.detail}</span>{controls}</div>;
  return (
    <div data-ma-monitor={`${chart.symbol}|${chart.tf}|${chart.bars.length}`}>
      {controls}
      <div className="mcc-kpis" role="list" aria-label="MA crossover simulated performance">
        {model.tiles.map(t => (
          <div key={t.id} role="listitem" className={'mcc-kpi t-' + t.tone} data-ma-tile={t.id}>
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
