import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createChartGPTService, createLimiter } from '../lib/chartgpt/service.js';
import { diagnose, snapshot, timestamp } from '../lib/chartgpt/diagnostics.js';
import { boundedText } from '../lib/chartgpt/text.js';
import { TOOL_DEFINITIONS, TOOL_NAMES, runTool } from '../lib/chartgpt/tools.js';
import { MAX_MESSAGE, MAX_OUTPUT, validateChat, validateContext, validateToolArgs } from '../lib/chartgpt/validation.js';
import { createApp, configFromEnv } from '../app.js';

const NOW = Date.parse('2026-12-25T12:00:00Z');
const KEY = 'sk-test-chartgpt-not-a-real-key';
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
const baseConfig = { key: KEY, model: 'gpt-4o', timeoutMs: 25000 };
const baseAuth = () => ({ required: true, configured: true });
const authorized = { authorized: true, identity: 'owner' };
function harness({ config = baseConfig, auth = baseAuth, authorize = (r) => r?.authorized === true, backend = () => ({ application: { ok: true } }), fetchImpl = async () => json({ output_text: 'OK' }), limiter = () => ({ allowed: true }), runtime = 'local' } = {}) {
  const audits = [];
  const service = createChartGPTService({ runtime, config, authorization: auth, authorize, backend, fetchImpl, limiter, now: () => NOW, audit: (e) => audits.push(e) });
  return { service, audits };
}
const invoke = (service, path = '/api/chartgpt/health', method = 'GET', body = {}, request = {}, contentType = method === 'POST' ? 'application/json' : '') => service({ path, method, body, request, contentType });

function stubStore() { return { statsToday() { return {}; }, getActive() { return []; }, addSignal() {}, listSignals() { return []; }, flush() {} }; }
const feed = { symbols: {}, fetchCandles: async () => [], fetchActiveSymbols: async () => [] };
async function boot(t, { hosted = false, fetchImpl = async () => json({ output_text: 'OK' }) } = {}) {
  const config = { ...configFromEnv({ AURUM_LOCAL_API_TOKEN: 'chartgpt-integration-test-token', OPENAI_API_KEY: KEY, RENDER: hosted ? 'true' : '' }), chartgptTimeoutMs: 25000 };
  const app = createApp({ store: stubStore(), feed, config, chartgpt: { fetchImpl, env: { AURUM_DIAGNOSTIC_LOG_DISABLED: '1' }, now: () => NOW } });
  const server = createServer(app); await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { base: 'http://127.0.0.1:' + server.address().port, token: config.localApiToken };
}
const post = (base, path, body, token, contentType = 'application/json') => fetch(base + path, { method: 'POST', headers: { ...(token ? { 'x-aurum-local-api-token': token } : {}), 'content-type': contentType }, body: typeof body === 'string' ? body : JSON.stringify(body) });

test('health distinguishes backend reachability, key configuration, access and an explicit provider probe', async () => {
  let calls = 0; const { service } = harness({ fetchImpl: async () => { calls++; return json({ output_text: 'OK' }); } });
  const publicHealth = await invoke(service);
  assert.equal(publicHealth.status, 200); assert.equal(publicHealth.body.ok, true); assert.equal(publicHealth.body.configured, true); assert.equal(publicHealth.body.available, false); assert.deepEqual(publicHealth.body.authorization, { required: true, configured: true, authorized: false }); assert.equal(publicHealth.body.provider.status, 'not_checked'); assert.equal(calls, 0);
  const owner = await invoke(service, '/api/chartgpt/health', 'GET', {}, authorized); assert.equal(owner.body.available, true); assert.equal(owner.body.authorization.authorized, true); assert.equal(calls, 0);
  const denied = await invoke(service, '/api/chartgpt/health', 'POST'); assert.equal(denied.status, 401); assert.equal(calls, 0);
  const probe = await invoke(service, '/api/chartgpt/health', 'POST', {}, authorized); assert.equal(probe.status, 200); assert.equal(probe.body.provider.status, 'connected'); assert.equal(probe.body.provider.checkedAt, new Date(NOW).toISOString()); assert.equal(calls, 1);
  const absent = harness({ config: { ...baseConfig, key: '' } }).service; const h = await invoke(absent, '/api/chartgpt/health', 'GET', {}, authorized); assert.equal(h.body.configured, false); assert.equal(h.body.available, false); assert.equal(h.body.provider.status, 'not_checked');
  const invalid = harness({ config: { ...baseConfig, model: 'invalid model' } }).service; const ih = await invoke(invalid, '/api/chartgpt/health', 'GET', {}, authorized); assert.equal(ih.body.modelValid, false); assert.equal(ih.body.model, null); assert.equal(ih.body.available, false);
  const access = harness({ auth: () => ({ required: true, configured: false }) }).service; assert.equal((await invoke(access, '/api/chartgpt/chat', 'POST', { message: 'hello' }, authorized)).status, 503);
});

