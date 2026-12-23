/*
 * Sniper Entry dashboard inside the app (#/watch, PC only).
 *
 * The dashboard is one self-contained page (bridge/watch.html) shown in a same-origin frame above the Watchlist.
 * This module is its only link to a real account: it passes the account mode and the review state to the frame, and
 * turns a confirmed REAL request into the app's existing guarded order flow (ManualStore: bridge preview -> tick-box ->
 * confirm). It adds no order path of its own and cannot skip a step: the bridge refuses an order without its preview.
 */
import type { ManualSnapshot } from '../manual/store';

export interface RealPlan { readonly symbol: string; readonly side: 'BUY' | 'SELL'; readonly atr: number; readonly entry: number; readonly sl: number; readonly tp: number; readonly riskPct: number }
export interface OrderStore {
  getSnapshot(): ManualSnapshot;
  subscribe(fn: () => void): () => void;
  start(): void;
  stop(): void;
  select(display: string): void;
  stageSignal(plan: { symbol: string; side: 'BUY' | 'SELL'; sl: number; tp: number; riskPct: number }, environment: 'demo' | 'real'): Promise<string | null>;
  setLiveAck(v: boolean): void;
  confirm(): Promise<void>;
  closeFlow(): void;
}
export interface SniperHostDeps {
  readonly store: () => OrderStore | null;
  readonly markets: readonly { readonly display: string; readonly symbol: string }[];
  readonly report: (body: Record<string, unknown>) => Promise<{ ok: boolean; detail?: string | undefined }>;
  readonly status: () => Promise<{ real?: { open?: readonly LedgerTrade[] } } | null>;
  readonly quote: (display: string) => Promise<{ bid: number; ask: number } | null>;
  readonly now: () => number;
  readonly openConnections: () => void;
}
export interface LedgerTrade { readonly id: string; readonly symbol: string; readonly side: string; readonly status: string; readonly openedAt: number; readonly ticket?: number }
export interface SniperHost { show(): void; hide(): void; dispose(): void }

const REASONS: Record<string, string> = {
  ACCOUNT_MODE_MISMATCH: 'The connected MT5 account is not a verified REAL account.',
  ORDER_IN_FLIGHT: 'Another order is being sent.',
  INSTRUMENT_NOT_IN_TICKET_CATALOGUE: 'This market is not in the MT5 order ticket, so it can only be traded in DEMO.',
  SLTP_INVALID: 'Stop or target is not valid.',
  SIZING_UNAVAILABLE: 'The lot size could not be calculated (equity, quote or tick value missing).'
};

/** Move the plan onto the broker's own price: same ATR distances, so the stop and target stay 1.5 and 4.5 ATR away. */
export function planAtBroker(plan: RealPlan, q: { bid: number; ask: number }): { sl: number; tp: number } | null {
  const buy = plan.side === 'BUY', price = buy ? q.ask : q.bid;
  /* More than half an ATR apart means the two prices are not the same market moment (or not the same product). */
  if (!(price > 0) || Math.abs(price - plan.entry) > 0.5 * plan.atr) return null;
  return { sl: price + (plan.sl - plan.entry), tp: price + (plan.tp - plan.entry) };
}

