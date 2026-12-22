/*
 * Settings & Control Centre (src/controlcentre): bundled with esbuild as Vite does.
 * Covers the validated configuration (defaults, rejection of invalid values,
 * persistence across a restart), the hash-chained audit trail, the notification
 * policy, verified restore points (safety point before a restore), import
 * validation (credentials refused), read-only health checks, the staged
 * draft/save/cancel flow, a jsdom render of every section, and the static
 * wiring / safety rules (no order path, no fetch/POST, no innerHTML).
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
const dom = new JSDOM('<!doctype html><html><head></head><body><div id="ccRoot"></div><div id="park"></div></body></html>', { url: 'http://127.0.0.1:8788/' });
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'Event', 'MouseEvent', 'KeyboardEvent', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame']) {
  if (!(key in globalThis) || key === 'window' || key === 'document') Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true, writable: true });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = false;
const dir = mkdtempSync(join(tmpdir(), 'control-centre-'));
const entry = join(dir, 'entry.ts');
const src = (p) => JSON.stringify(join(root, p));
writeFileSync(entry, [
  `export * from ${src('src/controlcentre/config.ts')};`,
  `export { ControlRuntime, categoryOf, interpret, redact } from ${src('src/controlcentre/runtime.ts')};`,
  `export { CC_SECTIONS, CC_SECTION_IDS, LEGACY_JUMPS, LEGACY_HOSTS, searchSettings } from ${src('src/controlcentre/sections.ts')};`,
  `export { createIntelPort, chartPrefsErrors } from ${src('src/controlcentre/adapters.ts')};`,
  `export { CcStore } from ${src('src/controlcentre/store.ts')};`,
  `export { mountControlCentre } from ${src('src/controlcentre/mount.tsx')};`,
  `export { notify, setNotificationPolicy, initNotifications } from ${src('src/notify.js')};`
].join('\n'));
const out = join(dir, 'm.mjs');
await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'browser', outfile: out, jsx: 'automatic', logLevel: 'silent', define: { 'process.env.NODE_ENV': '"production"' }, nodePaths: [join(root, 'node_modules')] });
const M = await import(pathToFileURL(out).href);
test.after(() => { rmSync(dir, { recursive: true, force: true }); dom.window.close(); });
const settle = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const memStorage = () => { const m = new Map(); return { m, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); } }; };

const NOW = Date.parse('2026-11-23T09:00:00Z'); /* 12:00 in Nairobi */
function runtime(over = {}) {
  let now = over.now ?? NOW;
  const requests = [];
  const storage = over.storage ?? memStorage();
  const intel = { v: { a: 1 } };
  const rt = new M.ControlRuntime({
    storage, now: () => now, setInterval: () => 1, clearInterval: () => {},
    request: over.request ?? (async (path) => { requests.push(path); return { ok: true, status: 200, data: path === '/api/health' ? { ok: true, runtime: 'local', symbols: 26, release: { version: '1.0.0', git: '63024d41766f', id: 'b20073ead90a3' } } : path === '/api/platform/status' ? { authority: 'READ_ONLY_DIAGNOSTICS', runtime: 'local', execution: { available: false } } : {} }; }),
    hosted: over.hosted ?? (() => false), doc: document,
    paperExport: () => null, paperRestore: () => ({ ok: true, errors: [] }),
    intelRead: () => intel.v, intelWrite: (v) => { intel.v = v; return { ok: true, error: null }; },
    signedIn: () => true, signOut: over.signOut ?? (() => {}),
    offsite: over.offsite ?? null
  });
  return { rt, storage, requests, intel, setNow: (t) => { now = t; } };
}