test('paid OpenAI calls are bounded, do not store, preserve function-call ids and expose only allowlisted tools', async () => {
  const calls = []; const fetchImpl = async (url, options) => {
    calls.push({ url, options, body: JSON.parse(options.body) });
    if (calls.length === 1) return json({ output: [{ type: 'function_call', id: 'fc_123', call_id: 'call_123', name: 'get_chart_metadata', arguments: '{"symbol":"XAUUSD","indicator":"RSI"}' }] });
    return json({ output_text: 'RSI is momentum, not a guarantee.' });
  };
  const { service, audits } = harness({ fetchImpl });
  const out = await invoke(service, '/api/chartgpt/chat', 'POST', { message: 'Explain RSI', history: [], context: {} }, authorized);
  assert.equal(out.status, 200); assert.equal(out.body.message, 'RSI is momentum, not a guarantee.'); assert.deepEqual(out.body.tools, ['get_chart_metadata']); assert.equal(calls.length, 2);
  for (const c of calls) { assert.equal(c.url, 'https://api.openai.com/v1/responses'); assert.equal(c.options.redirect, 'error'); assert.equal(c.options.headers.authorization, `Bearer ${KEY}`); assert.equal(c.body.store, false); assert.equal(c.body.max_output_tokens, 1000); assert.match(c.body.instructions, /Never place, modify or close trades/); assert.deepEqual(c.body.tools.map((x) => x.name), TOOL_NAMES); }
  const call = calls[1].body.input.find((x) => x.type === 'function_call'); assert.equal(call.id, 'fc_123'); assert.equal(call.call_id, 'call_123'); const result = calls[1].body.input.find((x) => x.type === 'function_call_output'); assert.equal(result.call_id, 'call_123'); assert.equal(JSON.parse(result.output).symbol.symbol, 'XAU/USD'); assert.match(JSON.parse(result.output).indicators[0].explanation, /Wilder/); assert.ok(!JSON.stringify(audits).includes(KEY));
  assert.deepEqual([...TOOL_NAMES], ['get_application_health','get_provider_status','get_data_freshness','get_chart_metadata','search_app_docs','get_frontend_errors','get_backend_log_summary','get_build_metadata','run_system_diagnostics']);
  assert.ok(TOOL_DEFINITIONS.every((t) => t.strict && t.parameters.additionalProperties === false));
});

test('unapproved tools and argument injection are refused, and upstream failures never expose keys', async () => {
  const audits = []; let calls = 0;
  const blocked = harness({ fetchImpl: async () => { calls++; return json({ output: [{ type: 'function_call', call_id: 'bad', name: 'place_trade', arguments: '{}' }] }); } });
  const r = await invoke(blocked.service, '/api/chartgpt/chat', 'POST', { message: 'place a trade' }, authorized); assert.equal(r.status, 403); assert.equal(r.body.error, 'tool_not_allowed'); assert.equal(calls, 1); assert.ok(blocked.audits.some((a) => a.event === 'tool_blocked'));
  const injected = harness({ fetchImpl: async () => json({ output: [{ type: 'function_call', call_id: 'bad', name: 'get_chart_metadata', arguments: '{"symbol":"../../etc/passwd"}' }] }) });
  const rr = await invoke(injected.service, '/api/chartgpt/chat', 'POST', { message: 'read this file' }, authorized); assert.equal(rr.status, 502); assert.equal(rr.body.error, 'invalid_provider_response');
  const provider = harness({ fetchImpl: async () => json({ error: { message: KEY } }, 401) }); const pr = await invoke(provider.service, '/api/chartgpt/health', 'POST', {}, authorized); assert.equal(pr.status, 502); assert.equal(pr.body.error, 'invalid_api_key'); assert.ok(!JSON.stringify(pr).includes(KEY));
  const missing = harness({ config: { ...baseConfig, key: '' } }); assert.equal((await invoke(missing.service, '/api/chartgpt/chat', 'POST', { message: 'hello' }, authorized)).status, 503);
});

