/*
 * Sniper Alert Centre — shared types.
 *
 * An alert is a traceable record of something one of the application's engines
 * reported. Signal alerts come from the durable server engine
 * (/api/sniper/signals, closed-candle breakout strategy) or from the browser
 * Sniper monitor (the existing multi-timeframe scan of the selected markets).
 * Warnings come from real health checks (engine status, price feed, broker
 * bridge, economic calendar). Nothing here can place, modify or close an order.
 */

export type AlertStatus =
  | 'NEW' | 'DEVELOPING' | 'CONFIRMED' | 'WAITING'
  | 'INVALIDATED' | 'EXPIRED' | 'COMPLETED' | 'UNVERIFIABLE'
  | 'ACTIVE' | 'RESOLVED'
  | 'ARCHIVED';

/** What the latest event of an alert reports; the twelve kinds of the brief. */
export type AlertKind =
  | 'NEW_SIGNAL' | 'DEVELOPING' | 'CONFIRMED' | 'ENTRY_ZONE' | 'TARGET' | 'STOP'
  | 'INVALIDATED' | 'EXPIRED' | 'VOLATILITY' | 'NEWS' | 'BROKER' | 'SYSTEM';

export type EventType =
  | 'CREATED' | 'DEVELOPING' | 'CONFIRMED' | 'WAITING' | 'ENTRY_ZONE' | 'TARGET_REACHED' | 'STOP_REACHED'
  | 'INVALIDATED' | 'EXPIRED' | 'COMPLETED' | 'UNVERIFIABLE' | 'SUPERSEDED'
  | 'RAISED' | 'RESOLVED' | 'ARCHIVED';

export type Origin = 'durable' | 'browser' | 'system' | 'demo';
export type Category = 'signal' | 'setup' | 'system' | 'data' | 'broker' | 'news' | 'volatility';
export type Direction = 'BUY' | 'SELL' | 'WAIT' | 'NEUTRAL';
export type Timeframe = 'M1' | 'M5' | 'M15' | 'M30' | 'H1' | 'H4' | 'D1';
export type AssetClass = 'forex' | 'metals' | 'indices' | 'crypto' | 'stocks' | 'commodities' | 'synthetics' | 'other';

export interface AlertEvent {
  readonly seq: number;
  readonly at: number;
  readonly from: AlertStatus | null;
  readonly to: AlertStatus;
  readonly type: EventType;
  readonly explanation: string;
  /** Who wrote it: the engine (server revision / scan result), the centre (expiry policy, health check) or the user. */
  readonly by: 'engine' | 'centre' | 'user';
  /** Durable engine: the revision number of the stored signal record. */
  readonly revision?: number | undefined;
  /** Time the event takes effect when it differs from when it was recorded (expiry). */
  readonly effectiveAt?: number | undefined;
  readonly level?: { readonly name: string; readonly value: number; readonly price: number | null } | undefined;
}

export interface Levels {
  readonly entry: number | null;
  readonly stop: number | null;
  readonly tp1: number | null;
  readonly tp2: number | null;
}

/** Durable engine evidence as stored on the signal (see server/lib/snipersignalstrategy.js). */
export interface DurableReadings {
  readonly observedAt?: number;
  readonly price?: number | null;
  readonly rsi?: number | null;
  readonly macd?: { readonly line: number | null; readonly signal: number | null; readonly histogram: number | null } | null;
  readonly bollinger?: { readonly upper: number | null; readonly mid: number | null; readonly lower: number | null } | null;
  readonly ema20?: number | null;
  readonly ema50?: number | null;
  readonly ema200?: number | null;
  readonly atr?: number | null;
  readonly breakout?: { readonly previousHigh: number | null; readonly previousLow: number | null; readonly close: number | null; readonly open: number | null } | null;
  readonly swing?: { readonly high: number | null; readonly low: number | null; readonly bars: number } | null;
  readonly volume?: number | null;
}

