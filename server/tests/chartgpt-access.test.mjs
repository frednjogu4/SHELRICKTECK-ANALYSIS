import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { accessConfig, createAccessVerifier } from '../../cloudflare/chartgpt-access.js';
import { createReadOnlyWorker } from '../../cloudflare/worker.js';

const NOW = Date.parse('2026-12-25T12:00:00Z');
const ENV = { CHARTGPT_ACCESS_TEAM_DOMAIN: 'example-team', CHARTGPT_ACCESS_AUD: 'audience-12345678', OPENAI_API_KEY: 'sk-test-not-real' };
const enc = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const pair = await webcrypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign','verify']);
const jwk = { ...await webcrypto.subtle.exportKey('jwk', pair.publicKey), kid: 'test-key', use: 'sig', alg: 'RS256' };
async function token(claims = {}, header = {}) {
  const head = enc({ alg: 'RS256', kid: 'test-key', typ: 'JWT', ...header });
  const body = enc({ iss: 'https://example-team.cloudflareaccess.com', aud: 'audience-12345678', exp: Math.floor(NOW / 1000) + 600, iat: Math.floor(NOW / 1000), ...claims });
  const signature = Buffer.from(await webcrypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(head + '.' + body))).toString('base64url');
  return head + '.' + body + '.' + signature;
}
function verifier() { const calls = []; return { calls, v: createAccessVerifier({ cryptoImpl: webcrypto, now: () => NOW, fetchImpl: async (url, options) => { calls.push({ url, options }); return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 }); } }) }; }
const request = (jwt, cookie = false) => new Request('https://cloudflare-staging.frednjogu4.workers.dev/api/chartgpt/chat', { headers: jwt ? cookie ? { cookie: 'CF_Authorization=' + jwt } : { 'cf-access-jwt-assertion': jwt } : {} });

