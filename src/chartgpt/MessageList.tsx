import { useEffect, useRef, useState } from 'react';
import type { Message } from './types.ts';
import { Markdown } from './markdown.tsx';
import { copyText } from './clipboard.ts';

function time(at: number): string { if (!Number.isFinite(at) || at <= 0) return ''; try { return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); } catch { return ''; } }
function MessageCard({ message }: { message: Message }) {
  const [copied, setCopied] = useState('');
  return <article className={`cg-message cg-${message.role}`} aria-label={message.role === 'user' ? 'Your message' : 'ChartGPT response'}>
    <div className="cg-avatar" aria-hidden="true">{message.role === 'user' ? 'Y' : 'C'}</div>
    <div className="cg-message-body"><div className="cg-message-meta"><b>{message.role === 'user' ? 'You' : 'ChartGPT'}</b><time>{time(message.at)}</time>{message.role === 'assistant' ? <button type="button" className="cg-inline" aria-label="Copy response" onClick={() => { void copyText(message.content).then((ok) => setCopied(ok ? 'Copied' : 'Copy unavailable')); }}>{copied || 'Copy'}</button> : null}</div>
      {message.role === 'assistant' ? <Markdown text={message.content} /> : <p className="cg-user-text">{message.content}</p>}
      {message.truncated ? <p className="cg-note">Response reached the output limit; ask to continue.</p> : null}
      {message.tools?.length ? <p className="cg-tools">Read-only checks: {message.tools.join(', ')}</p> : null}
    </div>
  </article>;
}
export function MessageList({ messages, loading, onSuggestion }: { messages: readonly Message[]; loading: boolean; onSuggestion: (text: string) => void }) {
  const end = useRef<HTMLDivElement | null>(null);
  useEffect(() => { end.current?.scrollIntoView?.({ block: 'end', behavior: 'auto' }); }, [messages.length, loading]);
  return <div className="cg-messages" role="log" aria-label="Conversation messages" aria-live="polite" aria-relevant="additions text">
    {!messages.length ? <div className="cg-empty"><div className="cg-emblem" aria-hidden="true">C<span>✦</span></div><div className="cg-eyebrow">YOUR NATIVE AI ASSISTANT</div><h2>Ask ChartGPT.</h2><p>Understand charts and indicators, troubleshoot software, and check what the app can actually observe.</p><div className="cg-suggestions"><button type="button" onClick={() => onSuggestion('Explain RSI and MACD, including their limitations.')}><b>Understand an indicator</b><span>RSI, MACD, EMA and more</span></button><button type="button" onClick={() => onSuggestion('Why might my chart data be stale or missing? Explain how to verify it.')}><b>Diagnose chart data</b><span>Freshness, timestamps and missing candles</span></button><button type="button" onClick={() => onSuggestion('Explain how to verify the local API and Cloudflare staging build without deploying anything.')}><b>Check software health</b><span>API, environment and deployment identity</span></button></div><small>Educational and read-only. No trades, account control or automated financial actions.</small></div> : messages.map((m) => <MessageCard key={m.id} message={m} />)}
    {loading ? <div className="cg-loading" role="status"><span className="cg-dots" aria-hidden="true"><i /><i /><i /></span> ChartGPT is thinking…</div> : null}
    <div ref={end} />
  </div>;
}
