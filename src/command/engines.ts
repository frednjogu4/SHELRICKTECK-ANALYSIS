/*
 * Phase 3D — one labelled "house" decision.
 *
 * The app runs several signal engines. Exactly one is the HOUSE decision: S1, the shared scan
 * engine (server/lib/analyzer.js runDeterministicAnalysis + localDecision, engine id
 * gold-card-technical-mtf-v1). It feeds the Overview, Market Scanner, Watchlist, Signal Analyzer,
 * Best Pick, the Exness automation and the Sniper DEMO desk; it is the only engine whose BUY/SELL
 * can lead to an order (Sniper DEMO / owner-enabled automation).
 *
 * Every other engine is a METHOD-SPECIFIC view: a documented, different method or timeframe set
 * that may disagree with the house decision on the same symbol. Those views never trigger orders.
 */
export const HOUSE_ENGINE_ID = 'gold-card-technical-mtf-v1';

export interface EngineInfo {
  readonly id: string;
  readonly short: string;
  readonly name: string;
  readonly role: 'house' | 'method';
  readonly method: string;
  readonly where: string;
}

export const ENGINES: readonly EngineInfo[] = [
  { id: HOUSE_ENGINE_ID, short: 'S1', name: 'House decision', role: 'house', method: 'Deterministic multi-timeframe technicals (M1/M5/H1, 2-of-3 confirmation) on closed candles', where: 'Overview · Market Scanner · Watchlist · Signal Analyzer · Sniper DEMO desk · Exness automation' },
  { id: 'strategy-builder', short: 'S2·SB', name: 'Strategy Builder / Strength Matrix', role: 'method', method: 'User-configured rule strategy and strength scoring', where: 'Gold Strategy · Sniper Entry matrix' },
  { id: 'market-state', short: 'S2·MS', name: 'Market State', role: 'method', method: 'Weighted D1→M1 alignment (M1 never outweighs the higher timeframes)', where: 'Market state' },
  { id: 'pro-scalper', short: 'S2·PS', name: 'Pro Scalper', role: 'method', method: 'Short-timeframe scalping confluence (analysis / simulation only)', where: 'Pro Scalper' },
  { id: 'paper-signals', short: 'S2·PA', name: 'Paper automation', role: 'method', method: 'Simulation signals for the paper account', where: 'Paper trading' },
  { id: 'intel-technical', short: 'S2·IN', name: 'Intelligence technicals', role: 'method', method: 'Report-level technical summary', where: 'Intelligence' },
  { id: 'sniper-signal-runtime', short: 'S2·SA', name: 'Sniper Alerts runtime', role: 'method', method: 'Alert lifecycle on watched markets', where: 'Sniper Alerts' },
  { id: 'chartdesk-smc', short: 'S2·SMC', name: 'Chart Desk SMC', role: 'method', method: 'Structure (BOS / CHoCH), liquidity and order blocks', where: 'Chart Desk' },
  { id: 'supervisor', short: 'S2·SV', name: 'Supervisor', role: 'method', method: 'Second-opinion review of a setup', where: 'Supervisor review' }
];

export const HOUSE_ENGINE: EngineInfo = ENGINES[0] as EngineInfo;
export const houseLabel = (): string => 'House decision · S1 · ' + HOUSE_ENGINE_ID;
export function engineInfo(id: string): EngineInfo | null { return ENGINES.find(e => e.id === id) ?? null; }
export function engineLabel(id: string): string {
  const e = engineInfo(id);
  if (!e) return 'Unlabelled engine (' + id + ') · not the house decision';
  return e.role === 'house' ? houseLabel() : 'Method-specific view · ' + e.name + ' · not the house decision';
}
