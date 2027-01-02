/* ================================================================
 * Shelricktech — navigation model (single source of truth).
 *
 * The platform areas in their fixed order, held in five sections,
 * followed by one "PC account" section with the pages that need the owner's
 * PC. The sidebar groups, the breadcrumb above the page title, the section
 * sub-navigation strip and the #/view deep links are all derived from this
 * table, so a page cannot be listed in one place and missing from another.
 *
 * Every page keeps its own existing view id (data-view) — nothing is merged
 * away. Each page belongs to exactly ONE section; `related` adds clearly
 * labelled cross-links to pages that live in another section (they are links,
 * not copies). Pure data and pure functions: no DOM, no imports, no network.
 * ================================================================ */

export const NAV_GROUPS = Object.freeze([
  Object.freeze({ id: 'overview', label: 'Market Command Centre', views: Object.freeze(['overview']), related: Object.freeze([]) }),
  Object.freeze({ id: 'markets', label: 'Markets', views: Object.freeze(['state', 'markets']), related: Object.freeze([]) }),
  Object.freeze({ id: 'signals', label: 'Signals', views: Object.freeze(['signals', 'proscalper']), related: Object.freeze([]) }),
  /* Standalone workspace (Command Centre redesign): the Sniper pages keep their own views and
   * hashes but no longer sit inside Signals, so the scanner is never mistaken for a signal page. */
  Object.freeze({ id: 'sniper', label: 'Sniper Intelligence', views: Object.freeze(['automation', 'sniper']), related: Object.freeze([]) }),
  Object.freeze({ id: 'research', label: 'Research', views: Object.freeze(['watch', 'intelligence', 'gold', 'tv', 'news']), related: Object.freeze([]) }),
  Object.freeze({ id: 'system', label: 'History & System', views: Object.freeze(['records', 'health', 'settings']), related: Object.freeze([]) }),
  /* Owner decision, 24 Dec 2026: shown on the PC only, closed until opened. On the website the pages stay
   * reachable by address and by in-page links, but the menu does not offer them. */
  Object.freeze({ id: 'pc', label: 'PC account', pcOnly: true, views: Object.freeze(['portfolio', 'positions', 'pending', 'history', 'risk', 'analytics', 'accounts', 'trade', 'learn', 'backtest', 'security']), related: Object.freeze(['settings']) })
]);

/** Platform areas, in the order of the engineering directive. */
export const PLATFORM_AREAS = Object.freeze(NAV_GROUPS.filter((g) => !g.pcOnly).flatMap((g) => g.views));

/** Sections closed until the user opens them. */
export const DEFAULT_COLLAPSED = Object.freeze(['pc']);

/** Short page names for the sidebar and the sub-navigation strip (the page titles stay in VIEW_META). */
export const NAV_LABELS = Object.freeze({
  overview: 'Market Command Centre',
  state: 'Market Overview',
  markets: 'Market Scanner',
  signals: 'Signal Analyzer',
  automation: 'Sniper Command Centre',
  sniper: 'Sniper Alerts',
  proscalper: 'Pro Scalper',
  watch: 'Watchlist',
  intelligence: 'Market Intelligence',
  gold: 'Strategy Research',
  tv: 'Charting Centre',
  news: 'Economic Calendar',
  records: 'Analysis History',
  health: 'System Health',
  settings: 'Settings and Diagnostics',
  portfolio: 'Portfolio Overview',
  positions: 'Open Positions',
  pending: 'Orders',
  history: 'Trade History',
  risk: 'Risk & Exposure',
  analytics: 'Performance Analytics',
  accounts: 'Account Management',
  trade: 'Manual Trading',
  learn: 'Calculator Lab',
  backtest: 'Backtesting',
  security: 'Security & Audit Logs'
});

/** Labels of `related` cross-links, saying what the other page is used for here. */
const RELATED_LABELS = Object.freeze({
  settings: 'Connections'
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

/**
 * True when the page is served by the owner's own computer: loopback, a private network address, a
 * machine name without a domain, or a file. Everything else is a website. This decides menu
 * visibility only; what the server allows is decided by the server.
 */
export function isPrivateHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!h || h === 'localhost' || h === '::1' || h.endsWith('.localhost') || h.endsWith('.local')) return true;
  const ip = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (ip) {
    const a = Number(ip[1]), b = Number(ip[2]);
    return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254);
  }
  if (h.includes(':')) return /^f[cd]|^fe[89ab]/.test(h);
  return !h.includes('.');
}

/** Whether the menu offers a section on this host. */
export function groupVisible(group, hostname) {
  return !group.pcOnly || isPrivateHost(hostname);
}

/** Breadcrumb for a page: "PC account" (no breadcrumb for the single-page Command Centre section). */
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
