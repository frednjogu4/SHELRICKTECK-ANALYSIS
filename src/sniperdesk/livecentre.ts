/*
 * Sniper Desk live terminal — compact, information-rich presentation of the existing
 * Sniper scanner (src/sniperdesk/scanner.ts) and its 5-second heartbeat (src/sniperdesk/live.ts).
 *
 * NO engine, NO second scanner, NO timer and NO order path of its own:
 *   A Live Market Overview  — real broker / account / quote / connection facts from the shared store;
 *   B Sniper Signal Centre  — multiple independent signals, ranked by quality, with full reasons;
 *   C Automatic Scanner     — market watch, filters, health, last scan, next check, failed diagnostics;
 *   D Market Execution      — separate execution panel delegating to the existing DEMO review,
 *                             explicit REAL confirmation path and the emergency STOP ALL latch.
 *
 * All DOM is created with createElement / textContent. Unknown values stay "—"; no price, score
 * or broker state is invented, and stale data is never presented as LIVE or executable.
 */
import type { HeartbeatSnapshot, ScannerHandle } from './scanner.ts';
import type { RiskBudget, RiskPlan } from '../sniperterminalmodel.js';
import { ageText, type SignalView } from './live.ts';

export interface LiveCentreDeps {
  readonly scanner: () => ScannerHandle | null;
  readonly now?: () => number;
  readonly storage?: Storage | null;
  /** Opens the existing Orders & risk / Scanner tab without redrawing the scanner. */
  readonly onTab?: (tab: 'overview' | 'scanner' | 'orders' | 'desk' | 'performance' | 'system') => void;
  /** Invokes the app's existing EMERGENCY STOP ALL handler. */
  readonly stopAll?: () => void;
  /** Delegates to the existing notification centre (dedupeKey, sound and browser flags honoured there). */
  readonly notify?: (title: string, body: string, opts?: Record<string, unknown>) => void;
  /** Requests browser notification permission through the existing notification module. */
  readonly enableDesktopAlerts?: () => void;
  readonly desktopPermission?: () => string;
}

export interface LiveCentreHandle {
  paint(): void;
  dispose(): void;
}

const ALT_KEY = 'sniperLiveAlerts.v1';
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const money = (v: number | null, ccy: string | null): string => v === null ? '—' : v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + (ccy ? ' ' + ccy : '');
const px = (v: number | null): string => v === null || !Number.isFinite(v) ? '—' : Math.abs(v) >= 1000 ? v.toFixed(2) : Math.abs(v) >= 1 ? v.toFixed(4) : v.toFixed(5);
const utc = (ms: number | null): string => ms === null ? '—' : new Date(ms).toISOString().slice(11, 19) + ' UTC';
const ago = (ms: number | null): string => ms === null ? '—' : ageText(ms);
const catTone = (c: SignalView['category']): string =>
  c === 'STRONG_BUY' || c === 'BUY' ? 'good' : c === 'STRONG_SELL' || c === 'SELL' ? 'bad' : c === 'WAIT' ? 'gold' : 'muted'; // UNAVAILABLE / EXPIRED / INVALIDATED stay muted
const CATEGORY_LABEL: Readonly<Record<SignalView['category'], string>> = {
  STRONG_BUY: 'STRONG BUY', BUY: 'BUY', STRONG_SELL: 'STRONG SELL', SELL: 'SELL',
  WAIT: 'WAIT', INVALIDATED: 'INVALIDATED', EXPIRED: 'EXPIRED', UNAVAILABLE: 'DATA UNAVAILABLE'
};

