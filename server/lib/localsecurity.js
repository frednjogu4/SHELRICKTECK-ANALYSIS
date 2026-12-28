/* Single-operator local API boundary. Not a multi-user authentication service. */
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { log } from './log.js';
import { registerSecrets } from './bridgediagnostics.js';
import { hostedPublicRoute } from './hostedguard.js';

/* Owner request (20 Dec 2026): the installation token lives inside the system. When the launcher did not export
   it, use the bridge's bridge_token.txt (same file the bridge reads/creates), so the PC page and API agree. */
export const BRIDGE_TOKEN_FILE = fileURLToPath(new URL('../../bridge/bridge_token.txt', import.meta.url));
export function readBridgeTokenFile(path = BRIDGE_TOKEN_FILE) {
  try {
    const t = String(readFileSync(path, 'utf8')).replace(/^\uFEFF/, '').split(/\r?\n/)[0].trim();
    return t.length >= 16 && t.length <= 256 && !/\s/.test(t) ? t : '';
  } catch { return ''; }
}
const LOOPBACK = /^(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i;
export function localSecurityConfig(env = process.env) {
  const origins = ['http://127.0.0.1:8788', 'http://localhost:8788', 'http://127.0.0.1:5173', 'http://localhost:5173'];
  for (const value of String(env.CORS_ORIGIN || '').split(',')) {
    try { const u = new URL(value.trim()); if (/^https?:$/.test(u.protocol) && u.origin === value.trim()) origins.push(u.origin); } catch { /* never allow wildcard/null */ }
  }
  const localApiToken=env.AURUM_LOCAL_API_TOKEN || env.AURUM_BRIDGE_TOKEN || readBridgeTokenFile(env.AURUM_BRIDGE_TOKEN_FILE || BRIDGE_TOKEN_FILE) || randomBytes(32).toString('hex');
  if(env===process.env)registerSecrets(localApiToken);
  return { localApiToken, trustedOrigins: origins, operatorId: 'local' };
}
function equal(a, b) {
  const aa = Buffer.from(String(a || '')), bb = Buffer.from(String(b || ''));
  return aa.length > 0 && aa.length === bb.length && timingSafeEqual(aa, bb);
}
export function originAllowed(req, config) {
  const origin = req.headers?.origin;
  if (!origin) return !['cross-site', 'same-site'].includes(req.headers?.['sec-fetch-site']);
  try {
    const u = new URL(origin);
    if (u.origin !== origin || !/^https?:$/.test(u.protocol)) return false;
    const host = String(req.headers.host || '').toLowerCase();
    if (config.hosted && ['cross-site','same-site'].includes(req.headers?.['sec-fetch-site'])) return false;
    return (config.hosted && u.host === host && !u.username && !u.password)
      || (LOOPBACK.test(host) && origin === `${req.socket?.encrypted ? 'https' : 'http'}://${host}`)
      || (config.trustedOrigins || []).includes(origin);
  } catch { return false; }
}
export function requestAuthorized(req, config) {
  if (!originAllowed(req, config)) return false;
  if (equal(req.headers?.['x-aurum-local-api-token'], config.localApiToken)) return true;
  // Browser sockets carry HttpOnly cookie, never a credential in a URL.
  const cookie = String(req.headers?.cookie || '').split(';').map(x => x.trim()).find(x => x.startsWith('aurum_local='));
  return req.headers?.['sec-fetch-site'] === 'same-origin' && equal(cookie?.slice(12), config.localApiToken);
}
export function localSecurity(config) {
  const buckets = new Map();
  return (req, res, next) => {
    const ip = String(req.socket?.remoteAddress || '?'); // never trust forwarded IP headers
    const now = Date.now(), old = buckets.get(ip);
    const bucket = old && now - old.start < 60000 ? old : { start: now, hits: 0 };
    bucket.hits++; buckets.set(ip, bucket);
    if (buckets.size > 4096) for (const [key, item] of buckets) if (now-item.start >= 60000) buckets.delete(key);
    if (bucket.hits > 600 || buckets.size > 4096) return res.status(429).set('Retry-After', '60').json({ error: 'local_rate_limited' });
    const deny = (error, status = 403) => {
      // No URLs, headers, account identifiers, body or provider error text.
      if (bucket.hits <= 5) log.warn('local.security', { event: error });
      return res.status(status).json({ error });
    };
    if (!originAllowed(req, config)) return deny('untrusted_origin');
    const origin = req.get('origin');
    if (origin) { res.set('Access-Control-Allow-Origin', origin); res.vary('Origin'); }
    res.set('Access-Control-Allow-Headers', 'content-type,if-match,last-event-id,x-diagnostic-id,x-aurum-local-api-token,x-ai-claude,x-ai-openai,x-ai-perplexity,x-deriv-pat,x-deriv-appid,x-sniper-admin-authorization');
    res.set('Access-Control-Expose-Headers', 'X-Diagnostic-ID');
    res.set('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    if (req.path === '/api/local-session' && req.method === 'POST') {
      if (config.hosted) return deny('local_session_forbidden');
      const host = String(req.get('host') || '').toLowerCase();
      const loopbackPeer = /^(::ffff:)?127\.0\.0\.1$|^::1$/.test(ip);
      // Do not mint sessions for file pages, DNS rebinding, LAN clients or cross-origin tabs.
      if (!loopbackPeer || !LOOPBACK.test(host) || req.get('sec-fetch-site') !== 'same-origin'
          || (origin && origin !== `${req.secure ? 'https' : 'http'}://${host}`)) return deny('local_session_forbidden');
      res.set('Cache-Control', 'no-store');
      res.cookie('aurum_local', config.localApiToken, { httpOnly: true, sameSite: 'strict', secure: req.secure, path: '/api' });
      return res.json({ ok: true, identity: 'local', authentication: 'loopback-same-origin' });
    }
    if ((req.path === '/api/health' && req.method === 'GET') || (req.path === '/api/chartgpt/health' && ['GET','HEAD'].includes(req.method))) return next();
    if (config.hosted && hostedPublicRoute(req.method, req.path)) return next();
    if (req.path.startsWith('/api/') && !requestAuthorized(req, config)) return deny('local_auth_required', 401);
    req.operatorId = config.operatorId || 'local';
    next();
  };
}
