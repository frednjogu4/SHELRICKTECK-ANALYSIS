/* Overall panel, strategy output, alignment matrix, timeframe cards and timeframe detail. */
import type { Analysis, Overall, Output, StructureEvent, Tf, TfAnalysis } from '../types.ts';
import { COMPONENT_LABEL, LIQ_LABEL, PATTERN_LABEL, TFS, TF_LABEL, TF_ROLE, TF_SEC } from '../types.ts';
import { fmt, iso } from '../structure.ts';
import { Bar, ConfPill, DirPill, Sample, dirClass, pct, utcS } from './bits.tsx';
import type { VerifiedQuote } from '../store.ts';
import { maStrategyText } from '../../command/indicators.ts';

const lastEvent = (a: TfAnalysis, type: 'BOS' | 'CHOCH'): StructureEvent | undefined => [...a.events].reverse().find(e => e.type === type && e.status === 'CONFIRMED');
const provisional = (a: TfAnalysis) => a.events.filter(e => e.status === 'PROVISIONAL');
const barsAgo = (a: TfAnalysis, t: number) => { const i = a.quality.lastCloseT === null ? -1 : Math.round((a.quality.lastCloseT - TF_SEC[a.tf] - t) / TF_SEC[a.tf]); return i < 0 ? '' : i === 0 ? 'last candle' : i + ' bars ago'; };
const evText = (a: TfAnalysis, e: StructureEvent | undefined) => e ? `${e.dir === 'BULLISH' ? '▲' : '▼'} ${fmt(e.level)} · ${barsAgo(a, e.t)}` : 'none';
const structureText = (a: TfAnalysis) => {
  const h = [...a.swings].reverse().find(s => s.kind === 'HIGH' && s.label), l = [...a.swings].reverse().find(s => s.kind === 'LOW' && s.label);
  return h && l ? `${h.label} / ${l.label}` : 'n/a';
};
const sweepText = (a: TfAnalysis) => { const s = a.sweeps[a.sweeps.length - 1]; return s ? `${s.side === 'SELL_SIDE' ? 'SSL' : 'BSL'} swept ${fmt(s.level)} · ${barsAgo(a, s.t)}` : 'no sweep'; };
const activeOb = (a: TfAnalysis) => a.orderBlocks.filter(o => o.status === 'ACTIVE' || o.status === 'RETESTED_HELD');
const openFvg = (a: TfAnalysis) => a.fvgs.filter(f => f.status !== 'FILLED');
const nearLevel = (a: TfAnalysis, kind: 'SUPPORT' | 'RESISTANCE') => a.levels.find(l => l.kind === kind);

/* ------------------------------------------------------------------ overall */

export function OverallPanel({ a }: { a: Analysis }) {
  const o: Overall = a.overall;
  return (
    <section className="sb-card" aria-labelledby="sb-overall-h" data-testid="sb-overall">
      <h3 id="sb-overall-h">Overall market bias {a.sample && <Sample />}</h3>
      <div className={'sb-big ' + dirClass(o.classification)} data-overall={o.classification}>{o.classification}</div>
      <Bar bull={o.bull} bear={o.bear} label="Overall evidence" />
      <div className="sb-stats">
        <div className="sb-stat"><small>Bullish evidence</small><b className="sb-bull" data-ov-bull>{pct(o.bull)}</b></div>
        <div className="sb-stat"><small>Bearish evidence</small><b className="sb-bear" data-ov-bear>{pct(o.bear)}</b></div>
        <div className="sb-stat"><small>Unresolved</small><b>{pct(o.neutral)}</b></div>
        <div className="sb-stat"><small>Coverage (weighted)</small><b data-ov-coverage>{o.coverage}%</b></div>
        <div className="sb-stat"><small>Bullish / bearish TFs</small><b><span className="sb-bull">{o.counts.bullish}</span> / <span className="sb-bear">{o.counts.bearish}</span></b></div>
        <div className="sb-stat"><small>Neutral / conflicting / N/A</small><b>{o.counts.neutral} / <span className="sb-warnc">{o.counts.conflicting}</span> / {o.counts.insufficient}</b></div>
        <div className="sb-stat"><small>Aligned / opposed</small><b>{o.aligned} / {o.opposed}</b></div>
        <div className="sb-stat"><small>Confirmation</small><b><ConfPill c={o.confirmation} /></b></div>
        <div className="sb-stat"><small>Data quality</small><b title={o.qualityWhy}>{o.quality}</b></div>
      </div>
      <ul className="sb-why">{o.why.map((w, i) => <li key={i}>{w}</li>)}
        {o.htfConflict && <li className="sb-warnc" data-htf-conflict>Higher-timeframe conflict — {o.htfConflict}</li>}
        <li>Structure: {o.structure}</li><li>Liquidity: {o.liquidity}</li><li className="sb-neu">{o.qualityWhy}</li>
      </ul>
      <p className="sb-note">Strength measures how much of the available evidence points one way — not a probability of profit and not an instruction. Timeframe weights × each timeframe's coverage; timeframes without a reading add nothing.</p>
    </section>
  );
}