test('defaults: Nairobi (EAT, UTC+3), en-GB, landing overview, all notification categories on', () => {
  const d = M.defaultControl(NOW);
  assert.equal(d.general.timeZone, 'Africa/Nairobi');
  assert.equal(d.general.locale, 'en-GB');
  assert.equal(d.general.landingPage, 'overview');
  assert.equal(M.zoneOffsetLabel('Africa/Nairobi', NOW), 'UTC+3');
  assert.ok(Object.values(d.notifications.categories).every(Boolean));
  assert.deepEqual(M.controlErrors(d, M.CC_SECTION_IDS), []);
  assert.ok(!d.signals.listTfs.includes('H1'), 'no unsupported timeframe is offered');
});

test('invalid values are rejected and nothing is saved', () => {
  const { rt, storage } = runtime();
  const d = rt.get();
  for (const bad of [
    { ...d, general: { ...d.general, timeZone: 'Mars/Olympus' } },
    { ...d, notifications: { ...d.notifications, quiet: { enabled: true, start: '25:00', end: '07:00' } } },
    { ...d, risk: { ...d.risk, riskPct: 500 } },
    { ...d, general: { ...d.general, refreshSec: 1 } }
  ]) {
    const r = rt.save(bad);
    assert.equal(r.ok, false);
    assert.ok(r.errors.length > 0);
  }
  assert.equal(storage.getItem(M.CONTROL_KEY), null, 'no write on a rejected save');
});

test('settings persist across a restart and changes are audited in a verifying hash chain', () => {
  const s = memStorage();
  const a = runtime({ storage: s });
  const d = a.rt.get();
  const r = a.rt.save({ ...d, general: { ...d.general, timeZone: 'Europe/London', timeFormat: '12h' } });
  assert.equal(r.ok, true);
  assert.ok(r.changes.some((c) => c.path === 'general.timeZone'));
  const b = runtime({ storage: s });
  assert.equal(b.rt.get().general.timeZone, 'Europe/London');
  assert.equal(b.rt.get().general.timeFormat, '12h');
  assert.equal(b.rt.auditVerified, true);
  assert.ok(b.rt.auditTrail().some((e) => e.type === 'settings'));
  /* tampering is detected; the edited trail is kept aside, not deleted */
  const trail = JSON.parse(s.getItem(M.CONTROL_AUDIT_KEY));
  trail[0].title = 'edited';
  s.setItem(M.CONTROL_AUDIT_KEY, JSON.stringify(trail));
  const c = runtime({ storage: s });
  assert.equal(c.rt.auditVerified, false);
  assert.ok([...s.m.keys()].some((k) => k.startsWith(`${M.CONTROL_AUDIT_KEY}-unverified-`)));
});

test('a corrupted stored value falls back to its default with a visible note', () => {
  const s = memStorage();
  s.setItem(M.CONTROL_KEY, JSON.stringify({ ...M.defaultControl(NOW), general: { ...M.defaultControl(NOW).general, timeZone: 'Nowhere/City', refreshSec: -5 } }));
  const { rt } = runtime({ storage: s });
  assert.equal(rt.get().general.timeZone, 'Africa/Nairobi');
  assert.match(rt.loadNote ?? '', /invalid/i);
});

test('notification policy: category off, quiet hours and frequency limit hold back interruptions', () => {
  const { rt, setNow } = runtime();
  const d = rt.get();
  assert.equal(rt.policy({ title: 'Signal', tag: 'signal' }).popup, true);
  rt.save({ ...d, notifications: { ...d.notifications, categories: { ...d.notifications.categories, error: false } } });
  const p = rt.policy({ kind: 'err', title: 'Feed error' });
  assert.equal(p.category, 'error');
  assert.equal(p.popup, false); assert.equal(p.browser, false); assert.equal(p.sound, false);
  const d2 = rt.get();
  rt.save({ ...d2, notifications: { ...d2.notifications, quiet: { enabled: true, start: '11:00', end: '13:00' } } });
  assert.equal(rt.policy({ title: 'System ready' }).reason, 'quiet hours');
  const d3 = rt.get();
  rt.save({ ...d3, notifications: { ...d3.notifications, quiet: { ...d3.notifications.quiet, enabled: false }, frequency: '1m' } });
  assert.equal(rt.policy({ title: 'System ready', tag: 'system' }).popup, true);
  assert.match(rt.policy({ title: 'System ready', tag: 'system' }).reason ?? '', /frequency/);
  setNow(NOW + 61_000);
  assert.equal(rt.policy({ title: 'System ready', tag: 'system' }).popup, true);
});

