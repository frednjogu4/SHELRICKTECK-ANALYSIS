/*
 * System Health page (#/health): the Command Centre's health facts in full.
 * It reads the same store, so a component can never show one state here and
 * another on the Command Centre. Nothing on this page changes a setting.
 */
import { useSyncExternalStore } from 'react';
import { Health } from './components/Monitors.tsx';
import { PanelBoundary } from './CommandApp.tsx';
import { HEALTH_TONE } from './health.ts';
import type { CommandStore } from './store.ts';
import type { HealthItem } from './types.ts';

/** One sentence about all components: what needs attention, what is still being checked, or that everything answered. */
export function healthHeadline(items: readonly HealthItem[]): { readonly tone: 'good' | 'warn' | 'bad' | 'muted'; readonly text: string } {
  const names = (list: readonly HealthItem[]) => list.map(i => i.label).join(', ');
  const down = items.filter(i => HEALTH_TONE[i.state] === 'bad');
  if (down.length) return { tone: 'bad', text: 'Down: ' + names(down) };
  const warn = items.filter(i => HEALTH_TONE[i.state] === 'warn');
  if (warn.length) return { tone: 'warn', text: 'Degraded: ' + names(warn) };
  const checking = items.filter(i => i.state === 'CHECKING');
  if (checking.length) return { tone: 'muted', text: 'Still checking: ' + names(checking) };
  return { tone: 'good', text: 'Every component this page can check answered' };
}

export function HealthPage({ store }: { store: CommandStore }) {
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const head = healthHeadline(snap.health);
  return (
    <div className="mcc" data-system-health="1">
      <header className="mcc-page-head">
        <div>
          <h1>System Health</h1>
          <p className={'mcc-hstate t-' + head.tone} role="status" data-health-headline={head.tone}>{head.text}</p>
        </div>
        <div className="mcc-row">
          <button type="button" className="mcc-btn" onClick={() => { void store.refreshNow(); }}>Check again</button>
          <button type="button" className="mcc-btn" data-goto="settings" data-goto-section="buildDiagnostics">Version details</button>
        </div>
      </header>
      <PanelBoundary name="Health" onError={m => store.reportError(m)}><Health items={snap.health} now={snap.now} /></PanelBoundary>
    </div>
  );
}
