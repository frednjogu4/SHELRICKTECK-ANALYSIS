/* D. Event detail panel. Facts from the provider, reference text from the app — never a buy/sell label. */
import { useEffect, useRef } from 'react';
import type { NewsStore, NewsSnapshot } from '../store.ts';
import type { Article, NewsEvent } from '../types.ts';
import { STATUS_LABEL } from '../types.ts';
import { eventStatus, series, seriesKey, surprise } from '../model.ts';
import { clock, dateText, providerTime, zoneLabel, ago } from '../time.ts';
import { BANKS, indicatorFor, marketLinks } from '../reference.ts';
import { ActualVal, Countdown, DemoTag, ImpactLabel, SafeA, Val, VerBadge, capsOf } from './bits.tsx';
import { HistoryChart } from './History.tsx';

const VERIFICATION_TEXT: Readonly<Record<string, string>> = {
  provider_schedule: 'Scheduled by the calendar provider. Forecast and previous figures are the provider\'s.',
  provider_reported: 'Result reported by the calendar provider.',
  official_source_linked: 'Reported by the provider with a link to the official source.',
  demo_sample: 'DEMO — fictional sample record.'
};

export function relatedArticles(e: NewsEvent, articles: readonly Article[]): Article[] {
  const bank = BANKS.find(b => b.currency === e.currency);
  const words = e.title.toLowerCase().replace(/\(.*?\)/g, '').split(/[^a-z]+/).filter(w => w.length > 3 && !['change', 'rate', 'final', 'flash', 'prelim', 'index', 'sales'].includes(w));
  return articles.filter(a => {
    const t = (a.title + ' ' + (a.summary ?? '')).toLowerCase();
    const bankHit = bank ? bank.people.test(t) && (e.category === 'Interest Rates' || e.category === 'Central Banks') : false;
    const wordHit = words.length > 0 && words.filter(w => t.includes(w)).length >= Math.min(2, words.length);
    return bankHit || wordHit;
  }).slice(0, 6);
}

