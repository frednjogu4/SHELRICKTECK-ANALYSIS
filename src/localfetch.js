/* Same-origin bootstrap only; no API credential in URLs or persistent storage. */
let ready;
export function localSessionReady() {
  if (!ready) {
    const host = globalThis.location?.hostname;
    ready = ['localhost','127.0.0.1','[::1]'].includes(host) && globalThis.location?.port !== '8788'
      ? fetch('/api/local-session', { method:'POST', credentials:'same-origin', headers:{'content-type':'application/json'}, body:'{}' }).catch(() => null)
      : Promise.resolve(null);
  }
  return ready;
}
export function setLocalSessionReady(promise) { ready=Promise.resolve(promise); }
export async function localFetch(path, options = {}) {
  if (!String(path).startsWith('/api/')) throw new Error('Local API requests must use relative /api/ URLs.');
  await localSessionReady();
  const headers = new Headers(options.headers || {});
  // 8788 proxy is independently protected by the installation token.
  if (['localhost','127.0.0.1','[::1]'].includes(globalThis.location?.hostname)) {
    try { const token = sessionStorage.getItem('aurum_local_api_token'); if (token) headers.set('x-aurum-local-api-token',token); } catch { /* unavailable */ }
  }
  return fetch(path, { ...options, headers:Object.fromEntries(headers.entries()), credentials:'same-origin', redirect:'error' });
}
