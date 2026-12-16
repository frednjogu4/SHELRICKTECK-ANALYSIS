/*
 * Health checks for an automatic update, run in an isolated SANDBOX copy:
 *   <install>/updates/sandbox-<stamp>/  = packaged code of the tree under test
 *                                        + a restored copy of the verified data backup.
 * The live installation's database, journals, credentials and running
 * services are never touched. The sandbox API runs on 127.0.0.1 with a random
 * port, its own random local token, the durable scanner disabled, broker and
 * AI keys stripped from the environment, and is stopped after the checks.
 * Node resolves dependencies from the installation's node_modules.
 */
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { packagedFiles } from './update-verify.mjs';
import { restoreGroupTo } from './update-backup.mjs';
import { redact } from '../../server/lib/updatestore.js';

export const FRONTEND_MOUNTS = Object.freeze(['chartDeskRoot', 'marketScannerRoot', 'settingsCentreRoot', 'intelCentreRoot', 'commandCentreRoot']);

const freePort = () => new Promise((resolve, reject) => {
  const s = createServer(); s.unref(); s.on('error', reject);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

/** Mount points the installed frontend has; a new release must keep them. */
export function frontendMarkers(root) {
  try { const html = readFileSync(join(root, 'dist', 'index.html'), 'utf8'); return FRONTEND_MOUNTS.filter((id) => html.includes(`id="${id}"`)); } catch { return []; }
}

function sandboxEnv(port, token, base = process.env) {
  const keep = ['PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'ComSpec', 'PATHEXT', 'LANG'];
  const env = {};
  for (const k of keep) if (base[k] !== undefined) env[k] = base[k];
  return { ...env, HOST: '127.0.0.1', PORT: String(port), AURUM_LOCAL_API_TOKEN: token, AURUM_SIGNAL_SCANNER_ENABLED: 'false',
    ENVIRONMENT: 'demo', DERIV_TRADING_ENABLED: 'false', DERIV_ALLOW_BROWSER_EXEC: 'false', WA_AUTO_SHARE: 'false', NODE_ENV: 'production', AURUM_UPDATE_SANDBOX: '1' };
}

async function bootServer(dir, port, token, timeoutMs) {
  const child = spawn(process.execPath, ['server/server.js'], { cwd: dir, env: sandboxEnv(port, token), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let out = '';
  const grab = (b) => { out = (out + b.toString()).slice(-4000); };
  child.stdout.on('data', grab); child.stderr.on('data', grab);
  let exited = null;
  child.once('exit', (code) => { exited = code ?? -1; });
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline && exited === null) {
    try { const r = await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(1500) }); if (r.ok) return { child, out: () => out }; } catch { /* starting */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  child.kill('SIGKILL');
  throw new Error(exited !== null ? `API exited during start (code ${exited}): ${redact(out.split('\n').filter(Boolean).slice(-3).join(' | '))}` : 'API did not answer /healthz in time');
}

async function stopServer(h) {
  if (!h || h.child.exitCode !== null) return;
  const done = new Promise((r) => h.child.once('exit', r));
  h.child.kill('SIGTERM');
  const t = setTimeout(() => h.child.kill('SIGKILL'), 6000);
  await done; clearTimeout(t);
}

/**
 * Run all checks. `codeRoot` is the tree under test (staged candidate,
 * the installation after copy, or the installation after rollback).
 */
export async function sandboxHealth({ installRoot, codeRoot, expectedBuildId, markers = [], backup = null, python = null, timeoutMs = 60_000, now = new Date() } = {}) {
  const checks = [];
  const add = (id, label, ok, detail = '', critical = true) => { checks.push({ id, label, ok: Boolean(ok), critical, detail: redact(detail) }); return ok; };
  const stamp = now.toISOString().replace(/\D/g, '').slice(0, 14);
  const dir = join(installRoot, 'updates', `sandbox-${stamp}-${randomBytes(3).toString('hex')}`);
  let server = null;
  try {
    /* 1. Static: code copy, bridge source, frontend. */
    mkdirSync(dir, { recursive: true });
    for (const f of packagedFiles(codeRoot)) { const dst = join(dir, ...f.rel.split('/')); mkdirSync(dirname(dst), { recursive: true }); copyFileSync(f.src, dst); }
    const dataDir = join(dir, 'server', 'data');
    const sd = backup?.groups?.find((g) => g.name === 'server-data');
    if (sd?.manifestSha256) restoreGroupTo(sd, dataDir, python || backup.python); else mkdirSync(dataDir, { recursive: true });
    const br = backup?.groups?.find((g) => g.name === 'bridge-records');
    if (br?.manifestSha256) {
      const tmp = join(dir, '.bridge-records'); restoreGroupTo(br, tmp, python || backup.python);
      if (existsSync(join(tmp, 'emergency_stop.json'))) copyFileSync(join(tmp, 'emergency_stop.json'), join(dir, 'bridge', 'emergency_stop.json'));
      rmSync(tmp, { recursive: true, force: true });
    }
    const bridgePy = readdirSync(join(dir, 'bridge')).filter((n) => n.endsWith('.py'));
    if (python) {
      const r = spawnSync(python.cmd, [...python.pre, '-c', 'import ast,sys\nfor p in sys.argv[1:]:\n  ast.parse(open(p,encoding="utf-8").read(),p)', ...bridgePy.map((n) => join(dir, 'bridge', n))], { encoding: 'utf8', timeout: 60_000, windowsHide: true });
      add('bridge_source', 'MT5 bridge source parses (startup)', r.status === 0, r.status === 0 ? `${bridgePy.length} Python file(s)` : String(r.stderr).trim().split('\n').pop());
    } else add('bridge_source', 'MT5 bridge source parses (startup)', false, 'Python 3 not found');
    let html = '';
    try { html = readFileSync(join(dir, 'dist', 'index.html'), 'utf8'); } catch { /* checked below */ }
    const meta = /<meta name="aurum-build" content="([^"]+)">/.exec(html)?.[1] || null;
    add('frontend_build', 'Frontend files carry the expected build', meta === expectedBuildId, `dist/index.html build ${meta || 'missing'}, expected ${expectedBuildId}`);
    const lost = markers.filter((id) => !html.includes(`id="${id}"`));
    add('frontend_modules', 'Chart Desk, scanner and other screens present', lost.length === 0, lost.length ? `missing ${lost.join(', ')}` : `${markers.length} screen mount(s) present`);

    /* 2. Boot the API in the sandbox. */
    const token = randomBytes(24).toString('hex');
    const port = await freePort();
    const base = `http://127.0.0.1:${port}`;
    const get = async (path, headers = {}, init = {}) => {
      const r = await fetch(base + path, { ...init, headers: { ...headers, ...(init.headers || {}) }, signal: AbortSignal.timeout(8000) });
      let body = null; const text = await r.text();
      try { body = JSON.parse(text); } catch { body = text; }
      return { status: r.status, body };
    };
    const auth = { 'x-aurum-local-api-token': token };
    try { server = await bootServer(dir, port, token, timeoutMs); add('startup', 'Application starts', true, 'API answered /healthz'); }
    catch (e) { add('startup', 'Application starts', false, e.message); return { ok: false, checks }; }

    const page = await get('/').catch((e) => ({ status: 0, body: String(e.message) }));
    add('frontend_served', 'Frontend loads', page.status === 200 && typeof page.body === 'string' && page.body.includes(`content="${expectedBuildId}"`), `GET / → ${page.status}`);
    const bj = await get('/build.json').catch(() => ({ status: 0, body: null }));
    add('build_json', 'Served build identity', bj.status === 200 && bj.body?.id === expectedBuildId, `GET /build.json → ${bj.status} ${bj.body?.id || ''}`);
    const health = await get('/api/health').catch(() => ({ status: 0, body: null }));
    add('api_health', 'Backend API health', health.status === 200 && health.body?.ok === true, `GET /api/health → ${health.status}`);
    add('release_identity', 'API reports the new release', health.body?.release?.id === expectedBuildId, `release ${health.body?.release?.id || 'unavailable'}`);
    add('market_data_catalogue', 'Market data catalogue loaded', Number(health.body?.symbols) > 0, `${Number(health.body?.symbols) || 0} symbol(s)`);
    add('market_data_live', 'Live provider reachability', true, 'Not tested in the sandbox (it makes no provider calls); the app re-checks the live feed when it starts.', false);

    const unauth = await get('/api/platform/status').catch(() => ({ status: 0, body: null }));
    const authed = await get('/api/platform/status', auth).catch(() => ({ status: 0, body: null }));
    const foreign = await get('/api/health', { origin: 'https://example.invalid' }).catch(() => ({ status: 0, body: null }));
    const mint = await get('/api/local-session', { 'content-type': 'application/json' }, { method: 'POST', body: '{}' }).catch(() => ({ status: 0, body: null }));
    add('auth_required', 'Authentication required for the API', unauth.status === 401 && unauth.body?.error === 'local_auth_required', `no credential → ${unauth.status}`);
    add('auth_accepts_session', 'Authenticated requests accepted', authed.status === 200, `with the sandbox credential → ${authed.status}`);
    add('origin_protection', 'Foreign origins refused', foreign.status === 403, `foreign origin → ${foreign.status}`);
    add('session_protection', 'Session minting restricted to the local page', mint.status === 403, `cross-context session request → ${mint.status}`);

    const stats = await get('/api/sniper/signals/stats', auth).catch(() => ({ status: 0, body: null }));
    const paper = await get('/api/paper-replay/status', auth).catch(() => ({ status: 0, body: null }));
    add('database_signals', 'Signal database connectivity', stats.status === 200, `signal store → ${stats.status}`);
    add('database_paper', 'Paper replay database connectivity', paper.status === 200, `paper replay store → ${paper.status}`);
    const scan = await get('/api/sniper/signals/status', auth).catch(() => ({ status: 0, body: null }));
    add('scanner', 'Scanner service responds', scan.status === 200, `scanner status → ${scan.status} (scanning disabled inside the sandbox)`);
    const policy = await get('/api/release-policy', auth).catch(() => ({ status: 0, body: null }));
    const p = policy.body || {};
    add('analysis_only', 'Analysis-only / no live execution preserved', policy.status === 200 && p.executionAvailable === false && p.realExecution === false && p.automaticEntries === false, `executionAvailable ${p.executionAvailable}, realExecution ${p.realExecution}, automaticEntries ${p.automaticEntries}`);

    /* 3. Settings persistence: save the scanner settings, restart, read them back. */
    const snap = await get('/api/sniper/signals/snapshot', auth).catch(() => ({ status: 0, body: null }));
    const cfg = snap.body?.config;
    let persisted = false, pDetail = `snapshot → ${snap.status}`;
    if (snap.status === 200 && cfg && Number.isInteger(cfg.revision)) {
      const body = JSON.stringify({ enabled: false, symbols: cfg.symbols, timeframes: cfg.timeframes, intervalMs: cfg.intervalMs });
      const saved = await get('/api/sniper/signals/config', { ...auth, 'content-type': 'application/json', 'if-match': String(cfg.revision) }, { method: 'POST', body }).catch(() => ({ status: 0, body: null }));
      const rev = saved.body?.config?.revision;
      await stopServer(server); server = null;
      try {
        server = await bootServer(dir, port, token, timeoutMs);
        const again = await get('/api/sniper/signals/snapshot', auth).catch(() => ({ status: 0, body: null }));
        persisted = saved.status === 200 && Number.isInteger(rev) && again.body?.config?.revision === rev && JSON.stringify(again.body.config.symbols) === JSON.stringify(cfg.symbols);
        pDetail = `saved revision ${rev ?? 'none'} (HTTP ${saved.status}); after restart ${again.body?.config?.revision ?? 'unreadable'}`;
      } catch (e) { pDetail = `restart failed: ${e.message}`; }
    }
    add('settings_persistence', 'Settings persist across a restart', persisted, pDetail);
    return { ok: checks.every((c) => c.ok || !c.critical), checks };
  } catch (e) {
    add('sandbox', 'Health-check sandbox', false, e.message);
    return { ok: false, checks };
  } finally {
    await stopServer(server).catch(() => {});
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }
}
