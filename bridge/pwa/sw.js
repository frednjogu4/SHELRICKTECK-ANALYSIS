/* AURUM service worker — installable local app shell.
 *
 * Cache lifecycle (release-keyed):
 *  - VERSION is rewritten by scripts/postbuild.mjs to 'aurum-local-<build id>'
 *    on every build, so each UI release installs under its own cache name and
 *    activate() deletes every cache of older releases (prefix rule below).
 *  - Install precaches SHELL using { cache: 'no-cache' } requests so an older
 *    HTTP-cached page cannot poison a newly stamped release cache, and only
 *    calls skipWaiting() once all shell entries succeeded.
 *  - Navigations are fetched with cache:'no-store': the HTTP cache can never
 *    hand the app an outdated shell while online (this was the root cause of
 *    "layout changes not appearing locally" — see bridge /app no-cache headers).
 *  - The shell cache exists for OFFLINE use only; it is refreshed on every
 *    successful online dashboard navigation, never from a utility route.
 *  - /api/*, bridge commands/configuration, /build.json, /update-check, /watch.html,
 *    /ready, /fresh and cross-origin requests are NEVER cached: live API responses,
 *    WebSocket data and authentication traffic must not be stored. Browser storage
 *    (localStorage, sessionStorage, IndexedDB) is never cleared.
 */
const VERSION = 'aurum-local-b0eddd8272b2f';
const VERSION_PREFIX = 'aurum-local-';
const SHELL = ['/app', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png', '/icons/icon-maskable-512.png'];
const SHELL_PATHS = new Set(['/', '/app', '/app/', '/index.html']);
const BYPASS_PATHS = new Set(['/api', '/local-config', '/local-config/', '/update-check', '/watch.html', '/ready', '/ready/', '/fresh', '/fresh/']);
const bypass = (url) => url.pathname.startsWith('/api/') || url.pathname === '/bridge' || url.pathname === '/build.json' || url.pathname === '/sw.js' || BYPASS_PATHS.has(url.pathname);
const shellResponse = (r) => r && r.ok && /^(text\/html|application\/xhtml\+xml)(;|$)/i.test(String(r.headers?.get('content-type') || '').trim());

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(VERSION)
      .then((c) => Promise.all(SHELL.map((u) =>
        fetch(u, { cache: 'no-cache' }).then((r) => {
          if (!r || !r.ok || (u === '/app' && !shellResponse(r))) throw new Error('precache failed: ' + u);
          return c.put(u, r);
        })
      )))
      .then(() => self.skipWaiting())
      .catch((err) => caches.delete(VERSION).then(() => Promise.reject(err)))
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys
        .filter((k) => k.startsWith(VERSION_PREFIX) && k !== VERSION)
        .map((k) => caches.delete(k))))
      // Also remove credential/utility entries left by an older worker under the same version.
      .then(() => caches.open(VERSION))
      .then((c) => c.keys().then((keys) => Promise.all(keys
        .filter((k) => bypass(new URL(k.url)))
        .map((k) => c.delete(k)))))
      .catch(() => {})
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (e) => {
  const data = e && e.data;
  if (!data || typeof data !== 'object') return;
  if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  } else if (data.type === 'AURUM_SW_VERSION' && e.ports && e.ports[0]) {
    e.ports[0].postMessage({ version: VERSION });
  }
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  /* Never cache live API, bridge commands/configuration, the SW script itself, or release/update probes. */
  if (url.pathname === '/watch.html') return;
  if (bypass(url)) return;
  if (e.request.method !== 'GET') return;
  if (url.origin !== self.location.origin) return;

  if (e.request.mode === 'navigate') {
    if (!SHELL_PATHS.has(url.pathname)) return;
    /* Online: bypass the HTTP cache so a replaced app.html reaches the screen
       on the very next reload. Offline: only the cached shell of this release, never another version. */
    e.respondWith(
      fetch(e.request, { cache: 'no-store' })
        .then((r) => {
          if (shellResponse(r)) {
            // Clone before returning: the browser may consume r while open() awaits.
            const copy = r.clone();
            e.waitUntil(caches.open(VERSION).then((c) => c.put('/app', copy)).catch(() => {}));
          }
          return r;
        })
        .catch(() => caches.open(VERSION).then((c) => c.match('/app')).then((r) => r || Response.error()))
    );
    return;
  }

  e.respondWith(
    caches.open(VERSION).then((c) => c.match(e.request)).then((hit) => {
      const refresh = fetch(e.request, { cache: 'no-cache' })
        .then((r) => {
          if (r && r.ok) {
            const copy = r.clone();
            e.waitUntil(caches.open(VERSION).then((c) => c.put(e.request, copy)).catch(() => {}));
          }
          return r;
        })
        .catch(() => hit || Response.error());
      // Keep the refresh alive even when a cached response wins immediately.
      e.waitUntil(refresh.then(() => {}).catch(() => {}));
      return hit || refresh;
    })
  );
});
