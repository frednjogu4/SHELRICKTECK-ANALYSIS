import { createOperatingModeService } from './lib/operatingmode.js';

export function mountOperatingModeApi(app, { service = null, ...options } = {}) {
  let svc = service;
  const get = () => svc || (svc = createOperatingModeService(options));
  app.locals.operatingMode = { start: () => get().start(), stop: () => svc ? svc.stop?.() : null, halt: () => svc ? svc.halt?.() : null, resume: () => svc ? svc.resume?.() : null, close: () => svc ? svc.close?.() : null, status: () => get().status(), executionGuard: mode => get().executionGuard(mode), account: () => get().account(), market: (symbol, mode) => get().market(symbol, mode), probeBroker: () => get().probeBroker?.(), analyzeOnce: () => get().analyzeOnce?.(), armDemo: confirmed => get().armDemo?.(confirmed), disarmDemo: () => get().disarmDemo?.(), rebind: (confirmed, accountKey = null) => get().rebind?.(confirmed, accountKey), configure: (patch, revision) => get().configure(patch, revision) };
  const base = '/api/operating-mode';
  const send = (req, res) => { res.set('Cache-Control', 'no-store'); const data = get().status(); res.json(data); };
  app.get(base, send);
  app.get(base + '/status', send);
  app.post(base + '/rebind', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (options.hosted) return res.status(403).json({ ok: false, code: 'HOSTED_READ_ONLY' });
    if (req.body?.confirmed !== true) return res.status(400).json({ ok: false, code: 'EXPLICIT_ACCOUNT_REBIND_REQUIRED' });
    const accountKey = req.body.accountKey ?? null;
    if (accountKey !== null && (typeof accountKey !== 'string' || !/^[a-f0-9]{32}$/.test(accountKey))) return res.status(400).json({ ok: false, code: 'MT5_ACCOUNT_UNVERIFIED' });
    const result = await get().rebind?.(true, accountKey) || { ok: false, code: 'OPERATING_REBIND_UNAVAILABLE' };
    return res.status(result.ok ? 200 : result.code === 'EMERGENCY_STOP' ? 503 : 409).json(result);
  });
  app.post(base + '/arm', (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (options.hosted) return res.status(403).json({ ok: false, code: 'HOSTED_READ_ONLY' });
    if (req.body?.confirmed !== true) return res.status(400).json({ ok: false, code: 'DEMO_ARM_CONFIRMATION_REQUIRED' });
    const result = get().armDemo?.(true) || { ok: false, code: 'DEMO_ARM_UNAVAILABLE' };
    return res.status(result.ok ? 200 : result.code === 'EMERGENCY_STOP' ? 503 : 409).json(result);
  });
  app.post(base + '/disarm', (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (options.hosted) return res.status(403).json({ ok: false, code: 'HOSTED_READ_ONLY' });
    const result = get().disarmDemo?.() || { ok: false, code: 'DEMO_DISARM_UNAVAILABLE' };
    return res.status(result.ok ? 200 : 409).json(result);
  });
  app.post(base, (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (options.hosted) return res.status(403).json({ ok: false, code: 'HOSTED_READ_ONLY' });
    const body = req.body || {}, patch = body.configuration || Object.fromEntries(Object.entries(body).filter(([key]) => key !== 'revision'));
    if (body.configuration && Object.keys(body).some(k => !['configuration', 'revision'].includes(k))) return res.status(400).json({ ok: false, code: 'INVALID_OPERATING_CONFIGURATION' });
    const result = get().configure(patch, body.revision);
    const status = result.ok ? 200 : result.code === 'OPERATING_CONFIGURATION_CONFLICT' ? 409 : result.code === 'OPERATING_STORAGE_UNAVAILABLE' ? 503 : 400;
    return res.status(status).json({ ...result, ...(result.ok ? { status: get().status() } : {}) });
  });
  return get;
}
