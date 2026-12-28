export type AlignedLine = (number | null)[];
export interface AlignedCandle { readonly high: number; readonly low: number; readonly close: number }
export function smaAligned(values: readonly number[], period: number): AlignedLine;
export function emaAligned(values: readonly number[], period: number): AlignedLine;
export function rsiAligned(values: readonly number[], period?: number): AlignedLine;
export function macdAligned(values: readonly number[], fast?: number, slow?: number, signal?: number): { line: AlignedLine; signal: AlignedLine; histogram: AlignedLine };
export function bollingerAligned(values: readonly number[], period?: number, mult?: number): { upper: AlignedLine; mid: AlignedLine; lower: AlignedLine };
export function atrAligned(candles: readonly AlignedCandle[], period?: number): AlignedLine;
export function stochasticAligned(candles: readonly AlignedCandle[], period?: number, smooth?: number, signal?: number): { k: AlignedLine; d: AlignedLine };
