/* C. Economic calendar: filters, the table (cards on mobile) and pagination. */
import { useState } from 'react';
import type { NewsStore, NewsSnapshot } from '../store.ts';
import { PAGE_SIZE } from '../store.ts';
import { CURRENCIES, EVENT_CATEGORIES, IMPACTS, PRESET_LABEL, STATUS_LABEL, type DatePreset, type Impact, type NewsEvent, type StatusFilter } from '../types.ts';
import { eventStatus, groupByDay, statusTone } from '../model.ts';
import { dateText, dayStart, ago, utcDays } from '../time.ts';
import { Badge, Empty, Skeleton } from '../../command/components/ui.tsx';
import { ActualVal, DemoTag, ImpactLabel, Pills, SearchBox, TimeCell, Val, capsOf, toggle } from './bits.tsx';

const PRESETS: readonly DatePreset[] = ['today', 'tomorrow', 'thisWeek', 'nextWeek', 'custom'];
const STATUS_FILTERS: readonly { id: StatusFilter; label: string }[] = [{ id: 'all', label: 'All' }, { id: 'upcoming', label: 'Upcoming' }, { id: 'released', label: 'Released' }];

export function CalendarFilters({ store, snap }: { store: NewsStore; snap: NewsSnapshot }) {
  const f = snap.calFilters;
  const [open, setOpen] = useState(false);
  return (
    <div className={'nix-filters' + (open ? '' : ' collapsed')}>
      <div className="nix-frow">
        <div className="mcc-seg" role="group" aria-label="Date range">
          {PRESETS.map(p => <button key={p} type="button" className={f.preset === p ? 'on' : ''} aria-pressed={f.preset === p} onClick={() => store.setCalFilters({ preset: p })}>{PRESET_LABEL[p]}</button>)}
        </div>
        <SearchBox id="nixCalSearch" label="Search events" placeholder="Search event, country, currency…" value={f.query} onChange={q => store.setCalFilters({ query: q })} />
        <button type="button" className="mcc-btn sm nix-ftoggle" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide filters' : 'Filters'}</button>
      </div>
      {f.preset === 'custom' ? (
        <div className="nix-frow">
          <span className="lab">Range</span>
          <label className="sr-only" htmlFor="nixFrom">From</label>
          <input id="nixFrom" className="mcc-input" type="date" value={f.from} onChange={e => store.setCalFilters({ from: e.target.value })} />
          <span className="t2">to</span>
          <label className="sr-only" htmlFor="nixTo">To</label>
          <input id="nixTo" className="mcc-input" type="date" value={f.to} onChange={e => store.setCalFilters({ to: e.target.value })} />
          <span className="t2">Days of your time zone · up to 45 days per read</span>
        </div>
      ) : null}
      <div className="nix-frow opt">
        <span className="lab">Status</span>
        <div className="mcc-seg" role="group" aria-label="Status">
          {STATUS_FILTERS.map(s => <button key={s.id} type="button" className={f.status === s.id ? 'on' : ''} aria-pressed={f.status === s.id} onClick={() => store.setCalFilters({ status: s.id })}>{s.label}</button>)}
        </div>
        <span className="lab">Impact</span>
        <Pills<Impact> label="Impact" options={IMPACTS} selected={f.impacts} onToggle={v => store.setCalFilters({ impacts: toggle(f.impacts, v) })} />
      </div>
      <div className="nix-frow opt">
        <span className="lab">Currency</span>
        <Pills label="Currency / country" options={CURRENCIES.map(c => c.code)} selected={f.currencies} onToggle={v => store.setCalFilters({ currencies: toggle(f.currencies, v) })}
          render={c => <span title={CURRENCIES.find(x => x.code === c)?.region}>{c}</span>} />
      </div>
      <div className="nix-frow opt">
        <span className="lab">Category</span>
        <Pills label="Category" options={EVENT_CATEGORIES} selected={f.categories} onToggle={v => store.setCalFilters({ categories: toggle(f.categories, v) })} />
        <button type="button" className="mcc-link" onClick={() => store.resetCalFilters()}>Reset filters</button>
      </div>
    </div>
  );
}

export function CalendarNotes({ snap }: { snap: NewsSnapshot }) {
  const src = snap.view.data ?? snap.base.data;
  const load = snap.view.data || snap.view.loading || snap.view.error ? snap.view : snap.base;
  const caps = capsOf(snap);
  const notes: { warn: boolean; text: string }[] = [];
  if (src) {
    notes.push({ warn: false, text: 'Source: ' + src.provider.name + ' · read ' + ago(src.fetched_at, snap.now) + (src.demo ? ' · DEMO' : '') });
    const want = utcDays(snap.range);
    if (src.coverage && !src.demo && (src.coverage.from > want.from || src.coverage.to < want.to)) notes.push({ warn: true, text: 'This source covers ' + src.coverage.from + ' to ' + src.coverage.to + ' (UTC). Days of the selected range outside that week show no events because the source has none for them, not because nothing is scheduled. Other weeks need the keyed calendar provider.' });
    if (caps && !caps.actual) notes.push({ warn: false, text: 'This source publishes the schedule, forecast and previous figure, but not the actual result or revisions. Released rows show "Time passed" instead of a result.' });
    for (const n of src.notes) if (!/^DEMO MODE|^The public weekly calendar covers/.test(n)) notes.push({ warn: /could not be read/.test(n), text: n });
  }
  if (snap.calendarStale) notes.push({ warn: true, text: 'Stale: the calendar has not been refreshed successfully for a while. Showing the last good copy.' });
  if (load.error && src) notes.push({ warn: true, text: 'Last refresh failed — showing the last good copy. ' + load.error });
  if (!notes.length) return null;
  return <div className="nix-notes" aria-live="polite">{notes.map((n, i) => <p key={i} className={n.warn ? 'warn' : ''}>{n.text}</p>)}</div>;
}

