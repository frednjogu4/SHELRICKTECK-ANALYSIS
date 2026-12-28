import { projectBuildIdentity } from '../buildidentitymodel.js';
import { clean, validateContext } from './validation.js';

export const SEVERITY = Object.freeze({ critical: 3, warning: 2, info: 1 });
export const CHART_DOCS = Object.freeze([
  { id: 'chartgpt', title: 'ChartGPT and System Doctor', tags: 'chartgpt assistant ai help history privacy diagnostics security system doctor', text: 'ChartGPT explains charts, indicators and software diagnostics. It cannot execute trades or control accounts. The model key is server-side. Conversations stay in this browser tab session, not in the application database. System Doctor reports observed facts and labels unavailable checks.' },
  { id: 'chart-desk', title: 'Charting Centre and candle data', tags: 'chart charting candles timeframe stale missing data timestamps rendering', text: 'Charting Centre uses verified candles. The newest candle may still be forming and is not a finished bar. Missing provider history is not interpolated. A stale chart should be checked against the market session and the last candle timestamp; an empty series is not proof that the market is closed.' },
  { id: 'indicators', title: 'Indicator definitions', tags: 'indicator ema sma rsi macd atr adx bollinger volume chart', text: 'EMA is seeded with a simple average; SMA is an arithmetic mean. RSI uses Wilder smoothing; MACD is fast EMA minus slow EMA and its signal is an EMA of MACD. ATR uses Wilder true range. Volume indicators require real provider volume; Deriv public candles do not supply it.' },
  { id: 'system-health', title: 'System Health and provider status', tags: 'system health api provider deriv feed timestamp websocket backend failures errors', text: 'System Health distinguishes operational, degraded, down, checking and unavailable components. A reachable API does not prove provider data is fresh or an account is connected. The public Deriv feed is independent of broker authentication.' },
  { id: 'release', title: 'Build and deployment identity', tags: 'build deployment release git staging cloudflare version mismatch manifest', text: 'The page build ID is content-addressed. The manifest reports the source Git revision and source commit time; Cloudflare deployment SHA is separate and may differ when source changes do not change the UI. A page and manifest ID mismatch requires a refresh after checking the build; do not infer a release from a timestamp alone.' },
  { id: 'auth', title: 'Authentication and environment configuration', tags: 'auth authentication authorization token key openai access environment configuration', text: 'ChartGPT uses OPENAI_API_KEY only on the server. Local PC requests use the existing local security boundary. Cloudflare staging chat requires a Cloudflare Access application and its audience/team configuration; a public visitor without access cannot call the paid model. Never paste credentials into chat.' },
  { id: 'history', title: 'Analysis History and conversation history', tags: 'history records database storage clear conversation privacy', text: 'Analysis History is separate from ChartGPT conversation history. ChartGPT does not read or write the application database or any records. Conversation history is tab-session storage and can be cleared with confirmation; a new conversation does not delete earlier ones.' }
]);

export const INDICATORS = Object.freeze({
  EMA: 'Exponential moving average of closes, seeded with the simple average of the first period.',
  SMA: 'Arithmetic mean of the last N closes.', RSI: 'Wilder relative strength index of closes; it is a momentum measure, not a guarantee.',
  MACD: 'Fast EMA minus slow EMA; the signal is an EMA of MACD and the histogram is MACD minus signal.',
  ATR: 'Wilder average true range; a volatility measure in price units, not a direction signal.',
  ADX: 'Wilder directional movement strength; it does not specify direction by itself.',
  BB: 'Bollinger Bands: SMA plus/minus k population standard deviations of closes.',
  KC: 'Keltner Channels: EMA plus/minus k times Wilder ATR.', SAR: 'Parabolic stop-and-reverse with an acceleration step and maximum.',
  ICHI: 'Ichimoku: conversion/base lines, shifted spans and a lagging span.', VWAP: 'Volume-weighted average price, reset at 00:00 UTC; requires provider volume.',
  VPROFILE: 'Volume profile distributes provider volume across the visible candle ranges.', STOCH: 'Slow stochastic: %K and a smoothed %D of the price range.',
  MOM: 'Close minus the close N candles ago.', ROC: 'Percentage change from N candles ago.',
  CCI: 'Commodity Channel Index: typical price minus SMA divided by scaled mean deviation.', ADR: 'Simple average high-low range over N candles.',
  VOL: 'Provider volume and its simple moving average; MT5 reports tick volume, not traded volume.', OBV: 'Cumulative provider volume added on up closes and subtracted on down closes.'
});
export const INDICATOR_ALIASES = Object.freeze({ 'moving average':'SMA', 'exponential moving average':'EMA', 'simple moving average':'SMA', 'relative strength index':'RSI', 'average true range':'ATR', 'bollinger bands':'BB', 'bollinger':'BB', 'keltner channels':'KC', 'parabolic sar':'SAR', 'ichimoku':'ICHI', 'stochastic':'STOCH', 'momentum':'MOM', 'rate of change':'ROC', 'commodity channel index':'CCI', 'average daily range':'ADR', 'volume profile':'VPROFILE', 'on balance volume':'OBV', 'volume':'VOL' });

