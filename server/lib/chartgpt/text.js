import { safeText } from '../bridgediagnostics.js';

/** The shared redactor caps each call at 4096; preserve longer model answers without bypassing redaction. */
export function boundedText(value, max = 240, secrets = []) {
  if (typeof value !== 'string') return '';
  let text = value.slice(0, Math.max(0, max));
  // Replace known secrets before chunking so even a secret crossing a boundary cannot survive.
  for (const secret of [...new Set(secrets.filter((s) => typeof s === 'string' && s.length >= 4))].sort((a, b) => b.length - a.length)) text = text.split(secret).join('[REDACTED]');
  if (text.length <= 4000) return safeText(text).replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').trim().slice(0, max);
  const parts = [];
  for (const line of text.split('\n')) {
    if (line.length <= 3000) parts.push(safeText(line));
    else {
      const chunks = line.match(/[\s\S]{1,3000}/g) || [];
      parts.push(chunks.map((chunk) => safeText(chunk)).join(''));
    }
  }
  return parts.join('\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').trim().slice(0, max);
}
