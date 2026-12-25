/** Settings STOP control: stopping is immediate; releasing always needs a fresh API review. */
export async function toggleApiStop({ api, confirm, diagnosticsKey = () => '' }) {
  const state = await (await api('/api/ctl/killswitch')).json();
  if (typeof state?.enabled !== 'boolean') throw new Error('STOP state unavailable.');
  if (!state.enabled) return (await api('/api/ctl/killswitch', { method: 'POST', body: { on: true } })).json();

  const proof = await (await api('/api/ctl/killswitch/review-release', { method: 'POST', body: {} })).json();
  if (proof?.ok !== true || typeof proof.reviewId !== 'string' || !proof.reviewId) {
    return { ...proof, ok: false, enabled: true, detail: proof?.detail || proof?.error || 'STOP review unavailable.' };
  }
  if (!await confirm()) return null;
  const key = await diagnosticsKey();
  if (key === null) return null;
  const headers = typeof key === 'string' && key.trim() ? { 'x-aurum-diag': key.trim() } : {};
  return (await api('/api/ctl/killswitch/release', {
    method: 'POST', body: { reviewId: proof.reviewId, confirmed: true }, headers
  })).json();
}
