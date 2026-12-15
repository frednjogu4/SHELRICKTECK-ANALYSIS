import type { Overview } from '../model.ts';

export function Metrics({ o, loading }: { o: Overview; loading: boolean }) {
  const v = (n: number) => (loading && o.withData === 0 ? '—' : String(n));
  return (
    <section className="msx-metrics" aria-label="Scanner overview">
      <div className="msx-metric" data-metric="total">
        <span className="msx-metric-k">TOTAL MARKETS</span>
        <b className="msx-metric-v">{o.total}</b>
        <span className="msx-metric-s">{o.withData} with a current reading</span>
      </div>
      <div className="msx-metric" data-metric="opportunities">
        <span className="msx-metric-k">ACTIVE OPPORTUNITIES</span>
        <b className="msx-metric-v t-gold">{v(o.opportunities)}</b>
        <span className="msx-metric-s">STRONG or VALID setups</span>
      </div>
      <div className="msx-metric" data-metric="bullish">
        <span className="msx-metric-k">BULLISH SIGNALS</span>
        <b className="msx-metric-v t-good">{v(o.bullish)}</b>
        <span className="msx-metric-s">Engine BUY readings</span>
      </div>
      <div className="msx-metric" data-metric="bearish">
        <span className="msx-metric-k">BEARISH SIGNALS</span>
        <b className="msx-metric-v t-bad">{v(o.bearish)}</b>
        <span className="msx-metric-s">Engine SELL readings</span>
      </div>
      <div className="msx-metric" data-metric="volatility">
        <span className="msx-metric-k">VOLATILITY</span>
        <b className={`msx-metric-v${o.volatility.label === 'Elevated' ? ' t-gold' : ''}`}>{o.volatility.label}</b>
        <span className="msx-metric-s">{o.volatility.measured ? `${o.volatility.elevated} high · ${o.volatility.normal} normal · ${o.volatility.subdued} low (ATR 14)` : 'ATR not measured yet'}</span>
      </div>
    </section>
  );
}
