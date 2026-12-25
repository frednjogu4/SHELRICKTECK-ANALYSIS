import {projectBuildIdentity} from '../server/lib/buildidentitymodel.js';
/*
 * Build revision, update detection and delivery diagnostics.
 *
 * One content-addressed id (scripts/build-revision.mjs) is stamped into the
 * page (<meta name="aurum-build">), into /build.json (served by the local
 * bridge and by Cloudflare staging) and into the service-worker cache name.
 * This module compares them so the running screen can say:
 *   - which release it is (Settings · Build & delivery), and
 *   - that a NEWER release is ready (non-intrusive banner + safe refresh).
 *
 * Safety rules for the automatic refresh (never interrupt the user):
 *   - never while the document is hidden, a form is submitting, an editable
 *     field is focused or has unsubmitted input, or a modal is open;
 *   - only once per session, after a grace period, and only when a poll
 *     actually observed a different build id (no blind reload loops);
 *   - in-flight bridge/API traffic is not broken: the refresh happens only
 *     when none of the busy signals above are present, and the banner always
 *     offers a manual Refresh/Later choice instead.
 *
 * Everything here is dependency-injected so tests run without a browser.
 */

const DEFAULT_INTERVAL_MS = 30000;
const AUTO_REFRESH_GRACE_MS = 4000;
const FIRST_POLL_DELAY_MS = 8000;

/** The footer describes this loaded page only, not a newer manifest awaiting refresh. */
export function renderReleaseIdentity(doc,info){
  const footer=doc?.getElementById('releaseIdentity');if(!footer)return;
  const id=pageBuildMeta(doc),release=info?.ok&&info.id===id?projectBuildIdentity(info):projectBuildIdentity(null);
  footer.textContent=release.status==='AVAILABLE'
    ? `READ-ONLY · v${release.version} · ${release.id} · source ${release.git} · release timestamp ${release.builtAt} (source commit time)`
    : `READ-ONLY · page ${id||'development'} · release metadata unavailable; check /build.json and refresh after service recovery.`;
}

/** The release id stamped into the current page, or null (unbuilt dev page). */
export function pageBuildMeta(doc) {
  const el = (doc || document).querySelector('meta[name="aurum-build"]');
  return (el && el.content) || null;
}

/** True when the remote release differs from the one on screen.
 * Accepts the id string (normal path) or a build-info object. */
export function idsDiffer(current, remote) {
  const rid = (remote && typeof remote === 'object') ? remote.id : remote;
  if (!rid) return false;
  if (!current || current === 'dev') return rid !== 'dev';
  return current !== rid;
}

/** Which environment this screen is served from. */
export function buildEnvironment(hostname) {
  const h = String(hostname || '');
  if (/\.workers\.dev$/.test(h) || h === 'cloudflare-staging.frednjogu4.workers.dev') return 'STAGING (Cloudflare)';
  if (h === '127.0.0.1' || h === 'localhost' || h === '::1') return 'LOCAL';
  if (/^192\.168\./.test(h) || /^10\./.test(h)) return 'LOCAL (LAN)';
  return h ? 'LOCAL (' + h + ')' : 'LOCAL';
}

