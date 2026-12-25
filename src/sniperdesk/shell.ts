/*
 * Sniper Entry workspace shell (owner request 23 Nov 2026: "redesign Sniper Entry dashboard" → whole page, tabbed).
 *
 * One page, six tabs: Overview · Scanner · Orders & risk · Sniper desk · Performance · System.
 * The shell only arranges what already works. It never re-mounts, re-renders or re-implements the dashboard
 * (src/sniperdashboard.js), the scanner (scanner.ts) or the desk (desk.ts): a tab switch toggles `hidden` on static
 * panels and sets `data-se-tab` on the root, which CSS uses to show the scanner's own sections per tab.
 * Because nothing is redrawn, an open drop-down, a half-typed field, a running scan or a pending review survives
 * every tab switch.
 *
 * The status strip shows real values only (the scanner's ScanSummary, which reads the shared execution store).
 * Unknown values say what is missing. It has no order path and builds its DOM with textContent only.
 */
import type { ScannerHandle, ScanSummary } from './scanner';
import { mountWorkspace } from '../marketintelligence/mount.tsx';
import { mountSniperIntelligence } from './intelligence.ts';

export const SHELL_TABS = ['overview', 'scanner', 'orders', 'desk', 'performance', 'system'] as const;
export type ShellTab = (typeof SHELL_TABS)[number];
export const SHELL_TAB_KEY = 'sniperShell.tab';
export const SHELL_TICK_MS = 1000;

export const SHELL_INTRO: Readonly<Record<ShellTab, string>> = {
  overview: 'Every selected market at a glance. The scan repeats by itself when a new candle closes. Nothing is sent from this tab.',
  scanner: 'Signals from strongest to weakest. Open one to see its levels, its reasons and six timeframes.',
  orders: 'See how the stop, target and volume are worked out, then review each DEMO order on its own with a fresh broker preview.',
  desk: 'Sniper desk: multi-market discovery, the house decision, manual orders with confirmation and opt-in AUTO (PC-local app only; REAL AUTO needs its own typed phrase).',
  performance: 'How past signals turned out, judged from later candles only. These are price observations, not trades.',
  system: 'What is working, when it last worked, and which account is connected.'
};

export type Tone = 'good' | 'warn' | 'bad' | 'gold' | 'muted';
export interface KpiCell { readonly value: string; readonly sub: string; readonly tone: Tone }
export type KpiKey = 'account' | 'positions' | 'loss' | 'scanner' | 'signals' | 'orders';
export const KPI_KEYS: readonly KpiKey[] = ['account', 'positions', 'loss', 'scanner', 'signals', 'orders'];