export function EventDetail({ store, snap }: { store: NewsStore; snap: NewsSnapshot }) {
  const e = snap.selected;
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!e) return undefined;
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const onKey = (ev: KeyboardEvent) => { if (ev.key === 'Escape') store.select(null); };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); prev?.focus?.(); };
  }, [e?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!e) return null;
  const z = snap.settings.timezone;
  const caps = capsOf(snap);
  const st = caps ? eventStatus(e, snap.now, caps, snap.prevAt.get(e.id)) : null;
  const info = indicatorFor(e);
  const links = marketLinks(e);
  const s = surprise(e.actual, e.forecast);
  const hist = series([...snap.archive, ...snap.events.filter(x => x.at <= snap.now && x.id !== e.id)], seriesKey(e)).filter(x => x.id !== e.id && !x.demo === !e.demo).slice(0, 12);
  const related = relatedArticles(e, snap.articles);
  return (
    <div className="nix-overlay" onClick={ev => { if (ev.target === ev.currentTarget) store.select(null); }}>
      <div className="nix-drawer" role="dialog" aria-modal="true" aria-labelledby="nixDetailTitle" tabIndex={-1} ref={ref}>
        <div className="mcc-row" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <div>
            <h2 id="nixDetailTitle"><DemoTag on={e.demo} />{e.title}</h2>
            <div className="t2">{e.country}{e.currency ? ' · ' + e.currency : ''} · {e.category}</div>
          </div>
          <button type="button" className="mcc-btn sm" onClick={() => store.select(null)} aria-label="Close details">Close</button>
        </div>

        <dl className="nix-dl">
          <dt>Scheduled</dt><dd>{e.allDay ? 'All day, ' + dateText(e.at, 'UTC', true) : <>{dateText(e.at, z, true)} {clock(e.at, z, snap.settings.hour12)} <span className="t2">({zoneLabel(z, e.at)})</span>{e.at > snap.now ? <> · <Countdown at={e.at} snap={snap} /></> : null}</>}</dd>
          {!e.allDay ? <><dt>Source time</dt><dd>{providerTime(e.at, e.sourceOffset)} · {new Date(e.at).toISOString().slice(0, 16).replace('T', ' ')} UTC</dd></> : null}
          <dt>Impact</dt><dd><ImpactLabel impact={e.impact} /> <span className="t2">(provider rating)</span></dd>
          <dt>Status</dt><dd>{st ? STATUS_LABEL[st] : '—'}</dd>
          <dt>Previous</dt><dd><Val v={e.previous} /></dd>
          <dt>Forecast</dt><dd><Val v={e.forecast} />{e.providerForecast && e.providerForecast !== e.forecast ? <span className="t2"> · provider model {e.providerForecast}</span> : null}</dd>
          <dt>Actual</dt><dd><ActualVal e={e} />{s ? <span className="t2"> · {s.text}</span> : null}</dd>
          <dt>Revision</dt><dd>{e.revised !== null ? <>Previous revised to <b>{e.revised}</b>{e.previous ? <span className="t2"> (first published {e.previous})</span> : null}</> : <Val v={null} />}</dd>
          {e.unit ? <><dt>Unit</dt><dd>{e.unit}</dd></> : null}
          {e.reference ? <><dt>Reference period</dt><dd>{e.reference}</dd></> : null}
          <dt>Data source</dt><dd>{e.sourceName}{e.sourceUrl ? <> · <SafeA href={e.sourceUrl}>official source</SafeA></> : null}</dd>
          <dt>Provider update</dt><dd>{e.updatedAt ? new Date(e.updatedAt).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : <span className="nix-na">not published by the provider</span>}</dd>
          <dt>Retrieved</dt><dd>{ago(e.retrievedAt, snap.now)}</dd>
          <dt>Verification</dt><dd>{VERIFICATION_TEXT[e.verification] ?? e.verification}</dd>
        </dl>

        <section className="nix-sec">
          <h3>What it measures</h3>
          {info ? <><p>{info.measures}</p><h3>Why it matters</h3><p>{info.significance}</p><h3>How results are commonly read</h3><p>{info.aboveForecast}</p></> : <p className="t2">The app has no reference description for this release.</p>}
          <p className="t2" style={{ marginTop: 8 }}>General background, not a forecast. Market reactions depend on expectations, positioning and other news, and can run either way.</p>
        </section>

        <section className="nix-sec">
          <h3>Related markets</h3>
          {links.length ? <ul style={{ margin: 0, paddingLeft: 16, fontSize: 12.5 }}>{links.map(l => <li key={l.market.id}><b>{l.market.label}</b> <span className="t2">({l.sensitivity})</span> — {l.relationship}</li>)}</ul> : <p className="t2">No direct market relationship is listed for this release.</p>}
        </section>

        <section className="nix-sec">
          <h3>History</h3>
          {hist.length ? (
            <>
              <HistoryChart list={[e, ...hist]} />
              <table className="nix-mini"><thead><tr><th>Date</th><th>Actual</th><th>Forecast</th><th>Previous</th><th>Revised</th></tr></thead>
                <tbody>{hist.map(h => <tr key={h.id}><td>{dateText(h.at, z, true)}</td><td><ActualVal e={h} /></td><td><Val v={h.forecast} /></td><td><Val v={h.previous} /></td><td><Val v={h.revised} /></td></tr>)}</tbody></table>
            </>
          ) : <p className="t2">No earlier releases of this indicator have been recorded yet. History builds up in this browser from each live read{caps?.history ? '' : ' (the current source publishes no history)'}.</p>}
        </section>

        <section className="nix-sec">
          <h3>Related news</h3>
          {related.length ? related.map(a => <p key={a.id}><VerBadge v={a.verification} /> <SafeA href={a.link}>{a.title}</SafeA> <span className="t2">· {a.publisher}</span></p>) : <p className="t2">No headline in the current feed matches this release.</p>}
        </section>
      </div>
    </div>
  );
}
