import { useEffect, useRef, useState } from 'react';
import type { CalendarRow, RiskAssessment, WatchRow } from '../model.ts';
import { calendarRows, RISK_RULES, sessionVolatility } from '../model.ts';
import type { CalendarFacts, HealthItem, NewsFacts, WatchInstrument } from '../types.ts';
import { countdown, eatClock, eatDate, inSessionHours, type SessionState } from '../sessions.ts';
import { HEALTH_LABEL, HEALTH_TONE } from '../health.ts';
import { Badge, Dot, Empty, Skeleton, volLabel, volTone, type Tone } from './ui.tsx';

/* ------------------------------------------------------------ calendar + news */

const IMPACT_TONE: Readonly<Record<CalendarRow['impact'], Tone>> = { High: 'bad', Medium: 'warn', Low: 'muted', Holiday: 'muted' };
const DAY = 86_400_000;

export function CalendarNews({ cal, news, newsWanted, watch, now, headlineMarkets, onLoad, onWantNews }: { cal: CalendarFacts; news: NewsFacts; newsWanted: boolean; watch: readonly WatchInstrument[]; now: number; headlineMarkets: (t: string) => readonly string[]; onLoad: () => void; onWantNews: () => void }) {
  const newsRef = useRef<HTMLDivElement | null>(null);
  /* Headlines sit below the fold: they are read when their block scrolls into view (or on request), not on page load. */
  useEffect(() => {
    if (newsWanted) return undefined;
    const el = newsRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return undefined;
    const io = new IntersectionObserver(entries => { if (entries.some(e => e.isIntersecting)) { io.disconnect(); onWantNews(); } });
    io.observe(el);
    return () => io.disconnect();
  }, [newsWanted, onWantNews]);
  const [range, setRange] = useState<'today' | 'next24' | 'week'>('next24');
  const [impact, setImpact] = useState<'ALL' | 'High' | 'Medium'>('ALL');
  const from = range === 'week' ? now - 7 * DAY : now - 2 * 3_600_000;
  const to = range === 'today' ? now + 12 * 3_600_000 : range === 'next24' ? now + DAY : now + 7 * DAY;
  const all = calendarRows(cal.entries, watch, now, from, to);
  const rows = all ? all.filter(r => impact === 'ALL' || r.impact === impact || (impact === 'Medium' && r.impact === 'High')) : null;
  return (
    <div className="mcc-cal">
      <div className="mcc-cal-tools">
        <div className="mcc-seg" role="group" aria-label="Calendar range">
          {([['today', 'Next 12 h'], ['next24', 'Next 24 h'], ['week', 'This week']] as const).map(([k, l]) => <button key={k} type="button" className={range === k ? 'on' : ''} aria-pressed={range === k} onClick={() => setRange(k)}>{l}</button>)}
        </div>
        <div className="mcc-seg" role="group" aria-label="Impact">
          {([['ALL', 'All'], ['Medium', 'Medium +'], ['High', 'High only']] as const).map(([k, l]) => <button key={k} type="button" className={impact === k ? 'on' : ''} aria-pressed={impact === k} onClick={() => setImpact(k)}>{l}</button>)}
        </div>
      </div>
      {rows === null ? (cal.error ? <Empty title="Economic calendar unavailable">{cal.error} <button type="button" className="mcc-link" onClick={onLoad}>Retry</button></Empty> : <Skeleton lines={4} />)
        : !rows.length ? <Empty title="No scheduled release in this window">{cal.source ? 'Source: ' + cal.source : ''}</Empty>
        : (
          <div className="mcc-table-wrap">
            <table className="mcc-table mcc-caltable" aria-label="Economic calendar">
              <thead><tr><th scope="col">Time (EAT)</th><th scope="col">Event</th><th scope="col">Currency / country</th><th scope="col">Impact</th><th scope="col" className="c-num">Previous</th><th scope="col" className="c-num">Forecast</th><th scope="col" className="c-num">Actual</th><th scope="col" className="c-rel">Related</th></tr></thead>
              <tbody>
                {rows.map(r => (
                  <tr key={r.key} className={'ph-' + r.phase}>
                    <td className="c-time">{r.t !== null ? <><b>{eatClock(r.t)}</b><small>{eatDate(r.t, false)}</small></> : 'All day'}{r.phase === 'aside' ? <Badge tone="bad">Stand aside</Badge> : r.phase === 'soon' && r.t !== null ? <small className="mcc-soon">in {countdown(r.t - now)}</small> : null}</td>
                    <td>{r.event}</td><td className="c-cur"><b>{r.currency}</b>{r.country ? <small className="c-country">{r.country}</small> : null}</td>
                    <td><Badge tone={IMPACT_TONE[r.impact]}>{r.impact}</Badge></td>
                    <td className="c-num">{r.previous || '—'}</td><td className="c-num">{r.forecast || '—'}</td>
                    <td className="c-num" title={r.actual ? '' : 'The calendar provider does not publish actual values in this feed'}>{r.actual || '—'}</td>
                    <td className="c-rel">{r.related.length ? <small>{r.related.slice(0, 5).join(', ')}</small> : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      <p className="mcc-note">{cal.source ? 'Source: ' + cal.source : 'Source: economic calendar provider'}{cal.fetchedAt ? ' · fetched ' + eatClock(cal.fetchedAt) + ' EAT' : ''}. Times are East Africa Time (UTC+3). High-impact releases open a 30-minute stand-aside window either side.</p>
      <h3 className="mcc-h3">Headlines</h3>
      <div ref={newsRef} />
      {news.items === null && !newsWanted ? <Empty title="Headlines not loaded yet"><button type="button" className="mcc-btn" onClick={onWantNews}>Load headlines</button></Empty>
        : news.items === null ? (news.error ? <Empty title="Headlines unavailable">{news.error}</Empty> : <Skeleton lines={3} />)
        : !news.items.length ? <Empty title="No headlines returned" />
        : (
          <ul className="mcc-news">
            {news.items.slice(0, 8).map((n, i) => {
              const mk = headlineMarkets(n.title);
              return (
                <li key={i}>
                  <a href={n.link} target="_blank" rel="noopener noreferrer">{n.title}</a>
                  <small>{n.source}{n.t ? ' · ' + eatClock(n.t) + ' EAT' : ''}{mk.length ? ' · concerns ' + mk.slice(0, 4).join(', ') : ''}</small>
                </li>
              );
            })}
          </ul>
        )}
      <p className="mcc-note">Headlines are matched to markets by the currencies and assets they name. The app does not infer a price direction from headline wording.</p>
    </div>
  );
}

/* ------------------------------------------------------------ sessions */

export function Sessions({ states, rows, now }: { states: readonly SessionState[]; rows: readonly WatchRow[]; now: number }) {
  return (
    <div className="mcc-sessions">
      {states.map(s => {
        const v = sessionVolatility(rows, s.def.instruments, ms => inSessionHours(s.def, ms));
        const tone: Tone = s.status === 'OPEN' ? 'good' : 'muted';
        return (
          <article key={s.def.id} className={'mcc-session' + (s.status === 'OPEN' ? ' open' : '')} data-session={s.def.id}>
            <header><h3>{s.def.label}</h3><Badge tone={tone}>{s.status === 'OPEN' ? 'Open' : s.status === 'WEEKEND' ? 'Weekend' : s.status === 'HOLIDAY' ? 'Holiday' : 'Closed'}</Badge></header>
            <dl>
              <div><dt>Hours (EAT)</dt><dd>{s.window ? eatClock(s.window.open) + ' – ' + eatClock(s.window.close) : '—'}</dd></div>
              <div><dt>{s.status === 'OPEN' ? 'Closes in' : 'Opens in'}</dt><dd className="mcc-count">{countdown(s.countdownMs)}</dd></div>
              <div><dt>Local</dt><dd>{String(s.def.openHour).padStart(2, '0')}:00–{String(s.def.closeHour).padStart(2, '0')}:00 · {s.utcOffset}</dd></div>
              <div><dt>Volatility</dt><dd title={v.ratio !== null ? 'Mean H1 range / ATR = ' + v.ratio.toFixed(2) + ' over ' + v.samples + ' candles' : 'Needs at least 5 H1 candles of the session markets'}><Badge tone={volTone(v.cls)}>{volLabel(v.cls)}</Badge></dd></div>
            </dl>
            <footer>{s.def.instruments.join(' · ')}</footer>
          </article>
        );
      })}
      <p className="mcc-note wide">Session hours follow each city's local time, so daylight-saving changes are applied automatically (via the browser's time-zone database). Now: {eatClock(now, true)} EAT.</p>
    </div>
  );
}

/* ------------------------------------------------------------ risk */

const RISK_TONE: Readonly<Record<RiskAssessment['cls'], Tone>> = { 'LOW RISK': 'good', 'MODERATE RISK': 'warn', 'HIGH RISK': 'bad', 'EXTREME CONDITIONS': 'bad', 'INSUFFICIENT DATA': 'muted' };

export function Risk({ r }: { r: RiskAssessment }) {
  return (
    <div className="mcc-risk">
      <div className={'mcc-risk-head t-' + RISK_TONE[r.cls]}>
        <b data-risk-class>{r.cls}</b>
        <span>{r.cls === 'INSUFFICIENT DATA' ? 'Fewer than 3 markets analysed on H1' : r.points + ' risk point' + (r.points === 1 ? '' : 's')}</span>
      </div>
      <table className="mcc-rtable" aria-label="Risk factors">
        <tbody>
          {r.factors.map(f => (
            <tr key={f.id} className={f.points ? 'hit' : ''}>
              <th scope="row" title={f.rule}>{f.label}</th>
              <td>{f.value}</td>
              <td className="pts">{f.points ? '+' + f.points : '0'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <details className="mcc-note"><summary>How the class is decided</summary><ul>{Object.values(RISK_RULES).map((t, i) => <li key={i}>{t}</li>)}</ul></details>
    </div>
  );
}

/* ------------------------------------------------------------ health */

function rel(ms: number | null, now: number): string {
  if (ms === null) return '—';
  const s = Math.max(0, Math.round((now - ms) / 1000));
  return s < 60 ? s + ' s ago' : s < 3600 ? Math.round(s / 60) + ' min ago' : eatClock(ms) + ' EAT';
}

/** Command Centre view: one line per component; the full table is the System Health page. */
export function HealthSummary({ items }: { items: readonly HealthItem[] }) {
  return (
    <div className="mcc-hsum">
      <ul className="mcc-hsum-list" aria-label="Component status">
        {items.map(i => (
          <li key={i.id} data-health={i.id} data-state={i.state} title={i.detail}>
            <span>{i.label}</span><span className={'mcc-hstate t-' + HEALTH_TONE[i.state]}><Dot tone={HEALTH_TONE[i.state]} />{HEALTH_LABEL[i.state]}</span>
          </li>
        ))}
      </ul>
      <button type="button" className="mcc-btn sm" data-goto="health">Open System Health</button>
    </div>
  );
}

export function Health({ items, now }: { items: readonly HealthItem[]; now: number }) {
  const groups: readonly ['analysis' | 'execution', string][] = [['analysis', 'Analysis & data'], ['execution', 'Broker execution (separate)']];
  return (
    <div className="mcc-health">
      {groups.map(([g, label]) => (
        <div key={g} className="mcc-health-group">
          <h3 className="mcc-h3">{label}</h3>
          <div className="mcc-table-wrap">
            <table className="mcc-table mcc-htable" aria-label={label}>
              <thead><tr><th scope="col">Component</th><th scope="col">Status</th><th scope="col">Last heartbeat</th><th scope="col" className="c-num">Latency</th><th scope="col">Last error</th></tr></thead>
              <tbody>
                {items.filter(i => i.group === g).map(i => (
                  <tr key={i.id} data-health={i.id} data-state={i.state}>
                    <th scope="row"><b>{i.label}</b><small>{i.detail}</small></th>
                    <td><span className={'mcc-hstate t-' + HEALTH_TONE[i.state]}><Dot tone={HEALTH_TONE[i.state]} />{HEALTH_LABEL[i.state]}</span></td>
                    <td>{rel(i.heartbeatAt, now)}</td>
                    <td className="c-num">{i.latencyMs === null ? '—' : i.latencyMs + ' ms'}</td>
                    <td className="c-err">{i.lastError || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}
      <p className="mcc-note">Every status above is observed by this page (a timed request, a socket state or a verified snapshot). Components this surface cannot observe say so; nothing is shown as connected unless it answered.</p>
    </div>
  );
}

/* ------------------------------------------------------------ quick navigation */

export interface NavTarget { readonly label: string; readonly view: string; readonly section?: string; readonly note: string }
export const QUICK_NAV: readonly NavTarget[] = [
  { label: 'Market Scanner', view: 'markets', note: 'Live multi-asset scan' },
  { label: 'Signal Analyzer', view: 'signals', note: 'Chart, indicators, signal status' },
  { label: 'Sniper Entry', view: 'automation', note: 'Independent signal dashboard' },
  { label: 'Strategy Research', view: 'gold', note: 'XAU/USD strategy lab' },
  { label: 'Charting Centre', view: 'tv', note: 'Verified candles, drawings' },
  { label: 'Portfolio', view: 'portfolio', note: 'Balance, exposure, risk' },
  { label: 'History', view: 'history', note: 'Broker-confirmed deals' },
  { label: 'Economic calendar', view: 'news', note: 'EAT releases, risk windows' },
  { label: 'AI Supervisor', view: 'trade', section: 'ticketSupervisorBanner', note: 'Pre-order AI checks' },
  { label: 'System Health', view: 'health', note: 'Every component, last check' },
  { label: 'Settings', view: 'settings', note: 'Connections, risk, alerts' }
];

/** Pages of the PC account: the website does not offer them (owner decision, 24 Dec 2026). */
const PC_ONLY_VIEWS: readonly string[] = ['portfolio', 'history', 'trade'];

export function QuickNav({ hosted = false }: { hosted?: boolean }) {
  return (
    <nav className="mcc-nav" aria-label="Quick navigation">
      {QUICK_NAV.filter(n => !hosted || !PC_ONLY_VIEWS.includes(n.view)).map(n => (
        <button key={n.label} type="button" className="mcc-nav-link" data-goto={n.view} {...(n.section ? { 'data-goto-section': n.section } : {})}>
          <b>{n.label}</b><span>{n.note}</span>
        </button>
      ))}
    </nav>
  );
}
