import { INDICATORS, INDICATOR_ALIASES, logView, providerView, searchDocs, snapshot } from './diagnostics.js';
import { projectBuildIdentity } from '../buildidentitymodel.js';
import { fail, validateToolArgs } from './validation.js';
import { INSTRUMENTS, resolveSymbolInput } from '../symbols.js';

const definitions = [
  ['get_application_health', 'Read application/API health only; does not probe external services.'],
  ['get_provider_status', 'Read known public/provider status and configuration presence only; never authenticates or connects.'],
  ['get_data_freshness', 'Read browser-reported feed and chart freshness/timestamps; unobserved data stays unknown.'],
  ['get_chart_metadata', 'Read approved chart and indicator metadata/explanations; no prices or execution.'],
  ['search_app_docs', 'Search only bundled application documentation. No arbitrary URL or filesystem access.'],
  ['get_frontend_errors', 'Read bounded sanitized browser-reported frontend errors and health states.'],
  ['get_backend_log_summary', 'Read aggregate redacted backend events only; never raw logs, requests or credentials.'],
  ['get_build_metadata', 'Read public release/build identity and deployment metadata only.'],
  ['run_system_diagnostics', 'Run deterministic read-only System Doctor checks and return evidence, severity and software remediation.']
];
const properties = (name) => name === 'get_chart_metadata' ? { symbol: { type: ['string','null'], description: 'Known app symbol, e.g. EUR/USD or XAUUSD; null when not requested.' }, indicator: { type: ['string','null'], description: 'Known chart indicator name, e.g. RSI or EMA; null when not requested.' } } : name === 'search_app_docs' ? { query: { type: 'string', description: 'Short documentation search phrase.' } } : {};
const required = (name) => name === 'search_app_docs' ? ['query'] : name === 'get_chart_metadata' ? ['symbol','indicator'] : [];
export const TOOL_NAMES = Object.freeze(definitions.map(([name]) => name));
export const TOOL_DEFINITIONS = Object.freeze(definitions.map(([name, description]) => ({ type: 'function', name, description, strict: true, parameters: { type: 'object', properties: properties(name), required: required(name), additionalProperties: false } })));

function indicatorMetadata(raw) {
  if (!raw) return Object.entries(INDICATORS).map(([id, explanation]) => ({ id, explanation }));
  const key = raw.trim().toUpperCase();
  const alias = INDICATOR_ALIASES[raw.trim().toLowerCase()];
  const found = Object.hasOwn(INDICATORS, key) ? key : alias;
  return found ? [{ id: found, explanation: INDICATORS[found] }] : [];
}
export async function runTool(name, rawArgs, state) {
  if (!TOOL_NAMES.includes(name)) throw fail('tool_not_allowed', 403, 'This tool is not approved.');
  const args = validateToolArgs(name, rawArgs || {});
  const backend = state.backend || {}, context = state.context || {};
  switch (name) {
    case 'get_application_health': return { ok: typeof backend.application?.ok === 'boolean' ? backend.application.ok : null, runtime: state.runtime, source: typeof backend.application?.ok === 'boolean' ? 'backend' : 'unobserved', note: 'API reachability does not prove provider or broker connectivity.' };
    case 'get_provider_status': return providerView(backend.provider || { state: 'unobserved', source: 'backend', detail: 'No provider probe is performed by ChartGPT.' });
    case 'get_data_freshness': return { source: 'browser-reported', feed: context.feed || null, chart: context.chart || null, timestamps: context.timestamps || [], note: 'No browser snapshot is not a provider failure; ChartGPT never opens a market connection.' };
    case 'get_chart_metadata': {
      const symbol = args.symbol ? resolveSymbolInput(args.symbol) : null;
      const instrument = symbol ? INSTRUMENTS.find((i) => i.s === symbol) : null;
      return { symbol: instrument ? { symbol: instrument.s, name: instrument.n, category: instrument.c, publicCandles: Boolean(instrument.deriv), digits: instrument.d } : args.symbol ? null : undefined, indicators: indicatorMetadata(args.indicator), note: 'Metadata only. No live price or order data is read.' };
    }
    case 'search_app_docs': return { results: searchDocs(args.query), source: 'bundled documentation' };
    case 'get_frontend_errors': return { source: 'browser-reported', errors: context.frontend?.errors || [], health: context.frontend?.health || [] };
    case 'get_backend_log_summary': return logView(backend.logs || { available: false, reason: 'No redacted backend log summary is available in this runtime.' });
    case 'get_build_metadata': return { release: projectBuildIdentity(backend.release), deploymentSha: typeof backend.deploymentSha === 'string' && /^[a-f0-9]{40}$/.test(backend.deploymentSha) ? backend.deploymentSha : null, pageBuild: context.pageBuild || null, note: 'Content build ID and deployment SHA are separate identities.' };
    case 'run_system_diagnostics': return snapshot({ runtime: state.runtime, config: state.config, backend, context, now: state.now });
    default: throw fail('tool_not_allowed', 403, 'This tool is not approved.');
  }
}