function StatusBadge({ e, snap }: { e: NewsEvent; snap: NewsSnapshot }) {
  const caps = capsOf(snap);
  if (!caps) return null;
  const st = eventStatus(e, snap.now, caps, snap.prevAt.get(e.id));
  return <Badge tone={statusTone(st) as never} title={st === 'DELAYED' ? 'The scheduled time passed over 30 minutes ago and the provider has not published a result.' : st === 'PASSED' ? 'The scheduled time has passed. This source does not publish results.' : undefined}>{STATUS_LABEL[st]}</Badge>;
}

export function CalendarTable({ store, snap }: { store: NewsStore; snap: NewsSnapshot }) {
  const load = snap.view.data || snap.view.loading || snap.view.error ? snap.view : snap.base;
  const rows = snap.calendarRows;
  const start = (snap.page - 1) * PAGE_SIZE;
  const pageRows = rows.slice(start, start + PAGE_SIZE);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const z = snap.settings.timezone;
  if (!load.data && load.loading) return <Skeleton lines={8} />;
  if (!load.data) return <Empty title="Calendar unavailable">{load.error ? (/no events are assumed/i.test(load.error) ? load.error : load.error + ' No events are assumed.') : 'The calendar has not been read yet. No events are assumed.'}</Empty>;
  if (!rows.length) return <Empty title="No events match">No provider events in {snap.range.label} with these filters.</Empty>;
  const groups = groupByDay(pageRows, z);
  const nextUp = rows.find(e => !e.allDay && e.at > snap.now)?.id;
  const open = (e: NewsEvent) => store.select(e.id);
  return (
    <>
      <div className="nix-tablewrap" role="region" aria-label="Economic calendar" tabIndex={0}>
        <table className="nix-table" id="nixCalTable">
          <caption className="sr-only">Economic calendar, {snap.range.label}. Times in {z}.</caption>
          <thead><tr><th scope="col">Time</th><th scope="col">Cur.</th><th scope="col">Country</th><th scope="col">Event</th><th scope="col">Impact</th><th scope="col" className="num">Previous</th><th scope="col" className="num">Forecast</th><th scope="col" className="num">Actual</th><th scope="col" className="num">Revision</th><th scope="col">Status</th></tr></thead>
          <tbody>
            {groups.map(g => [
              <tr key={'d' + g.day} className="day"><td colSpan={10}>{dateText(dayStart(g.day, z), z, true)}</td></tr>,
              ...g.events.map(e => (
                <tr key={e.id} tabIndex={0} className={(e.at <= snap.now && !e.allDay ? 'past' : '') + (e.id === nextUp ? ' now' : '') + (snap.selectedId === e.id ? ' sel' : '')}
                  onClick={() => open(e)} onKeyDown={ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); open(e); } }} aria-label={'Open details: ' + e.title}>
                  <td><TimeCell e={e} snap={snap} /></td>
                  <td><b>{e.currency ?? '—'}</b></td>
                  <td>{e.country}</td>
                  <td className="nix-ev"><DemoTag on={e.demo} />{e.title}<small>{e.category}{e.reference ? ' · ' + e.reference : ''}</small></td>
                  <td><ImpactLabel impact={e.impact} /></td>
                  <td className="num"><Val v={e.previous} /></td>
                  <td className="num"><Val v={e.forecast} /></td>
                  <td className="num"><ActualVal e={e} /></td>
                  <td className="num"><Val v={e.revised} /></td>
                  <td><StatusBadge e={e} snap={snap} /></td>
                </tr>
              ))
            ])}
          </tbody>
        </table>
      </div>
      <div className="nix-cards" aria-label="Economic calendar (cards)">
        {groups.map(g => (
          <div key={'c' + g.day}>
            <div className="nix-dayhead">{dateText(dayStart(g.day, z), z, true)}</div>
            {g.events.map(e => (
              <button key={e.id} type="button" className={'nix-ecard ' + e.impact} onClick={() => open(e)}>
                <span className="top"><TimeCell e={e} snap={snap} /><span><b>{e.currency ?? ''}</b> <ImpactLabel impact={e.impact} /></span></span>
                <span className="nix-ev"><DemoTag on={e.demo} />{e.title}</span>
                <span className="vals">
                  <span><span>Previous</span><Val v={e.previous} /></span>
                  <span><span>Forecast</span><Val v={e.forecast} /></span>
                  <span><span>Actual</span><ActualVal e={e} /></span>
                </span>
                <span className="top"><span>{e.country}{e.revised ? ' · revised ' + e.revised : ''}</span><StatusBadge e={e} snap={snap} /></span>
              </button>
            ))}
          </div>
        ))}
      </div>
      <div className="nix-pager">
        <span>{rows.length} event{rows.length === 1 ? '' : 's'} · {snap.range.label}</span>
        {pages > 1 ? <>
          <button type="button" className="mcc-btn sm" disabled={snap.page <= 1} onClick={() => store.setPage(snap.page - 1)}>Previous</button>
          <span>Page {snap.page} of {pages}</span>
          <button type="button" className="mcc-btn sm" disabled={snap.page >= pages} onClick={() => store.setPage(snap.page + 1)}>Next</button>
        </> : null}
      </div>
    </>
  );
}
