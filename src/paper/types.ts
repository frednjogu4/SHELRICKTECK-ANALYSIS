/*
 * Paper simulation — shared types.
 *
 * Everything in src/paper is a SIMULATION: virtual balances, hypothetical
 * scenarios and virtual positions marked against verified market quotes. No
 * type, function or record here can reach a broker, the MT5 bridge's trade
 * commands or any financial account. Simulated results do not predict
 * real-world outcomes.
 */

export const PAPER_ENGINE_VERSION = 'paper-sim-1.0.0';
export const PAPER_LABEL = 'PAPER / DEMO';
export const PAPER_NOTICE = 'Paper simulation only. Virtual balance, hypothetical scenarios and simulated results — no order is sent to any broker, and simulated results do not predict real outcomes.';

export type PaperDir = 'BUY' | 'SELL';
/** WAITING: a scenario that waits for its hypothetical entry level (an addition to the five closing states). */
export type PositionStatus = 'WAITING' | 'OPEN' | 'TARGET_REACHED' | 'INVALIDATED' | 'CLOSED' | 'EXPIRED';
export const FINAL_STATUSES: readonly PositionStatus[] = ['TARGET_REACHED', 'INVALIDATED', 'CLOSED', 'EXPIRED'];
export type Origin = 'MANUAL' | 'AUTOMATION';
export type EntryMode = 'MARKET' | 'LEVEL';
export type QuoteState = 'LIVE' | 'DELAYED' | 'STALE' | 'CLOSED' | 'UNAVAILABLE';

/** One verified market observation used to mark simulated positions. */
export interface PaperQuote {
  readonly symbol: string;
  readonly price: number | null;
  /** Observation time, epoch ms. */
  readonly at: number;
  readonly state: QuoteState;
  readonly provider: string;
}

/** Contract assumptions of one instrument (simulation assumptions, not broker specifications). */
export interface ContractSpec {
  readonly units: number;          /* units per 1.00 lot */
  readonly pip: number;            /* price size of one pip / point used for spread and slippage */
  readonly base: string;
  readonly quote: string;          /* currency of the price */
  readonly digits: number;
  readonly label: string;          /* plain words, shown with every calculation */
}

/** Cost assumptions applied to every simulated fill. */
export interface CostModel {
  readonly spreadPips: number;     /* full spread; half is paid on entry and half on exit */
  readonly slippagePips: number;   /* adverse slippage on each fill */
  readonly commissionPerLot: number; /* USD per lot, round turn, charged at close */
  readonly otherCosts?: number;    /* optional for historical records; fixed USD per round turn, explicitly entered by the Command Centre */
  readonly acknowledged?: boolean; /* Command Centre: explicitly confirmed for this instrument/account scope */
}

/** The assumptions a position was opened with (stored with the record, never re-derived later). */
export interface Assumptions {
  readonly contract: ContractSpec;
  readonly costs: CostModel;
  readonly conversion: string;     /* how quote-currency P/L becomes USD */
  readonly fillModel: string;
  readonly engine: string;
}

export interface ScenarioInput {
  readonly symbol: string;
  readonly timeframe: string;
  readonly dir: PaperDir;
  readonly entryMode: EntryMode;
  readonly entry: number;
  readonly stop: number;
  readonly target: number;
  readonly lots: number;
  readonly description: string;
  readonly evidence: string;
  readonly expiryHours: number;
}

export interface PaperScenario extends ScenarioInput {
  readonly id: string;
  readonly createdAt: number;
  readonly reference: { readonly price: number; readonly at: number; readonly provider: string; readonly state: QuoteState };
  readonly origin: Origin;
  /** Market context captured when the scenario was created (verified facts only). */
  readonly conditions: string;
  readonly signalKey: string | null;
}

export interface PaperPosition {
  readonly id: string;               /* equals the scenario id */
  readonly scenarioId: string;
  readonly symbol: string;
  readonly timeframe: string;
  readonly dir: PaperDir;
  readonly origin: Origin;
  readonly lots: number;
  readonly stop: number;
  readonly target: number;
  readonly createdAt: number;
  readonly expiresAt: number;
  readonly status: PositionStatus;
  /** Simulated entry fill (null while WAITING). */
  readonly entryFill: number | null;
  readonly openedAt: number | null;
  readonly exitFill: number | null;
  readonly closedAt: number | null;
  readonly exitReason: string | null;
  /** Realised simulated P/L in USD after costs (final states only). */
  readonly realised: number | null;
  readonly commission: number;
  readonly assumptions: Assumptions;
}

export interface PositionMark {
  readonly price: number;
  readonly at: number;
  readonly provider: string;
  readonly unrealised: number | null;
  readonly note: string | null;
}

export type PaperEventType =
  | 'LEDGER_CREATED' | 'PORTFOLIO_RESET' | 'SCENARIO_CREATED' | 'POSITION_OPENED' | 'POSITION_CLOSED'
  | 'POSITION_EXPIRED' | 'NOTE_ADDED' | 'DATA_WARNING';

/** Append-only audit record. Each one carries the hash of the previous record. */
export interface PaperEvent {
  readonly seq: number;
  readonly id: string;
  readonly at: number;
  readonly type: PaperEventType;
  readonly epoch: number;
  readonly key: string | null;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly prev: string;
  readonly hash: string;
}

export interface PaperTransaction {
  readonly id: string;
  readonly positionId: string;
  readonly symbol: string;
  readonly kind: 'OPEN' | 'CLOSE';
  readonly dir: PaperDir;
  readonly price: number;
  readonly lots: number;
  readonly at: number;
  readonly amount: number | null;   /* realised USD on CLOSE */
  readonly note: string;
}

export interface PaperPerformance {
  readonly trades: number;
  readonly wins: number;
  readonly losses: number;
  readonly winRate: number | null;
  readonly realised: number;
  readonly avgWin: number | null;
  readonly avgLoss: number | null;
  readonly profitFactor: number | null;
  readonly maxDrawdown: number;       /* USD, from the closed-trade equity curve plus current unrealised */
  readonly maxDrawdownPct: number | null;
  readonly equity: readonly { readonly t: number; readonly v: number }[];
}

export interface PaperPortfolio {
  readonly epoch: number;
  readonly startedAt: number;
  readonly startingBalance: number;
  readonly currency: 'USD';
  readonly balance: number;           /* starting + realised */
  readonly unrealised: number | null; /* null when any open position has no valid mark */
  readonly equity: number | null;
  readonly exposure: number;          /* notional USD of open positions */
  readonly marginReserve: number;     /* risk reserved by open positions (planned loss at stop) */
  readonly available: number;
  readonly openCount: number;
  readonly waitingCount: number;
}

export type Result<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly errors: readonly string[] };
