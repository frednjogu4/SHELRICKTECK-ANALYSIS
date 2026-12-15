/*
 * Chart Desk (the rebuilt TradingView Command Centre) — shared types.
 *
 * Analysis and education only. Nothing in this module can place, modify or
 * close an order: it reads candles and quotes the app already has and draws
 * them. Missing evidence is shown as N/A / UNAVAILABLE, never estimated.
 */

/** One OHLC candle; `t` is the UTC open time in seconds. `v` only when the provider sends real volume. */
export interface Bar { readonly t: number; readonly o: number; readonly h: number; readonly l: number; readonly c: number; readonly v?: number | undefined }

export type TfId = 'M1' | 'M3' | 'M5' | 'M15' | 'M30' | 'H1' | 'H2' | 'H3' | 'H4' | 'H6' | 'H8' | 'H12' | 'D1' | 'W1' | 'MN1';
export const TF_IDS: readonly TfId[] = ['M1', 'M3', 'M5', 'M15', 'M30', 'H1', 'H2', 'H3', 'H4', 'H6', 'H8', 'H12', 'D1', 'W1', 'MN1'];
/** The priority set of the brief, in order of authority (higher timeframes first). */
export const PRIORITY_TFS: readonly TfId[] = ['D1', 'H4', 'H3', 'H1', 'M15', 'M5', 'M1'];

export type ChartType = 'candles' | 'hollow' | 'ohlc' | 'line' | 'area' | 'baseline' | 'heikin';
export const CHART_TYPES: readonly ChartType[] = ['candles', 'hollow', 'ohlc', 'line', 'area', 'baseline', 'heikin'];
export const CHART_TYPE_LABEL: Readonly<Record<ChartType, string>> = {
  candles: 'Candles', hollow: 'Hollow candles', ohlc: 'OHLC bars', line: 'Line', area: 'Area', baseline: 'Baseline', heikin: 'Heikin Ashi'
};

export type GridId = '1' | '2h' | '2v' | '4' | '6' | '8';
export const GRIDS: readonly GridId[] = ['1', '2h', '2v', '4', '6', '8'];
export const GRID_PANES: Readonly<Record<GridId, number>> = { '1': 1, '2h': 2, '2v': 2, '4': 4, '6': 6, '8': 8 };
export const GRID_LABEL: Readonly<Record<GridId, string>> = { '1': 'One chart', '2h': 'Two side by side', '2v': 'Two stacked', '4': 'Four charts', '6': 'Six charts', '8': 'Eight charts' };

export type SourcePref = 'auto' | 'app' | 'mt5';

export type IndKind =
  | 'EMA' | 'SMA' | 'BB' | 'KC' | 'SAR' | 'ICHI' | 'VWAP' | 'VPROFILE'
  | 'RSI' | 'MACD' | 'STOCH' | 'MOM' | 'ROC' | 'CCI' | 'ATR' | 'ADR' | 'ADX' | 'VOL' | 'OBV';

export interface IndicatorInst {
  readonly id: string;
  readonly kind: IndKind;
  readonly params: Readonly<Record<string, number>>;
  readonly color: string;
  readonly visible: boolean;
}

export type SmcLayer = 'ob' | 'fvg' | 'liquidity' | 'sweeps' | 'bos' | 'choch' | 'eqhl' | 'pd' | 'sd' | 'swings';
export const SMC_LAYERS: readonly SmcLayer[] = ['bos', 'choch', 'swings', 'ob', 'fvg', 'liquidity', 'sweeps', 'eqhl', 'pd', 'sd'];
export const SMC_LABEL: Readonly<Record<SmcLayer, string>> = {
  bos: 'Break of structure (BOS)', choch: 'Change of character (CHOCH)', swings: 'Swing points (HH/HL/LH/LL)', ob: 'Order blocks', fvg: 'Fair value gaps',
  liquidity: 'Liquidity pools', sweeps: 'Liquidity sweeps', eqhl: 'Equal highs / lows', pd: 'Premium / discount', sd: 'Supply / demand zones'
};

export interface PaneCfg {
  readonly symbol: string;
  readonly tf: TfId;
  readonly chartType: ChartType;
  readonly indicators: readonly IndicatorInst[];
  readonly smc: Readonly<Record<SmcLayer, boolean>>;
  readonly showVolume: boolean;
  readonly source: SourcePref;
  /** 'reference' shows the third-party reference widget (display only, no overlays). */
  readonly mode: 'desk' | 'reference';
  /** Compare overlay: another instrument's closes, rescaled to this chart (same timeframe, same-time candles only). */
  readonly compare: string | null;
}

export interface SyncCfg { readonly symbol: boolean; readonly crosshair: boolean; readonly time: boolean; readonly drawings: boolean; readonly tf: boolean }

export type RightTab = 'overview' | 'structure' | 'liquidity' | 'mtf' | 'intel';
export type BottomTab = 'volume' | 'rsi' | 'macd' | 'atr' | 'structure' | 'news' | 'history' | 'info';
export const RIGHT_TABS: readonly RightTab[] = ['overview', 'structure', 'liquidity', 'mtf', 'intel'];
export const BOTTOM_TABS: readonly BottomTab[] = ['volume', 'rsi', 'macd', 'atr', 'structure', 'news', 'history', 'info'];

export interface UiCfg {
  readonly left: boolean;
  readonly right: boolean;
  readonly bottom: boolean;
  readonly watch: boolean;
  readonly rightW: number;
  readonly bottomH: number;
  readonly rightTab: RightTab;
  readonly bottomTab: BottomTab;
}

export interface Workspace {
  readonly id: string;
  readonly name: string;
  readonly grid: GridId;
  /** Always eight pane configurations; the grid shows the first N. */
  readonly panes: readonly PaneCfg[];
  readonly active: number;
  readonly sync: SyncCfg;
  readonly ui: UiCfg;
  readonly updatedAt: number;
}

export interface IndicatorTemplate { readonly id: string; readonly name: string; readonly indicators: readonly IndicatorInst[] }

export interface DeskDoc {
  readonly v: 1;
  readonly current: string;
  readonly layouts: readonly Workspace[];
  readonly templates: readonly IndicatorTemplate[];
}

export type DrawKind =
  | 'trend' | 'hline' | 'vline' | 'ray' | 'extended' | 'rect' | 'circle' | 'arrow' | 'text'
  | 'fibRetracement' | 'fibExtension' | 'fibFan' | 'fibChannel'
  | 'structure' | 'liquidity';

export interface Pt { readonly t: number; readonly p: number }

export interface Drawing {
  readonly id: string;
  readonly kind: DrawKind;
  readonly pts: readonly Pt[];
  readonly color: string;
  readonly width: number;
  /** Plain text only; rendered with canvas fillText, never as HTML. */
  readonly text: string;
  readonly hidden: boolean;
  readonly locked: boolean;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export const STORAGE_KEYS = Object.freeze({ doc: 'shelricktech-chartdesk-v1', drawings: 'shelricktech-chartdesk-drawings-v1' });

export const INFORMATIONAL = 'Chart analysis and education only — not a trade instruction, signal to buy or sell, or probability of profit. No order can be placed from this page.';

/** The SHELRICKTECK palette of the brief. */
export const PALETTE = Object.freeze({
  bg: '#0A0E16', panel: '#10151F', raised: '#141A26', border: '#1A2130', gold: '#E0B45C',
  bull: '#2ECC8F', bear: '#F0616D', neutral: '#8B95A7', text: '#F4F6FA', textDim: '#9AA4B5'
});