/** What the broker's own lists say about one journalled REAL trade; null when they do not settle it yet. */
export function settle(t: LedgerTrade, positions: readonly { ticket: number; symbol: string; side: string; entry: number; volume: number; openedAt: number | null; comment: string }[],
  deals: readonly { order: number; positionId: number; entry: string; symbol: string; net: number; at: number }[], bookReady: boolean, now: number): Record<string, unknown> | null {
  if (!bookReady) return null;
  if (t.status === 'OPEN' && t.ticket) {
    if (positions.some(p => p.ticket === t.ticket)) return null;
    const out = deals.filter(d => (d.positionId === t.ticket) && d.entry !== 'IN');
    return out.length ? { id: t.id, status: 'CLOSED', pnl: Number(out.reduce((s, d) => s + d.net, 0).toFixed(2)) } : null;
  }
  if (t.status !== 'UNKNOWN') return null;
  const same = (s: string) => s.replace(/[^a-z0-9]/gi, '').toUpperCase().startsWith(t.symbol.replace(/[^a-z0-9]/gi, '').toUpperCase());
  const ms = (v: number) => (v > 1e12 ? v : v * 1000);
  const p = positions.find(x => same(x.symbol) && /SNIPER-REAL/i.test(x.comment) && x.openedAt !== null && ms(x.openedAt) >= t.openedAt - 5000);
  if (p) return { id: t.id, status: 'ACKNOWLEDGED', ticket: p.ticket, price: p.entry, lots: p.volume, detail: 'Found in the MT5 book.' };
  /* Nothing in the book and no deal on this market five minutes later: the order never reached the account. */
  if (now - t.openedAt > 300_000 && !positions.some(x => same(x.symbol)) && !deals.some(d => same(d.symbol) && ms(d.at) >= t.openedAt - 5000)) return { id: t.id, status: 'REJECTED', detail: 'No position and no deal in MT5.' };
  return null;
}

