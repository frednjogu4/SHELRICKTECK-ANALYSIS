/* C. Priority alert panel — the latest important alert. */
import type { Alert } from '../types.ts';
import { KIND_LABEL } from '../types.ts';
import type { AlertStore, AlertSnapshot } from '../store.ts';
import { classification } from '../model.ts';
import { Conf, DemoTag, StatusBadge, expiryText, px, timeText, ago } from './bits.tsx';

const CLS_CLASS: Record<string, string> = { 'BUY analysis': 'c-buy', 'SELL analysis': 'c-sell', WAIT: 'c-wait', INVALIDATED: 'c-invalidated', EXPIRED: 'c-expired', WARNING: 'c-warning' };

export function PriorityPanel({ store, snap, alert, now, onOpen }: { store: AlertStore; snap: AlertSnapshot; alert: Alert | null; now: number; onOpen: (id: string) => void }) {
  if (!alert) {
    const mon = snap.health?.monitor;
    return (
      <section className="sac-prio" aria-label="Priority alert">
        <div className="head"><span className="cls c-wait">No priority alert</span></div>
        <p className="why">No current confirmed signal, active warning or developing setup. {snap.demo ? '' : snap.durable.state === 'CONNECTED' ? 'The durable engine is connected and has no open signal.' : mon && !mon.on ? 'The Sniper monitor is off — start it under Monitored markets to receive browser alerts.' : 'Waiting for the engines; nothing is shown until an engine reports it.'}</p>
        <p className="sac-notice">Alerts appear only when an authorised engine reports them. Analysis only — not an instruction to trade.</p>
      </section>
    );
  }
  const cls = classification(alert, now);
  const L = alert.levels;
  return (
    <section className={'sac-prio ' + CLS_CLASS[cls]} aria-label="Priority alert" aria-live="polite">
      <div className="head">
        <DemoTag on={alert.demo} />
        <span className="inst">{alert.instrument}</span>
        <span className={'cls ' + CLS_CLASS[cls]}>{cls}</span>
        <StatusBadge a={alert} now={now} />
        <span className="t2" style={{ fontSize: 12 }}>{KIND_LABEL[alert.kind]}</span>
      </div>
      <div className="grid">
        <div><span>Timeframe</span>{alert.timeframe}</div>
        <div><span>Created</span>{timeText(alert.createdAt)} <small className="t2">({ago(alert.createdAt, now)})</small></div>
        <div><span>Confidence</span><Conf a={alert} /></div>
        <div><span>Source</span>{alert.sourceEngine}</div>
        <div><span>Expiry</span>{expiryText(alert, now)}</div>
        <div><span>Data</span>{alert.dataSource}</div>
      </div>
      {L && (L.entry || L.stop || L.tp1 || L.tp2) ? (
        <div className="sac-levels" aria-label="Reference levels">
          <div><span>Entry reference</span>{px(L.entry)}</div><div><span>Stop reference</span>{px(L.stop)}</div><div><span>TP1</span>{px(L.tp1)}</div><div><span>TP2 / exit</span>{px(L.tp2)}</div>
        </div>
      ) : null}
      <p className="why">{alert.events.at(-1)?.explanation || alert.explanation}</p>
      <div className="acts">
        <button type="button" className="mcc-btn primary" onClick={() => onOpen(alert.id)}>Open details</button>
        {alert.origin !== 'system' && !alert.demo ? <button type="button" className="mcc-btn" onClick={() => store.nav('signals', alert.instrument)}>Signal Analyzer</button> : null}
        {alert.origin !== 'system' && !alert.demo ? <button type="button" className="mcc-btn" onClick={() => store.nav('chart', alert.instrument)}>Chart</button> : null}
      </div>
      <p className="sac-notice">References only — not an instruction to trade. No order is placed from this centre.</p>
    </section>
  );
}
