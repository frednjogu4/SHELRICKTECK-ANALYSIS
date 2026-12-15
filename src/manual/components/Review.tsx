/* Manual Trading Centre — review / confirm dialog: preview → review → confirm → submit → broker result. */
import { useEffect, useRef } from 'react';
import type { ManualSnapshot, ManualStore } from '../store.ts';
import type { FlowStage } from '../types.ts';

const STAGES: readonly { id: FlowStage | 'x'; label: string }[] = [
  { id: 'previewing', label: 'Preview' }, { id: 'review', label: 'Review' }, { id: 'submitting', label: 'Send' }, { id: 'acknowledged', label: 'Broker ack' }, { id: 'confirmed', label: 'Verified in MT5' }
];
const ORDER: FlowStage[] = ['previewing', 'review', 'submitting', 'acknowledged', 'confirmed'];

export function Review({ store, snap }: { store: ManualStore; snap: ManualSnapshot }) {
  const f = snap.flow;
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!f) return undefined;
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('[data-autofocus], button')?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') store.closeFlow(); };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); prev?.focus?.(); };
  }, [f?.id, store]);
  if (!f) return null;
  const real = f.environment === 'real';
  const idx = ORDER.indexOf(f.stage);
  const left = f.expiresAt ? Math.max(0, Math.ceil((f.expiresAt - snap.now) / 1000)) : null;
  const failed = f.stage === 'failed' || f.stage === 'cancelled';
  const execAttr = f.kind === 'modify_pending' ? 'modify' : f.kind;
  return (
    <div className="mtc-modal" role="presentation" onClick={() => store.closeFlow()}>
      <div className={'mtc-dialog' + (real ? ' real' : '')} role="dialog" aria-modal="true" aria-labelledby="mtcReviewTitle" aria-describedby="mtcReviewMsg" ref={ref} onClick={e => e.stopPropagation()}>
        <header>
          <h2 id="mtcReviewTitle">{f.title}</h2>
          <span className={'mtc-mode ' + (real ? 'real' : 'demo')}>{real ? 'REAL MONEY' : 'DEMO'}</span>
        </header>
        <div className="mtc-stage" aria-label="Progress">
          {STAGES.map((s, i) => <span key={s.id} className={failed && i === Math.max(idx, 0) ? 'fail' : i < idx || f.stage === 'confirmed' ? 'done' : i === idx ? 'on' : ''}>{s.label}</span>)}
        </div>
        {f.lines.length ? <dl>{f.lines.map(l => [<dt key={l.label + 't'}>{l.label}</dt>, <dd key={l.label + 'd'} className={l.tone ? 't-' + l.tone : ''}>{l.value}</dd>])}</dl> : null}
        <div id="mtcReviewMsg" role={failed ? 'alert' : 'status'} className={'mtc-msg ' + (failed ? 'bad' : f.stage === 'confirmed' ? 'good' : f.stage === 'acknowledged' ? 'warn' : '')}>
          {f.message}{f.stage === 'review' && left !== null ? <> <b>{left}s</b> left.</> : null}
        </div>
        {f.stage === 'review' ? (
          <label className="ack">
            <input type="checkbox" data-autofocus checked={f.liveAck} onChange={e => store.setLiveAck(e.target.checked)} />
            <span>{real
              ? 'I understand this sends a REAL-money order to my Exness account. I can lose the amount at risk shown, or more if prices gap past the stop.'
              : 'I confirm this exact request for my Exness DEMO account.'}</span>
          </label>
        ) : null}
        <footer>
          {f.stage === 'review' ? (<>
            <button type="button" className="mcc-btn" onClick={() => store.closeFlow()}>Cancel</button>
            <button type="button" className={'mcc-btn primary'} data-mtc-exec={execAttr} aria-disabled={!f.liveAck}
              style={real ? { background: '#F0616D', borderColor: '#F0616D' } : undefined}
              onClick={() => { void store.confirm(); }}>{real ? 'Confirm REAL ' : 'Confirm '}{f.kind === 'order' ? 'order' : f.kind === 'pending' ? 'pending order' : f.kind === 'close' ? 'close' : f.kind === 'cancel_pending' ? 'cancellation' : 'change'}</button>
          </>) : f.stage === 'previewing' || f.stage === 'submitting' ? (
            <button type="button" className="mcc-btn" disabled>{f.stage === 'previewing' ? 'Checking…' : 'Sending…'}</button>
          ) : (
            <button type="button" className="mcc-btn" data-autofocus onClick={() => store.closeFlow()}>Close</button>
          )}
        </footer>
        <p className="mtc-note">Prices can move between preview and execution. Market orders fill at the broker&apos;s price. Nothing is retried automatically. If the outcome is unclear, the bridge blocks new orders until MT5 has been checked.</p>
      </div>
    </div>
  );
}