test('request validation, bounds and redaction apply to chat, diagnostics and tools', () => {
  assert.throws(() => validateChat({ message: 'a'.repeat(MAX_MESSAGE + 1) }), /4000/);
  assert.throws(() => validateChat({ message: 'hello', history: Array.from({ length: 13 }, () => ({ role: 'user', content: 'a' })) }), /12/);
  assert.throws(() => validateChat({ message: 'hello', secret: 'no' }), /unsupported/);
  assert.throws(() => validateContext({ chart: { extra: true } }), /unsupported/);
  assert.throws(() => validateToolArgs('search_app_docs', { query: 'chart', path: '/etc/passwd' }), /unsupported/);
  const context = validateContext({ pageBuild: 'b123456789abc', feed: { status: 'live', lastTickAt: NOW, providerAt: NOW, detail: KEY }, chart: { symbol: 'xauusd', timeframe: 'H1', status: 'OK', candleCount: 2, lastCandleAt: Math.floor(NOW / 1000) }, frontend: { errors: [{ message: 'password=private-value', at: NOW }], health: [] } }, [KEY]);
  assert.equal(context.chart.symbol, 'XAUUSD'); assert.equal(context.feed.detail, '[REDACTED]'); assert.ok(!context.frontend.errors[0].message.includes('private-value'));
  assert.equal(boundedText('prefix ' + 'x'.repeat(5500) + ' suffix', MAX_OUTPUT).length, 5514); assert.equal(boundedText('x'.repeat(MAX_OUTPUT + 20), MAX_OUTPUT).length, MAX_OUTPUT); assert.ok(!boundedText('x'.repeat(2998) + KEY + ' tail', MAX_OUTPUT, [KEY]).includes(KEY));
});

test('System Doctor is deterministic, evidence-based and never fabricates unknowns', () => {
  const context = { pageBuild: 'b123456789abc', feed: { status: 'live', lastTickAt: NOW - 60000, providerAt: NOW - 60000 }, chart: { symbol: 'EUR/USD', timeframe: 'M5', status: 'STALE', candleCount: 0, lastCandleAt: Math.floor((NOW - 3600000) / 1000), rejected: 2, error: 'missing data' }, frontend: { errors: [{ message: 'password=private-value', at: NOW }], health: [] }, timestamps: [{ id: 'future', value: NOW + 3600000, unit: 'milliseconds' }] };
  const backend = { application: { ok: false }, provider: { state: 'invalid_configuration', missing: ['DERIV_APP_ID'], token: 'never-show' }, release: { id: 'babcdef123456', version: '1.0.0', git: 'abcdef1', builtAt: '2026-12-25T11:00:00Z', secret: 'never-show' }, logs: { available: true, errors: 2, categories: { chartgpt: 2 }, raw: 'never-show' } };
  const a = snapshot({ runtime: 'local', config: { configured: false }, backend, context, now: NOW }); const b = snapshot({ runtime: 'local', config: { configured: false }, backend, context, now: NOW }); assert.deepEqual(a, b);
  const ids = a.findings.map((f) => f.id); for (const id of ['openai_key_missing','backend_failure','provider_failure','provider_environment_missing','feed_stale','chart_data_missing','chart_data_stale','chart_rows_rejected','frontend_rendering_errors','invalid_timestamp_future','deployment_mismatch','backend_log_failures']) assert.ok(ids.includes(id), id);
  assert.ok(a.findings.every((f) => f.component && f.issue && f.evidence && f.remediation && f.verification)); assert.ok(!JSON.stringify(a).includes('never-show')); assert.ok(!JSON.stringify(a).includes('private-value'));
  assert.equal(timestamp(Math.floor(NOW / 1000), 'seconds', NOW).status, 'valid'); assert.equal(timestamp(NOW, 'milliseconds', NOW).status, 'valid'); assert.equal(timestamp(NOW + 3600000, 'milliseconds', NOW).status, 'invalid'); assert.equal(timestamp(null, 'seconds', NOW).status, 'missing');
  const unknown = snapshot({ runtime: 'local', config: { configured: true }, now: NOW }); assert.equal(unknown.application.ok, null); assert.equal(unknown.provider.state, 'unobserved'); assert.ok(unknown.findings.some((f) => f.id === 'application_unobserved'));
  const fresh = diagnose({ runtime: 'local', config: { configured: true }, backend: { application: { ok: true } }, context: { feed: { status: 'live', lastTickAt: NOW }, chart: { status: 'OK', timeframe: 'D1', lastCandleAt: Math.floor((NOW - 3600000) / 1000), fetchedAt: NOW - 1000 } }, now: NOW }); assert.ok(!fresh.some((f) => f.id === 'chart_data_stale')); assert.ok(!fresh.some((f) => f.id === 'invalid_timestamp_chart-fetched'));
  const badFetch = diagnose({ runtime: 'local', config: { configured: true }, context: { chart: { status: 'OK', fetchedAt: Math.floor(NOW / 1000) } }, now: NOW }); assert.ok(badFetch.some((f) => f.id === 'invalid_timestamp_chart-fetched'));
});