function editableFocused(doc) {
  const a = doc.activeElement;
  if (!a) return false;
  const tag = String(a.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
  return a.isContentEditable === true;
}

function hasUnsubmittedInput(doc) {
  const nodes = (doc || document).querySelectorAll('input, textarea, select');
  for (const n of nodes) {
    if (n.disabled || n.readOnly) continue;
    if (n.type === 'checkbox' || n.type === 'radio' || n.type === 'file' || n.type === 'password') continue;
    /* 'touched' is set only by real 'input' events this session — populated
       default values never count as unsaved user input. */
    if (n.dataset && n.dataset.aurumTouched === '1' && n.value !== '') return true;
  }
  return false;
}

/**
 * Can the page auto-refresh right now without interrupting the user?
 * @param {{doc?: Document, submitting?: boolean, graceUntil?: number, now?: number}} state
 */
export function safeToRefresh(state = {}) {
  const now = typeof state.now === 'number' ? state.now : Date.now();
  if (state.graceUntil && now < state.graceUntil) return false;
  if (state.submitting) return false;
  const doc = state.doc;
  if (!doc) return false;
  if (doc.hidden) return false;
  if (doc.querySelector && doc.querySelector('.modal-overlay.open')) return false;
  if (editableFocused(doc)) return false;
  if (hasUnsubmittedInput(doc)) return false;
  return true;
}

/** GET /build.json without any caching; { ok:false } on failure. */
export async function fetchBuildInfo(fetchImpl, url) {
  try {
    const r = await (fetchImpl || fetch)(url || '/build.json', { cache: 'no-store' });
    if (!r || !r.ok) return { ok: false, status: r ? r.status : 0 };
    const j = await r.json();
    const out = { ok: true, id: j && j.id ? String(j.id) : null, version: j && j.version ? String(j.version) : null,
      git: (j && j.git) || null, builtAt: (j && (j.builtAt || j.updatedAt)) || null,
      mode: (j && j.mode) || null, service: (j && j.service) || null };
    if (j && j.installedAt) out.installedAt = String(j.installedAt);
    return out;
  } catch {
    return { ok: false, status: 0 };
  }
}

/** GET /update-check on the local bridge (read-only upstream release comparison). */
export async function fetchUpstreamCheck(fetchImpl, url) {
  try {
    const r = await (fetchImpl || fetch)(url || '/update-check', { cache: 'no-store' });
    if (!r || !r.ok) return { ok: false, offline: true };
    const j = await r.json();
    const localId = (j && (j.localId || j.installedId)) || null;
    if (!j || !j.ok) return { ok: false, offline: true, localId };
    return {
      ok: true,
      localId,
      localGit: j.localGit || j.installedGit || null,
      remoteId: j.remoteId || j.upstreamId || null,
      remoteGit: j.remoteGit || j.upstreamGit || null,
      remoteBuiltAt: j.remoteBuiltAt || j.upstreamBuiltAt || null,
      localBuiltAt: j.localBuiltAt || j.installedBuiltAt || null,
      remoteNewer: j.remoteNewer === true ? true : j.remoteNewer === false ? false : null,
      updateAvailable: j.updateAvailable === true
    };
  } catch {
    return { ok: false, offline: true };
  }
}

/** The release-keyed VERSION of the served service-worker file. */
export async function serviceWorkerVersion({ fetchImpl } = {}) {
  try {
    const r = await (fetchImpl || fetch)('/sw.js', { cache: 'no-store' });
    if (!r || !r.ok) return null;
    const m = (await r.text()).match(/const VERSION = '([^']+)'/);
    return m ? m[1] : null;
  } catch {
    return null;
  }
}

/**
 * Non-intrusive update banner + guarded auto-refresh.
 * Returns { dispose } and accepts injected collaborators for tests.
 */
