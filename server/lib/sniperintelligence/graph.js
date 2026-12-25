import { SIGNAL_KINDS, clean, direction, finite, timestamp } from './contract.js';

const relationKey = (from,to) => `${from}>${to}`;
const evidenceKey = (source, item) => clean(item.evidenceId,160) || `${source.instrument||source.id}|${source.timeframe||''}|${source.kind}|${item.timestamp}|${JSON.stringify(item.value ?? null)}|${item.direction || ''}`;
const groupOf = source => clean(source.correlationGroup,100) || source.id;
const reliability = value => finite(value) && value >= 0 && value <= 1 ? value : 0;

/** Configurable, measured graph. A template is not an active signal until it has a fresh observation. */
export function createSignalGraph({ now = Date.now, maxAgeMs = 300000, maxSources = 2000, maxRelationships = 20000 } = {}) {
  const sources = new Map(), relations = new Map();
  function registerSource(source) {
    if (!source || !clean(source.id,160) || !SIGNAL_KINDS.includes(source.kind)) return false;
    if (sources.size >= maxSources && !sources.has(source.id)) return false;
    const existing = sources.get(source.id);
    sources.set(source.id, { id: clean(source.id,160), kind: source.kind, instrument: clean(source.instrument,48) || null, timeframe: clean(source.timeframe,12) || null,
      strategy: clean(source.strategy,48) || existing?.strategy || null, agent: clean(source.agent,48) || existing?.agent || null, correlationGroup: clean(source.correlationGroup,100) || existing?.correlationGroup || null,
      provider: clean(source.provider,80) || existing?.provider || null, weight: finite(source.weight) ? Math.max(0,Math.min(1,source.weight)) : existing?.weight ?? 1,
      maxAgeMs: finite(source.maxAgeMs) && source.maxAgeMs > 0 ? source.maxAgeMs : existing?.maxAgeMs ?? maxAgeMs, latest: existing?.latest || null });
    return true;
  }
  function relate(from,to,options = {}) {
    if (!sources.has(from) || !sources.has(to) || from === to) return false;
    const key = relationKey(from,to);
    if (!relations.has(key) && relations.size >= maxRelationships) return false;
    relations.set(key,{ id:key, from, to, weight: finite(options.weight) ? Math.max(0,Math.min(1,options.weight)) : 1,
      dependency: clean(options.dependency,48) || 'evidence', enabled: options.enabled !== false });
    return true;
  }
  function observe(id, observation = {}) {
    const source = sources.get(id); if (!source) return false;
    const at = timestamp(observation.timestamp ?? observation.at);
    if (at === null || at > now()+1000) return false;
    const item = { timestamp: at, value: observation.value ?? null, direction: direction(observation.direction), reliability: reliability(observation.reliability),
      evidenceId: clean(observation.evidenceId,160) || null, note: clean(observation.note,240) || null, verified: observation.verified === true };
    if (source.latest && item.timestamp < source.latest.timestamp) return false;
    source.latest = { ...item, key: evidenceKey(source,item) }; return true;
  }
  const active = source => !!source.latest && source.latest.verified && source.latest.timestamp <= now()+1000 && now()-source.latest.timestamp <= source.maxAgeMs && source.latest.reliability > 0 && source.weight > 0;
  function snapshot() {
    const rows = [...sources.values()], edges = [...relations.values()];
    return { schema:'sniper-signal-graph-v1', referenceTarget:12600, referenceIsNotActiveCount:true,
      configuredSources:rows.length, activeSources:rows.filter(active).length, configuredRelationships:edges.length,
      activeRelationships:edges.filter(e=>e.enabled&&e.weight>0&&active(sources.get(e.from))&&active(sources.get(e.to))).length,
      staleSources:rows.filter(s=>s.latest&&!active(s)).map(s=>s.id), unobservedSources:rows.filter(s=>!s.latest).map(s=>s.id),
      sources:rows.map(s=>({ ...s, active:active(s), stale:!!s.latest&&!active(s) })), relationships:edges,
      correlationPolicy:'One independent confirmation per correlation group; duplicate evidence is counted once; stale evidence never confirms.' };
  }
  function contributions(ids = null) {
    const selected = ids ? [...new Set(ids)].map(id=>sources.get(id)).filter(Boolean) : [...sources.values()];
    const seen = new Map(), groups = new Map(), items = [];
    for (const source of selected) {
      if (!active(source) || !source.latest) continue;
      const key = source.latest.key, group = groupOf(source), effective = source.weight * source.latest.reliability;
      const item = { source:source.id, kind:source.kind, instrument:source.instrument, timeframe:source.timeframe, family:group,
        timestamp:source.latest.timestamp, direction:source.latest.direction, weight:source.weight, reliability:source.latest.reliability,
        effectiveWeight:effective, evidenceId:source.latest.evidenceId, duplicateOf:null, independent:false };
      if (seen.has(key)) { item.duplicateOf=seen.get(key); items.push(item); continue; }
      seen.set(key,source.id);
      const prior = groups.get(group);
      if (!prior || effective>prior.effectiveWeight) { if (prior) prior.independent=false; groups.set(group,item); item.independent=true; }
      items.push(item);
    }
    const directions = [...new Set(items.filter(i=>i.independent&&i.direction).map(i=>i.direction))];
    return { contributions:items, independentConfirmations:items.filter(i=>i.independent&&i.direction).length,
      conflicting:directions.includes('BUY')&&directions.includes('SELL'), directions, duplicates:items.filter(i=>i.duplicateOf).length };
  }
  return { registerSource, relate, observe, snapshot, contributions, sources:()=>[...sources.values()], relationships:()=>[...relations.values()] };
}

