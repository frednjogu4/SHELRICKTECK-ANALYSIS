/* Staging ChartGPT authorization: Cloudflare Access only. No user-entered or browser-stored OpenAI key. */
const TEAM = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
const AUD = /^[A-Za-z0-9._-]{8,256}$/;
const KID = /^[A-Za-z0-9_-]{1,128}$/;
const base64 = (part) => { const raw = part.replace(/-/g, '+').replace(/_/g, '/'); return Uint8Array.from(atob(raw.padEnd(Math.ceil(raw.length / 4) * 4, '=')), (c) => c.charCodeAt(0)); };
const json = (part) => JSON.parse(new TextDecoder().decode(base64(part)));
const tokenFrom = (headers) => {
  const direct = headers?.get?.('cf-access-jwt-assertion'); if (typeof direct === 'string' && direct.trim()) return direct.trim();
  const cookies = String(headers?.get?.('cookie') || '').split(';');
  for (const entry of cookies) { const i = entry.indexOf('='); if (i < 0) continue; const name = entry.slice(0, i).trim(); if (name === 'CF_Authorization' || /^CF_Authorization_[A-Za-z0-9_-]{1,64}$/.test(name)) return entry.slice(i + 1).trim(); }
  return '';
};
export function accessConfig(env = {}) {
  let team = typeof env.CHARTGPT_ACCESS_TEAM_DOMAIN === 'string' ? env.CHARTGPT_ACCESS_TEAM_DOMAIN.trim().toLowerCase() : '';
  if (team.endsWith('.cloudflareaccess.com')) team = team.slice(0, -'.cloudflareaccess.com'.length);
  const aud = typeof env.CHARTGPT_ACCESS_AUD === 'string' ? env.CHARTGPT_ACCESS_AUD.trim() : '';
  return { configured: TEAM.test(team) && AUD.test(aud), team: TEAM.test(team) ? team : '', aud: AUD.test(aud) ? aud : '', issuer: TEAM.test(team) ? `https://${team}.cloudflareaccess.com` : '' };
}
export function createAccessVerifier({ fetchImpl = (...args) => fetch(...args), cryptoImpl = globalThis.crypto, now = Date.now } = {}) {
  const cache = new Map();
  async function keys(cfg) {
    const hit = cache.get(cfg.team);
    if (hit && now() - hit.at < 3600000) return hit.keys;
    const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 5000);
    try {
      const r = await fetchImpl(`${cfg.issuer}/cdn-cgi/access/certs`, { redirect: 'error', signal: ctrl.signal, headers: { accept: 'application/json' } });
      if (!r?.ok) return [];
      const body = await r.json();
      const list = Array.isArray(body?.keys) ? body.keys.filter((k) => k && k.kty === 'RSA' && KID.test(k.kid || '') && typeof k.n === 'string' && typeof k.e === 'string').slice(0, 12) : [];
      cache.set(cfg.team, { at: now(), keys: list });
      if (cache.size > 8) cache.delete(cache.keys().next().value);
      return list;
    } catch { return []; } finally { clearTimeout(timer); }
  }
  return {
    hasCredential: (request) => Boolean(tokenFrom(request?.headers)),
    async authorize(request, env) {
      const cfg = accessConfig(env), token = tokenFrom(request?.headers);
      if (!cfg.configured || !token || token.length > 16000 || !cryptoImpl?.subtle) return false;
      try {
        const parts = token.split('.'); if (parts.length !== 3 || parts.some((p) => !/^[A-Za-z0-9_-]+$/.test(p))) return false;
        const header = json(parts[0]), claims = json(parts[1]);
        if (header.alg !== 'RS256' || !KID.test(header.kid || '') || claims.iss !== cfg.issuer || (Array.isArray(claims.aud) ? !claims.aud.includes(cfg.aud) : claims.aud !== cfg.aud)) return false;
        const at = Math.floor(now() / 1000);
        if (!Number.isFinite(claims.exp) || claims.exp <= at || (claims.nbf !== undefined && (!Number.isFinite(claims.nbf) || claims.nbf > at)) || (claims.iat !== undefined && (!Number.isFinite(claims.iat) || claims.iat > at + 60))) return false;
        const key = (await keys(cfg)).find((k) => k.kid === header.kid); if (!key) return false;
        const imported = await cryptoImpl.subtle.importKey('jwk', key, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
        return await cryptoImpl.subtle.verify('RSASSA-PKCS1-v1_5', imported, base64(parts[2]), new TextEncoder().encode(parts[0] + '.' + parts[1]));
      } catch { return false; }
    }
  };
}
