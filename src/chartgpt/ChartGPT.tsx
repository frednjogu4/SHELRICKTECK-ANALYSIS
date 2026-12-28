import { Component, useEffect, useRef, useState, useSyncExternalStore, type ErrorInfo, type ReactNode } from 'react';
import type { ChartGPTStore } from './store.ts';
import type { Health } from './types.ts';
import { ConversationHistory } from './ConversationHistory.tsx';
import { ChatPanel } from './ChatPanel.tsx';
import { SystemDoctor } from './SystemDoctor.tsx';
import { noteFrontendError } from './observer.ts';

function status(health: Health | null, state: string): { text: string; tone: string } {
  if (state === 'checking') return { text: 'Checking backend…', tone: 'muted' };
  if (state === 'offline') return { text: 'Backend unreachable', tone: 'bad' };
  if (!health) return { text: 'Backend status unknown', tone: 'muted' };
  if (health.runtime === 'render-readonly') return { text: 'Backend online · chat unavailable here', tone: 'warn' };
  if (!health.modelValid) return { text: 'Backend online · model invalid', tone: 'bad' };
  if (!health.configured) return { text: 'Backend online · API key missing', tone: 'warn' };
  if (health.authorization.required && !health.authorization.configured) return { text: 'Backend online · access not configured', tone: 'warn' };
  if (health.authorization.required && !health.authorization.authorized) return { text: 'Backend online · authorization required', tone: 'warn' };
  if (health.provider.status === 'connected') return { text: 'Backend online · OpenAI connected', tone: 'good' };
  if (health.provider.status === 'error') return { text: 'Backend online · OpenAI check failed', tone: 'bad' };
  return { text: 'Backend online · OpenAI not tested', tone: 'muted' };
}
function connectionDetails(health: Health | null): string {
  if (!health) return '';
  const key = !health.configured ? 'missing' : !health.modelValid ? 'configured; model invalid' : 'configured';
  const auth = !health.authorization.required ? 'not required' : !health.authorization.configured ? 'access not configured' : health.authorization.authorized ? 'authorized' : 'required; not authorized';
  const provider = health.provider.status === 'connected' ? 'connected' : health.provider.status === 'error' ? 'last check failed' : 'not tested';
  return `Model key: ${key} · Authorization: ${auth} · OpenAI: ${provider}`;
}
function ConfirmClear({ onCancel, onConfirm }: { onCancel: () => void; onConfirm: () => void }) {
  const box = useRef<HTMLDivElement | null>(null), cancel = useRef<HTMLButtonElement | null>(null);
  useEffect(() => { const previous = document.activeElement as HTMLElement | null; cancel.current?.focus(); const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); onCancel(); } if (e.key === 'Tab') { const buttons = Array.from(box.current?.querySelectorAll<HTMLButtonElement>('button') || []); const first = buttons[0], last = buttons.at(-1); if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); } } }; document.addEventListener('keydown', onKey); return () => { document.removeEventListener('keydown', onKey); previous?.focus?.(); }; }, [onCancel]);
  return <div className="cg-modal"><div ref={box} className="cg-dialog" role="dialog" aria-modal="true" aria-labelledby="cg-clear-title"><span className="cg-eyebrow">CONVERSATION HISTORY</span><h2 id="cg-clear-title">Clear this conversation?</h2><p>This removes the messages from this tab’s history. Other conversations are kept. This cannot be undone.</p><div className="cg-dialog-actions"><button ref={cancel} type="button" className="cg-button" onClick={onCancel}>Cancel</button><button type="button" className="cg-button cg-danger" onClick={onConfirm}>Clear conversation</button></div></div></div>;
}

export function ChartGPT({ store }: { store: ChartGPTStore }) {
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [doctorOpen, setDoctorOpen] = useState(() => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(min-width: 1380px)').matches);
  const [clearOpen, setClearOpen] = useState(false);
  const current = snap.conversations.find((c) => c.id === snap.activeId) || null;
  const connection = status(snap.health, snap.healthState);
  return <div className="cg-root"><header className="cg-header"><div className="cg-brand"><div className="cg-logo" aria-hidden="true">C<span>✦</span></div><div><div className="cg-eyebrow">SHELRICKTECH / NATIVE ASSISTANT</div><h1>ChartGPT</h1><p>Educational insight. Software diagnostics. Nothing executes.</p></div></div><div className="cg-header-actions"><div className={`cg-status cg-${connection.tone}`} role="status"><i aria-hidden="true" />{connection.text}</div><button type="button" className="cg-button cg-mobile-history" onClick={() => setHistoryOpen(!historyOpen)} aria-expanded={historyOpen} aria-controls="chartgpt-history">History</button><button type="button" className="cg-button" onClick={() => { void store.probe(); }} disabled={snap.probeBusy || snap.healthState !== 'online' || !snap.health?.available}>{snap.probeBusy ? 'Checking…' : 'Check OpenAI'}</button><button type="button" className={`cg-button${doctorOpen ? ' selected' : ''}`} onClick={() => setDoctorOpen(!doctorOpen)} aria-expanded={doctorOpen} aria-controls="chartgpt-doctor">System Doctor</button></div></header>{snap.health ? <p className="cg-health-details" aria-label="ChartGPT connection details">{connectionDetails(snap.health)}</p> : null}{snap.healthError ? <p className="cg-health-error" role="alert">{snap.healthError}</p> : null}<div className={`cg-layout${doctorOpen ? ' doctor-open' : ''}`}><div id="chartgpt-history"><ConversationHistory conversations={snap.conversations} activeId={snap.activeId} open={historyOpen} storageAvailable={snap.storageAvailable} onNew={() => { store.newConversation(); setHistoryOpen(false); }} onSelect={(id) => store.select(id)} onClose={() => setHistoryOpen(false)} /></div><div className="cg-main"><div className="cg-conversation-actions"><button type="button" className="cg-inline" onClick={() => store.newConversation()}>＋ New conversation</button><button type="button" className="cg-inline cg-clear" disabled={!current?.messages.length} onClick={() => setClearOpen(true)}>Clear conversation</button></div><ChatPanel conversation={current} loading={snap.loading} error={snap.error} notice={snap.notice} onSend={(text) => { void store.send(text); }} onCancel={() => store.cancel()} /></div><div id="chartgpt-doctor"><SystemDoctor open={doctorOpen} busy={snap.doctorBusy} data={snap.doctor} error={snap.doctorError} onRun={() => { void store.diagnose(); }} onAsk={() => { void store.send('Explain the latest System Doctor findings, their evidence, and safe verification steps. Do not change anything.'); }} onClose={() => setDoctorOpen(false)} /></div></div>{clearOpen ? <ConfirmClear onCancel={() => setClearOpen(false)} onConfirm={() => { store.clear(); setClearOpen(false); }} /> : null}</div>;
}

export class ChartGPTBoundary extends Component<{ children: ReactNode }, { error: boolean }> {
  override state = { error: false };
  static getDerivedStateFromError(): { error: boolean } { return { error: true }; }
  override componentDidCatch(error: unknown, _info: ErrorInfo): void { noteFrontendError('ChartGPT rendering: ' + String((error as Error)?.message || error || 'Unknown error')); }
  override render(): ReactNode { return this.state.error ? <div className="cg-root"><div className="cg-error" role="alert">ChartGPT could not render. Reload the page; no trades or data changes were attempted.</div></div> : this.props.children; }
}