export function timestamp(value, unit = 'milliseconds', now = Date.now()) {
  if (value === null || value === undefined || value === '' || value === 0) return { status: 'missing', iso: null };
  let ms = null;
  if (typeof value === 'number' && Number.isFinite(value)) ms = unit === 'seconds' ? value * 1000 : value;
  else if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value)) { const n = Date.parse(value); if (Number.isFinite(n)) ms = n; }
  else if (typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value)) { const n = Number(value); if (Number.isFinite(n)) ms = unit === 'seconds' ? n * 1000 : n; }
  if (ms === null || ms < Date.UTC(2000, 0, 1) || ms > now + 5 * 60000) return { status: 'invalid', iso: null };
  return { status: 'valid', iso: new Date(ms).toISOString(), ms };
}

const finding = (id, severity, component, issue, evidence, remediation, verification, source = 'backend') => ({ id, severity, component, issue, evidence, remediation, verification, source });
const finite = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1e15 ? v : null;
const count = (v) => finite(v) === null || v > 1e6 ? null : Math.floor(v);
const flag = (v) => typeof v === 'boolean' ? v : null;
const state = (v) => typeof v === 'string' && /^(?:not_configured|idle|connecting|connected|authorized|reconnecting|stopped|disabled|error|invalid_configuration|unavailable|unobserved|observed|disconnected|auth_failed)$/.test(v) ? v : 'unobserved';
export function providerView(raw = {}) {
  const p = raw && typeof raw === 'object' ? raw : {};
  return { state: state(p.state), source: clean(p.source, 64) || 'backend', ...(flag(p.configured) !== null ? { configured: p.configured } : {}), ...(flag(p.authorized) !== null ? { authorized: p.authorized } : {}), ...(flag(p.authError) !== null ? { authError: p.authError } : {}), missing: Array.isArray(p.missing) ? p.missing.filter((v) => ['DERIV_APP_ID','DERIV_API_TOKEN'].includes(v)).slice(0, 2) : [], lastMessageAt: finite(p.lastMessageAt), lastSuccessAt: finite(p.lastSuccessAt), lastFailureAt: finite(p.lastFailureAt), lastFailureKind: typeof p.lastFailureKind === 'string' && /^[a-z_-]{1,32}$/.test(p.lastFailureKind) ? p.lastFailureKind : null, ...(p.detail ? { detail: clean(p.detail, 160) } : {}), ...(p.note ? { note: clean(p.note, 160) } : {}), ...(p.cache && typeof p.cache === 'object' ? { cache: { cached: count(p.cache.cached), inFlight: count(p.cache.inFlight) } } : {}) };
}
export function logView(raw = {}) {
  const l = raw && typeof raw === 'object' ? raw : {};
  const categories = {};
  for (const [key, value] of Object.entries(l.categories || {}).slice(0, 24)) if (/^[a-z][a-z0-9_.-]{0,47}$/.test(key) && count(value) !== null) categories[key] = count(value);
  return { available: l.available === true, source: clean(l.source, 64) || 'unobserved', windowMinutes: count(l.windowMinutes) ?? 15, events: count(l.events) ?? 0, errors: count(l.errors) ?? 0, warnings: count(l.warnings) ?? 0, categories, ...(l.reason ? { reason: clean(l.reason, 160) } : {}) };
}
export function diagnose({ runtime = 'unknown', config = {}, backend = {}, context = {}, now = Date.now() } = {}) {
  const findings = [];
  const add = (...args) => { if (!findings.some((f) => f.id === args[0])) findings.push(finding(...args)); };
  if (!config.configured) add('openai_key_missing', 'warning', 'ChartGPT / environment', 'The OpenAI API key is not configured.', 'Server-side OPENAI_API_KEY is absent; no key value is inspected by this tool.', 'Set OPENAI_API_KEY in the local server environment or staging Worker secret, then restart/redeploy explicitly. Never place it in the frontend.', 'Request GET /api/chartgpt/health and confirm configured is true; send a small authorized chat to verify the provider.');
  if (config.modelValid === false) add('model_invalid', 'warning', 'ChartGPT / environment', 'The configured model name is invalid.', 'The model did not match the allowed model identifier format; its value is withheld.', 'Correct CHARTGPT_MODEL or OPENAI_MODEL to a valid OpenAI model identifier; restart the service.', 'GET /api/chartgpt/health must show modelValid true.');
  if (runtime === 'cloudflare-readonly' && config.accessConfigured === false) add('access_config_missing', 'warning', 'ChartGPT / authorization', 'Cloudflare Access is not configured for staging chat.', 'CHARTGPT_ACCESS_TEAM_DOMAIN and/or CHARTGPT_ACCESS_AUD is absent. The model is blocked by default.', 'Configure a staging-only Cloudflare Access application and both server-side settings; do not open anonymous access to the paid model.', 'An unauthenticated POST must return 401; an authenticated same-origin request must reach the model configuration check.');
  if (runtime === 'render-readonly') add('runtime_unsupported', 'info', 'ChartGPT / runtime', 'This hosted Node runtime does not expose ChartGPT chat.', 'The public Node runtime is intentionally distinct from the PC and the staging Worker.', 'Use the PC-local app or the configured Cloudflare staging Worker.', 'GET /api/chartgpt/health reports runtime and available=false.');
  if (backend.application?.ok === null || backend.application?.ok === undefined) add('application_unobserved', 'info', 'Application API', 'Application health was not observed.', 'No application health adapter returned a value; an unavailable check is not a failure.', 'Read GET /api/health from the intended runtime and rerun diagnostics.', 'A successful application health response must explicitly report ok=true.');
  if (backend.application?.ok === false) add('backend_failure', 'critical', 'Application API', 'The backend reported an application failure.', 'The application health adapter returned ok=false.', 'Inspect the application process and the redacted backend log summary; restart only the intended local service if necessary.', 'GET /api/health must return ok=true and /api/chartgpt/health must answer.');
  if (backend.provider?.state && ['error','disconnected','unavailable','invalid_configuration','auth_failed'].includes(backend.provider.state)) add('provider_failure', backend.provider.state === 'invalid_configuration' || backend.provider.state === 'auth_failed' ? 'warning' : 'critical', 'Market provider', 'The market provider reports an unavailable or invalid connection.', `Provider state: ${backend.provider.state}.`, 'Review provider status and configuration; verify network/provider availability without exposing credentials. Public data does not require broker authorization.', 'Refresh provider status and compare a fresh public candle or tick with the current market session.');
  if (backend.provider?.missing?.length) add('provider_environment_missing', 'info', 'Market provider / environment', 'Optional provider account configuration is incomplete.', `Missing names: ${backend.provider.missing.join(', ')}. Public data remains separate.`, 'Configure only the intended provider environment if account diagnostics are needed; never paste credentials into chat.', 'Check provider status again; account connectivity is not inferred from an API health response.');
  const api = context.api;
  if (api && (api.ok === false || api.status >= 400)) add('api_request_failed', api.status >= 500 || api.status === 0 ? 'critical' : 'warning', 'Frontend / API', 'A frontend API request failed.', `Browser-reported ${api.path || 'API'}: ${api.status || 'network failure'}${api.at ? ' at ' + new Date(api.at).toISOString() : ''}.`, 'Inspect the request path and redacted backend summary; confirm authorization, network and service health before retrying.', 'Repeat the same read-only request and confirm a successful status and a valid response.', 'browser');
  if (context.frontend?.errors?.length) add('frontend_rendering_errors', 'warning', 'Frontend / rendering', 'Frontend errors were observed in this browser.', `${context.frontend.errors.length} sanitized error(s); latest: ${clean(context.frontend.errors.at(-1)?.message, 160) || 'details unavailable'}.`, 'Inspect the component and browser console without sharing credentials; refresh after checking the release identity.', 'Reload the same view and confirm the error does not recur; compare the page build with /build.json.', 'browser');
  for (const h of context.frontend?.health || []) if (['DOWN','DEGRADED'].includes(h.state)) add('frontend_health_' + h.id, h.state === 'DOWN' ? 'critical' : 'warning', 'Frontend / ' + h.id, `The ${h.id} component is ${h.state.toLowerCase()}.`, clean(h.detail, 160) || h.state, 'Review the named component in System Health and verify its provider or API dependency.', 'Recheck System Health for that component after remediation.', 'browser');
  const feed = context.feed;
  if (feed?.status === 'unavailable' || feed?.status === 'error') add('feed_unavailable', 'warning', 'Market data / feed', 'The browser could not read the public price feed.', clean(feed.detail, 160) || `Feed state: ${feed.status}.`, 'Check the public provider connection and browser network; do not substitute synthetic prices.', 'Confirm a valid new public tick and an advancing timestamp.', 'browser');
  if (feed?.lastTickAt) {
    const t = timestamp(feed.lastTickAt, 'milliseconds', now);
    if (t.status === 'invalid') add('feed_timestamp_invalid', 'warning', 'Market data / timestamp', 'The feed timestamp is invalid.', 'The browser-reported tick time is invalid or in the future.', 'Verify timestamp units (milliseconds versus seconds) and provider clock handling; never render invalid dates.', 'A new tick must parse as a valid timestamp within the allowed clock skew.', 'browser');
    else if (feed.status === 'live' && t.ms !== undefined && now - t.ms > 30000) add('feed_stale', 'warning', 'Market data / freshness', 'The public price feed is stale.', `No valid tick for ${Math.floor((now - t.ms) / 1000)} seconds.`, 'Check provider connectivity and market session; do not label stale prices live.', 'A fresh valid tick must advance the timestamp within 30 seconds while the market is active.', 'browser');
  }
  const chart = context.chart;
  if (chart && ['ERROR','UNAVAILABLE','INSUFFICIENT'].includes(chart.status) || chart?.candleCount === 0) add('chart_data_missing', 'warning', 'Chart / data', 'Chart data is missing or insufficient.', `${chart.symbol || 'Chart'} ${chart.timeframe || ''}: ${chart.status || 'unknown'}${chart.candleCount === 0 ? ', zero candles' : ''}${chart.error ? '; ' + chart.error : ''}.`, 'Check the selected symbol/provider mapping, timeframe and available candle history; never interpolate missing bars.', 'Reload the chart and verify a nonempty, ordered series with valid OHLC and timestamps.', 'browser');
  const tfSeconds = { M1: 60, M3: 180, M5: 300, M15: 900, M30: 1800, H1: 3600, H2: 7200, H3: 10800, H4: 14400, H6: 21600, H8: 28800, H12: 43200, D1: 86400, W1: 604800, MN1: 2678400 };
  const candleStamp = chart?.lastCandleAt ? timestamp(chart.lastCandleAt, 'seconds', now) : null;
  if (chart?.status === 'STALE' || chart?.status === 'OK' && candleStamp?.status === 'valid' && feed?.status === 'live' && tfSeconds[chart.timeframe] && now - candleStamp.ms > 3 * tfSeconds[chart.timeframe] * 1000) add('chart_data_stale', 'warning', 'Chart / freshness', 'Chart candle data is stale.', `${chart.symbol || 'Chart'} ${chart.timeframe || ''}: the last candle is stale or older than three periods while the feed is live.`, 'Compare the provider timestamp with the market session and chart timeframe; refresh verified candle history.', 'A fresh candle must appear when the market is active; closed sessions should be labelled explicitly.', 'browser');
  if (chart?.rejected > 0) add('chart_rows_rejected', 'info', 'Chart / validation', 'The chart rejected some provider rows.', `${chart.rejected} row(s) rejected by chart validation.`, 'Inspect candle validation and provider payload shape; never silently reorder or interpolate invalid rows.', 'A fresh request should return valid, strictly ordered OHLC rows.', 'browser');
  const checks = [...(context.timestamps || []), ...(feed?.providerAt ? [{ id: 'provider-tick', value: feed.providerAt, unit: 'milliseconds' }] : []), ...(chart?.lastCandleAt ? [{ id: 'chart-last-candle', value: chart.lastCandleAt, unit: 'seconds' }] : []), ...(chart?.fetchedAt ? [{ id: 'chart-fetched', value: chart.fetchedAt, unit: 'milliseconds' }] : [])];
  for (const t of checks) if (timestamp(t.value, t.unit, now).status === 'invalid') add('invalid_timestamp_' + t.id, 'warning', 'Data / timestamp', `Invalid timestamp: ${t.id}.`, 'The supplied timestamp could not be parsed, is implausibly old, or is in the future.', 'Verify the provider timestamp units and timezone; reject invalid timestamps without substituting a local clock value.', 'A known valid timestamp must pass; malformed and future values must be rejected.', 'browser');
  if (context.pageBuild && backend.release?.id && context.pageBuild !== backend.release.id) add('deployment_mismatch', 'warning', 'Build / deployment', 'The page and backend build IDs differ.', `Page ${context.pageBuild}; manifest ${backend.release.id}.`, 'Check the release manifest and refresh after confirming the intended build; do not redeploy automatically.', 'Page metadata and /build.json must report the same content-addressed ID.', 'browser+backend');
  if (backend.release?.status === 'UNAVAILABLE') add('build_metadata_missing', 'info', 'Build / deployment', 'Build metadata is unavailable.', 'No valid release manifest was available to this runtime.', 'Run the normal build and inspect /build.json; do not infer release identity from an arbitrary timestamp.', 'GET /build.json returns a valid ID, version, Git revision and source timestamp.');
  if (runtime === 'cloudflare-readonly' && backend.deploymentSha === null) add('deployment_sha_missing', 'info', 'Build / deployment', 'The Cloudflare deployment SHA is not available.', 'The Worker did not receive a verified AURUM_DEPLOY_SHA value; content build identity remains separate.', 'Check the reviewed staging workflow and its deployment SHA configuration without changing production.', 'The staging verification step reports the full deployment SHA alongside the content ID.');
  if (backend.logs?.errors > 0) add('backend_log_failures', 'warning', 'Backend / logs', 'Recent backend failures were recorded.', `${backend.logs.errors} redacted error event(s) in ${backend.logs.windowMinutes || 15} minute(s).`, 'Review the aggregate categories and the owner-only log; never expose raw logs or credentials.', 'After remediation, a fresh observation window has no repeated failure events.');
  if (!feed && !chart) add('browser_data_unobserved', 'info', 'Market data / observation', 'No browser market data snapshot was supplied.', 'The backend cannot infer browser feed or chart state from an API health response.', 'Open the relevant chart or System Health and run System Doctor again.', 'The browser context includes explicit feed or chart observations; missing remains labelled, never simulated.', 'browser');
  return findings.sort((a, b) => SEVERITY[b.severity] - SEVERITY[a.severity] || a.id.localeCompare(b.id));
}

