/*
 * READ-ONLY view of the Paper Trading ledger's closed simulated trades for
 * the portfolio analytics. It never writes to storage: the audit chain is
 * verified and replayed in memory with the ledger's own functions.
 */
import { applyEvent, hashEvent, LEDGER_KEY, LEDGER_SCHEMA } from '../paper/ledger.ts';
import type { PaperEvent } from '../paper/types.ts';

export interface PaperClosed { readonly at: number; readonly symbol: string; readonly tf: string; readonly pnl: number; readonly r: number | null }
export type PaperRead = { readonly ok: true; readonly trades: PaperClosed[]; readonly start: number; readonly epoch: number } | { readonly ok: false; readonly reason: string };

export function readPaperHistory(storage: Pick<Storage, 'getItem'> | null): PaperRead {
  let raw: string | null = null;
  try { raw = storage?.getItem(LEDGER_KEY) ?? null; } catch { return { ok: false, reason: 'Browser storage is not available.' }; }
  if (!raw) return { ok: false, reason: 'No Paper Trading ledger in this browser yet.' };
  try {
    const doc = JSON.parse(raw) as { schema?: unknown; events?: unknown };
    if (doc.schema !== LEDGER_SCHEMA || !Array.isArray(doc.events)) return { ok: false, reason: 'The paper ledger has an unknown format.' };
    const evs = doc.events as PaperEvent[];
    let prev = 'GENESIS';
    type St = Parameters<typeof applyEvent>[0];
    let st: St = { epoch: 0, startedAt: 0, startingBalance: 10_000, positions: new Map(), scenarios: new Map(), notes: new Map(), keys: new Set(), triggers: new Map() };
    for (let i = 0; i < evs.length; i++) {
      const e = evs[i] as PaperEvent;
      const { hash, ...rest } = e;
      if (e.seq !== i + 1 || e.prev !== prev || hashEvent(rest) !== hash) return { ok: false, reason: `The paper ledger failed its audit-chain check at record ${i + 1}; it is not used.` };
      st = applyEvent(st, e); prev = hash;
    }
    /* the current epoch only (a portfolio reset starts a new epoch), as the Paper Trading page reports it */
    const ids = new Set<string>();
    for (const e of evs) if (e.type === 'SCENARIO_CREATED' && e.epoch === st.epoch) ids.add(String((e.payload.position as { id?: unknown } | undefined)?.id));
    const trades: PaperClosed[] = [];
    for (const p of st.positions.values()) {
      if (!ids.has(p.id)) continue;
      if (p.realised === null || p.closedAt === null || p.entryFill === null) continue;
      const riskPx = Math.abs(p.entryFill - p.stop);
      const movePx = p.exitFill !== null ? (p.dir === 'BUY' ? p.exitFill - p.entryFill : p.entryFill - p.exitFill) : null;
      trades.push({ at: p.closedAt, symbol: p.symbol, tf: p.timeframe, pnl: p.realised, r: movePx !== null && riskPx > 0 ? movePx / riskPx : null });
    }
    trades.sort((a, b) => a.at - b.at);
    return { ok: true, trades, start: st.startingBalance, epoch: st.epoch };
  } catch (err) {
    return { ok: false, reason: `The paper ledger cannot be read (${String((err as Error)?.message || err).slice(0, 80)}).` };
  }
}
