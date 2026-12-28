export async function copyText(text: string): Promise<boolean> {
  try { if (typeof (globalThis.navigator?.clipboard as Partial<Clipboard> | undefined)?.writeText === 'function') { await navigator.clipboard.writeText(text); return true; } } catch { /* fallback below */ }
  try {
    const doc = globalThis.document; if (!doc || typeof (doc as Partial<Document>).execCommand !== 'function') return false;
    const field = doc.createElement('textarea'); field.value = text; field.style.position = 'fixed'; field.style.opacity = '0'; field.setAttribute('readonly', ''); doc.body.appendChild(field); field.select();
    const ok = doc.execCommand('copy'); field.remove(); return Boolean(ok);
  } catch { return false; }
}
