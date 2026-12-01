/* Current-tab MT5 convenience identity. Deliberately limited to account
   login and exact server; callers must never pass a password or bridge token. */
export const MT5_IDENTITY_KEY = 'aurum_mt5_account_server';

export function readMt5Identity(storage = globalThis.sessionStorage) {
  try {
    const value = JSON.parse(storage.getItem(MT5_IDENTITY_KEY) || '{}');
    return {
      login: typeof value.login === 'string' ? value.login : '',
      server: typeof value.server === 'string' ? value.server : '',
    };
  } catch (_error) {
    return { login: '', server: '' };
  }
}

export function saveMt5Identity(login, server, storage = globalThis.sessionStorage) {
  try {
    const value = { login: String(login || '').trim(), server: String(server || '').trim() };
    if (!value.login && !value.server) storage.removeItem(MT5_IDENTITY_KEY);
    else storage.setItem(MT5_IDENTITY_KEY, JSON.stringify(value));
  } catch (_error) {
    /* Storage can be unavailable in private/browsing-restricted contexts. */
  }
}

export function forgetMt5Identity(storage = globalThis.sessionStorage) {
  try { storage.removeItem(MT5_IDENTITY_KEY); } catch (_error) { /* best effort */ }
}

/* Submission is authoritative: autofill need not emit input/change events.
   Snapshot the visible form, then synchronize only non-secret identity fields.
   Never recover a missing submitted value from storage or the other form. */
export function snapshotMt5Form(prefix, doc = globalThis.document, storage = globalThis.sessionStorage) {
  if (!['exness', 'mt5'].includes(prefix)) throw new Error('Unknown MT5 form');
  const login = String(doc.getElementById(prefix + 'Login')?.value || '').trim();
  const server = String(doc.getElementById(prefix + 'Server')?.value || '').trim();
  const password = String(doc.getElementById(prefix + 'Pass')?.value || '');
  for (const target of ['exness', 'mt5']) {
    const loginField = doc.getElementById(target + 'Login');
    const serverField = doc.getElementById(target + 'Server');
    if (loginField) loginField.value = login;
    if (serverField) serverField.value = server;
  }
  saveMt5Identity(login, server, storage);
  return {login, server, password};
}
