import type { Conversation } from './types.ts';
import { MessageList } from './MessageList.tsx';
import { MessageInput } from './MessageInput.tsx';

export function ChatPanel({ conversation, loading, error, notice, onSend, onCancel }: { conversation: Conversation | null; loading: boolean; error: string; notice: string; onSend: (text: string) => void; onCancel: () => void }) {
  return <section className="cg-chat" aria-label="ChartGPT conversation"><div className="cg-chat-top"><div><span className="cg-eyebrow">CHARTGPT / EDUCATION & SOFTWARE</span><h2>{conversation?.title || 'New conversation'}</h2></div><span className="cg-readonly">READ-ONLY</span></div><MessageList messages={conversation?.messages || []} loading={loading} onSuggestion={onSend} />{error ? <p className="cg-error" role="alert">{error}</p> : null}{notice ? <p className="cg-notice" role="status">{notice}</p> : null}<MessageInput loading={loading} onSend={onSend} onCancel={onCancel} /></section>;
}
