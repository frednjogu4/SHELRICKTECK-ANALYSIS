/** Settings STOP control: stopping is immediate; releasing always needs a fresh API review. */
export async function toggleApiStop({ api, confirm, diagnosticsKey = () => '', bridge = null, browserPaused = false }) {
  const state = await (await api('/api/ctl/killswitch')).json();
  if (typeof state?.enabled !== 'boolean') throw new Error('STOP state unavailable.');
  const paused = typeof browserPaused === 'function' ? browserPaused() === true : browserPaused === true;
  if (!state.enabled && !paused) return (await api('/api/ctl/killswitch', { method: 'POST', body: { on: true } })).json();

  let proof = null;
  if (state.enabled) {
    proof = await (await api('/api/ctl/killswitch/review-release', { method: 'POST', body: {} })).json();
    if (proof?.ok !== true || typeof proof.reviewId !== 'string' || !proof.reviewId) {
      return { ...proof, ok: false, enabled: true, detail: proof?.detail || proof?.error || 'STOP review unavailable.' };
    }
  }
  let bridgeProof = null, status = null;
  if (bridge && typeof bridge.supervisorCommand === 'function') {
    try { status = await bridge.supervisorCommand('status'); } catch { /* Node still refuses a persisted bridge STOP if unavailable. */ }
    const own = status?.bridge_latched === true || (status?.bridge_latched === undefined && status?.stop_latched === true);
    if (own) {
      try { bridgeProof = await bridge.supervisorCommand('stop_review'); }
      catch (e) { return { ok: false, enabled: true, code: e?.code || 'BRIDGE_STOP_REVIEW_FAILED', detail: e?.message || 'Reconnect and review the bridge STOP before releasing it.' }; }
      if (typeof bridgeProof?.review_id !== 'string' || !bridgeProof.review_id) return { ok: false, enabled: true, code: 'BRIDGE_STOP_REVIEW_FAILED', detail: 'Bridge STOP review unavailable; no STOP was released.' };
    }
  }
  if (!state.enabled && status?.stop_latched !== false && !bridgeProof) return { ok: false, enabled: false, code: 'BRIDGE_STOP_UNVERIFIED', detail: 'Reconnect the bridge and verify its STOP state before clearing the browser pause.' };
  if (!await confirm()) return null;
  const key = state.enabled ? await diagnosticsKey() : '';
  if (key === null) return null;
  const headers = typeof key === 'string' && key.trim() ? { 'x-aurum-diag': key.trim() } : {};
  if (bridgeProof) {
    let released = null;
    try { released = await bridge.supervisorCommand('stop_release', { review_id: bridgeProof.review_id, confirmed: true }); }
    catch (e) { return { ok: false, enabled: true, code: e?.code || 'BRIDGE_STOP_RELEASE_UNCONFIRMED', detail: e?.message || 'Bridge STOP release unconfirmed; Node STOP remains active.' }; }
    if (released?.bridge_released !== true && (released?.bridge_released !== undefined || released?.stop_latched !== false)) return { ok: false, enabled: true, code: 'BRIDGE_STOP_RELEASE_UNCONFIRMED', detail: 'Bridge STOP release unconfirmed; Node STOP remains active.' };
    if (!state.enabled && released?.stop_latched !== false && released?.node_stop_active !== false) return { ok: false, enabled: true, code: 'NODE_STOP_ACTIVE', detail: 'Bridge STOP released; Node still reports STOP. Refresh and retry Node recovery.' };
  }
  if (!state.enabled) return { ok: true, enabled: false };
  const control = await (await api('/api/ctl/killswitch/release', {
    method: 'POST', body: { reviewId: proof.reviewId, confirmed: true }, headers
  })).json();
  if (bridgeProof && control?.ok !== true) return { ...control, detail: control?.detail || control?.error || 'Bridge STOP released; Node STOP remains active. Retry Node recovery.' };
  return control;
}
