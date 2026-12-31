import type { Overview } from '../model.ts';
import { VOLATILITY_METHOD_DETAIL } from '../model.ts';
import type { Timeframe } from '../types.ts';

export function Metrics({ o, loading, tf }: { o: Overview; loading: boolean; tf: Timeframe }) {
  const v = (n: number) => (loading && o.withData === 0 ? '—' : String(n));
  const vol = o.volatility;
  return (
    <section className="msx-metrics" aria-label="Scanner overview">
      <div className="msx-metric" data-metric="total">
        <span className="msx-metric-k">TOTAL MARKETS</span>
        <b className="msx-metric-v">{o.total}</b>
        <span className="msx-metric-s" title="Every listed market is counted once: BUY + SELL + WAIT + no current reading = total.">
          {o.withData} with a current reading · {o.wait} WAIT · {o.noReading} none
        </span>
      </div>
      <div className="msx-metric" data-metric="opportunities">
        <span className="msx-metric-k">ACTIVE OPPORTUNITIES</span>
        <b className="msx-metric-v t-gold">{v(o.opportunities)}</b>
        <span className="msx-metric-s" title={o.opportunitiesWhy || undefined}>
          {o.opportunities ? `STRONG or VALID setups${o.expired ? ` · ${o.expired} expired` : ''}` : loading ? 'Waiting for the first scan' : o.opportunitiesWhy}
        </span>
      </div>
      <div className="msx-metric" data-metric="bullish">
        <span className="msx-metric-k">BULLISH SIGNALS</span>
        <b className="msx-metric-v t-good">{v(o.bullish)}</b>
        <span className="msx-metric-s" title={`Engine BUY readings. ${tf} analysis: ${o.tf.up} markets trending up.`}>Engine BUY · {o.bullishConfirmed} confirmed on {tf}</span>
      </div>
      <div className="msx-metric" data-metric="bearish">
        <span className="msx-metric-k">BEARISH SIGNALS</span>
        <b className="msx-metric-v t-bad">{v(o.bearish)}</b>
        <span className="msx-metric-s" title={`Engine SELL readings. ${tf} analysis: ${o.tf.down} markets trending down.`}>Engine SELL · {o.bearishConfirmed} confirmed on {tf}</span>
      </div>
      <div className="msx-metric" data-metric="volatility">
        <span className="msx-metric-k">VOLATILITY · {tf}</span>
        <b className={`msx-metric-v${vol.label === 'Elevated' ? ' t-gold' : ''}`}>{vol.label}</b>
        <span className="msx-metric-s" title={VOLATILITY_METHOD_DETAIL} data-volatility-counts={`${vol.elevated}/${vol.normal}/${vol.subdued}/${vol.unavailable}`}>
          {vol.elevated} high · {vol.normal} normal · {vol.subdued} low · {vol.unavailable} unavailable
        </span>
      </div>
    </section>
  );
}