export function mountSniperLiveCentre(root: HTMLElement | null, deps: LiveCentreDeps): LiveCentreHandle {
  if (!root) return { paint() {}, dispose() {} };
  const doc = root.ownerDocument;
  const now = deps.now ?? Date.now;
  const q = <T extends Element = HTMLElement>(sel: string): T | null => root.querySelector<T>(sel);
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const setText = (sel: string, value: string, tone?: string): void => {
    const node = q(sel);
    if (!node) return;
    if (node.textContent !== value) node.textContent = value;
    if (tone !== undefined && node.dataset.tone !== tone) node.dataset.tone = tone;
  };
  const append = (parent: Element, ...nodes: Node[]): void => { for (const n of nodes) parent.appendChild(n); };

  let sound = true, desktop = false;
  try {
    const saved = JSON.parse(deps.storage?.getItem(ALT_KEY) ?? 'null');
    if (isObj(saved)) { sound = saved.sound !== false; desktop = saved.desktop === true; }
  } catch { /* optional preference */ }
  const savePrefs = () => { try { deps.storage?.setItem(ALT_KEY, JSON.stringify({ sound, desktop })); } catch { /* private mode */ } };

  const soundChk = q<HTMLInputElement>('[data-lc="sound"]');
  const desktopChk = q<HTMLInputElement>('[data-lc="desktop"]');
  if (soundChk) { soundChk.checked = sound; soundChk.addEventListener('change', () => { sound = soundChk.checked; savePrefs(); }); }
  if (desktopChk) { desktopChk.checked = desktop; desktopChk.addEventListener('change', () => { desktop = desktopChk.checked; savePrefs(); }); }

  const tfSel = q<HTMLSelectElement>('[data-lc="tf"]');
  if (tfSel) {
    for (const tf of ['M1', 'M5', 'M15', 'M30', 'H1', 'H2', 'H4', 'D1']) {
      const o = el('option', undefined, tf); o.value = tf; tfSel.appendChild(o);
    }
    tfSel.addEventListener('change', () => { deps.scanner()?.setTimeframe(tfSel.value); paint(); });
  }
  let searchTimer: ReturnType<typeof setTimeout> | null = null;
  q('[data-lc="search"]')?.addEventListener('input', e => {
    const val = (e.target as HTMLInputElement).value;
    if (searchTimer !== null) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => deps.scanner()?.setSearch(val), 120);
  });
  let spreadTimer: ReturnType<typeof setTimeout> | null = null;
  q('[data-lc="maxSpread"]')?.addEventListener('change', e => {
    const raw = (e.target as HTMLInputElement).value.trim();
    const val = raw === '' ? null : Number(raw);
    if (spreadTimer !== null) clearTimeout(spreadTimer);
    spreadTimer = setTimeout(() => deps.scanner()?.setMaxSpreadPoints(val !== null && Number.isFinite(val) && val > 0 ? val : null), 50);
  });

  let selectedDisplay: string | null = null;
  let notified = new Set<string>();

  const onClick = (e: Event) => {
    const t = e.target as HTMLElement | null;
    const row = t?.closest?.('tr[data-lc-display]') as HTMLElement | null;
    if (row && root.contains(row)) {
      const display = row.dataset.lcDisplay ?? null;
      if (display) { selectedDisplay = display; deps.scanner()?.open(display); paint(); }
      return;
    }
    const act = t?.closest?.('[data-lc-act]') as HTMLElement | null;
    if (!act || !root.contains(act)) return;
    switch (act.dataset.lcAct) {
      case 'manualBuy': void deps.scanner()?.stageManual(selectedDisplay ?? '', 'BUY'); paint(); break;
      case 'manualSell': void deps.scanner()?.stageManual(selectedDisplay ?? '', 'SELL'); paint(); break;
      case 'openOrders': deps.onTab?.('orders'); break;
      case 'stopAll': deps.stopAll?.(); break;
      case 'enableDesktop': deps.enableDesktopAlerts?.(); break;
      default: break;
    }
  };
  root.addEventListener('click', onClick);

  function paintAlerts(hb: HeartbeatSnapshot): void {
    const feed = q('[data-lc="alertFeed"]');
    if (feed) {
      feed.replaceChildren();
      const items = hb.alerts.slice(0, 5);
      if (!items.length) append(feed, el('li', 'lc-empty', 'No signal events yet.'));
      else for (const a of items) {
        const li = el('li', undefined, a.message.slice(0, 150));
        li.dataset.kind = a.kind;
        li.title = a.message + ' · ' + utc(a.at);
        append(feed, li);
      }
    }
    // Emit notifications only for events that have not been delivered in this session.
    if (deps.notify) {
      for (const a of hb.alerts) {
        if (notified.has(a.key)) continue;
        notified.add(a.key);
        const soundKind = a.kind === 'NEW_BUY' ? 'buy' : a.kind === 'NEW_SELL' ? 'sell' : 'warn';
        deps.notify('Sniper · ' + a.kind.replace(/_/g, ' '), a.message.slice(0, 180), {
          tag: 'sniper-live', kind: soundKind === 'warn' ? 'err' : soundKind, dedupeKey: 'sniper-live|' + a.key,
          sound: sound, browser: desktop, symbol: a.display, direction: a.direction, source: 'sniper-desk',
          generatedAtMs: a.at, status: a.kind === 'INVALIDATED' || a.kind === 'EXPIRED' ? a.kind : 'ACTIVE'
        });
      }
      if (notified.size > 300) notified = new Set([...notified].slice(-150));
    }
    const perm = deps.desktopPermission?.();
    setText('[data-lc-act="enableDesktop"]', perm === 'granted' ? 'Desktop alerts enabled' : perm === 'denied' ? 'Desktop alerts blocked in browser' : 'Enable desktop permission');
  }

  function paint(): void {
    const scanner = deps.scanner();
    const hb = scanner?.heartbeat();
    const summary = scanner?.summary() ?? null;
    const state = scanner?.state();
    const t = now();
    const hbAge = hb?.at !== null && hb?.at !== undefined ? Math.max(0, t - hb.at) : null;
    const fresh = hb?.freshness ?? 'UNAVAILABLE';
    const connection = hb?.connection ?? 'UNKNOWN';
    const tone = fresh === 'LIVE' ? 'good' : fresh === 'DELAYED' ? 'warn' : 'bad';

    setText('[data-lc="heartbeat"]', hb ? '5s heartbeat · tick ' + hb.tick + ' · ' + ago(hbAge) + ' ago' : '5s heartbeat · waiting', tone);
    setText('[data-lc="freshness"]', fresh === 'LIVE' ? 'LIVE MARKET DATA' : fresh === 'DELAYED' ? 'DELAYED — NOT EXECUTABLE' : fresh === 'STALE' ? 'STALE DATA' : 'NO QUOTE DATA', tone);
    const cn = q('[data-lc="connection"]');
    if (cn) {
      cn.textContent = connection === 'CONNECTED' ? 'BROKER CONNECTED' : connection === 'DEGRADED' ? 'BROKER DEGRADED' : connection === 'CONNECTION_LOST' ? 'CONNECTION LOST' : 'CONNECTION UNKNOWN';
      cn.className = connection === 'CONNECTED' ? 'lc-good' : connection === 'CONNECTION_LOST' ? 'lc-bad' : 'lc-wait';
    }
    const dot = q('[data-lc="dot"]');
    if (dot && dot.dataset.tone !== tone) dot.dataset.tone = tone;
    setText('[data-lc="lastUpdate"]', 'Last update ' + utc(hb?.lastUpdateAt ?? null));

    /* A · Live Market Overview — real account facts from the shared execution store. */
    const env = summary?.environment ?? null;
    const broker = env === 'demo' ? 'Exness MT5 · DEMO' : env === 'real' ? 'Exness MT5 · REAL' : 'No verified broker';
    setText('[data-lc="broker"]', broker, env ? 'good' : undefined);
    setText('[data-lc="mode"]', env === 'demo' ? 'DEMO' : env === 'real' ? 'REAL' : 'NO ACCOUNT', env === 'real' ? 'bad' : env === 'demo' ? 'good' : undefined);
    setText('[data-lc="balance"]', summary && summary.balance !== null ? money(summary.balance, summary.currency) : '—');
    setText('[data-lc="equity"]', summary && summary.equity !== null ? money(summary.equity, summary.currency) : '—');
    setText('[data-lc="freeMargin"]', summary && summary.freeMargin !== null ? money(summary.freeMargin, summary.currency) : '—');
    setText('[data-lc="floating"]', summary?.loss ? summary.loss.detail.slice(0, 60) : '—', summary?.loss.level === 'BLOCKED' ? 'bad' : undefined);
    setText('[data-lc="positions"]', summary?.positions !== null && summary?.positions !== undefined ? summary.positions + ' / ' + summary.positionCap : '—');
    const focusQuote = hb ? (selectedDisplay && hb.quotes[selectedDisplay] ? hb.quotes[selectedDisplay] : Object.values(hb.quotes).find(x => x.freshness === 'LIVE') ?? null) : null;
    setText('[data-lc="spread"]', focusQuote && focusQuote.spreadPoints !== null ? focusQuote.spreadPoints + ' pts (' + focusQuote.display + ')' : '—');
    setText('[data-lc="dataFreshness"]', fresh, tone);
    setText('[data-lc="lastUpdateFull"]', utc(hb?.lastQuoteAt ?? hb?.lastUpdateAt ?? null));
    setText('[data-lc="brokerHealth"]', connection === 'CONNECTED' ? 'HEALTHY' : connection === 'DEGRADED' ? 'DEGRADED' : connection === 'CONNECTION_LOST' ? 'CONNECTION LOST' : 'UNVERIFIED', tone);
    setText('[data-lc="heartbeatAge"]', ago(hbAge) + ' ago');

    /* B · Sniper Signal Centre — all independent signals in descending quality. */
    const signals = hb?.signals ?? [];
    const counts = q('[data-lc="counts"]');
    if (counts) {
      counts.replaceChildren();
      const pills: readonly (readonly [string, string, string])[] = [
        ['STRONG BUY ' + (hb?.stats.strongBuy ?? 0), 'good', 'strongBuy'],
        ['BUY ' + (hb?.stats.buy ?? 0), 'good', 'buy'],
        ['STRONG SELL ' + (hb?.stats.strongSell ?? 0), 'bad', 'strongSell'],
        ['SELL ' + (hb?.stats.sell ?? 0), 'bad', 'sell'],
        ['WAIT ' + (hb?.stats.wait ?? 0), 'gold', 'wait'],
        ['INVALIDATED ' + (hb?.stats.invalidated ?? 0), 'bad', 'invalidated'],
        ['EXPIRED ' + (hb?.stats.expired ?? 0), 'muted', 'expired'],
        ['DATA UNAVAILABLE ' + (hb?.stats.unavailable ?? 0), 'muted', 'unavailable']
      ];
      for (const [label, cTone, key] of pills) {
        if ((hb?.stats as unknown as Record<string, number> | undefined)?.[key] === undefined) continue;
        const pill = el('span', 'lc-pill', label); pill.dataset.tone = cTone; append(counts, pill);
      }
    }
    const rows = q('[data-lc="signalRows"]');
    if (rows) {
      rows.replaceChildren();
      if (!signals.length) {
        const tr = el('tr'), td = el('td', 'lc-empty', 'Waiting for the first validated reading…');
        td.colSpan = 12; append(tr, td); append(rows, tr);
      } else {
        for (const v of signals) {
          const tr = el('tr');
          tr.dataset.lcDisplay = v.display;
          tr.dataset.cat = v.category;
          if (v.display === selectedDisplay) tr.dataset.focus = 'true';
          const cells = [
            el('td', undefined, v.display),
            (() => { const td = el('td'); const badge = el('span', 'lc-cat', CATEGORY_LABEL[v.category]); badge.dataset.tone = catTone(v.category); append(td, badge); return td; })(),
            el('td', undefined, px(v.price)), el('td', undefined, px(v.entry)), el('td', 'lc-bad', px(v.sl)),
            el('td', 'lc-good', px(v.tp1)), el('td', v.tp2 !== null ? 'lc-good' : 'lc-wait', v.tp2 !== null ? px(v.tp2) : '—'),
            el('td', undefined, v.rr !== null ? v.rr.toFixed(2) + ':1' : '—'),
            el('td', v.executable ? 'lc-gold' : 'lc-wait', v.confidence !== null ? v.confidence + '/100' : '—'),
            el('td', undefined, v.mtf),
            el('td', v.spreadPoints !== null ? (v.quoteFreshness === 'LIVE' ? 'lc-good' : 'lc-wait') : 'lc-wait', v.spreadPoints !== null ? v.spreadPoints + ' pts' : '—'),
            el('td', v.ageMs !== null && v.expiresAt !== null && v.expiresAt > t ? undefined : 'lc-wait',
              ago(v.ageMs) + (v.expiresAt !== null ? ' · exp ' + utc(v.expiresAt).slice(0, 5) : ''))
          ];
          append(tr, ...cells);
          append(rows, tr);
        }
      }
    }
    const detail = q('[data-lc="signalDetail"]');
    if (detail) {
      detail.replaceChildren();
      const view = signals.find(v => v.display === selectedDisplay) ?? signals.find(v => v.executable) ?? null;
      if (!view) append(detail, el('span', undefined, 'Pick a signal row for supporting and rejecting reasons.'));
      else {
        append(detail, el('b', undefined, view.display + ' · ' + CATEGORY_LABEL[view.category] + ' · ' + view.timeframe + ' · ' + view.quoteFreshness + ' quote'));
        const list = el('ul');
        const support = view.reasons.slice(0, 4);
        const reject = view.rejectReasons.slice(0, 4);
        for (const r of support) append(list, el('li', 'lc-good', 'For: ' + r.slice(0, 180)));
        for (const r of reject) append(list, el('li', 'lc-bad', 'Against / reject: ' + r.slice(0, 180)));
        if (!support.length && !reject.length) append(list, el('li', 'lc-wait', 'No published evidence for this reading.'));
        append(detail, list);
      }
    }

    /* C · Automatic Market Scanner — watchlist, freshness and diagnostics. */
    if (tfSel && state && tfSel.value !== state.tf) tfSel.value = state.tf;
    const spreadIn = q<HTMLInputElement>('[data-lc="maxSpread"]');
    if (spreadIn && state && spreadIn.value !== (state.maxSpreadPoints === null ? '' : String(state.maxSpreadPoints))) {
      spreadIn.value = state.maxSpreadPoints === null ? '' : String(state.maxSpreadPoints);
    }
    const marketRows = q('[data-lc="marketRows"]');
    if (marketRows) {
      marketRows.replaceChildren();
      const filter = (q<HTMLInputElement>('[data-lc="search"]')?.value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const list = signals.filter(v => !filter || v.display.toLowerCase().replace(/[^a-z0-9]/g, '').includes(filter));
      if (!list.length) {
        const tr = el('tr'), td = el('td', 'lc-empty', 'No markets match the current filter.');
        td.colSpan = 7; append(tr, td); append(marketRows, tr);
      } else for (const v of list) {
        const quote = hb?.quotes[v.display] ?? null;
        const tr = el('tr');
        tr.dataset.lcDisplay = v.display;
        // Structure bias only — never derived from the score, so this column can never
        // present a score lean as a trend (the signal direction is the Category column).
        const trend = v.decision ? (v.decision.structure?.bias ?? 'NEUTRAL') : '—';
        append(tr,
          el('td', undefined, v.display),
          el('td', undefined, px(quote?.bid ?? null)),
          el('td', undefined, px(quote?.ask ?? null)),
          el('td', undefined, quote?.spreadPoints !== null && quote?.spreadPoints !== undefined ? quote.spreadPoints + ' pts' : '—'),
          el('td', v.confidence !== null ? 'lc-gold' : 'lc-wait', v.confidence !== null ? v.confidence + '/100' : '—'),
          el('td', trend === 'BULLISH' ? 'lc-good' : trend === 'BEARISH' ? 'lc-bad' : 'lc-wait', trend),
          el('td', v.quoteFreshness === 'LIVE' ? 'lc-good' : 'lc-wait', v.quoteFreshness)
        );
        append(marketRows, tr);
      }
    }
    const diag = q('[data-lc="scannerDiag"]');
    if (diag) {
      const failed = hb ? Object.entries(hb.failedSymbols) : [];
      const txt = 'Health: ' + (summary?.running ? 'scanning ' + summary.done + '/' + summary.total : hb?.connection ?? 'UNKNOWN')
        + ' · last successful scan ' + utc(hb?.lastSuccessfulScanAt ?? null)
        + ' · next check ' + (hb?.nextScheduledScanAt ? utc(hb.nextScheduledScanAt) : 'on new candle')
        + (failed.length ? ' · FAILED: ' + failed.slice(0, 4).map(([d, e]) => d + ' (' + e.slice(0, 50) + ')').join('; ') : '');
      diag.textContent = txt;
      diag.dataset.tone = failed.length || hb?.connection === 'CONNECTION_LOST' ? 'bad' : '';
    }

    /* D · Market Execution — separate panel, real gating, no new order path. */
    const envTone = env === 'demo' ? 'good' : env === 'real' ? 'bad' : 'muted';
    setText('[data-lc="execMode"]', env === 'demo' ? 'DEMO · CONFIRM EACH ORDER' : env === 'real' ? 'REAL · EXPLICIT CONFIRMATION' : 'NO BROKER ACCOUNT', envTone);
    const executable = (side: 'BUY' | 'SELL') => signals.some(v => v.executable && v.side === side) && !hb?.stopped && env === 'demo' && hb?.connection === 'CONNECTED';
    const buyBtn = q<HTMLButtonElement>('[data-lc-act="manualBuy"]');
    const sellBtn = q<HTMLButtonElement>('[data-lc-act="manualSell"]');
    if (buyBtn) buyBtn.disabled = !executable('BUY');
    if (sellBtn) sellBtn.disabled = !executable('SELL');
    const chosen = signals.find(v => v.display === selectedDisplay && v.executable) ?? signals.find(v => v.executable) ?? null;
    const sizing = chosen && scanner ? scanner.size(chosen.display) : null;
    const plan: RiskPlan | null = sizing?.plan ?? null;
    const budget: RiskBudget | null = sizing?.budget ?? null;
    const facts = q('[data-lc="execFacts"]');
    if (facts) {
      facts.replaceChildren();
      const cells: readonly (readonly [string, string])[] = [
        ['Lot calculator', plan && plan.lots ? plan.lots + ' lots @ ' + (budget?.pct ?? '—') + '% risk' : plan && 'reason' in plan ? String(plan.reason).slice(0, 50) : 'No executable signal'],
        ['SL / TP verification', chosen && chosen.sl !== null && chosen.tp1 !== null && chosen.rr !== null && chosen.rr >= 2 ? 'Valid · 1:' + chosen.rr.toFixed(2) + ' min R:R' : 'No verified protective levels'],
        ['Order status', summary?.queued ? summary.queued + ' in review' : summary?.ordersToday !== undefined ? summary.ordersToday + ' accepted today (DEMO)' : '—'],
        ['Open / pending', (summary?.positions ?? '—') + ' open · ' + (summary?.total ?? '—') + ' tracked'],
        ['Automatic DEMO', hb?.stopped ? 'HALTED (STOP ALL)' : 'Manual review only · no autonomous REAL'],
        ['REAL execution', 'Protected · explicit operator confirmation on the MT5 ticket']
      ];
      for (const [label, value] of cells) {
        const d = el('div'); append(d, el('span', undefined, label), el('b', undefined, value)); append(facts, d);
      }
    }
    setText('[data-lc="execNote"]', hb?.stopped
      ? 'EMERGENCY STOP ALL is active. Automated entries are halted; existing broker stops remain in force.'
      : hb?.connection !== 'CONNECTED'
        ? 'STALE DATA / CONNECTION LOST: execution is disabled until fresh broker quotes resume.'
        : 'Manual BUY/SELL opens the existing DEMO broker preview and needs your explicit confirmation. REAL orders require their own confirmation on the MT5 ticket.');

    paintAlerts(hb ?? { at: null, intervalMs: 5000, tick: 0, freshness: 'UNAVAILABLE', connection: 'UNKNOWN', lastQuoteAt: null, lastUpdateAt: null, lastSuccessfulScanAt: null, nextScheduledScanAt: null, quotes: {}, failedSymbols: {}, signals: [], alerts: [], stopped: false, stats: { total: 0, strongBuy: 0, buy: 0, strongSell: 0, sell: 0, wait: 0, invalidated: 0, expired: 0, unavailable: 0, liveQuotes: 0, staleQuotes: 0, failed: 0, scanned: 0 } });
  }

  return {
    paint,
    dispose(): void {
      root.removeEventListener('click', onClick);
      if (searchTimer !== null) clearTimeout(searchTimer);
      if (spreadTimer !== null) clearTimeout(spreadTimer);
    }
  };
}
