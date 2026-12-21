/*
 * Manual Trading Centre — shared types.
 *
 * Every broker fact here comes from the existing local Exness MT5 bridge
 * (src/bridge.js → bridge/mt5_bridge.py). A missing fact is null and is shown
 * as unavailable; nothing is estimated in its place except where a label says
 * "estimate" (frontend figures are previews; the bridge re-checks everything).
 */
import type { ChartBar, ChartTf, EngineTf, TfAnalysis } from '../command/types.ts';
import type { CatalogueEntry } from '../command/universe.ts';

export type { ChartBar, ChartTf, EngineTf, TfAnalysis, CatalogueEntry };

export type Side = 'BUY' | 'SELL';
export type OrderType = 'MARKET' | 'BUY_LIMIT' | 'SELL_LIMIT' | 'BUY_STOP' | 'SELL_STOP';
export const PENDING_TYPES: readonly OrderType[] = ['BUY_LIMIT', 'SELL_LIMIT', 'BUY_STOP', 'SELL_STOP'];
export type Environment = 'demo' | 'real';
export type Category = 'Forex' | 'Metals' | 'Indices' | 'Commodities' | 'Crypto';

/** Broker contract specification of one symbol, as the bridge reports it. */
export interface SymbolSpec {
  readonly brokerSymbol: string | null;
  readonly digits: number | null;
  readonly point: number | null;
  readonly tickSize: number | null;
  readonly tickValue: number | null;
  readonly tickValueLoss: number | null;
  readonly contractSize: number | null;
  readonly volumeMin: number | null;
  readonly volumeMax: number | null;
  readonly volumeStep: number | null;
  readonly stopsLevel: number | null;
  readonly freezeLevel: number | null;
  readonly expirationMode: number | null;
  readonly tradeMode: number | null;
  readonly currencyProfit: string | null;
  readonly currencyMargin: string | null;
}

export interface MarketQuote {
  readonly bid: number | null;
  readonly ask: number | null;
  /** Tick time, epoch ms. */
  readonly at: number;
  readonly dayHigh: number | null;
  readonly dayLow: number | null;
  readonly changePct: number | null;
  readonly source: 'bridge' | 'feed' | 'none';
}

export type MarketStatus = 'LIVE' | 'STALE' | 'CLOSED' | 'UNAVAILABLE' | 'NOT_OFFERED' | 'NO_BRIDGE';

export interface WatchRow {
  readonly display: string;
  /** App catalogue symbol ("EUR/USD"), or null when the app has no public provider. */
  readonly appSymbol: string | null;
  /** Symbol requested from the bridge (it resolves the broker's own name, e.g. EURUSDm). */
  readonly bridgeSymbol: string;
  readonly name: string;
  readonly category: Category;
  readonly digits: number;
  readonly quote: MarketQuote;
  readonly spec: SymbolSpec | null;
  readonly status: MarketStatus;
  readonly detail: string;
}

export interface AccountFacts {
  readonly environment: Environment | null;
  readonly demo: boolean | null;
  readonly currency: string | null;
  readonly accountMasked: string | null;
  readonly server: string | null;
  readonly broker: string;
  readonly balance: number | null;
  readonly equity: number | null;
  readonly margin: number | null;
  readonly freeMargin: number | null;
  readonly marginLevel: number | null;
  readonly floating: number | null;
  readonly dailyRealized: number | null;
  readonly leverage: number | null;
  readonly openPositions: number | null;
  readonly pendingOrders: number | null;
  readonly bindingKey: string | null;
  readonly feeConfigured: boolean;
  readonly entryPolicy: string | null;
  readonly emergencyStopped: boolean;
  /** Epoch ms of the broker snapshot. */
  readonly at: number | null;
  readonly verifiedAt: number | null;
}

export interface LocalCapability {
  readonly version: string;
  readonly environments: readonly Environment[];
  readonly actions: readonly string[];
  readonly orderTypes: readonly string[];
  readonly maxLotsPerOrder: number;
  readonly maxRiskPct: number;
  readonly maxDailyLossPct: number;
  readonly maxOpenPositions: number;
  /** DEMO-only manual position limit (Sniper "Max open positions", 1-10); absent/1 = one position. */
  readonly demoMaxOpenPositions?: number;
  /** True once the owner has set the risk per trade in the bridge (bridge/ownerlimits.py, 18 Dec 2026). */
  readonly riskOwnerSet?: boolean;
}

export interface ConnectionFacts {
  /** Bridge transport state from src/bridge.js. */
  readonly bridge: 'not_running' | 'connecting' | 'connected' | 'error' | string;
  readonly brokerType: string | null;
  readonly hosted: boolean;
  readonly localApp: boolean;
  readonly capability: LocalCapability | null;
  readonly snapshotFailed: boolean;
}

export interface Position {
  readonly ticket: number;
  readonly symbol: string;
  readonly side: Side;
  readonly volume: number;
  readonly entry: number;
  readonly current: number | null;
  readonly sl: number | null;
  readonly tp: number | null;
  readonly profit: number | null;
  readonly swap: number | null;
  readonly commission: number | null;
  readonly netProfit: number | null;
  readonly openedAt: number | null;
  readonly magic: number | null;
  readonly comment: string;
  /** Broker fee (MT5 deal fees); null when the bridge could not verify the costs. */
  readonly fee?: number | null;
  /** True when the bridge verified commission/fee from the entry deals (net P/L is exact). */
  readonly costsVerified?: boolean;
  /** Bridge account key the row was read for (account isolation check). */
  readonly accountKey?: string | null;
}

