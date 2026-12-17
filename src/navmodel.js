/* ================================================================
 * Shelricktech — navigation model (single source of truth).
 *
 * The eight top-level sections of the workspace and the specialist pages
 * inside each one. The sidebar groups, the breadcrumb above the page title,
 * the section sub-navigation strip and the #/view deep links are all derived
 * from this table, so a page cannot be listed in one place and missing from
 * another.
 *
 * Every page keeps its own existing view id (data-view) — nothing is merged
 * away. Each page belongs to exactly ONE section; `related` adds clearly
 * labelled cross-links to pages that live in another section (they are links,
 * not copies). Pure data and pure functions: no DOM, no imports, no network.
 * ================================================================ */

export const NAV_GROUPS = Object.freeze([
  Object.freeze({ id: 'overview', label: 'Overview Dashboard', views: Object.freeze(['overview']), related: Object.freeze([]) }),
  Object.freeze({ id: 'market', label: 'Market Intelligence', views: Object.freeze(['markets', 'state', 'tv', 'watch']), related: Object.freeze([]) }),
  Object.freeze({ id: 'signals', label: 'AI Analysis & Signals', views: Object.freeze(['signals', 'proscalper']), related: Object.freeze(['intelligence']) }),
  Object.freeze({ id: 'sniper', label: 'Sniper Trading', views: Object.freeze(['automation', 'sniper']), related: Object.freeze(['signals']) }),
  Object.freeze({ id: 'trading', label: 'Trading & Portfolio', views: Object.freeze(['portfolio', 'positions', 'pending', 'history', 'risk', 'analytics', 'accounts', 'trade']), related: Object.freeze(['learn']) }),
  Object.freeze({ id: 'tools', label: 'Trading Tools', views: Object.freeze(['learn', 'gold', 'backtest']), related: Object.freeze([]) }),
  Object.freeze({ id: 'reports', label: 'Intelligence & Reports', views: Object.freeze(['intelligence', 'news']), related: Object.freeze(['analytics']) }),
  Object.freeze({ id: 'admin', label: 'System Administration', views: Object.freeze(['settings', 'security']), related: Object.freeze([]) })
]);

/** Short page names for the sidebar and the sub-navigation strip (the page titles stay in VIEW_META). */
export const NAV_LABELS = Object.freeze({
  overview: 'Overview Dashboard',
  markets: 'Market Scanner',
  state: 'Market State',
  tv: 'Chart Command Centre',
  watch: 'Watchlist',
  signals: 'Signal Analyzer',
  proscalper: 'Pro Scalper',
  automation: 'Sniper Entry',
  sniper: 'Sniper Alerts',
  portfolio: 'Portfolio Overview',
  positions: 'Open Positions',
  pending: 'Orders',
  history: 'Trade History',
  risk: 'Risk & Exposure',
  analytics: 'Performance Analytics',
  accounts: 'Account Management',
  trade: 'Manual Trading',
  learn: 'Calculator Lab',
  gold: 'Strategy Builder',
  backtest: 'Backtesting',
  intelligence: 'AI Market Intelligence',
  news: 'News & Economic Calendar',
  settings: 'Settings',
  security: 'Security & Audit Logs'
});

/** Labels of `related` cross-links, saying what the other page is used for here. */
const RELATED_LABELS = Object.freeze({
  intelligence: 'AI reports',
  signals: 'Signal Analyzer',
  learn: 'Position sizing',
  analytics: 'Performance reports'
});

const VIEW_RE = /^[a-z][a-z0-9]{1,23}$/;

/** Every page id, in sidebar order. */
export function allViews() {
  return NAV_GROUPS.flatMap((g) => g.views);
}

/** The section a page belongs to, or null for an unknown page. */
export function groupOf(view) {
  return NAV_GROUPS.find((g) => g.views.includes(view)) || null;
}

/** Breadcrumb for a page: "Trading & Portfolio" (no breadcrumb for the single-page overview section). */
export function crumbOf(view) {
  const g = groupOf(view);
  if (!g || g.views.length === 1) return '';
  return g.label;
}

/**
 * Items of the section sub-navigation strip for a page: the pages of its own
 * section (current one marked) followed by labelled cross-links. Empty for a
 * section with a single page and no cross-links.
 */
export function subnavOf(view) {
  const g = groupOf(view);
  if (!g) return [];
  if (g.views.length === 1 && !g.related.length) return [];
  const own = g.views.map((v) => ({ view: v, label: NAV_LABELS[v] || v, current: v === view, related: false }));
  const rel = g.related
    .filter((v) => !g.views.includes(v) && groupOf(v))
    .map((v) => ({ view: v, label: RELATED_LABELS[v] || NAV_LABELS[v] || v, current: false, related: true, group: groupOf(v).label }));
  return own.concat(rel);
}

/** "#/positions" for a page; '' for an unknown one. */
export function hashOf(view) {
  return groupOf(view) ? '#/' + view : '';
}

/**
 * The page a location hash points at, or null. Only the "#/view" form is a
 * route, so ordinary in-page anchors (#section) are never mistaken for one.
 */
export function viewFromHash(hash) {
  const m = /^#\/([a-z0-9]+)$/.exec(String(hash || ''));
  if (!m || !VIEW_RE.test(m[1])) return null;
  return groupOf(m[1]) ? m[1] : null;
}

/** Collapsed sidebar sections remembered across visits; only known section ids survive. */
export function parseCollapsed(raw) {
  let list = [];
  try { list = JSON.parse(String(raw || '[]')); } catch { list = []; }
  if (!Array.isArray(list)) return [];
  const known = new Set(NAV_GROUPS.map((g) => g.id));
  return [...new Set(list.filter((id) => typeof id === 'string' && known.has(id)))];
}