export function initBuildUpdateWatch(options = {}) {
  const {
    doc = typeof document !== 'undefined' ? document : null,
    win = typeof window !== 'undefined' ? window : null,
    fetchImpl = typeof fetch !== 'undefined' ? fetch : null,
    intervalMs = DEFAULT_INTERVAL_MS,
    graceMs = AUTO_REFRESH_GRACE_MS,
    firstPollDelayMs = FIRST_POLL_DELAY_MS,
    reload = null,
    setIntervalImpl = setInterval,
    clearIntervalImpl = clearInterval,
    setTimeoutImpl = setTimeout,
    clearTimeoutImpl = clearTimeout
  } = options;
  if (!doc || !win) return { dispose() {}, whenSafe() {} };

  let banner = null;
  let shown = false;
  let autoRefreshScheduled = false;
  let autoRefreshed = false;
  let submitting = false;
  let disposed = false;
  let lastRemote = null;
  const pageId = pageBuildMeta(doc);
  renderReleaseIdentity(doc,null);

  const markTouched = (e) => {
    const t = e && e.target;
    if (t && t.dataset) t.dataset.aurumTouched = '1';
  };
  doc.addEventListener('input', markTouched, true);
  const onSubmit = () => { submitting = true; setTimeoutImpl(() => { submitting = false; }, 4000); };
  doc.addEventListener('submit', onSubmit, true);

  function removeBanner() { if (banner) { banner.remove(); banner = null; } }

  function showBanner(info) {
    if (banner || shown) return;
    shown = true;
    banner = doc.createElement('div');
    banner.id = 'updateBanner';
    banner.setAttribute('role', 'status');
    banner.innerHTML = '<b>NEW VERSION AVAILABLE</b><span>Your application interface has been updated.</span>' +
      '<span class="ub-actions"><button type="button" class="btn primary sm ub-refresh">Refresh</button>' +
      '<button type="button" class="btn ghost sm ub-later">Later</button></span>';
    const style = doc.createElement('style');
    style.id = 'updateBannerStyle';
    style.textContent = '#updateBanner{position:fixed;right:16px;bottom:16px;z-index:1200;display:flex;gap:10px;align-items:center;flex-wrap:wrap;' +
      'max-width:min(440px,calc(100vw - 32px));padding:12px 14px;border:1px solid var(--line,#2a3648);border-radius:10px;' +
      'background:#0f1724;box-shadow:0 12px 32px rgba(0,0,0,.45);font-size:13px}' +
      '#updateBanner b{display:block;width:100%;font-size:12px;letter-spacing:.06em;color:#e8b96a}' +
      '#updateBanner .ub-actions{display:flex;gap:8px;margin-left:auto}';
    if (!doc.getElementById('updateBannerStyle')) doc.head.appendChild(style);
    doc.body.appendChild(banner);
    const doReload = () => {
      removeBanner();
      if (reload) { reload(); return; }
      const sw = win.navigator && win.navigator.serviceWorker;
      if (sw && typeof sw.getRegistration === 'function') {
        Promise.resolve(sw.getRegistration())
          .then((reg) => {
            if (reg && reg.waiting) reg.waiting.postMessage({ type: 'SKIP_WAITING' });
            return reg && typeof reg.update === 'function' ? reg.update() : null;
          })
          .catch(() => null)
          .finally(() => win.location.reload());
        return;
      }
      win.location.reload();
    };
    banner.querySelector('.ub-refresh').addEventListener('click', doReload);
    banner.querySelector('.ub-later').addEventListener('click', () => { removeBanner(); autoRefreshScheduled = false; });
    if (!autoRefreshed && !autoRefreshScheduled) {
      autoRefreshScheduled = true;
      setTimeoutImpl(() => {
        if (disposed || autoRefreshed) return;
        if (safeToRefresh({ doc, submitting, graceUntil: 0 })) {
          autoRefreshed = true;
          doReload();
        } else {
          /* Not safe now: keep the banner for a manual choice; never loop. */
          autoRefreshScheduled = false;
        }
      }, graceMs);
    }
  }

  async function poll() {
    if (disposed) return;
    const info = await fetchBuildInfo(fetchImpl, (win.location && win.location.origin || '') + '/build.json');
    if(disposed)return;
    renderReleaseIdentity(doc,info);
    if (!info.ok || !info.id) return;
    lastRemote = info;
    if (idsDiffer(pageId, info.id)) showBanner(info);
  }

  const timer = setIntervalImpl(poll, intervalMs);
  const first = setTimeoutImpl(poll, firstPollDelayMs);

  return {
    get lastRemote() { return lastRemote; },
    get bannerVisible() { return !!banner; },
    /** Re-run the safety gate (used by the banner's auto-refresh timer). */
    whenSafe(callback) {
      const attempt = (tries) => {
        if (disposed) return;
        if (safeToRefresh({ doc, submitting, graceUntil: 0 })) { callback(); return; }
        if (tries > 0) setTimeoutImpl(() => attempt(tries - 1), 1500);
      };
      attempt(5);
    },
    dispose() {
      disposed = true;
      clearIntervalImpl(timer);
      clearTimeoutImpl(first);
      removeBanner();
    }
  };
}

/** Readable UTC build time for the update notice ("2026-12-15 14:11 UTC"), or null. */
export function buildTimeLabel(v) {
  if (typeof v !== 'string' || !v.trim()) return null;
  const t = Date.parse(v);
  if (!Number.isFinite(t)) return null;
  return new Date(t).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
}

/**
 * Wording of the local update notice from a /update-check reply. The content id
 * decides whether the builds differ; the build times only say which is newer,
 * and only when both manifests carry one. Returns null when nothing should show
 * (same build, or the installed build is the newer one — e.g. a developer build).
 */
export function upstreamNoticeText(res) {
  if (!res || !res.updateAvailable || !res.remoteId) return null;
  if (res.remoteNewer === false) return null;
  const remoteAt = buildTimeLabel(res.remoteBuiltAt), localAt = buildTimeLabel(res.localBuiltAt);
  const title = res.remoteNewer === true ? 'NEWER BUILD ON GITHUB MAIN' : 'GITHUB MAIN HAS A DIFFERENT BUILD';
  const installed = 'Installed: ' + String(res.localId || 'unknown') + (localAt ? ' (built ' + localAt + ')' : '');
  const published = 'GitHub main: ' + String(res.remoteId) + (remoteAt ? ' (built ' + remoteAt + ')' : '') +
    (res.remoteGit ? ' · built on commit ' + String(res.remoteGit).slice(0, 8) : '');
  const why = res.remoteNewer === true
    ? 'The published build is newer than the one this PC runs.'
    : 'The build times are not available, so which one is newer cannot be shown.';
  const steps = 'Automatic updates are managed in Settings → System Updates. When automatic detection, download and installation are enabled, this PC checks for CI-approved releases, verifies and stages the package while the app is running, then installs it at the next safe app start. No files are replaced while local services are running. To update by hand: close this app, then double-click UPDATE_LOCAL_APP.bat in the app folder. It backs up the current files first and rolls back if a check fails.';
  return { title, installed, published, why, steps };
}

