/* F. Central banks: rate, previous rate, last decision and next meeting — from provider records only. */
import type { NewsStore, NewsSnapshot } from '../store.ts';
import type { Article, NewsEvent } from '../types.ts';
import { BANKS, isDecisionOf, type BankDef } from '../reference.ts';
import { clock, dateText, ago } from '../time.ts';
import { numeric } from '../model.ts';
import { Empty, Skeleton } from '../../command/components/ui.tsx';
import { Countdown, DemoTag, SafeA, VerBadge } from './bits.tsx';

export interface BankFacts {
  readonly bank: BankDef;
  readonly last: NewsEvent | null;
  readonly next: NewsEvent | null;
  readonly decision: 'Raised' | 'Cut' | 'Held' | null;
  readonly headlines: readonly Article[];
}
/** What the records say about one bank. `decision` only when both the new and the previous rate are numbers. */
export function bankFacts(bank: BankDef, events: readonly NewsEvent[], articles: readonly Article[], now: number): BankFacts {
  const mine = events.filter(e => isDecisionOf(bank, e)).sort((a, b) => a.at - b.at);
  const last = [...mine].reverse().find(e => e.at <= now && e.actual !== null) ?? null;
  const next = mine.find(e => e.at > now) ?? null;
  let decision: BankFacts['decision'] = null;
  if (last) {
    const a = numeric(last.actual), p = numeric(last.revised ?? last.previous);
    if (a && p && a.unit === p.unit) decision = a.value > p.value ? 'Raised' : a.value < p.value ? 'Cut' : 'Held';
  }
  const headlines = articles.filter(a => (bank.feed && a.sourceId === bank.feed) || (a.bank && a.bank.toUpperCase() === bank.id) || (a.categories.includes('Central Banks') && bank.people.test(a.title))).slice(0, 3);
  return { bank, last, next, decision, headlines };
}

export function CentralBanks({ store, snap }: { store: NewsStore; snap: NewsSnapshot }) {
  const b = snap.banks;
  const z = snap.settings.timezone;
  const events = [...(b.data?.decisions ?? []), ...snap.events];
  const byId = new Map(events.map(e => [e.id, e]));
  const all = [...byId.values()];
  const keyed = !!b.data?.available;
  return (
    <>
      <div className="nix-notes" aria-live="polite">
        {b.loading && !b.data ? <p>Reading central-bank decisions…</p> : null}
        {b.data && !b.data.available ? <p className="warn">{b.data.detail ?? 'Policy rates and meeting dates need the keyed calendar provider on the server.'}</p> : null}
        {b.error ? <p className="warn">{b.error}</p> : null}
        {keyed && b.data?.fetched_at ? <p>Decisions from the keyed calendar provider · read {ago(b.data.fetched_at, snap.now)}. Meeting dates are those the provider lists; check the bank's own schedule.</p> : null}
        <p>Rates are shown only when the provider published them. "Held / Raised / Cut" compares the published rate with the previous one — it is not a view on future policy.</p>
      </div>
      {b.loading && !b.data && !snap.events.length ? <Skeleton lines={6} /> : (
        <div className="nix-grid">
          {BANKS.map(bank => {
            const f = bankFacts(bank, all, snap.articles, snap.now);
            return (
              <article key={bank.id} className="nix-box" aria-labelledby={'bank-' + bank.id}>
                <h3 id={'bank-' + bank.id}>{f.last?.demo || f.next?.demo ? <DemoTag on /> : null}{bank.name} <span className="t2">({bank.short} · {bank.currency})</span></h3>
                <div className="nix-kv">
                  <span>Policy rate</span><span>{f.last ? <b>{f.last.actual}</b> : <span className="nix-na">not in the loaded data</span>}</span>
                  <span>Previous rate</span><span>{f.last ? (f.last.revised ?? f.last.previous ?? <span className="nix-na">—</span>) : <span className="nix-na">—</span>}</span>
                  <span>Last decision</span><span>{f.last ? <>{f.decision ?? 'Published'} · {dateText(f.last.at, z, true)}</> : <span className="nix-na">—</span>}</span>
                  <span>Next meeting</span><span>{f.next ? <>{dateText(f.next.at, z, true)} {clock(f.next.at, z, snap.settings.hour12)} · <Countdown at={f.next.at} snap={snap} />{f.next.forecast ? <span className="t2"> · forecast {f.next.forecast}</span> : null}</> : <span className="nix-na">not in the loaded calendar</span>}</span>
                </div>
                {f.headlines.length ? <div><div className="sub">Latest statements and headlines</div>{f.headlines.map(a => <div key={a.id} style={{ fontSize: 12, marginTop: 3 }}><VerBadge v={a.verification} /> <SafeA href={a.link}>{a.title}</SafeA> <span className="t2">· {a.publishedAt ? ago(a.publishedAt, snap.now) : ''}</span></div>)}</div> : null}
                <div className="mcc-row" style={{ fontSize: 12 }}>
                  <SafeA href={bank.url}>Official website</SafeA><SafeA href={bank.scheduleUrl}>Meeting schedule</SafeA>
                  {f.next ? <button type="button" className="mcc-link" onClick={() => store.select(f.next!.id)}>Event details</button> : null}
                </div>
              </article>
            );
          })}
        </div>
      )}
      {!b.data && !b.loading && !snap.events.length ? <Empty title="No central-bank data">{b.error ?? 'Nothing has been read yet.'}</Empty> : null}
    </>
  );
}