/* ------------------------------------------------------------------ output */

export function OutputPanel({ o, sample }: { o: Output; sample: boolean }) {
  return (
    <section className="sb-card" aria-labelledby="sb-output-h" data-testid="sb-output">
      <h3 id="sb-output-h">Strategy output {sample && <Sample />}</h3>
      <div className={'sb-big ' + dirClass(o.classification)} data-output={o.classification}>{o.classification}</div>
      <ul className="sb-why">{o.why.map((w, i) => <li key={i}>{w}</li>)}</ul>
      <dl className="sb-rows" style={{ marginTop: 8 }}>
        {o.lines.map(l => [<dt key={l.k + 'k'}>{l.k}</dt>, <dd key={l.k + 'v'} style={{ whiteSpace: 'normal', textAlign: 'left' }}>{l.v}</dd>])}
      </dl>
      <p className="sb-note">A description of current structure for study — not a buy or sell instruction. No order can be placed from this page.</p>
    </section>
  );
}

/* ------------------------------------------------------------------ matrix */

export function AlignmentMatrix({ a, selected, onSelect }: { a: Analysis; selected: Tf; onSelect(tf: Tf): void }) {
  return (
    <section className="sb-card" aria-labelledby="sb-matrix-h" data-testid="sb-matrix" style={{ marginTop: 12 }}>
      <h3 id="sb-matrix-h">Multi-timeframe alignment {a.sample && <Sample />}</h3>
      <div className="sb-scroll">
        <table className="sb-table">
          <thead><tr><th>TF</th><th>Trend</th><th>Liquidity</th><th>BOS</th><th>CHOCH</th><th>OB / FVG</th><th>Strength</th><th>Alignment</th><th>EMA 20/50 strategy</th></tr></thead>
          <tbody>
            {TFS.map(tf => {
              const t = a.tfs[tf], bos = lastEvent(t, 'BOS'), ch = lastEvent(t, 'CHOCH');
              return (
                <tr key={tf} className="sb-click" aria-selected={selected === tf} tabIndex={0} data-matrix-row={tf}
                  onClick={() => onSelect(tf)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(tf); } }}>
                  <td><b className="sb-gold">{tf}</b></td>
                  <td><DirPill d={t.dir} /> <span className="sb-neu">{t.trend === 'UNKNOWN' ? '' : t.trend.toLowerCase()}</span></td>
                  <td>{t.status === 'OK' || t.status === 'STALE' ? sweepText(t) : 'N/A'}</td>
                  <td className={bos ? dirClass(bos.dir) : 'sb-neu'}>{evText(t, bos)}</td>
                  <td className={ch ? dirClass(ch.dir) : 'sb-neu'}>{evText(t, ch)}</td>
                  <td>{activeOb(t).length} OB · {openFvg(t).length} FVG</td>
                  <td data-matrix-strength>{t.strength === null ? 'N/A' : <><b className={dirClass(t.dir)}>{t.strength}%</b> <span className="sb-neu">{t.strengthClass}</span></>}</td>
                  <td className="sb-neu" style={{ minWidth: 180 }}>{t.alignment}</td>
                  <td title={t.maStrategy?.detail}>{maStrategyText(t.maStrategy)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ timeframe card */

export function TfCard({ t, selected, onSelect, quote }: { t: TfAnalysis; selected: boolean; onSelect(): void; quote: VerifiedQuote | null }) {
  const ok = t.status === 'OK' || t.status === 'STALE';
  const bos = lastEvent(t, 'BOS'), ch = lastEvent(t, 'CHOCH');
  const sup = nearLevel(t, 'SUPPORT'), res = nearLevel(t, 'RESISTANCE');
  const mom = t.components.find(c => c.id === 'momentum');
  const reversal = activeOb(t).length + t.fvgs.filter(f => f.status !== 'FILLED' && f.relevance === 'CURRENT').length;
  return (
    <button type="button" className="sb-tf" aria-pressed={selected} onClick={onSelect} data-tf-card={t.tf} data-status={t.status} aria-label={`${t.tf} ${TF_LABEL[t.tf]}: ${t.dir === 'INSUFFICIENT' ? 'no reading' : t.dir.toLowerCase()}`}>
      <div className="sb-tfhead"><span className="sb-tfname">{t.tf}</span><DirPill d={t.dir} /></div>
      <div className="sb-role">{TF_ROLE[t.tf]}{t.sample && <> · <Sample /></>}</div>
      <Bar bull={t.bull} bear={t.bear} label={t.tf + ' evidence'} />
      <dl className="sb-rows">
        <dt>Strength</dt><dd data-tf-strength>{t.strength === null ? 'N/A' : `${t.strength}% · ${t.strengthClass}`}</dd>
        <dt>Bull / bear</dt><dd>{pct(t.bull)} / {pct(t.bear)}</dd>
        <dt>Trend</dt><dd>{ok ? t.trend.toLowerCase() : 'N/A'}</dd>
        <dt>EMA 20/50 strategy</dt><dd title={t.maStrategy?.detail}>{maStrategyText(t.maStrategy)}</dd>
        <dt>Structure</dt><dd>{ok ? structureText(t) + (t.range.state === 'CONSOLIDATION' || t.range.state === 'RANGE_BREAKOUT' || t.range.state === 'FAILED_BREAKOUT' ? ' · ' + t.range.state.replace('_', ' ').toLowerCase() : '') : 'N/A'}</dd>
        <dt>Liquidity</dt><dd>{ok ? sweepText(t) : 'N/A'}</dd>
        <dt>S / R</dt><dd>{ok ? `${sup ? fmt(sup.price) : '—'} / ${res ? fmt(res.price) : '—'}` : 'N/A'}</dd>
        <dt>BOS</dt><dd className={bos ? dirClass(bos.dir) : ''}>{ok ? evText(t, bos) : 'N/A'}</dd>
        <dt>CHOCH</dt><dd className={ch ? dirClass(ch.dir) : ''}>{ok ? evText(t, ch) : 'N/A'}</dd>
        <dt>Order blocks</dt><dd>{ok ? `${activeOb(t).filter(o => o.dir === 'BULLISH').length} bull · ${activeOb(t).filter(o => o.dir === 'BEARISH').length} bear` : 'N/A'}</dd>
        <dt>FVG</dt><dd>{ok ? `${openFvg(t).filter(f => f.dir === 'BULLISH').length} bull · ${openFvg(t).filter(f => f.dir === 'BEARISH').length} bear open` : 'N/A'}</dd>
        <dt>Reversal zones</dt><dd>{ok ? reversal + ' near price' : 'N/A'}</dd>
        <dt>Momentum</dt><dd className={mom ? dirClass(mom.state) : ''}>{mom?.evaluated ? mom.value + (t.indicators.rsi !== null ? ` RSI ${t.indicators.rsi.toFixed(0)}` : '') : 'N/A'}</dd>
        {roleRows(t, quote)}
        <dt>Confirmation</dt><dd><ConfPill c={t.confirmation} /></dd>
        <dt>Data quality</dt><dd className={t.status === 'OK' ? '' : 'sb-warnc'} data-quality={t.status}>{t.status} · {t.quality.closed} closed · cov {t.coverage}%{t.unavailable ? ` · ${t.unavailable} n/a` : ''}</dd>
      </dl>
    </button>
  );
}

function roleRows(t: TfAnalysis, quote: VerifiedQuote | null) {
  const ok = t.status === 'OK' || t.status === 'STALE';
  const i = t.indicators;
  switch (t.tf) {
    case 'D1': return [<dt key="v">Volatility</dt>, <dd key="vv">{ok ? `${t.volatility.toLowerCase()}${i.atr !== null ? ' · ATR ' + fmt(i.atr) : ''}` : 'N/A'}</dd>];
    case 'H4': { const eq = t.liquidity.filter(l => (l.kind === 'EQH' || l.kind === 'EQL') && l.status === 'UNTAKEN').length; return [<dt key="e">Equal highs / lows</dt>, <dd key="ev">{ok ? eq + ' untaken' : 'N/A'}</dd>]; }
    case 'H3': return [<dt key="h">Built from</dt>, <dd key="hv" title={t.derived?.rule ?? ''}>{t.derived ? `H1 · ${t.derived.complete} full${t.derived.sessionShortened ? ' + ' + t.derived.sessionShortened + ' short' : ''}` : 'N/A'}</dd>];
    case 'H1': { const eq = t.liquidity.filter(l => (l.kind === 'EQH' || l.kind === 'EQL') && l.status === 'UNTAKEN').length; return [<dt key="e">Equal highs / lows</dt>, <dd key="ev">{ok ? eq + ' untaken' : 'N/A'}</dd>]; }
    case 'M15': return [<dt key="i">EMA20 / RSI / ATR</dt>, <dd key="iv">{ok && i.ema20 !== null ? `${fmt(i.ema20)} / ${i.rsi === null ? '—' : i.rsi.toFixed(0)} / ${i.atr === null ? '—' : fmt(i.atr)}` : 'N/A'}</dd>, <dt key="c">Candle</dt>, <dd key="cv">{ok ? PATTERN_LABEL[t.pattern] : 'N/A'}</dd>];
    case 'M5': { const rt = t.orderBlocks.filter(o => o.status === 'RETESTED_HELD').length; return [<dt key="r">Break & retest</dt>, <dd key="rv">{ok ? (t.range.state === 'RANGE_BREAKOUT' ? 'range breakout' : t.range.state === 'FAILED_BREAKOUT' ? 'failed breakout' : 'no breakout') + ` · ${rt} retest held` : 'N/A'}</dd>]; }
    case 'M1': {
      const sp = quote && typeof quote.spread === 'number' && quote.spread >= 0 ? quote.spread : null;
      return [<dt key="s">Spread</dt>, <dd key="sv" title="Spread needs a broker bid/ask (Exness MT5)">{sp === null ? 'UNAVAILABLE' : fmt(sp)}</dd>, <dt key="p">Provisional breaks</dt>, <dd key="pv">{ok ? provisional(t).length + ' (forming candle, not counted)' : 'N/A'}</dd>];
    }
  }
}

/* ------------------------------------------------------------------ timeframe detail */

export function TfDetail({ a, tf }: { a: Analysis; tf: Tf }) {
  const t = a.tfs[tf];
  const ok = t.status === 'OK' || t.status === 'STALE';
  const allLiq = [...(tf === 'D1' ? a.liquidity.filter(l => l.tf === 'D1/W1' || l.tf === 'Session') : []), ...t.liquidity];
  const ref = t.indicators.close;
  return (
    <div data-testid="sb-detail" data-detail-tf={tf}>
      <section className="sb-card" style={{ marginTop: 12 }} aria-labelledby="sb-comp-h">
        <h3 id="sb-comp-h"><span>{tf} · {TF_LABEL[tf]} — score breakdown</span>{t.sample && <Sample />}</h3>
        <p className="sb-note" style={{ marginTop: 0 }}>{t.quality.note} Source: {t.source}.{t.quality.lastCloseT !== null ? ` Last closed candle ${iso(t.quality.lastCloseT - TF_SEC[tf])}.` : ''} {t.quality.gaps ? `${t.quality.gaps} gap(s) in the series.` : ''} {t.derived ? `H3 rule: ${t.derived.rule} ${t.derived.complete} complete, ${t.derived.sessionShortened} shortened by the daily break (UTC ${t.derived.closureHoursUtc.join(', ') || 'none'}), ${t.derived.incompleteDropped} dropped.` : ''}</p>
        <p className="sb-note" data-strategy="ema20-50">EMA 20/50 strategy: <b>{maStrategyText(t.maStrategy)}</b> · {t.maStrategy?.detail || 'Supplemental indicator; 50 closed candles required. Existing scores and gates are unchanged.'}</p>
        <div className="sb-comp" style={{ color: '#8B95A7', fontWeight: 600 }}><span>Component</span><span>Weight</span><span>Bull / bear</span><span className="x">Evidence</span></div>
        {t.components.map(c => (
          <div className="sb-comp" key={c.id} data-component={c.id} data-evaluated={String(c.evaluated)}>
            <span>{COMPONENT_LABEL[c.id]} <DirPill d={c.state} /></span>
            <span className="w">{c.weight}%</span>
            <span>{c.evaluated ? `${Math.round(c.bull * 100)} / ${Math.round(c.bear * 100)}` : 'N/A'}</span>
            <span className="x"><b>{c.value}</b> — {c.explanation}</span>
          </div>
        ))}
        <p className="sb-sum">Bullish {pct(t.bull)} = Σ weight × bull ÷ evaluated weight ({t.coverage}%). Bearish {pct(t.bear)} likewise; unresolved {pct(t.neutral)}. {t.unavailable} component(s) unavailable — excluded, not counted as neutral. Confirmation: <ConfPill c={t.confirmation} /> {t.confirmationWhy}</p>
        <p className="sb-sum sb-neu sb-mono">hash {t.hash} · {a.configVersion} · {a.engineVersion}</p>
      </section>
      {ok ? <div className="sb-detail">
        <section className="sb-card" aria-labelledby="sb-struct-h" data-testid="sb-structure">
          <h3 id="sb-struct-h">Market structure · {tf}</h3>
          <p className="sb-sum">Trend {t.trend.toLowerCase()} · {t.range.evidence}</p>
          <div className="sb-scroll"><table className="sb-table">
            <thead><tr><th>Event</th><th>Scope</th><th>Price</th><th>Source candle (UTC)</th><th>Status</th><th>Evidence</th></tr></thead>
            <tbody>
              {[...t.events, ...t.internalEvents.slice(-6)].sort((x, y) => y.t - x.t).slice(0, 14).map(e => (
                <tr key={e.id + e.scope} data-event={e.type} data-event-status={e.status}>
                  <td className={dirClass(e.dir)}><b>{e.dir === 'BULLISH' ? 'Bullish' : 'Bearish'} {e.type}</b>{e.initial ? ' (initial)' : ''}</td>
                  <td>{e.scope}</td><td>{fmt(e.level)}</td><td>{utcS(e.t)}</td>
                  <td>{e.status === 'CONFIRMED' ? <span className="sb-pill sb-bull">CONFIRMED</span> : <span className="sb-pill sb-gold">PROVISIONAL</span>}</td>
                  <td className="sb-neu">{e.evidence}</td>
                </tr>
              ))}
              {!t.events.length && !t.internalEvents.length && <tr><td colSpan={6} className="sb-neu">No break of a confirmed swing in the loaded candles.</td></tr>}
            </tbody>
          </table></div>
          <h4>Swing points (latest)</h4>
          <p className="sb-sum sb-mono">{t.swings.slice(-10).map(s => `${s.label ?? (s.kind === 'HIGH' ? 'H' : 'L')} ${fmt(s.price)} @${utcS(s.t).slice(5)}`).join(' · ') || 'none'}</p>
        </section>
        <section className="sb-card" aria-labelledby="sb-liq-h" data-testid="sb-liquidity">
          <h3 id="sb-liq-h">Liquidity map · {tf}{tf === 'D1' ? ' + PDH/PDL · PWH/PWL · sessions' : ''}</h3>
          <div className="sb-scroll"><table className="sb-table">
            <thead><tr><th>Level</th><th>Side</th><th>Price</th><th>TF</th><th>Distance</th><th>Status</th></tr></thead>
            <tbody>
              {allLiq.slice(0, 18).map(l => (
                <tr key={l.id} data-liq={l.kind} data-liq-status={l.status}>
                  <td title={l.note}>{LIQ_LABEL[l.kind]}</td><td>{l.side === 'BUY_SIDE' ? 'BSL' : 'SSL'}</td><td>{fmt(l.price)}</td><td>{l.tf}</td>
                  <td>{ref === null ? '—' : (l.price - ref >= 0 ? '+' : '') + fmt(l.price - ref)}</td>
                  <td className={l.status === 'UNTAKEN' ? 'sb-gold' : l.status === 'SWEPT' ? 'sb-warnc' : 'sb-neu'}>{l.status}{l.statusT ? ' ' + utcS(l.statusT).slice(5) : ''}</td>
                </tr>
              ))}
              {!allLiq.length && <tr><td colSpan={6} className="sb-neu">No liquidity level identified.</td></tr>}
            </tbody>
          </table></div>
          <h4>Sweeps (wick beyond a level, close back inside)</h4>
          <div className="sb-scroll"><table className="sb-table"><tbody>
            {t.sweeps.slice(-6).reverse().map(s => <tr key={s.id} data-sweep={s.side}><td className={s.side === 'SELL_SIDE' ? 'sb-bull' : 'sb-bear'}>{s.side === 'SELL_SIDE' ? 'Sell-side' : 'Buy-side'} sweep</td><td>{fmt(s.level)}</td><td>{utcS(s.t)}</td><td className="sb-neu">{s.evidence}</td></tr>)}
            {!t.sweeps.length && <tr><td className="sb-neu">No sweep in the loaded candles.</td></tr>}
          </tbody></table></div>
          <p className="sb-note">Liquidity levels are price levels where stops are commonly assumed to rest; a sweep is a recorded wick through one. Neither shows the presence of institutional orders.</p>
        </section>
        <section className="sb-card" aria-labelledby="sb-ob-h" data-testid="sb-ob">
          <h3 id="sb-ob-h">Order blocks · {tf}</h3>
          <div className="sb-scroll"><table className="sb-table">
            <thead><tr><th>Type</th><th>Range</th><th>Origin (UTC)</th><th>Formed by</th><th>Status</th></tr></thead>
            <tbody>
              {t.orderBlocks.map(o => <tr key={o.id} data-ob={o.dir} data-ob-status={o.status} title={o.evidence}><td className={dirClass(o.dir)}>{o.dir === 'BULLISH' ? 'Bullish' : 'Bearish'} OB</td><td>{fmt(o.bottom)} – {fmt(o.top)}</td><td>{utcS(o.t)}</td><td>{o.breakType} {utcS(o.breakT).slice(5)}</td><td>{o.status.replace('_', ' ').toLowerCase()}{o.retestT ? ' ' + utcS(o.retestT).slice(5) : ''}</td></tr>)}
              {!t.orderBlocks.length && <tr><td colSpan={5} className="sb-neu">No order block: requires a confirmed external break with displacement.</td></tr>}
            </tbody>
          </table></div>
          <p className="sb-note">Rule: the last opposite-colour candle before the displacement leg that produced a confirmed external BOS / CHOCH. Mitigated = price traded through the middle; invalidated = closed beyond it.</p>
        </section>
        <section className="sb-card" aria-labelledby="sb-fvg-h" data-testid="sb-fvg">
          <h3 id="sb-fvg-h">Fair value gaps · {tf}</h3>
          <div className="sb-scroll"><table className="sb-table">
            <thead><tr><th>Type</th><th>Lower – upper</th><th>Formed (UTC)</th><th>Filled</th><th>Relevance</th></tr></thead>
            <tbody>
              {t.fvgs.map(f => <tr key={f.id} data-fvg={f.dir} data-fvg-status={f.status} title={f.evidence}><td className={dirClass(f.dir)}>{f.dir === 'BULLISH' ? 'Bullish' : 'Bearish'} FVG</td><td>{fmt(f.bottom)} – {fmt(f.top)}</td><td>{utcS(f.t)}</td><td>{f.filledPct}% · {f.status.toLowerCase()}</td><td>{f.relevance.toLowerCase()}</td></tr>)}
              {!t.fvgs.length && <tr><td colSpan={5} className="sb-neu">No qualifying gap.</td></tr>}
            </tbody>
          </table></div>
          <p className="sb-note">Rule: three closed candles where candle 1 and candle 3 do not overlap, the gap is at least the configured ATR fraction, and the middle candle is a displacement candle (body ≥ 50% of range).</p>
        </section>
      </div> : <p className="sb-empty" data-tf-unavailable={tf}>{tf}: {t.reason ?? 'no data'} Nothing is drawn or scored for this timeframe.</p>}
    </div>
  );
}