export function addInstrumentGraph(graph, symbol, timeframes = ['M15']) {
  const agentIds = ['equity-scout','derivatives-funding','order-book-liquidity','market-structure','opportunity-strategy','risk-supervisor'];
  for (const tf of timeframes) for (const kind of SIGNAL_KINDS.filter(k=>k!=='agent')) {
    graph.registerSource({ id:`${symbol}|${tf}|${kind}`, kind, instrument:symbol, timeframe:tf,
      correlationGroup: ['price','indicators','structure','volatility','mtf'].includes(kind) ? `${symbol}|${tf}|price-derived` : `${symbol}|${tf}|${kind}` });
  }
  for (const agent of agentIds) graph.registerSource({ id:`${symbol}|agent:${agent}`, kind:'agent', instrument:symbol, agent, correlationGroup:`${symbol}|agent:${agent}` });
  for (const tf of timeframes) {
    const id = kind => `${symbol}|${tf}|${kind}`;
    for (const kind of ['indicators','structure','volatility','liquidity','mtf']) graph.relate(id('price'),id(kind),{dependency:'derived'});
    for (const kind of ['indicators','structure','volume','liquidity','mtf','news']) graph.relate(id(kind),`${symbol}|agent:opportunity-strategy`,{dependency:'decision'});
    graph.relate(id('order_book'),`${symbol}|agent:order-book-liquidity`,{dependency:'decision'});
    graph.relate(id('liquidity'),`${symbol}|agent:order-book-liquidity`,{dependency:'decision'});
    graph.relate(id('funding'),`${symbol}|agent:derivatives-funding`,{dependency:'decision'});
    graph.relate(id('open_interest'),`${symbol}|agent:derivatives-funding`,{dependency:'decision'});
    graph.relate(id('news'),`${symbol}|agent:equity-scout`,{dependency:'decision'});
    graph.relate(id('structure'),`${symbol}|agent:market-structure`,{dependency:'decision'});
  }
  for (const agent of agentIds.slice(0,4)) graph.relate(`${symbol}|agent:${agent}`,`${symbol}|agent:opportunity-strategy`,{dependency:'agent'});
  graph.relate(`${symbol}|agent:opportunity-strategy`,`${symbol}|agent:risk-supervisor`,{dependency:'approval'});
}