const money = (v: number, ccy: string | null) => v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + (ccy ? ' ' + ccy : '');
const hhmm = (ms: number) => { const d = new Date(ms); return String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0') + ' UTC'; };
const pct = (v: number) => (Math.round(v * 100) / 100).toFixed(2) + '%';

/** Pure: the six status cells from the scanner summary (null = the scanner is not running on this page). */
export function kpiView(s: ScanSummary | null): Record<KpiKey, KpiCell> {
  if (!s) {
    const off: KpiCell = { value: '—', sub: 'Opens with Sniper Entry', tone: 'muted' };
    return { account: off, positions: off, loss: off, scanner: off, signals: off, orders: off };
  }
  const account: KpiCell = s.environment === 'demo'
    ? { value: 'DEMO', sub: s.equity !== null ? 'Equity ' + money(s.equity, s.currency) : 'Equity not reported yet', tone: 'good' }
    : s.environment === 'real'
      ? { value: 'REAL', sub: 'Real money' + (s.equity !== null ? ' · equity ' + money(s.equity, s.currency) : '') + ' · scanner orders are DEMO only', tone: 'bad' }
      : { value: 'Not connected', sub: 'Connect the PC bridge to a verified account (Settings → Connections)', tone: 'muted' };
  const positions: KpiCell = s.positions === null
    ? { value: '—', sub: 'Open positions not loaded yet', tone: 'muted' }
    : { value: s.positions + ' / ' + s.positionCap, sub: s.positions >= s.positionCap ? 'Position limit reached' : 'Open · max concurrent', tone: s.positions >= s.positionCap ? 'warn' : 'muted' };
  const L = s.loss;
  const loss: KpiCell = L.dailyPct === null
    ? { value: '—', sub: L.detail.length > 90 ? L.detail.slice(0, 88) + '…' : L.detail, tone: 'muted' }
    : { value: pct(L.dailyPct) + ' / ' + s.dailyLimitPct + '%',
      sub: 'Weekly ' + (L.weeklyPct !== null ? pct(L.weeklyPct) : '—') + ' / ' + s.weeklyLimitPct + '%' + (L.level === 'BLOCKED' ? ' · approvals blocked' : L.level === 'WARN' ? ' · near a limit' : L.level === 'UNKNOWN' ? ' · weekly not verified' : ''),
      tone: L.level === 'OK' ? 'good' : L.level === 'WARN' ? 'warn' : L.level === 'BLOCKED' ? 'bad' : 'muted' };
  const failed = s.failed ? ' · ' + s.failed + ' failed' : '';
  const scanner: KpiCell = s.running
    ? { value: (s.paused ? 'Paused ' : 'Scanning ') + s.done + '/' + s.total, sub: s.tf + ' · ' + s.total + ' market' + (s.total === 1 ? '' : 's') + failed, tone: 'gold' }
    : s.total > 0 && s.finishedAt !== null
      ? { value: 'Completed', sub: s.done + '/' + s.total + ' · ' + s.tf + ' · ' + hhmm(s.finishedAt) + failed, tone: s.failed ? 'warn' : 'good' }
      : { value: 'Idle', sub: s.selected + ' market' + (s.selected === 1 ? '' : 's') + ' selected · ' + s.tf, tone: 'muted' };
  const signals: KpiCell = s.done === 0
    ? { value: '—', sub: 'No scan results yet', tone: 'muted' }
    : s.buy + s.sell + s.wait === 0 ? { value: '—', sub: 'No market returned data', tone: 'warn' }
    : { value: s.buy + ' BUY · ' + s.sell + ' SELL', sub: s.wait + ' WAIT · ' + s.validated + ' validated', tone: s.validated > 0 ? 'good' : 'muted' };
  const orders: KpiCell = { value: s.picked + ' selected', sub: s.queued + ' in review · ' + s.ordersToday + ' sent today (DEMO)', tone: s.queued > 0 ? 'gold' : 'muted' };
  return { account, positions, loss, scanner, signals, orders };
}

/** Pure: tab badges ('' = hidden). */
export function badgeView(s: ScanSummary | null, systemTone: string | null): Record<ShellTab, string> {
  const none: Record<ShellTab, string> = { overview: '', scanner: '', orders: '', desk: '', performance: '', system: '' };
  if (systemTone === 'bad' || systemTone === 'warn') none.system = '!';
  if (!s) return none;
  none.scanner = s.running ? s.done + '/' + s.total : s.validated > 0 ? String(s.validated) : '';
  none.orders = s.queued > 0 ? String(s.queued) : s.picked > 0 ? String(s.picked) : '';
  return none;
}

export interface ShellDeps {
  readonly scanner: () => ScannerHandle | null;
  readonly storage: Storage | null;
  readonly setInterval?: (fn: () => void, ms: number) => unknown;
  readonly clearInterval?: (id: unknown) => void;
  /** Called after a tab becomes active (e.g. to start a module lazily). */
  readonly onTab?: (tab: ShellTab) => void;
}
export interface ShellHandle {
  show(): void;
  hide(): void;
  activate(tab: ShellTab, focus?: boolean): void;
  tab(): ShellTab;
  paint(): void;
  dispose(): void;
}

const isTab = (v: unknown): v is ShellTab => typeof v === 'string' && (SHELL_TABS as readonly string[]).includes(v);

export function mountSniperShell(root: HTMLElement, deps: ShellDeps): ShellHandle {
  const tabs = Array.from(root.querySelectorAll<HTMLButtonElement>('button[role="tab"][data-se-tab]'));
  const panels = Array.from(root.querySelectorAll<HTMLElement>('[data-se-panel]'));
  const intro = root.querySelector<HTMLElement>('[data-se="intro"]');
  const modeEl = root.querySelector<HTMLElement>('[data-se="mode"]');
  const tablist = root.querySelector<HTMLElement>('[role="tablist"]');
  const setI = deps.setInterval ?? ((fn: () => void, ms: number) => globalThis.setInterval(fn, ms));
  const clearI = deps.clearInterval ?? ((id: unknown) => globalThis.clearInterval(id as ReturnType<typeof setInterval>));
  let cur: ShellTab = 'overview', timer: unknown = null, disposed = false, shown = false;
  const overview = root.querySelector<HTMLElement>('[data-se-panel="overview"]');
  let intelligence: ReturnType<typeof mountWorkspace> | null = null, host: HTMLElement | null = null;
  let phaseIntelligence: ReturnType<typeof mountSniperIntelligence> | null = null, phaseHost: HTMLElement | null = null;
  if (overview && !overview.querySelector('[data-sniper-intelligence]')) {
    phaseHost = root.ownerDocument.createElement('div'); phaseHost.setAttribute('data-sniper-intelligence-host','1');
    const original = overview.querySelector('#sniperLiveCentre'); if (original) original.insertAdjacentElement('afterend', phaseHost); else overview.append(phaseHost);
    phaseIntelligence = mountSniperIntelligence(phaseHost);
  }
  if (overview && !overview.querySelector('[data-mi-sniper]')) {
    host = root.ownerDocument.createElement('div'); host.setAttribute('data-mi-sniper', '1'); host.style.marginBottom = '14px'; overview.prepend(host);
    intelligence = mountWorkspace(host, 'mi-sniper', false);
  }
  try { const saved = deps.storage?.getItem(SHELL_TAB_KEY); if (isTab(saved)) cur = saved; } catch { /* storage unavailable */ }

  const summary = (): ScanSummary | null => { try { return deps.scanner()?.summary() ?? null; } catch { return null; } };
  const setText = (el: Element | null, v: string) => { if (el && el.textContent !== v) el.textContent = v; };

  function paint(): void {
    if (disposed) return;
    const s = summary();
    const k = kpiView(s);
    for (const key of KPI_KEYS) {
      const cell = root.querySelector<HTMLElement>('[data-se-kpi="' + key + '"]');
      if (!cell) continue;
      setText(cell.querySelector('[data-se-v]'), k[key].value);
      setText(cell.querySelector('[data-se-s]'), k[key].sub);
      if (cell.dataset.tone !== k[key].tone) cell.dataset.tone = k[key].tone;
    }
    const sysTone = root.querySelector<HTMLElement>('[data-sd="systemStatus"]')?.dataset.tone ?? null;
    const b = badgeView(s, sysTone);
    for (const t of tabs) {
      const badge = t.querySelector<HTMLElement>('[data-se-badge]');
      const v = b[t.dataset.seTab as ShellTab] ?? '';
      if (badge) { setText(badge, v); badge.hidden = !v; }
    }
    if (modeEl) {
      const env = s?.environment ?? null;
      setText(modeEl, env === 'demo' ? 'DEMO' : env === 'real' ? 'REAL ACCOUNT' : 'NO ACCOUNT');
      modeEl.dataset.tone = env === 'demo' ? 'good' : env === 'real' ? 'bad' : 'muted';
      modeEl.title = env === 'real' ? 'A REAL account is connected. The scanner sends DEMO orders only; the desk needs separate REAL confirmations.' : env === 'demo' ? 'A DEMO account is connected through the PC bridge.' : 'No verified broker account is connected; analysis still works.';
    }
  }

  function activate(tab: ShellTab, focus = false): void {
    if (disposed || !isTab(tab)) return;
    cur = tab;
    root.dataset.seTab = tab;
    for (const t of tabs) {
      const on = t.dataset.seTab === tab;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      if (on && focus) t.focus();
    }
    for (const p of panels) p.hidden = !(p.dataset.sePanel ?? '').split(/\s+/).includes(tab);
    intelligence?.setActive(shown && tab === 'overview');
    phaseIntelligence?.setActive(shown && tab === 'overview');
    setText(intro, SHELL_INTRO[tab]);
    try { deps.storage?.setItem(SHELL_TAB_KEY, tab); } catch { /* private mode */ }
    try { deps.onTab?.(tab); } catch { /* a module failing to start never breaks navigation */ }
    paint();
  }

  const onClick = (e: Event) => {
    const t = e.target as HTMLElement | null;
    const tabBtn = t?.closest?.('button[role="tab"][data-se-tab]') as HTMLButtonElement | null;
    if (tabBtn && root.contains(tabBtn)) { activate(tabBtn.dataset.seTab as ShellTab); return; }
    // A section jump to a card on another tab opens that tab first (the dashboard then scrolls to it).
    const jump = t?.closest?.('[data-sd-jump]') as HTMLElement | null;
    if (jump && root.contains(jump)) {
      const target = root.ownerDocument.getElementById(jump.dataset.sdJump ?? '');
      const panel = target?.closest('[data-se-panel]') as HTMLElement | null;
      const first = (panel?.dataset.sePanel ?? '').split(/\s+/)[0];
      if (panel && panel.hidden && isTab(first)) activate(first);
    }
  };
  const onKey = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement | null;
    if (!t?.matches?.('button[role="tab"]')) return;
    const i = tabs.indexOf(t as HTMLButtonElement);
    if (i < 0) return;
    let n = -1;
    if (e.key === 'ArrowRight') n = (i + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') n = (i - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') n = 0;
    else if (e.key === 'End') n = tabs.length - 1;
    if (n < 0) return;
    e.preventDefault();
    activate(tabs[n]!.dataset.seTab as ShellTab, true);
  };
  root.addEventListener('click', onClick, true);
  tablist?.addEventListener('keydown', onKey);
  root.classList.add('se-ready');
  activate(cur);

  return {
    show(): void { if (disposed) return; shown = true; intelligence?.setActive(cur === 'overview'); phaseIntelligence?.setActive(cur === 'overview'); paint(); if (timer === null) timer = setI(paint, SHELL_TICK_MS); },
    hide(): void { shown = false; intelligence?.setActive(false); phaseIntelligence?.setActive(false); if (timer !== null) { clearI(timer); timer = null; } },
    activate,
    tab: () => cur,
    paint,
    dispose(): void {
      this.hide(); disposed = true;
      intelligence?.dispose(); intelligence = null; host?.remove(); host = null;
      phaseIntelligence?.dispose(); phaseIntelligence = null; phaseHost?.remove(); phaseHost = null;
      root.removeEventListener('click', onClick, true);
      tablist?.removeEventListener('keydown', onKey);
      root.classList.remove('se-ready');
      for (const p of panels) p.hidden = false;
    }
  };
}
