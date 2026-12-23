/* Types for server/lib/markethours.js (imported by the TypeScript desks). */
export interface MarketStatus { readonly status: 'open' | 'break' | 'closed' | null; readonly label: string; readonly detail: string; readonly open: boolean }
export declare const MARKET_HOURS_NOTE: string;
export declare function marketHoliday(category: string, nowMs?: number): { readonly name: string; readonly reopensAt: number } | null;
export declare function marketStatus(inst: { readonly c?: string } | null | undefined, nowMs?: number): MarketStatus;
export declare function typicalActiveWindow(inst: { readonly c?: string; readonly s?: string; readonly symbol?: string } | null | undefined): string;