export interface Evidence {
  readonly engine: 'durable' | 'browser' | 'health' | 'demo';
  readonly trend?: string | null | undefined;
  readonly biasScore?: number | null | undefined;
  readonly breakoutConfirmed?: boolean | undefined;
  readonly closedCandles?: number | null | undefined;
  readonly readings?: DurableReadings | null | undefined;
  /** Browser scan: the per-timeframe votes as returned, e.g. "1m +3 BUY · 5m +2 BUY · 1h -1 WAIT". */
  readonly votes?: string | null | undefined;
  readonly waitReason?: string | null | undefined;
  readonly filter?: { readonly minConfidence: number; readonly rrOk: boolean | null; readonly met: boolean } | undefined;
  readonly news?: string | null | undefined;
  readonly spread?: string | null | undefined;
  readonly observedAt?: number | null | undefined;
  readonly notice?: string | null | undefined;
}

export interface Alert {
  readonly id: string;
  readonly signalId: string | null;
  readonly version: number;
  readonly lineage: string;
  readonly origin: Origin;
  readonly category: Category;
  readonly instrument: string;
  readonly assetClass: AssetClass;
  readonly direction: Direction | null;
  /** Display timeframe as the engine names it (e.g. "M15", or "MTF M1/M5/H1"). */
  readonly timeframe: string;
  /** The timeframes the reading used, for filtering. */
  readonly frames: readonly Timeframe[];
  readonly confidence: number | null;
  readonly confidenceSource: string | null;
  readonly status: AlertStatus;
  readonly kind: AlertKind;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly expiresAt: number | null;
  readonly expiryPolicy: string;
  readonly sourceEngine: string;
  readonly engineVersion: string;
  readonly dataSource: string;
  readonly title: string;
  readonly explanation: string;
  readonly levels: Levels | null;
  readonly rr: number | null;
  readonly evidence: Evidence;
  readonly events: readonly AlertEvent[];
  /** Key that identifies "the same condition" for warnings (one open warning per key). */
  readonly key: string;
  readonly severity: 'info' | 'warning' | 'critical';
  readonly demo?: boolean | undefined;
  /** Durable: the engine's raw status (ACTIVE, TP1_OBSERVED, AMBIGUOUS …), shown for traceability. */
  readonly engineStatus?: string | undefined;
  readonly engineReason?: string | undefined;
}

export type NotifyCategory =
  | 'new_signal' | 'confirmation' | 'invalidation' | 'expiry' | 'developing' | 'levels'
  | 'volatility' | 'news' | 'data_disconnected' | 'engine_failure';

export type Channel = 'inApp' | 'browser' | 'sound' | 'email' | 'telegram';

export interface DeliveryRecord {
  readonly id: string;
  readonly alertId: string;
  readonly eventSeq: number;
  readonly channel: Channel;
  readonly title: string;
  readonly at: number;
  /** delivered: the app showed it / played it. shown: the browser reported it displayed (onshow). pending: handed to the browser, no confirmation yet. */
  status: 'delivered' | 'shown' | 'pending' | 'failed' | 'suppressed';
  deliveredAt: number | null;
  failureReason: string | null;
}

export interface Preferences {
  readonly v: 1;
  readonly categories: Readonly<Record<NotifyCategory, boolean>>;
  readonly channels: { readonly inApp: boolean; readonly browser: boolean; readonly sound: boolean };
  /** Empty = all. */
  readonly markets: readonly AssetClass[];
  readonly timeframes: readonly Timeframe[];
  readonly kinds: readonly AlertKind[];
  readonly maxPerMinute: number;
  readonly demo: boolean;
  readonly pageSize: number;
  readonly updatedAt: number;
}

