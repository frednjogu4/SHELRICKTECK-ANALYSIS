/** Sign-in identity recovery is read-only; no login, account switching or STOP actions. */
import { formatMt5Binding } from './mt5binding.js';

export function mountMt5IdentityInspector({ root, inspect, getUrl, getToken, isHosted, fields = [], timeoutMs = 6000 }) {
  if (!root) return { dispose() {} };
  const button = root.querySelector('[data-identity="inspect"]');
  const result = root.querySelector('[data-identity="result"]');
  let generation = 0, disposed = false, busy = false, cancel = null;
  const show = text => { if (!disposed && result) result.textContent = text; };
  const paint = () => { if (button) button.disabled = busy; root.setAttribute('aria-busy', String(busy)); };
  function changed() {
    generation++; cancel?.(); cancel = null; busy = false; paint();
    show('Details changed. Inspect again for a fresh masked binding snapshot. No login or account switch was requested.');
  }
  async function run() {
    if (busy || disposed) return;
    const version = ++generation;
    busy = true; paint(); show('Inspecting masked bridge identity only. No MT5 account login, restart or order…');
    let timer;
    try {
      const interrupted = new Promise((_, reject) => {
        cancel = () => reject(new Error('INSPECTION_CHANGED'));
        timer = setTimeout(() => reject(new Error('INSPECTION_TIMEOUT')), timeoutMs);
      });
      if (await Promise.race([Promise.resolve().then(isHosted), interrupted])) { show('MT5 identity inspection is local only. No token or local probe was sent from this hosted page.'); return; }
      if (version !== generation || disposed) return;
      const token = await Promise.race([Promise.resolve().then(getToken), interrupted]);
      if (version !== generation || disposed) return;
      if (typeof token !== 'string' || !token.trim()) { show('Automatic local configuration did not provide a bridge token. Optional manual fallback: use this running installation’s bridge_token.txt locally; never paste it into chat. No MT5 password is needed.'); return; }
      const reply = await Promise.race([Promise.resolve().then(() => inspect(getUrl(), token.trim())), interrupted]);
      if (version !== generation || disposed) return;
      const binding = reply?.type === 'diagnostics' ? reply.diagnostics?.binding : null;
      const missing = !binding || typeof binding.bound !== 'boolean';
      show((missing ? 'No verified bound identity was returned. Use a matching, updated page and bridge; do not infer that the bridge is unbound.\n\n' : 'Read-only identity snapshot — NOT account authentication.\n\n')
        + formatMt5Binding(binding)
        + '\n\nTo continue with REAL read-only access, compare the masked account and exact server locally, select REAL explicitly, then submit Connect yourself only when they match. A suffix alone cannot verify a full account number.');
    } catch (error) {
      if (version === generation && !disposed) {
        const code = ['BRIDGE_TOKEN_REJECTED','BRIDGE_TOKEN_REQUIRED','BRIDGE_DESTINATION_REJECTED','BRIDGE_PROTOCOL_ERROR','BRIDGE_DIAGNOSTICS_REJECTED','BRIDGE_DIAGNOSTIC_TIMEOUT','BRIDGE_TRANSPORT_UNAVAILABLE'].includes(error?.code) ? error.code : 'INSPECTION_UNAVAILABLE';
        show(code + ' · Identity could not be inspected. Check the running local installation and bridge token, then explicitly retry. No account login, restart, rebind, STOP reset or order was requested.');
      }
    } finally {
      clearTimeout(timer);
      if (version === generation) { busy = false; cancel = null; paint(); }
    }
  }
  const click = () => { void run(); };
  button?.addEventListener('click', click);
  const watched = [...new Set(fields.filter(Boolean))];
  for (const field of watched) { field.addEventListener('input', changed); field.addEventListener('change', changed); }
  paint();
  return { run, dispose() { disposed = true; generation++; cancel?.(); button?.removeEventListener('click', click);
    for (const field of watched) { field.removeEventListener('input', changed); field.removeEventListener('change', changed); }
  } };
}
