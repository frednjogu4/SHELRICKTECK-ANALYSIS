import type { Automation } from '../store.ts';
import { SCAN_INTERVALS_SEC } from '../store.ts';
import { SCORE_WEIGHTS } from '../setupscore.ts';
import { Card, Toggle } from './ui.tsx';

const ITEMS: readonly { key: keyof Automation; label: string; hint: string }[] = [
  { key: 'autoScan', label: 'Auto scanning', hint: 'Re-scan on the interval below while this page is open.' },
  { key: 'autoDetect', label: 'Auto signal detection', hint: 'Grade every reading with the setup score and share it with Signal Analyzer and Sniper Entry.' },
  { key: 'notifications', label: 'Notifications', hint: 'Notify when a new STRONG or VALID setup is recorded. The engine\u2019s own signal alerts are unchanged.' },
  { key: 'history', label: 'Signal history', hint: 'Record BUY / SELL setups and follow them for simulated outcomes on this device.' },
  { key: 'marketAlerts', label: 'Market alerts', hint: 'Notify on high volatility, a news stand-aside window, or a lost data feed.' }
];

export function AutomationPanel({ a, onChange }: { a: Automation; onChange: (p: Partial<Automation>) => void }) {
  return (
    <Card title="Automation" className="msx-automation" id="msxAutomation">
      <div className="msx-auto-list">
        {ITEMS.map(i => (
          <div key={i.key} className="msx-auto-item" data-automation={i.key}>
            <Toggle id={`msxAuto-${i.key}`} label={i.label} checked={a[i.key]} onChange={(v) => onChange({ [i.key]: v } as Partial<Automation>)} />
            <p>{i.hint}</p>
          </div>
        ))}
      </div>
      <p className="msx-note">Analysis only. None of these switches can open, modify or close a position, and none bypasses a safeguard.</p>
    </Card>
  );
}

export function SettingsDrawer({ open, intervalSec, a, onInterval, onAutomation, onClearHistory, onClose, historyCount }: {
  open: boolean; intervalSec: number; a: Automation; historyCount: number;
  onInterval: (s: number) => void; onAutomation: (p: Partial<Automation>) => void; onClearHistory: () => void; onClose: () => void;
}) {
  if (!open) return null;
  return (
    <div className="msx-overlay" role="presentation" onClick={onClose}>
      <div className="msx-panel msx-settings" role="dialog" aria-modal="true" aria-labelledby="msxSettingsTitle" onClick={(e) => e.stopPropagation()} id="msxSettings">
        <div className="msx-panel-head">
          <h2 id="msxSettingsTitle">Scanner settings</h2>
          <button type="button" className="msx-btn msx-btn-icon" onClick={onClose} aria-label="Close settings">✕</button>
        </div>
        <div className="msx-panel-body">
          <Card title="Scan interval">
            <div className="msx-seg" role="radiogroup" aria-label="Scan interval">
              {SCAN_INTERVALS_SEC.map(s => (
                <button key={s} type="button" role="radio" aria-checked={intervalSec === s} className={`msx-seg-btn${intervalSec === s ? ' on' : ''}`} onClick={() => onInterval(s)}>
                  {s < 120 ? `${s}s` : `${s / 60} min`}
                </button>
              ))}
            </div>
            <p className="msx-note">The signal service accepts one full scan per 90 seconds, so shorter intervals are not offered.</p>
          </Card>
          <AutomationPanel a={a} onChange={onAutomation} />
          <Card title="Setup score weights">
            <ul className="msx-weights">
              <li>Higher-timeframe trend <b>{SCORE_WEIGHTS.htf}</b></li><li>Price action <b>{SCORE_WEIGHTS.priceAction}</b></li>
              <li>Setup quality <b>{SCORE_WEIGHTS.setup}</b></li><li>Indicators <b>{SCORE_WEIGHTS.indicators}</b></li>
              <li>Entry confirmation <b>{SCORE_WEIGHTS.entry}</b></li><li>News &amp; conditions <b>{SCORE_WEIGHTS.conditions}</b></li>
            </ul>
            <p className="msx-note">80–100 STRONG · 70–79 VALID · 50–69 WEAK · below 50 NO TRADE. A failed critical confirmation or risk check forces NO TRADE.</p>
          </Card>
          <Card title="Signal history">
            <p className="msx-note">{historyCount} record{historyCount === 1 ? '' : 's'} stored on this device.</p>
            <button type="button" className="msx-btn" disabled={!historyCount} onClick={() => { if (typeof window === 'undefined' || window.confirm('Delete the scanner\u2019s signal history on this device? This cannot be undone.')) onClearHistory(); }}>Clear scanner history</button>
          </Card>
        </div>
      </div>
    </div>
  );
}