export const STATUS_LABEL: Readonly<Record<AlertStatus, string>> = {
  NEW: 'New', DEVELOPING: 'Developing', CONFIRMED: 'Confirmed', WAITING: 'Waiting',
  INVALIDATED: 'Invalidated', EXPIRED: 'Expired', COMPLETED: 'Target reached', UNVERIFIABLE: 'Unverifiable',
  ACTIVE: 'Active warning', RESOLVED: 'Resolved', ARCHIVED: 'Archived'
};

export const STATUS_HELP: Readonly<Record<AlertStatus, string>> = {
  NEW: 'Just recorded; not yet classified by the engine.',
  DEVELOPING: 'The engine reads a direction, but the setup has not met the confirmation rules.',
  CONFIRMED: 'The engine confirmed the setup under its own rules. Analysis only — not an instruction to trade.',
  WAITING: 'The engine went back to WAIT before the setup was confirmed.',
  INVALIDATED: 'An invalidation condition occurred (stop reference reached, direction changed, filters no longer met, or superseded).',
  EXPIRED: 'The signal lifetime set by its expiry policy has ended. It is never shown as fresh.',
  COMPLETED: 'The final target reference was reached in simulated, closed-candle monitoring. Not a fill or a profit.',
  UNVERIFIABLE: 'The outcome cannot be decided from the data (history gap, or stop and target in the same candle). Nothing is inferred.',
  ACTIVE: 'The warning condition is present now.',
  RESOLVED: 'The warning condition has cleared.',
  ARCHIVED: 'Kept for audit; hidden from the default view.'
};

export const KIND_LABEL: Readonly<Record<AlertKind, string>> = {
  NEW_SIGNAL: 'New signal', DEVELOPING: 'Developing setup', CONFIRMED: 'Confirmed analysis', ENTRY_ZONE: 'Entry zone reached',
  TARGET: 'Target level reached (simulated)', STOP: 'Stop level reached (simulated)', INVALIDATED: 'Signal invalidated',
  EXPIRED: 'Signal expired', VOLATILITY: 'Volatility warning', NEWS: 'News / economic event', BROKER: 'Broker connectivity', SYSTEM: 'App / data provider'
};

export const CATEGORY_LABEL: Readonly<Record<NotifyCategory, string>> = {
  new_signal: 'New signal', confirmation: 'Signal confirmation', invalidation: 'Signal invalidation', expiry: 'Signal expiry',
  developing: 'Developing setup', levels: 'Target / stop level reached (simulated)', volatility: 'Market volatility',
  news: 'Economic event approaching', data_disconnected: 'Market data or broker disconnected', engine_failure: 'Analysis engine failure'
};

export const ASSET_LABEL: Readonly<Record<AssetClass, string>> = {
  forex: 'Forex', metals: 'Metals', indices: 'Indices', crypto: 'Crypto', stocks: 'Stocks', commodities: 'Commodities', synthetics: 'Synthetics', other: 'Other'
};

export const QUICK_MARKETS: readonly AssetClass[] = ['forex', 'metals', 'indices', 'crypto', 'stocks'];
export const TIMEFRAMES: readonly Timeframe[] = ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1'];
export const DIRECTIONS: readonly Direction[] = ['BUY', 'SELL', 'WAIT', 'NEUTRAL'];
export const KINDS: readonly AlertKind[] = ['NEW_SIGNAL', 'DEVELOPING', 'CONFIRMED', 'ENTRY_ZONE', 'TARGET', 'STOP', 'INVALIDATED', 'EXPIRED', 'VOLATILITY', 'NEWS', 'BROKER', 'SYSTEM'];
export const NOTIFY_CATEGORIES: readonly NotifyCategory[] = ['new_signal', 'confirmation', 'invalidation', 'expiry', 'developing', 'levels', 'volatility', 'news', 'data_disconnected', 'engine_failure'];

export const STORAGE_KEYS = {
  ledger: 'shelricktech-sniper-alerts-v1',
  prefs: 'shelricktech-sniper-alerts-prefs-v1'
} as const;

export const INFORMATIONAL = 'Informational analysis only — not an order, not a trade instruction.';