test('notify(): the policy gates pop-up / sound / browser but the history still records', () => {
  const toasts = [];
  M.initNotifications((t) => toasts.push(t));
  M.setNotificationPolicy(() => ({ popup: false, browser: false, sound: false }));
  M.notify('Held back', 'x', { tag: 'cc-test-1' });
  assert.equal(toasts.length, 0);
  M.setNotificationPolicy(null);
  M.notify('Shown', 'y', { tag: 'cc-test-2' });
  assert.deepEqual(toasts, ['Shown']);
  M.setNotificationPolicy(() => { throw new Error('boom'); });
  M.notify('Policy failure never blocks', 'z', { tag: 'cc-test-3' });
  assert.equal(toasts.length, 2);
  M.setNotificationPolicy(null);
});

test('restore points are verified by read-back; a failed write is reported, not claimed', () => {
  const s = memStorage();
  const broken = { ...s, setItem: (k, v) => { if (k === M.CONTROL_HISTORY_KEY) s.setItem(k, v.slice(0, 5)); else s.setItem(k, v); } };
  const { rt } = runtime({ storage: broken });
  const r = rt.createRestorePoint('test');
  assert.equal(r.ok, false);
  assert.equal(rt.state().lastBackupResult, 'FAILED');
  assert.equal(rt.restorePoints().length, 0);
});

test('restoring takes a safety point of the current settings first', () => {
  const { rt, intel } = runtime();
  const p1 = rt.createRestorePoint('baseline');
  assert.equal(p1.ok, true);
  const d = rt.get();
  rt.save({ ...d, general: { ...d.general, dateFormat: 'iso' } });
  intel.v = { a: 2 };
  const r = rt.restore(p1.point.id);
  assert.equal(r.ok, true);
  assert.equal(rt.get().general.dateFormat, 'dmy');
  assert.deepEqual(intel.v, { a: 1 });
  assert.ok(rt.restorePoints().some((p) => /safety point/.test(p.reason) && p.control.general.dateFormat === 'iso'));
  assert.equal(rt.restore('RP-NOPE').ok, false);
});

test('import: validated and staged; credential fields, foreign files and oversize files are refused', () => {
  const { rt } = runtime();
  const ok = rt.parseImport(rt.exportJson());
  assert.equal(ok.ok, true);
  assert.equal(ok.control.general.timeZone, 'Africa/Nairobi');
  assert.equal(rt.parseImport('{').ok, false);
  assert.equal(rt.parseImport(JSON.stringify({ kind: 'other', control: {} })).ok, false);
  const withKey = JSON.parse(rt.exportJson()); withKey.control.apiKey = 'sk-should-not-import';
  const r = rt.parseImport(JSON.stringify(withKey));
  assert.equal(r.ok, false); assert.match(r.errors[0], /credential/);
  assert.equal(rt.parseImport('x'.repeat(400_001)).ok, false);
  assert.ok(!/password|apiKey|secret/i.test(rt.exportJson().replace(/no passwords, API keys, tokens/, '')), 'export carries no credentials');
});

