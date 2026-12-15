/* E. News feed: headline, the publisher's own short description, source, times, link — never the article. */
import type { NewsStore, NewsSnapshot } from '../store.ts';
import { PAGE_SIZE } from '../store.ts';
import { NEWS_CATEGORIES, VERIFICATIONS, VERIFICATION_LABEL, VERIFICATION_HELP, type Article, type Verification } from '../types.ts';
import { clock, dateText, ago } from '../time.ts';
import { BANKS } from '../reference.ts';
import { Empty, Skeleton } from '../../command/components/ui.tsx';
import { DemoTag, Pills, SafeA, SearchBox, VerBadge, toggle } from './bits.tsx';

const COUNTRY_HINTS: readonly { re: RegExp; label: string }[] = [
  { re: /\b(u\.?s\.?|united states|america|fed|federal reserve|wall street|treasury)\b/i, label: 'United States' },
  { re: /\b(euro ?zone|euro area|ecb|eurozone)\b/i, label: 'Euro Area' }, { re: /\b(germany|german|bundesbank)\b/i, label: 'Germany' },
  { re: /\b(u\.?k\.?|britain|british|bank of england|boe)\b/i, label: 'United Kingdom' }, { re: /\b(japan|japanese|boj)\b/i, label: 'Japan' },
  { re: /\b(china|chinese|pboc|beijing)\b/i, label: 'China' }, { re: /\b(canada|canadian)\b/i, label: 'Canada' }, { re: /\b(australia|australian|rba)\b/i, label: 'Australia' },
  { re: /\b(switzerland|swiss|snb)\b/i, label: 'Switzerland' }, { re: /\b(kenya|kenyan|nairobi|cbk)\b/i, label: 'Kenya' }
];
const ASSET_HINTS: readonly { re: RegExp; id: string }[] = [
  { re: /\bgold\b|\bxau/i, id: 'Gold' }, { re: /\bsilver\b|\bxag/i, id: 'Silver' }, { re: /\b(crude|oil|brent|wti|opec)\b/i, id: 'Oil' },
  { re: /\b(bitcoin|btc|crypto)/i, id: 'Bitcoin' }, { re: /\b(dollar|usd|greenback)\b/i, id: 'USD' }, { re: /\b(euro|eur\/usd|eurusd)\b/i, id: 'EUR/USD' },
  { re: /\b(sterling|pound|gbp)\b/i, id: 'GBP/USD' }, { re: /\b(yen|jpy)\b/i, id: 'USD/JPY' }, { re: /\b(s&p|sp ?500|us500)\b/i, id: 'US500' },
  { re: /\b(nasdaq|nas100)\b/i, id: 'NAS100' }, { re: /\b(dow|us30)\b/i, id: 'US30' }, { re: /\b(dax|ger40)\b/i, id: 'GER40' }
];
/** Countries and assets named in the headline or description (words present in the text — not an inference). */
export function mentions(a: Article): { countries: string[]; assets: string[] } {
  const t = a.title + ' ' + (a.summary ?? '');
  const countries = COUNTRY_HINTS.filter(h => h.re.test(t)).map(h => h.label);
  if (a.bank) { const b = BANKS.find(x => x.id === a.bank || x.short.toUpperCase() === a.bank); if (b && !countries.includes(b.country)) countries.unshift(b.country); }
  return { countries: countries.slice(0, 3), assets: ASSET_HINTS.filter(h => h.re.test(t)).map(h => h.id).slice(0, 4) };
}

function ArticleCard({ a, store, snap }: { a: Article; store: NewsStore; snap: NewsSnapshot }) {
  const z = snap.settings.timezone;
  const m = mentions(a);
  const saved = snap.bookmarkIds.has(a.id);
  return (
    <article className="nix-art" aria-labelledby={'art-' + a.id}>
      <div className="row"><VerBadge v={a.verification} />{a.categories.map(c => <span key={c} className="mcc-badge">{c}</span>)}</div>
      <h3 id={'art-' + a.id}><DemoTag on={a.demo} />{a.title}</h3>
      {a.summary ? <p>{a.summary}</p> : <p className="nix-na">The publisher gave no description. Open the original to read it.</p>}
      <div className="meta">
        <span><b>{a.publisher}</b>{a.sourceKind === 'official' ? ' (official)' : ''}</span>
        <span title="Published">{a.publishedAt ? dateText(a.publishedAt, z) + ' ' + clock(a.publishedAt, z, snap.settings.hour12) + ' · ' + ago(a.publishedAt, snap.now) : 'publication time not given'}</span>
        {a.updatedAt && a.updatedAt !== a.publishedAt ? <span>Updated {ago(a.updatedAt, snap.now)}</span> : null}
        {m.countries.length ? <span>Country: {m.countries.join(', ')}</span> : null}
        {m.assets.length ? <span>Mentions: {m.assets.join(', ')}</span> : null}
        {a.alsoReportedBy.length ? <span title="The same story from other publishers was merged into this card">Also reported by {a.alsoReportedBy.join(', ')}</span> : null}
      </div>
      <div className="acts">
        <SafeA className="mcc-btn sm" href={a.link} label={'Open original article: ' + a.title}>Open original</SafeA>
        <button type="button" className="mcc-btn sm" aria-pressed={saved} onClick={() => store.toggleBookmark(a)}>{saved ? 'Bookmarked' : 'Bookmark'}</button>
      </div>
    </article>
  );
}

