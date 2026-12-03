/** Read-only execution telemetry plus unconditional revocation. No browser trading authority. */
export function mountSniperLoopPanel({ root, request, now = Date.now }) {
  if (!root) return { refresh: async () => {}, paint() {}, dispose() {} };
  const owner = root.ownerDocument;
  let last = null, receivedAt = 0, busy = false, disposed = false, revision = 0;
  const mounted = () => !disposed && root.isConnected && root.ownerDocument === owner
    && owner.getElementById(root.id) === root;
  const node = name => root.querySelector(`[data-loop="${name}"]`);
  const text = (name, value) => { const el = node(name); if (el) el.textContent = value; };
  const money = value => typeof value === 'number' && Number.isFinite(value) ? '$' + value.toFixed(2) : 'Unverified';
  function paint() {
    if (!mounted()) return;
    const stale = !receivedAt || now() < receivedAt || now() - receivedAt > 10_000;
    text('state', !last ? 'UNAVAILABLE' : stale ? 'STATUS STALE — execution state unknown' : `${last.enabled ? 'ON' : 'OFF'} · ${last.phase}`);
    text('reason', last ? [last.deploymentReason, last.reason].filter(Boolean).join(' · ') : 'No verified backend loop status. Existing analysis monitoring is not an execution loop.');
    const p = last?.active;
    text('trade', p ? `${p.symbol} · ${p.direction} · ${p.timeframe} · entry ${p.entryPrice} · ${new Date(p.entryAt).toLocaleString()}` : 'No acknowledged loop-owned position');
    text('profit', p ? `${money(p.netProfitUsd)} / ${money(p.targetUsd)} net target${stale ? ' (stale)' : ''}` : 'No active target');
    text('cycles', last ? `${last.completedCycles} cycles · ${money(last.sessionProfitUsd)} broker-realized net` : 'Session totals unavailable');
    text('signal', last?.best ? `${last.best.symbol} ${last.best.direction} ${last.best.strength}% · ${last.best.timeframe}` : 'No verified best-market scan');
    // A poll countdown is not a promised entry. Never label it as an imminent trade.
    text('countdown', !last?.enabled || stale || !Number.isFinite(last.nextCheckAt) ? 'No entry scheduled' : `Next backend check in ${Math.max(0, Math.ceil((last.nextCheckAt - last.serverTime - (now() - receivedAt)) / 1000))}s — entry conditional`);
    text('notice', last?.notice || 'Live adapters are not enabled in this release. Exact realized profit is not guaranteed.');
  }
  async function refresh() {
    if (busy || !mounted()) return;
    busy = true; const version = revision;
    try {
      const result = await request('/api/sniper/loop');
      if (!mounted() || version !== revision) return;
      if (result?.contract !== 'sniper-loop-v1' || typeof result.enabled !== 'boolean') throw new Error('UNVERIFIED_STATUS');
      last = result; receivedAt = now();
    } catch { if (mounted() && version === revision) { last = null; receivedAt = 0; } }
    finally { busy = false; paint(); }
  }
  async function stop() {
    // Supersede an in-flight GET so it cannot paint an old ON state after this request.
    const version = ++revision;
    text('reason', 'Requesting backend OFF. This does not close existing positions or cancel broker SL/TP.');
    try {
      const result = await request('/api/sniper/loop/stop', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
      if (!mounted() || version !== revision) return;
      if (result?.ok !== true || result.data?.enabled !== false || result.data?.contract !== 'sniper-loop-v1') throw new Error('STOP_NOT_CONFIRMED');
      last = result.data; receivedAt = now(); paint();
    } catch {
      if (mounted() && version === revision) { last = null; receivedAt = 0; paint(); text('reason', 'OFF NOT CONFIRMED — backend unreachable. Inspect the broker and use the independent emergency STOP. No automatic retry.'); }
    }
  }
  const refreshButton = node('refresh'), stopButton = node('stop');
  refreshButton?.addEventListener('click', refresh); stopButton?.addEventListener('click', stop); paint();
  return { refresh, paint, dispose() { disposed = true; revision++; refreshButton?.removeEventListener('click', refresh); stopButton?.removeEventListener('click', stop); } };
}