test('health check: GET probes only, hosted skips the local-only updater, release facts read from /api/health', async () => {
  const a = runtime();
  const run = await a.rt.runHealthCheck('manual');
  assert.equal(run.fail, 0);
  assert.deepEqual(a.requests, ['/api/health', '/api/platform/status', '/api/release-policy', '/api/system/updates', '/api/news/intel/health', '/api/wa/status']);
  assert.equal(a.rt.state().facts.release.sha, '63024d41766f');
  assert.equal(a.rt.state().facts.release.buildId, 'b20073ead90a3');
  const h = runtime({ hosted: () => true });
  await h.rt.runHealthCheck('manual');
  assert.ok(!h.requests.includes('/api/system/updates'));
  const f = runtime({ request: async () => { throw new Error('offline token=abc123secret'); } });
  const fr = await f.rt.runHealthCheck('manual');
  assert.equal(fr.ok, 0);
  assert.ok(fr.results.every((x) => !x.ok && !/abc123secret/.test(x.detail)), 'failures are reported and secrets redacted');
});

test('search finds settings across sections; every legacy jump maps to a real section', () => {
  assert.ok(M.searchSettings('time zone').some((r) => r.section === 'general'));
  assert.ok(M.searchSettings('quiet hours').some((r) => r.section === 'notifications'));
  assert.ok(M.searchSettings('rollback').some((r) => r.section === 'updates'));
  assert.equal(M.CC_SECTIONS.length, 19, 'overview + 18 sections');
  const html = read('index.html');
  const jumps = [...html.matchAll(/data-set-jump="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(jumps.length > 0);
  for (const j of jumps) assert.ok(M.CC_SECTION_IDS.includes(M.LEGACY_JUMPS[j]), `jump ${j} maps to a section`);
});

function store(over = {}) {
  const r = runtime(over);
  const intelStorage = memStorage();
  const deps = {
    runtime: r.rt, paper: null, intel: M.createIntelPort(intelStorage, () => null, () => NOW), chart: null,
    now: () => NOW, setInterval: () => 1, clearInterval: () => {}, setTimeout: (fn) => setTimeout(fn, 0), hosted: () => false,
    session: () => ({ signedIn: true, name: 'tester', mode: 'Live markets · no trading', broker: 'None' }),
    sessionLog: () => [], signOut: () => {}, go: () => {}, openUpdates: () => {},
    browserPermission: () => 'default', requestPermission: async () => 'default', testNotify: over.testNotify ?? (() => {}),
    credentials: () => [{ name: 'Claude API key (this tab)', present: true, where: 'Tab memory' }],
    cloudStatus: () => '', mt5Ready: () => false, feed: () => ({ status: 'idle', lastTickAt: 0 }), quote: () => null,
    download: over.download ?? (() => {}), host: () => null, park: () => document.getElementById('park'), confirm: () => true
  };
  if (over.hosted) deps.hosted = over.hosted;
  return { ...r, deps, cc: new M.CcStore(deps) };
}

test('draft flow: edits are staged, previewed, saved behind a restore point, or cancelled', () => {
  const { cc, rt } = store();
  assert.equal(cc.dirty(), false);
  assert.equal(cc.editControl((c) => ({ ...c, general: { ...c.general, timeZone: 'Bogus/Zone' } }), 'tz'), false, 'invalid edit refused');
  assert.equal(cc.editControl((c) => ({ ...c, general: { ...c.general, dateFormat: 'iso' } }), 'date'), true);
  assert.equal(rt.get().general.dateFormat, 'dmy', 'nothing changes before Save');
  assert.ok(cc.pending().some((p) => p.area === 'Control Centre' && p.after.includes('iso')));
  cc.restorePoint('RP-ANY');
  assert.match(cc.getSnapshot().flash?.text ?? '', /Save or cancel/);
  assert.equal(cc.save(), true);
  assert.equal(rt.get().general.dateFormat, 'iso');
  assert.ok(cc.previousPoint(), 'a "Before saving" restore point exists');
  assert.equal(cc.previousPoint().control.general.dateFormat, 'dmy');
  cc.editControl((c) => ({ ...c, general: { ...c.general, dateFormat: 'mdy' } }), 'date');
  cc.cancel();
  assert.equal(cc.dirty(), false);
  assert.equal(rt.get().general.dateFormat, 'iso');
  cc.resetSection('general');
  assert.ok(cc.pending().some((p) => p.after.includes('dmy')), 'reset stages defaults');
  cc.cancel();
});

test('AI settings edits that the AI sanitizer would change are refused, valid ones staged', () => {
  const { cc } = store();
  const before = cc.intel();
  assert.ok(before);
  cc.editIntel({ refreshSec: -1 });
  assert.equal(cc.pending().filter((p) => p.area === 'AI Market Intelligence').length, 0);
});

test('every section renders in jsdom without errors and shows no fabricated LIVE state', async () => {
  const { deps } = store();
  const nav = { manual: () => {}, security: () => {}, connections: () => {} };
  const root = document.getElementById('ccRoot');
  const h = M.mountControlCentre(root, { ...deps, nav });
  const errs = [];
  const onErr = (e) => errs.push(String(e.message || e));
  window.addEventListener('error', onErr);
  for (const [id] of M.CC_SECTIONS) {
    h.open(id);
    await settle(10);
    const main = root.querySelector('.cc-main');
    assert.ok(main && main.textContent.length > 40, `section ${id} rendered`);
    if (id === 'marketData') assert.match(main.textContent, /UNAVAILABLE/);
    if (id === 'security') assert.ok(!/sk-|Bearer /.test(main.textContent), 'credentials are never displayed');
    for (const b of main.querySelectorAll('button')) assert.ok(!/\b(buy|sell|place|execute|submit|close position|modify|order)\b/i.test(b.textContent), `${id}: no trading button (${b.textContent})`);
  }
  window.removeEventListener('error', onErr);
  assert.deepEqual(errs, []);
  assert.equal(root.querySelectorAll('[data-cc-section]').length, 19);
  /* search filters to real settings */
  h.store.setQuery('quiet');
  await settle(10);
  assert.match(root.textContent, /Quiet hours/i);
  h.dispose();
});

/* ---------------------------------------------------------------- Google Drive copy (src/drivebackup.js port) */
const DRIVE_STATUS = { schema: 'shelricktech-drive-backup-v1', available: true, hosted: false, source: 'auto', folder: 'G:\\My Drive\\SHELRICKTECK-Backups', driveRoot: 'G:\\My Drive', ready: true, exists: true, looksLikeDrive: true, files: 3, latest: { name: 'shelricktech-settings-20261123-085900Z-SAVED.json', bytes: 2100, at: '2026-11-23T08:59:00.000Z' }, keep: 200, reason: null };
function offsitePort(where = 'drive') {
  const saves = [];
  return {
    saves,
    save: async (f) => { saves.push(f); return where === 'drive' ? { ok: true, where, file: `file-${f.tag}.json`, folder: DRIVE_STATUS.folder, detail: `Saved to ${DRIVE_STATUS.folder}` } : { ok: true, where: 'download', file: `file-${f.tag}.json`, folder: null, detail: 'Downloaded to this computer. Google Drive: No Google Drive folder was found on this computer.' }; },
    status: async () => DRIVE_STATUS,
    setFolder: async (folder) => ({ ok: true, error: null, status: { ...DRIVE_STATUS, source: folder ? 'setting' : 'auto', folder: folder ?? DRIVE_STATUS.folder } })
  };
}

test('every restore point is copied to Google Drive as an importable settings file, and the outcome is audited', async () => {
  const port = offsitePort('drive');
  const { rt } = runtime({ offsite: port });
  const r = rt.createRestorePoint('Manual restore point');
  assert.equal(r.ok, true);
  assert.equal(port.saves.length, 1);
  assert.equal(port.saves[0].tag, r.point.id);
  assert.equal(port.saves[0].at, NOW);
  const doc = JSON.parse(port.saves[0].text);
  assert.equal(doc.kind, 'shelricktech-control-centre-export');
  assert.equal(doc.restorePoint.id, r.point.id);
  assert.equal(doc.restorePoint.reason, 'Manual restore point');
  assert.ok(!/"(password|apiKey|secret|token)"\s*:/i.test(port.saves[0].text), 'no credential fields');
  const parsed = rt.parseImport(port.saves[0].text);
  assert.equal(parsed.ok, true, 'the Drive file imports in Settings › Export & import');
  assert.deepEqual(parsed.errors, []);
  await settle(5);
  const last = rt.state().lastOffsite;
  assert.equal(last.where, 'drive');
  assert.equal(last.tag, r.point.id);
  assert.equal(last.folder, DRIVE_STATUS.folder);
  assert.ok(rt.auditTrail().some((e) => e.type === 'backup' && e.result === 'ok' && e.title === `Restore point ${r.point.id} saved to Google Drive`));
  /* The restore point itself still counts on its own: the copy never changes VERIFIED. */
  assert.equal(rt.state().lastBackupResult, 'VERIFIED');
});

test('Google Drive not reached: the backup is downloaded, and the audit says why (a warning, not a success)', async () => {
  const { rt, storage } = runtime({ offsite: offsitePort('download') });
  rt.createRestorePoint('Scheduled restore point');
  await settle(5);
  const last = rt.state().lastOffsite;
  assert.equal(last.where, 'download');
  assert.match(last.detail, /No Google Drive folder was found/);
  const e = rt.auditTrail().find((x) => x.type === 'backup' && /downloaded to this computer/.test(x.title));
  assert.ok(e);
  assert.equal(e.result, 'warn');
  /* The last copy survives a restart (shown in Backup & Recovery). */
  const again = runtime({ storage, offsite: offsitePort('drive') });
  assert.equal(again.rt.state().lastOffsite.where, 'download');
});

test('Save: the previous settings (restore point) and the settings just saved both go to Google Drive', async () => {
  const port = offsitePort('drive');
  const { cc } = store({ offsite: port });
  assert.equal(cc.editControl((c) => ({ ...c, general: { ...c.general, dateFormat: 'iso' } }), 'date'), true);
  assert.equal(cc.save(), true);
  await settle(5);
  assert.deepEqual(port.saves.map((x) => x.tag.startsWith('RP-') ? 'RP' : x.tag), ['RP', 'SAVED']);
  assert.equal(JSON.parse(port.saves[0].text).control.general.dateFormat, 'dmy', 'the restore point holds the previous settings');
  assert.equal(JSON.parse(port.saves[1].text).control.general.dateFormat, 'iso', 'the second file holds the settings just saved');
  assert.equal(JSON.parse(port.saves[1].text).restorePoint, undefined);
});

test('Backup & Recovery shows where backups go: the Drive folder on the PC, downloads on the website', async () => {
  const nav = { manual: () => {}, security: () => {}, connections: () => {} };
  const root = document.getElementById('ccRoot');
  const pc = store({ offsite: offsitePort('drive') });
  await pc.rt.refreshOffsite();
  pc.rt.createRestorePoint('Manual restore point');
  await settle(5);
  let h = M.mountControlCentre(root, { ...pc.deps, nav });
  h.open('backup');
  await settle(10);
  let text = root.querySelector('.cc-main').textContent;
  assert.match(text, /GOOGLE DRIVE READY/);
  assert.ok(text.includes('G:\\My Drive\\SHELRICKTECK-Backups'));
  assert.match(text, /found automatically \(Google Drive for Desktop\)/);
  assert.match(text, /3 \(the newest 200 are kept\)/);
  assert.match(text, /Google Drive · file-RP-/);
  assert.ok(root.querySelector('input[aria-label="Google Drive folder"]'), 'the folder can be chosen on the PC');
  assert.ok([...root.querySelectorAll('button')].some((b) => b.textContent === 'Back up now'));
  h.dispose();

  const web = store({ offsite: offsitePort('download'), hosted: () => true });
  h = M.mountControlCentre(root, { ...web.deps, nav });
  h.open('backup');
  await settle(10);
  text = root.querySelector('.cc-main').textContent;
  assert.match(text, /DOWNLOADS \(WEBSITE\)/);
  assert.match(text, /every backup is downloaded to this computer/);
  assert.equal(root.querySelector('input[aria-label="Google Drive folder"]'), null, 'no folder choice on the website');
  h.dispose();
});

test('Back up now and the folder choice go through the runtime port', async () => {
  const port = offsitePort('drive');
  const { cc, rt } = store({ offsite: port });
  await cc.backupNow();
  assert.equal(port.saves.at(-1).tag, 'SAVED');
  assert.equal(await cc.chooseDriveFolder('D:\\GDrive\\Backups'), true);
  assert.equal(rt.offsiteStatus().source, 'setting');
  assert.equal(rt.offsiteStatus().folder, 'D:\\GDrive\\Backups');
  assert.equal(await cc.chooseDriveFolder(''), true);
  assert.equal(rt.offsiteStatus().source, 'auto');
  assert.ok(rt.auditTrail().some((e) => e.title === 'Google Drive backup folder chosen'));
});

test('test notification goes through the real notification path', () => {
  const calls = [];
  const { cc } = store({ testNotify: (t, b) => calls.push([t, b]) });
  cc.testNotification();
  assert.equal(calls.length, 1);
});

test('static: no order path, network writes, innerHTML or broker imports in the Control Centre', () => {
  const files = readdirSync(join(root, 'src/controlcentre')).filter((f) => /\.(ts|tsx)$/.test(f));
  assert.ok(files.length >= 10);
  for (const f of files) {
    const s = read(`src/controlcentre/${f}`);
    assert.ok(!/\bfetch\s*\(/.test(s), `${f}: no fetch`);
    assert.ok(!/method:\s*['"](POST|PUT|DELETE|PATCH)/i.test(s), `${f}: no write requests`);
    assert.ok(!/innerHTML|dangerouslySetInnerHTML/.test(s), `${f}: no raw HTML`);
    assert.ok(!/from\s+['"][^'"]*(bridge|derivws|\/manual\/|sniper)[^'"]*['"]/.test(s), `${f}: no broker / execution imports`);
    assert.ok(!/placeOrder|bridgeOrder|executeTrade|order_send/i.test(s), `${f}: no order calls`);
  }
});

test('static: index.html hosts the centre and keeps every legacy card id; main.js wires it', () => {
  const html = read('index.html');
  assert.match(html, /<div id="controlCentreRoot"/);
  for (const id of ['settingsSubnav', 'settingsAutomationCentre', 'settingsCentreRoot', 'settingsConnectionsTools', 'connGrid', 'settingsConnections', 'settingsBrandCard', 'settingsTradingCard', 'cloudCard', 'autoTradeCard', 'settingsNotifCard', 'settingsSystemUpdates', 'systemUpdatesRoot', 'buildDiagnostics']) assert.ok(html.includes(`id="${id}"`), `#${id} kept`);
  for (const host of ['appearance', 'ai', 'data', 'about']) assert.ok(html.includes(`data-cc-host="${host}"`));
  const main = read('src/main.js');
  assert.match(main, /import \{mountControlCentre\} from '\.\/controlcentre\/mount\.tsx';/);
  assert.match(main, /setNotificationPolicy\(meta=>controlRuntime\.policy\(meta\)\)/);
  assert.match(main, /function ensureControlCentre\(\)\{/);
  assert.match(main, /controlCentre&&controlCentre\.dirty\(\)&&!window\.confirm\(/, 'unsaved-changes warning when leaving Settings');
  const fn = main.slice(main.indexOf('function ensureControlCentre(){'), main.indexOf('\n}\n', main.indexOf('function ensureControlCentre(){')));
  assert.ok(!/bridgeOrder|placeMt5|executeDeriv|oneClick/.test(fn));
});
