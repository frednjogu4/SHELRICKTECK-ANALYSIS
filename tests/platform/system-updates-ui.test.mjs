/*
 * Settings → System updates (src/updates), bundled with esbuild as Vite does
 * and mounted under jsdom. It shows only what the local updater recorded,
 * shows N/A-style text when nothing is recorded, changes only the update
 * settings, carries no install/execution control, and notifies once per
 * new install / rollback. Plus the static wiring in index.html / main.js.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (p) => readFileSync(join(root, p), 'utf8');
const dom = new JSDOM('<!doctype html><html><head></head><body><div id="systemUpdatesRoot"></div></body></html>', { url: 'http://127.0.0.1:8788/' });
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'Event', 'MouseEvent', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame']) {
  if (!(key in globalThis) || key === 'window' || key === 'document') Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true, writable: true });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = false;
const dir = mkdtempSync(join(tmpdir(), 'sys-updates-ui-'));
const entry = join(dir, 'entry.ts');
writeFileSync(entry, `export { mountSystemUpdates } from ${JSON.stringify(join(root, 'src/updates/mount.tsx'))};\nexport { SEEN_KEY } from ${JSON.stringify(join(root, 'src/updates/store.ts'))};\n`);
const out = join(dir, 'm.mjs');
await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'browser', outfile: out, jsx: 'automatic', logLevel: 'silent', define: { 'process.env.NODE_ENV': '"production"' }, nodePaths: [join(root, 'node_modules')] });
const M = await import(pathToFileURL(out).href);
test.after(() => { rmSync(dir, { recursive: true, force: true }); dom.window.close(); });
const settle = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const memStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); } }; };

const NOW = Date.parse('2026-11-23T12:00:00Z');
function status(over = {}) {
  return {
    schema: 'shelricktech-system-updates-v1', available: true, reason: null,
    installed: { sha: 'b'.repeat(40), buildId: 'build-new', version: '1.0.1', source: 'receipt' },
    settings: { schema: 'x', autoCheck: true, autoDownload: true, autoInstall: true, schedule: '15m', updatedAt: null, updatedBy: 'default' },
    state: {
      lastCheckAt: '2026-11-23T11:58:00Z', lastCheck: { status: 'CURRENT', mode: 'scheduled', installed: { sha: 'b'.repeat(40) } },
      lastSuccessAt: '2026-11-23T08:00:00Z',
      lastInstall: { status: 'INSTALLED', at: '2026-11-23T08:00:00Z', backupDir: 'C:\\Shelricktech\\backups\\backup-20261123-080000', checks: [{ id: 'api_health', label: 'Backend API health', ok: true, critical: true, detail: '200' }, { id: 'market_data_live', label: 'Live provider reachability', ok: true, critical: false, detail: 'Not tested in the sandbox' }] },
      lastBackup: { dir: 'C:\\Shelricktech\\backups\\backup-20261123-080000', at: '2026-11-23T08:00:00Z', previousBuildId: 'build-old', previousSha: 'a'.repeat(40), verified: true, data: [{ name: 'server-data', files: 3, manifestSha256: 'c'.repeat(64) }] },
      rollback: { available: true, backupDir: 'C:\\Shelricktech\\backups\\backup-20261123-080000', previousBuildId: 'build-old', previousSha: 'a'.repeat(40) },
      staged: null
    },
    history: { verified: true, total: 2, entries: [
      { seq: 2, at: '2026-11-23T08:00:00Z', event: 'INSTALLED', status: 'OK', from: 'aaaaaaaaaaaa', to: 'bbbbbbbbbbbb', detail: 'build build-new; 4 file(s) changed; all critical health checks passed' },
      { seq: 1, at: '2026-11-23T07:59:00Z', event: 'INSTALL_STARTED', status: 'STARTED', from: 'aaaaaaaaaaaa', to: 'bbbbbbbbbbbb', detail: 'mode launch' }
    ] },
    schedules: [{ id: '15m', label: 'Every 15 minutes' }, { id: '1h', label: 'Every hour' }, { id: 'launch', label: 'Only when the app is started' }],
    mandatory: [{ id: 'verify', label: 'Package verification' }, { id: 'backup', label: 'Verified backup before installation' }, { id: 'health', label: 'Post-installation health checks' }, { id: 'rollback', label: 'Automatic rollback on failure' }, { id: 'audit', label: 'Update history and audit logging' }],
    backups: 2, running: false, ...over
  };
}
function harness({ data = status(), hosted = false, storage = memStorage() } = {}) {
  const calls = [], toasts = [];
  let current = data;
  const request = async (path, init = {}) => {
    calls.push({ path, method: init.method || 'GET', body: init.body });
    if (path === '/api/system/updates') return new Response(JSON.stringify(current), { status: 200 });
    if (path === '/api/system/updates/settings') { current = { ...current, settings: { ...current.settings, ...init.body } }; return new Response(JSON.stringify({ ok: true }), { status: 200 }); }
    if (path === '/api/system/updates/check') return new Response('{}', { status: 202 });
    return new Response('{}', { status: 404 });
  };
  const el = document.getElementById('systemUpdatesRoot');
  const ctl = M.mountSystemUpdates(el, { request, hosted: () => hosted, now: () => NOW, storage, setTimeout: () => 0, notify: (t, b, k) => toasts.push({ t, b, k }) });
  return { el, ctl, calls, toasts, set: (d) => { current = d; } };
}

test('dashboard shows every recorded field, mandatory safeguards and the integrity-checked history', async () => {
  const { el, ctl } = harness();
  ctl.open(); await settle();
  const text = el.textContent;
  for (const want of ['Installed version', 'v1.0.1', 'build build-new', 'Latest verified release', 'Update availability', 'Up to date', 'Last update check', 'Last successful update', 'Backup status', 'Verified', 'previous build build-old', 'server-data 3 file(s)', 'Package verification', 'Installation status', 'Installed — all critical checks passed', 'Rollback availability', 'Previous build build-old', 'Update history (2)', 'Integrity verified', 'Always on', 'Automatic rollback on failure', 'Verified backup before installation', 'never overwritten'])
    assert.ok(text.includes(want), `missing: ${want}`);
  assert.match(text, /2026-11-23 11:58 UTC · 2 min ago/);
  assert.match(text, /\(advisory\)/, 'non-critical checks are labelled advisory');
  assert.ok(!/C:\\Shelricktech/.test(text), 'shows only the tail of local paths');
  const boxes = [...el.querySelectorAll('input[type=checkbox]')];
  assert.equal(boxes.length, 3); assert.ok(boxes.every((b) => b.checked));
  assert.equal(el.querySelector('select').value, '15m');
  const labels = [...el.querySelectorAll('button')].map((b) => b.textContent.trim().toLowerCase());
  assert.deepEqual(labels, ['check now', 'refresh']);
  for (const l of labels) assert.doesNotMatch(l, /buy|sell|place|execute|submit|order|install|close position|modify/);
  ctl.dispose();
});

test('settings controls save through the API and a manual check can be requested; nothing installs from the page', async () => {
  const { el, ctl, calls } = harness();
  ctl.open(); await settle();
  const install = el.querySelectorAll('input[type=checkbox]')[2];
  install.click(); await settle();
  assert.deepEqual(calls.find((c) => c.path === '/api/system/updates/settings').body, { autoInstall: false });
  const sel = el.querySelector('select');
  sel.value = 'launch'; sel.dispatchEvent(new window.Event('change', { bubbles: true })); await settle();
  assert.deepEqual(calls.filter((c) => c.path === '/api/system/updates/settings').map((c) => c.body), [{ autoInstall: false }, { schedule: 'launch' }]);
  [...el.querySelectorAll('button')].find((b) => b.textContent === 'Check now').click(); await settle();
  assert.ok(calls.some((c) => c.path === '/api/system/updates/check' && c.method === 'POST'));
  assert.match(el.textContent, /Checking GitHub for a verified release/);
  assert.ok(calls.every((c) => c.path.startsWith('/api/system/updates')), 'no other endpoint is called');
  ctl.dispose();
});

test('nothing recorded yet → explicit “none” text, never invented values; failures and rollbacks are shown as such', async () => {
  const empty = status({ installed: { sha: null, buildId: null, version: null, source: null }, state: {}, history: { verified: true, total: 0, entries: [] } });
  let h = harness({ data: empty });
  h.ctl.open(); await settle();
  for (const want of ['No check recorded yet', 'None recorded yet', 'None recorded by the automatic updater', 'No automatic backup yet', 'No installation recorded yet', 'No update events recorded yet']) assert.ok(h.el.textContent.includes(want), want);
  assert.match(h.el.textContent, /v— · build — · commit —/);
  h.ctl.dispose();
  const rolled = status({ state: { lastCheckAt: '2026-11-23T11:00:00Z', lastCheck: { status: 'ROLLED_BACK', mode: 'launch' }, lastInstall: { status: 'ROLLED_BACK', at: '2026-11-23T11:00:00Z', phase: 'post-install verification', error: 'POST_INSTALL_HEALTH_FAILED: Authentication required for the API: no credential → 200', checks: [{ id: 'auth_required', label: 'Authentication required for the API', ok: false, critical: true, detail: '200' }] } }, history: { verified: false, total: 1, entries: [] } });
  h = harness({ data: rolled });
  h.ctl.open(); await settle();
  assert.match(h.el.textContent, /Failed and rolled back — previous version restored and verified/);
  assert.match(h.el.textContent, /failed at: post-install verification/);
  assert.match(h.el.textContent, /1 critical failed/);
  assert.match(h.el.textContent, /Integrity check failed/);
  h.ctl.dispose();
});

test('hosted website and API errors are explained without contacting the update API', async () => {
  let h = harness({ hosted: true });
  h.ctl.open(); await settle();
  assert.match(h.el.textContent, /apply to the Windows installation/); assert.equal(h.calls.length, 0);
  h.ctl.dispose();
  const el = document.getElementById('systemUpdatesRoot');
  const ctl = M.mountSystemUpdates(el, { request: async () => new Response('{}', { status: 404 }), hosted: () => false, now: () => NOW, storage: null, setTimeout: () => 0 });
  ctl.open(); await settle();
  assert.match(el.textContent, /older than this screen or not running/);
  ctl.dispose();
  const ctl2 = M.mountSystemUpdates(el, { request: async () => new Response('{"available":true}', { status: 200 }), hosted: () => false, now: () => NOW, storage: null, setTimeout: () => 0 });
  ctl2.open(); await settle();
  assert.match(el.textContent, /unexpected update status/, 'schema validated before rendering');
  ctl2.dispose();
});

test('one notification per new install / rollback since the last look; first look only records the position', async () => {
  const storage = memStorage();
  const h = harness({ storage });
  assert.equal(await h.ctl.checkNews(), 0); assert.equal(h.toasts.length, 0);
  assert.equal(storage.getItem(M.SEEN_KEY), '2');
  const next = status();
  next.history = { verified: true, total: 4, entries: [
    { seq: 4, at: '2026-11-23T11:00:00Z', event: 'ROLLED_BACK', status: 'ROLLED_BACK', from: 'bbbbbbbbbbbb', to: 'cccccccccccc', detail: 'POST_INSTALL_HEALTH_FAILED: scanner' },
    { seq: 3, at: '2026-11-23T10:59:00Z', event: 'INSTALL_STARTED', status: 'STARTED', from: 'bbbbbbbbbbbb', to: 'cccccccccccc', detail: 'mode launch' },
    ...next.history.entries] };
  h.set(next);
  assert.equal(await h.ctl.checkNews(), 1);
  assert.deepEqual(h.toasts.map((x) => [x.t, x.k]), [['Update rolled back', 'err']]);
  assert.equal(await h.ctl.checkNews(), 0, 'not repeated');
  h.ctl.dispose();
});

test('static wiring: Settings chip + card, lazy mount, loopback-only news check, no innerHTML, tsconfig coverage', () => {
  const html = read('index.html'), main = read('src/main.js');
  assert.match(html, /<button type="button" class="chip" data-set-jump="settingsSystemUpdates">System Updates<\/button>/);
  assert.match(html, /<section class="card" id="settingsSystemUpdates" data-settings-panel="settingsSystemUpdates" aria-label="System updates">\s*<div id="systemUpdatesRoot" aria-live="polite"><\/div>/);
  assert.match(main, /import \{mountSystemUpdates\} from '\.\/updates\/mount\.tsx';/);
  assert.match(main, /if\(btn\.dataset\.setJump==='settingsSystemUpdates'\)ensureSystemUpdates\(\)\?\.open\(\);/);
  assert.match(main, /hosted:\(\)=>!isLoopbackPage\(\)/);
  assert.match(read('tsconfig.json'), /"src\/updates\/\*\*\/\*\.tsx"/);
  for (const f of readdirSync(join(root, 'src/updates'))) {
    const src = read(`src/updates/${f}`);
    assert.doesNotMatch(src, /innerHTML|dangerouslySetInnerHTML|eval\(|placeOrder|order_send|\/api\/(?:deriv|mt5|order|trade)|bridge\//, f);
    assert.doesNotMatch(src, /from '\.\.\/(?:manual|sniper|bridge|derivws)/, f);
  }
});
