export type CommandTimeframe = 'D1'|'H4'|'H2'|'H1'|'M30'|'M15'|'M5'|'M1';
export const COMMAND_TIMEFRAMES: readonly CommandTimeframe[];
export const COMMAND_TF_LABELS: Readonly<Record<CommandTimeframe,string>>;
export const COMMAND_QUOTE_MS: number;
export interface CommandQuote { state: 'LIVE'|'STALE'|'UNAVAILABLE'; at: number|null; age: number|null; price: number|null; bid: number|null; ask: number|null; source: string; spread: number|null }
export interface CommandCosts { spreadPips: number; slippagePips: number; commissionPerLot: number; otherCosts: number; acknowledged: true }
export type CommandResult<T> = {ok:true;errors:readonly string[];value:T}|{ok:false;errors:readonly string[];value:null};
export interface CommandRiskInput {side?:string;entry?:number;stop?:number;target?:number;balance?:number;riskPct?:number;spec?:{units?:number;pip?:number;conversion?:number};step?:number;min?:number;max?:number;costs?:unknown}
export interface CommandRiskValue {lots:number;riskUsd:number;rewardUsd:number;costsUsd:number;budgetUsd:number;grossRR:number;netRR:number|null;capped:boolean}
export interface CommandPaperInput {symbol?:string;timeframe?:string;side?:string;entry?:number;stop?:number;target?:number;lots?:number;entryMode?:string;expiryHours?:number;quote?:unknown;costs?:unknown}
export interface CommandPaperValue {symbol:string;timeframe:CommandTimeframe;side:'BUY'|'SELL';entry:number;stop:number;target:number;lots:number;entryMode:'MARKET'|'LEVEL';expiryHours:number;quote:CommandQuote;costs:CommandCosts}
export function commandQuote(raw:unknown,now?:number):CommandQuote;
export function validateCommandCosts(raw:unknown):CommandResult<CommandCosts>;
export function commandFixedCosts(lots:number,costs:{commissionPerLot:number;otherCosts?:number}):number|null;
export function commandRisk(input:CommandRiskInput):CommandResult<CommandRiskValue>;
export function validateCommandPaper(input:CommandPaperInput,now?:number):CommandResult<CommandPaperValue>;
export function commandTarget(direction:string,entry:number,stop:number,target:number,rawQuote:unknown,now?:number):string;
