import { useState, type ReactNode } from 'react';
import { copyText } from './clipboard.ts';

function CodeBlock({ code, lang }: { code: string; lang: string }) {
  const [label, setLabel] = useState('Copy');
  return <div className="cg-code"><div className="cg-code-head"><span>{lang || 'code'}</span><button type="button" className="cg-copy-code" aria-label="Copy code" onClick={() => { void copyText(code).then((ok) => setLabel(ok ? 'Copied' : 'Copy failed')); }}>{label}</button></div><pre><code>{code}</code></pre></div>;
}

const safeHref = (raw: string): string | null => {
  if (/^#\/[a-z][a-z0-9-]{0,31}$/.test(raw)) return raw;
  try { const u = new URL(raw); return u.protocol === 'https:' && !u.username && !u.password ? u.href : null; } catch { return null; }
};
function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(`[^`\n]+`|\*\*[^*\n]+\*\*|__[^_\n]+__|\[[^\]\n]+\]\([^\s)]+\)|\*[^*\n]+\*|_[^_\n]+_)/g;
  let at = 0, match: RegExpExecArray | null;
  while ((match = re.exec(text))) {
    if (match.index > at) out.push(text.slice(at, match.index));
    const token = match[0], key = `${match.index}-${token}`;
    if (token.startsWith('`')) out.push(<code key={key}>{token.slice(1, -1)}</code>);
    else if (token.startsWith('**') || token.startsWith('__')) out.push(<strong key={key}>{token.slice(2, -2)}</strong>);
    else if (token.startsWith('[')) { const p = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token); const href = p?.[2] ? safeHref(p[2]) : null; out.push(href ? <a key={key} href={href} target={href.startsWith('#') ? undefined : '_blank'} rel={href.startsWith('#') ? undefined : 'noopener noreferrer nofollow'}>{p?.[1]}</a> : <span key={key}>{p?.[1] || token}</span>); }
    else out.push(<em key={key}>{token.slice(1, -1)}</em>);
    at = match.index + token.length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

/** A bounded Markdown subset; no HTML is interpreted and links are HTTPS or internal routes only. */
export function Markdown({ text }: { text: string }) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n'); const blocks: ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    if (!line.trim()) { i++; continue; }
    const fence = /^\s*```([A-Za-z0-9_+.-]{0,20})\s*$/.exec(line);
    if (fence) {
      const lang = fence[1] || ''; const code: string[] = []; i++;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i] || '')) { code.push(lines[i] || ''); i++; }
      if (i < lines.length) i++;
      blocks.push(<CodeBlock key={`code-${i}`} code={code.join('\n')} lang={lang} />);
      continue;
    }
    const heading = /^(#{1,3})\s+(.+)$/.exec(line);
    if (heading) { const content = inline(heading[2] || ''); blocks.push(heading[1]?.length === 1 ? <h3 key={i}>{content}</h3> : heading[1]?.length === 2 ? <h4 key={i}>{content}</h4> : <h5 key={i}>{content}</h5>); i++; continue; }
    if (/^\s*[-*]\s+/.test(line) || /^\s*\d+\.\s+/.test(line)) {
      const ordered = /^\s*\d+\.\s+/.test(line), items: ReactNode[] = [];
      while (i < lines.length && (ordered ? /^\s*\d+\.\s+/.test(lines[i] || '') : /^\s*[-*]\s+/.test(lines[i] || ''))) { const item = (lines[i] || '').replace(/^\s*(?:[-*]|\d+\.)\s+/, ''); items.push(<li key={i}>{inline(item)}</li>); i++; }
      blocks.push(ordered ? <ol key={`list-${i}`}>{items}</ol> : <ul key={`list-${i}`}>{items}</ul>); continue;
    }
    if (/^\s*>\s?/.test(line)) { const quote: string[] = []; while (i < lines.length && /^\s*>\s?/.test(lines[i] || '')) { quote.push((lines[i] || '').replace(/^\s*>\s?/, '')); i++; } blocks.push(<blockquote key={`quote-${i}`}>{inline(quote.join(' '))}</blockquote>); continue; }
    const paragraph: string[] = [line]; i++;
    while (i < lines.length && (lines[i] || '').trim() && !/^(#{1,3})\s+|^\s*```|^\s*[-*]\s+|^\s*\d+\.\s+|^\s*>/.test(lines[i] || '')) { paragraph.push(lines[i] || ''); i++; }
    blocks.push(<p key={`p-${i}`}>{inline(paragraph.join('\n'))}</p>);
  }
  return <div className="cg-markdown">{blocks}</div>;
}