export function NewsFeed({ store, snap }: { store: NewsStore; snap: NewsSnapshot }) {
  const f = snap.feedFilters;
  const load = snap.feed;
  const sources = load.data?.sources ?? [];
  const rows = snap.feedRows;
  const start = (snap.feedPage - 1) * PAGE_SIZE;
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  return (
    <>
      <div className="nix-filters">
        <div className="nix-frow">
          <SearchBox id="nixNewsSearch" label="Search headlines" placeholder="Search headlines…" value={f.query} onChange={q => store.setFeedFilters({ query: q })} />
          <label className="sr-only" htmlFor="nixSource">Source</label>
          <select id="nixSource" className="mcc-input" value={f.source} onChange={e => store.setFeedFilters({ source: e.target.value })}>
            <option value="">All sources</option>
            {sources.map(s => <option key={s.id} value={s.id}>{s.name}{s.ok ? '' : ' (unavailable)'}</option>)}
          </select>
          <label className="nix-check"><input type="checkbox" checked={f.bookmarkedOnly} onChange={e => store.setFeedFilters({ bookmarkedOnly: e.target.checked })} />Bookmarked only</label>
        </div>
        <div className="nix-frow">
          <span className="lab">Verification</span>
          <Pills<Verification> label="Verification" options={VERIFICATIONS} selected={f.verification} onToggle={v => store.setFeedFilters({ verification: toggle(f.verification, v) })} render={v => <span title={VERIFICATION_HELP[v]}>{VERIFICATION_LABEL[v]}</span>} />
        </div>
        <div className="nix-frow">
          <span className="lab">Category</span>
          <Pills label="Category" options={NEWS_CATEGORIES} selected={f.categories} onToggle={v => store.setFeedFilters({ categories: toggle(f.categories, v) })} />
        </div>
      </div>
      <div className="nix-notes" aria-live="polite">
        {load.data ? <p>{load.data.articles.length} headlines from {sources.filter(s => s.ok).length} of {sources.length} sources · read {ago(load.data.fetched_at, snap.now)}{load.data.duplicates_merged ? ' · ' + load.data.duplicates_merged + ' duplicate stor' + (load.data.duplicates_merged === 1 ? 'y' : 'ies') + ' merged' : ''}</p> : null}
        {sources.filter(s => !s.ok).map(s => <p key={s.id} className="warn">{s.name}: unavailable{s.error ? ' — ' + s.error : ''}</p>)}
        {snap.feedStale ? <p className="warn">Stale: the feed has not been refreshed successfully for a while. Showing the last good copy.</p> : null}
        {load.error && load.data ? <p className="warn">Last refresh failed — showing the last good copy. {load.error}</p> : null}
        <p>Headlines and the publishers' own short descriptions only; full articles are on the publisher's site. Verification describes the kind of source, not whether a claim is true.</p>
      </div>
      {!load.data && load.loading ? <Skeleton lines={6} /> : !load.data ? <Empty title="News unavailable">{load.error ?? 'The news feed has not been read yet.'}</Empty>
        : f.bookmarkedOnly && !rows.length && snap.bookmarks.length ? <BookmarkList store={store} snap={snap} />
        : !rows.length ? <Empty title="No headlines match">Change the filters or search.</Empty>
        : <div className="nix-feed">{rows.slice(start, start + PAGE_SIZE).map(a => <ArticleCard key={a.id} a={a} store={store} snap={snap} />)}</div>}
      {pages > 1 ? <div className="nix-pager"><button type="button" className="mcc-btn sm" disabled={snap.feedPage <= 1} onClick={() => store.setFeedPage(snap.feedPage - 1)}>Previous</button><span>Page {snap.feedPage} of {pages}</span><button type="button" className="mcc-btn sm" disabled={snap.feedPage >= pages} onClick={() => store.setFeedPage(snap.feedPage + 1)}>Next</button></div> : null}
    </>
  );
}

/** Bookmarks whose articles have left the current feed (kept on this device). */
function BookmarkList({ store, snap }: { store: NewsStore; snap: NewsSnapshot }) {
  return (
    <div className="nix-feed">
      {snap.bookmarks.map(b => (
        <article key={b.id} className="nix-art">
          <h3>{b.title}</h3>
          <div className="meta"><span><b>{b.publisher}</b></span><span>Saved {ago(b.savedAt, snap.now)}</span><span>No longer in the live feed</span></div>
          <div className="acts"><SafeA className="mcc-btn sm" href={b.link}>Open original</SafeA><button type="button" className="mcc-btn sm" onClick={() => store.removeBookmark(b.id)}>Remove</button></div>
        </article>
      ))}
    </div>
  );
}