function call(worker, path, { method = 'GET', headers = {}, body, env = {} } = {}) {
  const req = new Request('https://cloudflare-staging.frednjogu4.workers.dev' + path, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
  return worker.fetch(req, { AURUM_SIGNAL_LIMITER: { limit: async () => ({ success: true }) }, AURUM_MARKET_LIMITER: { limit: async () => ({ success: true }) }, ASSETS: { fetch: async () => new Response(JSON.stringify({ id: 'b123456789abc', version: '1.0.0', git: 'abcdef1', builtAt: '2026-12-25T11:00:00Z' }), { status: 200 }) }, ...env });
}

test('Access config requires exact team and audience and accepts the team hostname', () => {
  assert.deepEqual(accessConfig(ENV), { configured: true, team: 'example-team', aud: 'audience-12345678', issuer: 'https://example-team.cloudflareaccess.com' });
  assert.equal(accessConfig({ ...ENV, CHARTGPT_ACCESS_TEAM_DOMAIN: 'example-team.cloudflareaccess.com' }).configured, true);
  assert.equal(accessConfig({ ...ENV, CHARTGPT_ACCESS_TEAM_DOMAIN: 'https://evil.example' }).configured, false);
  assert.equal(accessConfig({ ...ENV, CHARTGPT_ACCESS_AUD: 'short' }).configured, false);
});

test('Access verifies signature, issuer, audience, expiry and key ID without accepting arbitrary tokens', async () => {
  const { v, calls } = verifier(); const valid = await token(); assert.equal(await v.authorize(request(valid), ENV), true); assert.equal(calls.length, 1); assert.equal(calls[0].url, 'https://example-team.cloudflareaccess.com/cdn-cgi/access/certs'); assert.equal(calls[0].options.redirect, 'error');
  assert.equal(await v.authorize(request(valid, true), ENV), true); assert.equal(calls.length, 1, 'public cert cache is reused');
  assert.equal(await v.authorize(request(await token({ iss: 'https://evil.example' })), ENV), false);
  assert.equal(await v.authorize(request(await token({ aud: 'wrong-audience' })), ENV), false);
  assert.equal(await v.authorize(request(await token({ exp: Math.floor(NOW / 1000) - 1 })), ENV), false);
  assert.equal(await v.authorize(request(await token({ nbf: Math.floor(NOW / 1000) + 1 })), ENV), false);
  assert.equal(await v.authorize(request(await token({}, { alg: 'HS256' })), ENV), false);
  assert.equal(await v.authorize(request(await token({}, { kid: 'other-key' })), ENV), false);
  const parts = valid.split('.'); parts[2] = (parts[2][0] === 'A' ? 'B' : 'A') + parts[2].slice(1); assert.equal(await v.authorize(request(parts.join('.')), ENV), false);
  assert.equal(await v.authorize(request(null), ENV), false); assert.equal(await v.authorize(request(valid), {}), false);
});

test('Worker ChartGPT is public for configuration health only and fails closed before model access', async () => {
  let model = 0; const w = createReadOnlyWorker({ now: () => NOW, fetchImpl: async (url) => { if (url === 'https://api.openai.com/v1/responses') { model++; return new Response(JSON.stringify({ output_text: 'OK' }), { status: 200 }); } return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 }); }, log: () => {} });
  const h = await call(w, '/api/chartgpt/health', { env: ENV }); assert.equal(h.status, 200); const b = await h.json(); assert.equal(b.runtime, 'cloudflare-readonly'); assert.equal(b.configured, true); assert.equal(b.authorization.authorized, false); assert.equal(b.provider.status, 'not_checked'); assert.equal(model, 0);
  assert.equal((await call(w, '/api/chartgpt/chat', { method: 'POST', body: { message: 'hi' }, env: ENV })).status, 401);
  assert.equal((await call(w, '/api/chartgpt/diagnostics', { env: ENV })).status, 401);
  assert.equal((await call(w, '/api/chartgpt/tools', { env: ENV })).status, 401);
  assert.equal((await call(w, '/api/chartgpt/chat', { method: 'POST', body: { message: 'hi' }, env: { OPENAI_API_KEY: 'sk-test-not-real' } })).status, 503);
  assert.equal((await call(w, '/api/chartgpt/chat', { method: 'POST', body: { message: 'hi' }, headers: { origin: 'https://other.example' }, env: ENV })).status, 403);
  assert.equal(model, 0);
  const valid = await token(); const chat = await call(w, '/api/chartgpt/chat', { method: 'POST', body: { message: 'hello' }, headers: { 'cf-access-jwt-assertion': valid }, env: ENV }); assert.equal(chat.status, 200); assert.equal((await chat.json()).message, 'OK'); assert.equal(model, 1);
  const tools = await call(w, '/api/chartgpt/tools', { headers: { 'cf-access-jwt-assertion': valid }, env: ENV }); assert.equal(tools.status, 200); assert.equal((await tools.json()).readOnly, true);
  const diagnostics = await call(w, '/api/chartgpt/diagnostics', { headers: { 'cf-access-jwt-assertion': valid }, env: ENV }); assert.equal(diagnostics.status, 200); assert.equal((await diagnostics.json()).schema, 'chartgpt-diagnostics-v1');
});

test('Worker ChartGPT limiter fails closed and does not invoke the model', async () => {
  let calls = 0; const w = createReadOnlyWorker({ now: () => NOW, fetchImpl: async (url) => { if (url === 'https://api.openai.com/v1/responses') calls++; return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 }); }, log: () => {} });
  const valid = await token(); const headers = { 'cf-access-jwt-assertion': valid };
  assert.equal((await call(w, '/api/chartgpt/chat', { method: 'POST', body: { message: 'hello' }, headers, env: { ...ENV, AURUM_SIGNAL_LIMITER: null } })).status, 503);
  const limited = await call(w, '/api/chartgpt/chat', { method: 'POST', body: { message: 'hello' }, headers, env: { ...ENV, AURUM_SIGNAL_LIMITER: { limit: async () => ({ success: false }) } } }); assert.equal(limited.status, 429); assert.equal(limited.headers.get('retry-after'), '60'); assert.equal(calls, 0);
});