test('tools never expose arbitrary backend fields, raw logs or live prices', async () => {
  const state = { runtime: 'local', config: { configured: true }, backend: { application: { ok: true }, provider: { state: 'authorized', token: 'never-show', detail: 'safe' }, logs: { available: true, errors: 2, categories: { chartgpt: 2 }, raw: 'never-show' }, release: { id: 'b123456789abc', version: '1.0.0', git: 'abcdef1', builtAt: '2026-12-25T11:00:00Z', secret: 'never-show' } }, context: {}, now: NOW };
  const meta = await runTool('get_chart_metadata', { symbol: 'EURUSD', indicator: 'EMA' }, state); assert.equal(meta.symbol.symbol, 'EUR/USD'); assert.ok(!('price' in meta.symbol)); assert.equal(meta.indicators[0].id, 'EMA');
  const provider = await runTool('get_provider_status', {}, state); assert.equal(provider.state, 'authorized'); assert.ok(!JSON.stringify(provider).includes('never-show'));
  const logs = await runTool('get_backend_log_summary', {}, state); assert.deepEqual(logs.categories, { chartgpt: 2 }); assert.ok(!JSON.stringify(logs).includes('never-show'));
  const release = await runTool('get_build_metadata', {}, state); assert.equal(release.release.id, 'b123456789abc'); assert.ok(!JSON.stringify(release).includes('never-show'));
  await assert.rejects(runTool('read_file', { path: '/etc/passwd' }, state), /not approved/);
});

test('service methods, media types, tool metadata and rate limits are explicit', async () => {
  const { service } = harness(); assert.equal((await invoke(service, '/api/chartgpt/chat', 'GET', {}, authorized)).status, 405); assert.equal((await invoke(service, '/api/chartgpt/nope', 'GET', {}, authorized)).status, 404);
  assert.equal((await invoke(service, '/api/chartgpt/chat', 'POST', { message: 'hi' }, authorized, 'text/plain')).status, 415); assert.equal((await invoke(service, '/api/chartgpt/chat', 'POST', [], authorized)).status, 400);
  const tools = await invoke(service, '/api/chartgpt/tools', 'GET', {}, authorized); assert.equal(tools.body.readOnly, true); assert.equal(tools.body.permissions.length, 9);
  const limited = harness({ limiter: createLimiter({ now: () => NOW, limit: 2 }) }).service; await invoke(limited, '/api/chartgpt/tools', 'GET', {}, authorized); await invoke(limited, '/api/chartgpt/tools', 'GET', {}, authorized); const third = await invoke(limited, '/api/chartgpt/tools', 'GET', {}, authorized); assert.equal(third.status, 429); assert.equal(third.headers['retry-after'], '60'); assert.equal((await invoke(limited, '/api/chartgpt/health', 'GET')).status, 200);
});

test('Express routes preserve local authorization, bounded JSON and hosted read-only behavior', async (t) => {
  let calls = 0; const { base, token } = await boot(t, { fetchImpl: async () => { calls++; return json({ output_text: 'OK' }); } });
  const h = await fetch(base + '/api/chartgpt/health'); assert.equal(h.status, 200); assert.equal(h.headers.get('cache-control'), 'no-store'); assert.equal((await h.json()).configured, true); assert.equal(calls, 0);
  const head = await fetch(base + '/api/chartgpt/health', { method: 'HEAD' }); assert.equal(head.status, 200); assert.equal(await head.text(), '');
  assert.equal((await post(base, '/api/chartgpt/chat', { message: 'hello' })).status, 401); assert.equal(calls, 0);
  assert.equal((await post(base, '/api/chartgpt/chat', { message: 'hello' }, token, 'text/plain')).status, 415);
  assert.equal((await post(base, '/api/chartgpt/chat', '{broken', token)).status, 400);
  assert.equal((await post(base, '/api/chartgpt/chat', 'a'.repeat(70000), token)).status, 413);
  const wrong = await fetch(base + '/api/chartgpt/chat', { headers: { 'x-aurum-local-api-token': token } }); assert.equal(wrong.status, 405); assert.equal(wrong.headers.get('allow'), 'POST');
  const good = await post(base, '/api/chartgpt/chat', { message: 'hello' }, token); assert.equal(good.status, 200); assert.equal((await good.json()).message, 'OK'); assert.equal(calls, 1);
  const hosted = await boot(t, { hosted: true, fetchImpl: async () => { calls++; return json({ output_text: 'unexpected' }); } });
  const hh = await fetch(hosted.base + '/api/chartgpt/health'); assert.equal(hh.status, 200); const hb = await hh.json(); assert.equal(hb.runtime, 'render-readonly'); assert.equal(hb.available, false);
  const hp = await post(hosted.base, '/api/chartgpt/chat', { message: 'hello' }, hosted.token); assert.equal(hp.status, 403); assert.equal((await hp.json()).error, 'runtime_unsupported'); assert.equal(calls, 1);
});