const UPSTREAM_DISMISS_KEY = 'shelricktech-upstream-notice-dismissed';

/**
 * Packaged-mode upstream release notice on LOCAL: polls /update-check softly and
 * shows a non-intrusive notice when GitHub main has a different build.
 * It waits while the sign-in / connect screen is open (it would cover the form),
 * and a dismissal is remembered for that published build only.
 * Opaque content hashes do not prove recency or release approval; build times
 * are used only when both manifests carry one. Never runs shell commands.
 */
export function initUpstreamReleaseNotice(options = {}) {
  const {
    doc = typeof document !== 'undefined' ? document : null,
    win = typeof window !== 'undefined' ? window : null,
    fetchImpl = typeof fetch !== 'undefined' ? fetch : null,
    intervalMs = 300000,
    firstDelayMs = 12000,
    automatic = null, /* async () => true when the PC updates itself: then no manual steps are shown */
    setIntervalImpl = setInterval,
    clearIntervalImpl = clearInterval,
    setTimeoutImpl = setTimeout,
    clearTimeoutImpl = clearTimeout
  } = options;
  if (!doc || !win) return { dispose() {} };
  const env = buildEnvironment(win.location ? win.location.hostname : '');
  if (env === 'STAGING (Cloudflare)') return { dispose() {} };

  let notice = null;
  let disposed = false;
  let retry = null;
  let last = null;
  const store = (() => { try { return win.localStorage || null; } catch { return null; } })();
  const dismissed = () => { try { return store ? store.getItem(UPSTREAM_DISMISS_KEY) : null; } catch { return null; } };
  const remember = (id) => { try { if (store) store.setItem(UPSTREAM_DISMISS_KEY, String(id)); } catch { /* storage unavailable: dismissed for this visit */ } };
  let dismissedId = dismissed();
  const authOpen = () => {
    const a = doc.getElementById('authScreen');
    return !!(a && !a.classList.contains('hidden') && !a.hidden);
  };

  function removeNotice() { if (notice) { notice.remove(); notice = null; } }

  function showUpstreamBanner(res) {
    const text = upstreamNoticeText(res);
    if (!text) { removeNotice(); return; }
    if (res.remoteId === dismissedId) return;
    if (doc.getElementById('updateBanner')) return;
    if (authOpen()) {
      removeNotice();
      if (retry === null && !disposed) retry = setTimeoutImpl(() => { retry = null; if (last) showUpstreamBanner(last); }, 15000);
      return;
    }
    if (!notice) {
      notice = doc.createElement('div');
      notice.id = 'upstreamUpdateBanner';
      notice.setAttribute('role', 'status');
      const style = doc.createElement('style');
      style.id = 'upstreamUpdateBannerStyle';
      style.textContent = '#upstreamUpdateBanner{position:fixed;right:16px;bottom:16px;z-index:1195;display:flex;gap:6px;align-items:center;flex-wrap:wrap;' +
        'max-width:min(480px,calc(100vw - 32px));padding:12px 14px;border:1px solid #1A2130;border-radius:10px;' +
        'background:#10151F;color:#F4F6FA;box-shadow:0 12px 32px rgba(0,0,0,.45);font-size:12.5px;line-height:1.45}' +
        '#upstreamUpdateBanner b{display:block;width:100%;font-size:11.5px;letter-spacing:.06em;color:#E0B45C}' +
        '#upstreamUpdateBanner .ub-line{display:block;width:100%;color:#9AA4B5;font-family:ui-monospace,Consolas,monospace;font-size:11.5px;overflow-wrap:anywhere}' +
        '#upstreamUpdateBanner .ub-text{display:block;width:100%}' +
        '#upstreamUpdateBanner .ub-actions{display:flex;gap:8px;margin-left:auto}';
      if (!doc.getElementById('upstreamUpdateBannerStyle')) doc.head.appendChild(style);
      doc.body.appendChild(notice);
    }
    notice.replaceChildren();
    const title = doc.createElement('b');
    title.textContent = text.title;
    const l1 = doc.createElement('span'); l1.className = 'ub-line'; l1.textContent = text.installed;
    const l2 = doc.createElement('span'); l2.className = 'ub-line'; l2.textContent = text.published;
    const detail = doc.createElement('span'); detail.className = 'ub-text';
    detail.textContent = text.why + ' ' + text.steps;
    const actions = doc.createElement('span'); actions.className = 'ub-actions';
    const dismiss = doc.createElement('button'); dismiss.type = 'button'; dismiss.className = 'btn ghost sm ub-dismiss';
    dismiss.textContent = 'Dismiss for this build';
    dismiss.title = 'Hide this notice until GitHub main publishes another build';
    actions.append(dismiss);
    notice.append(title, l1, l2, detail, actions);
    dismiss.addEventListener('click', () => {
      dismissedId = res.remoteId;
      remember(res.remoteId);
      removeNotice();
    });
  }

  async function check() {
    if (disposed) return;
    const origin = (win.location && win.location.origin) || '';
    const res = await fetchUpstreamCheck(fetchImpl, origin + '/update-check');
    if (disposed) return;
    const handled = res.ok && res.updateAvailable && automatic ? await Promise.resolve().then(automatic).catch(() => false) : false;
    if (disposed) return;
    if (res.ok) { last = handled ? null : res; if (res.updateAvailable && !handled) showUpstreamBanner(res); else removeNotice(); }
  }

  const first = setTimeoutImpl(check, firstDelayMs);
  const timer = setIntervalImpl(check, intervalMs);
  return {
    check,
    dispose() {
      disposed = true;
      clearTimeoutImpl(first);
      clearIntervalImpl(timer);
      if (retry !== null) clearTimeoutImpl(retry);
      removeNotice();
    }
  };
}