export interface PendingOrder {
  readonly ticket: number;
  readonly symbol: string;
  readonly type: OrderType | string;
  readonly side: Side;
  readonly volume: number;
  readonly price: number;
  readonly sl: number | null;
  readonly tp: number | null;
  readonly setupAt: number | null;
  readonly expiresAt: number | null;
  readonly comment: string;
  /** MT5 ORDER_STATE_* name (PLACED, PARTIAL, STARTED, REQUEST_*); null when the bridge did not report it. */
  readonly state?: string | null;
  /** Originally requested volume (a partial fill leaves volume < volumeInitial). */
  readonly volumeInitial?: number | null;
}

export interface Deal {
  readonly deal: number;
  readonly order: number;
  readonly positionId: number;
  readonly symbol: string;
  readonly side: string;
  readonly entry: 'IN' | 'OUT' | 'INOUT' | string;
  readonly volume: number;
  readonly price: number;
  readonly profit: number;
  readonly commission: number;
  readonly swap: number;
  readonly fee: number;
  readonly net: number;
  readonly at: number;
  readonly comment: string;
  /** MT5 DEAL_REASON_* code as reported (string form); '' when absent. */
  readonly reason?: string;
  /** True when the bridge folded this position's entry-deal costs into this exit deal. */
  readonly entryCostsIncluded?: boolean;
}

/**
 * The shared broker book (src/portfolio): ONE broker sync for positions, pending orders and deals.
 * When provided, the Manual Trading Centre reads its book from here instead of polling on its own.
 */
export interface SharedBook {
  readonly lists: () => { readonly positions: Listed<Position>; readonly pending: Listed<PendingOrder>; readonly deals: Listed<Deal> };
  readonly sync: (force: boolean) => Promise<void>;
  readonly loadDeals: (days: number) => Promise<void>;
  readonly subscribe: (fn: () => void) => () => void;
}

export interface Listed<T> {
  readonly items: readonly T[];
  readonly state: 'idle' | 'loading' | 'ready' | 'failed' | 'unavailable';
  readonly at: number | null;
  readonly error: string;
}

export type ExpiryMode = 'GTC' | 'TODAY' | 'CUSTOM';
export type TpChoice = 'TP1' | 'TP2' | 'TP3';

export interface Ticket {
  readonly side: Side;
  readonly type: 'MARKET' | 'LIMIT' | 'STOP';
  readonly entry: string;
  readonly lots: string;
  readonly sl: string;
  readonly tp1: string;
  readonly tp2: string;
  readonly tp3: string;
  readonly tpChoice: TpChoice;
  readonly expiry: ExpiryMode;
  readonly expiryAt: string;
  readonly comment: string;
  readonly riskPreset: number | 'custom';
  readonly customRisk: string;
}

export interface RiskSettings {
  /** Trader's own daily loss warning, % of equity (the bridge hard cap is separate). */
  readonly dailyLossPct: number;
  /** Trader's own lot warning (the bridge hard cap is separate). */
  readonly maxLots: number;
  readonly defaultRiskPct: number;
  readonly confirmDemo: boolean;
}

export type FlowKind = 'order' | 'pending' | 'modify' | 'modify_pending' | 'partial_close' | 'close' | 'cancel_pending';
export type FlowStage = 'previewing' | 'review' | 'submitting' | 'acknowledged' | 'confirmed' | 'failed' | 'cancelled';

export interface Flow {
  readonly id: string;
  readonly kind: FlowKind;
  readonly stage: FlowStage;
  readonly environment: Environment;
  readonly symbol: string;
  readonly title: string;
  /** Human-readable facts of the exact request under review. */
  readonly lines: readonly { readonly label: string; readonly value: string; readonly tone?: 'good' | 'bad' | 'warn' | undefined }[];
  readonly previewId: string | null;
  readonly intentId: string | null;
  readonly expiresAt: number | null;
  readonly message: string;
  readonly liveAck: boolean;
  readonly request: Readonly<Record<string, unknown>>;
  /** Required margin the broker computed for the previewed order (order_calc_margin), when known. */
  readonly brokerMargin?: number | null;
}

export type ExecStatus = 'PREVIEWED' | 'SENT' | 'ACKNOWLEDGED' | 'BROKER_CONFIRMED' | 'REJECTED' | 'UNKNOWN' | 'CANCELLED' | 'UNVERIFIED';

export interface ExecRecord {
  readonly id: string;
  readonly at: number;
  readonly kind: FlowKind;
  readonly environment: Environment;
  readonly symbol: string;
  readonly requestId: string;
  readonly status: ExecStatus;
  readonly latencyMs: number | null;
  readonly slippage: number | null;
  readonly ticket: number | null;
  readonly message: string;
}

export interface AuditEntry {
  readonly at: number;
  readonly user: string;
  readonly mode: string;
  readonly account: string;
  readonly symbol: string;
  readonly action: string;
  readonly requestId: string;
  readonly brokerResponse: string;
  readonly status: string;
}

export type BottomTab = 'positions' | 'pending' | 'history' | 'risk' | 'execution' | 'audit';
export type MobileTab = 'markets' | 'chart' | 'order' | 'book';
