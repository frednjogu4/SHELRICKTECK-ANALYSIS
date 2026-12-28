import { useRef, useState, type KeyboardEvent } from 'react';
import { MAX_MESSAGE } from './store.ts';

export function MessageInput({ loading, onSend, onCancel }: { loading: boolean; onSend: (text: string) => void; onCancel: () => void }) {
  const [value, setValue] = useState(''); const field = useRef<HTMLTextAreaElement | null>(null);
  const send = () => { if (!value.trim() || loading) return; onSend(value); setValue(''); field.current?.focus(); };
  const key = (e: KeyboardEvent<HTMLTextAreaElement>) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } };
  return <form className="cg-composer" onSubmit={(e) => { e.preventDefault(); send(); }}><label htmlFor="chartgpt-message" className="cg-sr">Message ChartGPT</label><div className="cg-input-wrap"><textarea ref={field} id="chartgpt-message" value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={key} maxLength={MAX_MESSAGE} rows={2} placeholder="Ask about charts, indicators or software diagnostics…" aria-describedby="chartgpt-input-hint" autoComplete="off" spellCheck={false} /><button type={loading ? 'button' : 'submit'} className="cg-send" disabled={!loading && !value.trim()} onClick={loading ? onCancel : undefined} aria-label={loading ? 'Stop response' : 'Send message'}>{loading ? 'Stop' : 'Send'}<span aria-hidden="true">{loading ? '■' : '↗'}</span></button></div><div className="cg-input-footer"><span id="chartgpt-input-hint">Enter to send · Shift+Enter for a new line · Never paste credentials.</span><span>{value.length}/{MAX_MESSAGE}</span></div></form>;
}