export function mountSniperHost(view: HTMLElement, deps: SniperHostDeps): SniperHost {
  const frame = document.createElement('iframe');
  frame.id = 'sniperWatchFrame';
  frame.title = 'Sniper Entry — whole-market dashboard';
  frame.style.cssText = 'display:block;width:100%;height:900px;border:0;margin:0 0 14px;background:#0a0e14;border-radius:10px';
  view.prepend(frame);
  let ready = false, visible = false, started = false, realId: string | null = null, sent = false, busy = false, note = '', off: (() => void) | null = null, timer: ReturnType<typeof setInterval> | null = null;

  const post = (msg: Record<string, unknown>) => ready && frame.contentWindow?.postMessage({ source: 'sniper-host', ...msg }, location.origin);
  const flowOf = () => { const f = deps.store()?.getSnapshot().flow; return f && f.kind === 'order' ? f : null; };
  function push(): void {
    const s = deps.store()?.getSnapshot() ?? null, a = s?.account ?? null, f = realId ? flowOf() : null;
    post({ type: 'host', visible, note, busy, tradable: deps.markets.map(m => m.symbol),
      account: { environment: a?.environment ?? null, equity: a?.equity ?? null, currency: a?.currency ?? null, masked: a?.accountMasked ?? null, ready: !!s?.executionReady, blocker: s?.executionBlocker || '' },
      review: f ? { id: realId, stage: f.stage, title: f.title, lines: f.lines, message: f.message, ack: f.liveAck, expiresAt: f.expiresAt } : null });
  }
  function clear(message: string): void { realId = null; sent = false; busy = false; note = message; push(); }

  async function stage(id: string, plan: RealPlan): Promise<void> {
    const m = deps.store(), spec = deps.markets.find(x => x.symbol === plan.symbol);
    if (!m || busy) return;
    busy = true; realId = id; sent = false; note = 'Asking MT5 for a no-send preview…'; push();
    const stop = async (message: string) => { await deps.report({ id, status: 'CANCELLED', detail: message }); clear(message); };
    try {
      if (!spec) return await stop(REASONS.INSTRUMENT_NOT_IN_TICKET_CATALOGUE as string);
      m.select(spec.display);
      const q = await deps.quote(spec.display), lv = q ? planAtBroker(plan, q) : null;
      if (!q) return await stop('MT5 gave no quote for ' + plan.symbol + '.');
      if (!lv) return await stop('The MT5 price and the scan price differ by more than half an ATR. Nothing was sent.');
      let code = await m.stageSignal({ symbol: plan.symbol, side: plan.side, sl: lv.sl, tp: lv.tp, riskPct: plan.riskPct }, 'real');
      if (code === 'SIZING_UNAVAILABLE') { await new Promise(r => setTimeout(r, 2500)); code = await m.stageSignal({ symbol: plan.symbol, side: plan.side, sl: lv.sl, tp: lv.tp, riskPct: plan.riskPct }, 'real'); }
      const f = flowOf();
      if (code || !f || f.stage !== 'review') return await stop((code && REASONS[code]) || code || f?.message || 'The MT5 preview was refused.');
      busy = false; note = ''; push();
    } catch (e) { await stop('The review failed: ' + String((e as Error)?.message || e).slice(0, 160)); }
  }
  async function confirm(): Promise<void> {
    const m = deps.store(), f = flowOf(), id = realId;
    if (!m || !id || busy || !f || f.stage !== 'review' || !f.liveAck || f.environment !== 'real') return;
    busy = true; push();
    /* The journal and its limits come first. If they refuse, nothing is sent. */
    const go = await deps.report({ id, status: 'SENT' }).catch(() => ({ ok: false, detail: 'The local journal did not answer.' }));
    if (!go.ok) { m.closeFlow(); clear('Not sent: ' + (go.detail || 'the trade limits refused it.')); return; }
    sent = true;
    await m.confirm();
    const done = flowOf(), rec = m.getSnapshot().execLog.find(x => x.kind === 'order' && x.environment === 'real');
    const status = rec?.status === 'ACKNOWLEDGED' || rec?.status === 'BROKER_CONFIRMED' ? 'ACKNOWLEDGED' : rec?.status === 'REJECTED' ? 'REJECTED' : 'UNKNOWN';
    const s = m.getSnapshot(), pos = rec?.ticket ? s.positions.items.find(p => p.ticket === rec.ticket) : undefined;
    await deps.report({ id, status, ticket: rec?.ticket ?? undefined, price: pos?.entry, lots: pos?.volume, detail: rec?.message ?? 'No result was reported.' }).catch(() => undefined);
    clear(done?.message || rec?.message || 'No result was reported. Check MT5.');
  }
  async function cancel(): Promise<void> {
    if (!realId || sent) return;
    const id = realId;
    deps.store()?.closeFlow();
    await deps.report({ id, status: 'CANCELLED', detail: 'Cancelled at review.' }).catch(() => undefined);
    clear('Cancelled. Nothing was sent.');
  }
  async function reconcile(): Promise<void> {
    const s = deps.store()?.getSnapshot();
    if (!visible || !s || s.account?.environment !== 'real') return;
    const open = (await deps.status().catch(() => null))?.real?.open ?? [];
    for (const t of open) { const r = settle(t, s.positions.items, s.deals.items, s.positions.state === 'ready' && s.deals.state === 'ready', deps.now()); if (r) await deps.report(r).catch(() => undefined); }
  }
  function onMessage(e: MessageEvent): void {
    if (e.source !== frame.contentWindow || e.origin !== location.origin) return;
    const d = e.data as { source?: string; type?: string; height?: number; id?: string; plan?: RealPlan; on?: boolean } | null;
    if (d?.source !== 'sniper-watch') return;
    if (d.type === 'hello') { ready = true; push(); }
    else if (d.type === 'height' && typeof d.height === 'number') { const h = Math.min(20000, Math.max(400, Math.ceil(d.height))); if (Math.abs(frame.clientHeight - h) > 1) frame.style.height = h + 'px'; }
    else if (d.type === 'stage' && typeof d.id === 'string' && d.plan) void stage(d.id, d.plan);
    else if (d.type === 'ack') deps.store()?.setLiveAck(d.on === true);
    else if (d.type === 'confirm') void confirm();
    else if (d.type === 'cancel') void cancel();
    else if (d.type === 'connect') deps.openConnections();
  }
  window.addEventListener('message', onMessage);
  return {
    show() {
      visible = true;
      if (!frame.src) frame.src = '/watch.html?embed=1';
      const m = deps.store();
      if (m && !started) { started = true; off = m.subscribe(push); m.start(); }
      if (timer === null) timer = setInterval(() => { void reconcile(); }, 30_000);
      push();
    },
    hide() {
      if (!visible) return;
      visible = false;
      if (realId && !sent) void cancel();
      if (started) { started = false; off?.(); off = null; deps.store()?.stop(); }
      if (timer !== null) { clearInterval(timer); timer = null; }
      push();
    },
    dispose() { this.hide(); window.removeEventListener('message', onMessage); frame.remove(); }
  };
}
