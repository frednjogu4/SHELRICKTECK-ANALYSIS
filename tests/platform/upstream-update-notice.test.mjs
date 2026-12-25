/*
 * Local update notice (src/buildinfo.js initUpstreamReleaseNotice + /update-check).
 * Wording must never overstate: a different content id is not proof of a newer
 * build; build times decide "newer" only when both manifests carry one.
 * Automatic installation remains gated by the local updater's settings and safe-start rules.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { upstreamNoticeText, buildTimeLabel, fetchUpstreamCheck, initUpstreamReleaseNotice } from '../../src/buildinfo.js';

const reply = (over = {}) => ({ ok: true, localId: 'local0000001', remoteId: 'remote000002', remoteGit: 'abcdef1234567', updateAvailable: true, ...over });

test('buildTimeLabel formats ISO times in UTC and rejects junk', () => {
  assert.equal(buildTimeLabel('2026-12-15T14:11:09Z'), '2026-12-15 14:11 UTC');
  assert.equal(buildTimeLabel(''), null);
  assert.equal(buildTimeLabel('not a date'), null);
  assert.equal(buildTimeLabel(42), null);
});

test('upstreamNoticeText: nothing when ids match, the installed build is newer, or the reply is incomplete', () => {
  assert.equal(upstreamNoticeText(null), null);
  assert.equal(upstreamNoticeText(reply({ updateAvailable: false })), null);
  assert.equal(upstreamNoticeText(reply({ remoteId: null })), null);
  assert.equal(upstreamNoticeText(reply({ remoteNewer: false })), null);
});

test('upstreamNoticeText: "newer" only when build times prove it; otherwise says it cannot tell', () => {
  const newer = upstreamNoticeText(reply({ remoteNewer: true, remoteBuiltAt: '2026-12-15T14:11:00Z', localBuiltAt: '2026-11-01T08:00:00Z' }));
  assert.equal(newer.title, 'NEWER BUILD ON GITHUB MAIN');
  assert.match(newer.installed, /local0000001 \(built 2026-11-01 08:00 UTC\)/);
  assert.match(newer.published, /remote000002 \(built 2026-12-15 14:11 UTC\) · built on commit abcdef12/);
  assert.match(newer.why, /newer than the one this PC runs/);
  const unknown = upstreamNoticeText(reply({ remoteNewer: null }));
  assert.equal(unknown.title, 'GITHUB MAIN HAS A DIFFERENT BUILD');
  assert.match(unknown.why, /cannot be shown/);
  for (const t of [newer, unknown]) {
    assert.match(t.steps, /Settings → System Updates/);
    assert.match(t.steps, /CI-approved releases/);
    assert.match(t.steps, /next safe app start/);
    assert.match(t.steps, /No files are replaced while local services are running/);
    assert.match(t.steps, /close this app/);
    assert.match(t.steps, /UPDATE_LOCAL_APP\.bat/);
    assert.match(t.steps, /backs up/);
  }
});

test('fetchUpstreamCheck maps legacy and new field names, and treats a non-boolean remoteNewer as unknown', async () => {
  const f = (j) => async () => ({ ok: true, json: async () => j });
  const a = await fetchUpstreamCheck(f({ ok: true, installedId: 'i', upstreamId: 'u', upstreamBuiltAt: 'x', installedBuiltAt: 'y', remoteNewer: 'yes', updateAvailable: true }), '/update-check');
  assert.deepEqual([a.localId, a.remoteId, a.remoteBuiltAt, a.localBuiltAt, a.remoteNewer], ['i', 'u', 'x', 'y', null]);
  const b = await fetchUpstreamCheck(f({ ok: true, localId: 'i', remoteId: 'u', remoteNewer: false, updateAvailable: true }), '/update-check');
  assert.equal(b.remoteNewer, false);
  const off = await fetchUpstreamCheck(async () => { throw new Error('offline'); }, '/update-check');
  assert.equal(off.ok, false);
});

function setup(json, html = '') {
  const dom = new JSDOM(`<!DOCTYPE html><html><head></head><body>${html}</body></html>`, { url: 'http://127.0.0.1:8788/app' });
  const handle = initUpstreamReleaseNotice({
    win: dom.window, doc: dom.window.document, fetchImpl: async () => ({ ok: true, json: async () => json }),
    intervalMs: 600_000, firstDelayMs: 600_000
  });
  return { dom, doc: dom.window.document, handle };
}

test('notice shows both ids and automatic-update guidance, and is never shown when the installed build is newer', async () => {
  const { doc, handle } = setup(reply({ remoteNewer: true, remoteBuiltAt: '2026-12-15T14:11:00Z', localBuiltAt: '2026-11-01T08:00:00Z' }));
  try {
    await handle.check();
    const n = doc.getElementById('upstreamUpdateBanner');
    assert.ok(n);
    assert.match(n.textContent, /NEWER BUILD ON GITHUB MAIN/);
    assert.match(n.textContent, /local0000001/);
    assert.match(n.textContent, /remote000002/);
    assert.doesNotMatch(n.textContent, /not proof/i, 'old ambiguous wording is gone');
    assert.equal(n.querySelectorAll('button').length, 1, 'only a dismiss control — no install button');
  } finally { handle.dispose(); }
  const s2 = setup(reply({ remoteNewer: false }));
  try { await s2.handle.check(); assert.equal(s2.doc.getElementById('upstreamUpdateBanner'), null); } finally { s2.handle.dispose(); }
});

test('"Dismiss for this build" is remembered for that published id only', async () => {
  const s = setup(reply());
  try {
    await s.handle.check();
    s.doc.querySelector('#upstreamUpdateBanner .ub-dismiss').click();
    assert.equal(s.doc.getElementById('upstreamUpdateBanner'), null);
    assert.equal(s.dom.window.localStorage.getItem('shelricktech-upstream-notice-dismissed'), 'remote000002');
    await s.handle.check();
    assert.equal(s.doc.getElementById('upstreamUpdateBanner'), null, 'same build stays dismissed');
  } finally { s.handle.dispose(); }
  /* a new published build shows again (same storage origin) */
  const dom = new JSDOM('<!DOCTYPE html><html><head></head><body></body></html>', { url: 'http://127.0.0.1:8788/app' });
  dom.window.localStorage.setItem('shelricktech-upstream-notice-dismissed', 'remote000002');
  const h = initUpstreamReleaseNotice({ win: dom.window, doc: dom.window.document, fetchImpl: async () => ({ ok: true, json: async () => reply({ remoteId: 'remote000003' }) }), intervalMs: 600_000, firstDelayMs: 600_000 });
  try { await h.check(); assert.ok(dom.window.document.getElementById('upstreamUpdateBanner')); } finally { h.dispose(); }
});

test('the notice waits while the sign-in screen is open, and is skipped on Cloudflare staging', async () => {
  const s = setup(reply(), '<div id="authScreen"></div>');
  try {
    await s.handle.check();
    assert.equal(s.doc.getElementById('upstreamUpdateBanner'), null, 'never covers the sign-in form');
    s.doc.getElementById('authScreen').classList.add('hidden');
    await s.handle.check();
    assert.ok(s.doc.getElementById('upstreamUpdateBanner'));
  } finally { s.handle.dispose(); }
  const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', { url: 'https://cloudflare-staging.frednjogu4.workers.dev/app' });
  let called = 0;
  const h = initUpstreamReleaseNotice({ win: dom.window, doc: dom.window.document, fetchImpl: async () => { called++; return { ok: true, json: async () => reply() }; }, intervalMs: 600_000, firstDelayMs: 600_000 });
  assert.equal(typeof h.check, 'undefined');
  h.dispose();
  assert.equal(called, 0);
});