export function snapshot({ runtime, config = {}, backend = {}, context = {}, now = Date.now() } = {}) {
  const browser = validateContext(context, [config.key]);
  return {
    schema: 'chartgpt-diagnostics-v1', observedAt: new Date(now).toISOString(), runtime,
    application: { ok: flag(backend.application?.ok), source: flag(backend.application?.ok) === null ? 'unobserved' : 'backend' },
    provider: providerView(backend.provider || { state: 'unobserved', source: 'backend', detail: 'No provider probe is performed by ChartGPT.' }),
    release: projectBuildIdentity(backend.release), deploymentSha: typeof backend.deploymentSha === 'string' && /^[a-f0-9]{40}$/.test(backend.deploymentSha) ? backend.deploymentSha : null,
    logs: logView(backend.logs || { available: false, reason: 'No redacted backend log summary is available in this runtime.' }),
    browser, findings: diagnose({ runtime, config, backend, context: browser, now })
  };
}

export function searchDocs(query) {
  const words = clean(query, 120).toLowerCase().split(/[^a-z0-9]+/).filter((x) => x.length > 1);
  return CHART_DOCS.map((doc) => ({ doc, score: words.reduce((s, w) => s + (doc.tags.includes(w) ? 3 : 0) + (doc.title.toLowerCase().includes(w) ? 2 : 0) + (doc.text.toLowerCase().includes(w) ? 1 : 0), 0) }))
    .filter((r) => r.score > 0).sort((a, b) => b.score - a.score).slice(0, 3).map(({ doc }) => ({ id: doc.id, title: doc.title, text: doc.text }));
}