/** Fill Settings · Build & delivery with the facts of this release. */
export async function fillDiagnostics(options = {}) {
  const {
    doc = typeof document !== 'undefined' ? document : null,
    loc = typeof location !== 'undefined' ? location : null,
    nav = typeof navigator !== 'undefined' ? navigator : null,
    fetchImpl = typeof fetch !== 'undefined' ? fetch : null,
    bridgeStatus = null,
    forceUpstream = false
  } = options;
  if (!doc) return {};
  const set = (id, text) => { const el = doc.getElementById(id); if (el) el.textContent = text; };
  const origin = loc ? loc.origin : '';
  const info = await fetchBuildInfo(fetchImpl, origin + '/build.json');
  const pageId = pageBuildMeta(doc);
  const env = buildEnvironment(loc ? loc.hostname : '');

  set('diagAppVersion', info.ok && info.version ? info.version : '—');
  set('diagGit', info.ok && info.git ? info.git : '— (not a git checkout)');
  set('diagBuildId', pageId || (info.ok && info.id) || '—');
  set('diagBuildTime', info.ok && info.builtAt ? info.builtAt : (info.ok ? 'release ' + (info.id || '') : '—'));
  set('diagEnv', env);
  set('diagSourceRev', pageId || (info.ok && info.id) || '—');

  const swv = await serviceWorkerVersion({ nav, fetchImpl }).catch(() => null);
  set('diagSw', swv || '—');

  /* API health: GET /api/health on this origin — the local Express API behind
     the bridge, or the Worker on staging. A non-network error still proves the
     API answered; only a thrown network error counts as unreachable. */
  let api = 'unreachable';
  try {
    const r = await (fetchImpl || fetch)(origin + '/api/health', { cache: 'no-store' });
    api = r && r.status ? `HTTP ${r.status}` : 'unreachable';
  } catch { api = 'unreachable'; }
  set('diagApi', api);

  let bridge = '—';
  try {
    if (bridgeStatus) {
      const s = bridgeStatus();
      bridge = (s && s.status) || 'unknown';
    } else if (info.ok && info.mode) {
      bridge = String(info.mode);
    }
  } catch { bridge = 'unknown'; }
  set('diagBridge', bridge);

  set('diagLastUpdate', (info.ok && (info.installedAt || info.builtAt || info.id)) || pageId || '—');

  if (env === 'STAGING (Cloudflare)') {
    set('diagUpstream', 'Canonical Cloudflare staging release');
  } else {
    const up = await fetchUpstreamCheck(fetchImpl, origin + '/update-check' + (forceUpstream ? '?force=1' : ''));
    if (up.ok) {
      const when = buildTimeLabel(up.remoteBuiltAt);
      set('diagUpstream', !up.updateAvailable
        ? `Up to date (${up.remoteId || pageId || 'verified'})`
        : up.remoteNewer === false
          ? `This PC runs a newer build than GitHub main (${up.remoteId}); no update needed`
          : `Update available: ${up.remoteId}${when ? ' built ' + when : ''} (close the app, run UPDATE_LOCAL_APP.bat)`);
    } else {
      set('diagUpstream', 'Offline or unchecked');
    }
  }
  return { info, env, pageId };
}
