/* IDENTITY_BOUND same-request diagnostic (owner report 25 Dec 2026). Read-only: no login retry, restart or rebind. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { BROKER_SCOPE } from '../../server/lib/brokerscope.js';
import { sanitizeProcessIdentity, sanitizeIdentityCheck, compareBridgeProcess, detectStaleBridge, formatIdentityCheck, formatProcessIdentity } from '../../src/mt5processidentity.js';
import { formatMt5ConnectionError } from '../../src/mt5connectionerror.js';
import { mountMt5IdentityInspector } from '../../src/mt5identityinspector.js';
import { exnessRecovery } from '../../src/authconnect.js';

const PROCESS = { pid: 4242, started_at: '2026-12-25T08:00:00Z', bridge_bundle: '23-manual-foundation-readonly', running_build_id: 'b-abc123',
  disk_build_id: 'b-abc123', source_fingerprint: '0123456789abcdef', disk_source_fingerprint: '0123456789abcdef', stale: false, stale_reasons: [],
  install_label: 'aaaaaaaaaaaa', terminal_label: '"Exness MT5\\terminal64.exe"', terminal_path_label: 'bbbbbbbbbbbb' };
const OTHER = { ...PROCESS, pid: 5151, started_at: '2026-12-20T07:00:00Z', install_label: 'cccccccccccc', running_build_id: 'b-old999' };
const CHECK = { site: 'pre_login', bound: true, rejected: true, account_masked: '••••7788', requested_account_masked: '••••7789', server: 'Exness-MT5Real8',
  requested_server_visible: 'Exness-MT5Real8', requested_account_matches: false, requested_server_matches: true, server_exact_match: true,
  same_last4_different_account: false, requested_server_profile: { length: 15, non_ascii: 0, hidden: 0, spaces: 0 }, request_id: 'connect-1122334455667788', pid: 4242, checked_at: 1 };

test('sanitizers keep masked identities only and drop full account numbers and paths', () => {
  const c = sanitizeIdentityCheck({ ...CHECK, account_masked: '2109876543217788', requested_account_masked: '2109876543217789', password: 'SECRET' });
  assert.equal(c.account_masked, null); assert.equal(c.requested_account_masked, null);
  assert.doesNotMatch(JSON.stringify(c), /2109876543217788|SECRET/);
  const p = sanitizeProcessIdentity({ ...PROCESS, install_label: 'C:\\Users\\Owner\\Desktop', path: 'C:\\Users\\Owner' });
  assert.equal(p.install_label, null); assert.doesNotMatch(JSON.stringify(p), /Owner/);
  assert.equal(sanitizeIdentityCheck({}), null); assert.equal(sanitizeProcessIdentity('x'), null);
});

test('diagnostics and Connect are compared by PID, start time and installation', () => {
  assert.equal(compareBridgeProcess(PROCESS, { ...PROCESS }), 'SAME');
  assert.equal(compareBridgeProcess(PROCESS, OTHER), 'DIFFERENT');
  assert.equal(compareBridgeProcess(PROCESS, { ...PROCESS, install_label: 'dddddddddddd' }), 'DIFFERENT');
  assert.equal(compareBridgeProcess(PROCESS, null), 'UNKNOWN');
  assert.equal(compareBridgeProcess({ pid: 1 }, PROCESS), 'UNKNOWN');
});

test('a stale bridge build is detectable', () => {
  assert.deepEqual(detectStaleBridge(PROCESS, 'b-abc123'), { stale: false, reasons: [] });
  assert.deepEqual(detectStaleBridge(PROCESS, 'dev'), { stale: false, reasons: [] });
  assert.deepEqual(detectStaleBridge(PROCESS, 'b-new000').reasons, ['PAGE_AND_BRIDGE_BUILDS_DIFFER']);
  assert.deepEqual(detectStaleBridge(null).reasons, ['BRIDGE_PREDATES_PROCESS_IDENTITY']);
  assert.deepEqual(detectStaleBridge({ ...PROCESS, stale: true, stale_reasons: ['BRIDGE_SOURCE_REPLACED_ON_DISK'] }).reasons, ['BRIDGE_SOURCE_REPLACED_ON_DISK']);
  assert.match(formatProcessIdentity(undefined), /older build/);
  assert.match(formatProcessIdentity(OTHER, { pageBuildId: 'b-abc123' }), /Stale bridge: YES \(PAGE_AND_BRIDGE_BUILDS_DIFFER\)/);
});

test('same-request check names which part differed and flags an impossible YES/YES rejection', () => {
  const text = formatIdentityCheck(CHECK);
  assert.match(text, /Account matches: NO · Server matches: YES/); assert.match(text, /request connect-1122334455667788/); assert.match(text, /PID 4242/);
  assert.match(formatIdentityCheck({ ...CHECK, requested_account_matches: true, requested_server_matches: true }), /INCONSISTENT/);
  assert.match(formatIdentityCheck({ ...CHECK, same_last4_different_account: true, requested_account_masked: '••••7788' }), /Same last four digits/);
  assert.match(formatIdentityCheck({ ...CHECK, requested_account_matches: true, requested_server_matches: false, requested_server_profile: { length: 16, non_ascii: 1, hidden: 1, spaces: 0 } }), /hidden or non-standard/);
  assert.match(formatIdentityCheck(null), /not returned/);
});

test('the Connect error shows the same-request evidence and the answering bridge process', () => {
  const result = formatMt5ConnectionError({ code: 'IDENTITY_BOUND', message: 'bound', bridgeResponse: true, requestId: 'connect-1122334455667788',
    diagnostics: { binding: CHECK, process: PROCESS } }, { hostname: '127.0.0.1' });
  assert.equal(result.category, 'identity');
  assert.match(result.text, /Account matches: NO/); assert.match(result.text, /Bridge process: PID 4242/); assert.match(result.text, /App request id: connect-1122334455667788/);
  assert.match(result.text, /Authentication alone never sends or authorizes an order/);
  assert.equal(formatMt5ConnectionError({ code: 'SERVER_INVALID_CHARACTERS', message: 'x', bridgeResponse: true }).category, 'server');
  assert.match(exnessRecovery({ code: 'SERVER_INVALID_CHARACTERS' }), /type it by hand/);
  assert.match(exnessRecovery({ code: 'IDENTITY_BOUND' }), /bound to another Exness account/);
  assert.match(exnessRecovery({ code: 'IDENTITY_BOUND' }), /Nothing is restarted or rebound automatically/);
});

let sequence = 0;
async function withBridge(reply, run) {
  const previous = { WebSocket: globalThis.WebSocket, fetch: globalThis.fetch };
  const sent = [];
  class WS { constructor(url) { this.url = url; this.readyState = 1; queueMicrotask(() => this.onopen?.()); }
    send(raw) { const m = JSON.parse(raw); sent.push(m); queueMicrotask(() => { const r = reply(m); if (r) this.onmessage?.({ data: JSON.stringify({ id: m.id, ...r }) }); }); }
    close() { queueMicrotask(() => this.onclose?.()); } }
  globalThis.WebSocket = WS; globalThis.fetch = async () => { throw new Error('No HTTP fallback permitted'); };
  const bridge = await import('../../src/bridge.js?identity-bound=' + sequence++);
  try { await run(bridge, sent); } finally { bridge.disconnectBridge(); Object.assign(globalThis, previous); }
}

test('Connect sends one request id, records the refusing process, and never replays the login', async () => {
  await withBridge(m => m.type === 'auth' ? { type: 'auth_ok' } : m.type === 'login'
      ? { type: 'error', code: 'IDENTITY_BOUND', step: 'verification', message: 'bound', request_id: m.request_id, diagnostics: { binding: { ...CHECK, request_id: m.request_id }, process: PROCESS } }
      : { type: 'diagnostics', diagnostics: { binding: { bound: true, account_masked: '••••7788', server: 'Exness-MT5Real8' }, process: PROCESS, last_identity_rejection: { ...CHECK } } },
    async (b, sent) => {
      const error = await b.connectBridge('ws://127.0.0.1:8788', { login: '2109876543217789', password: 'MOCK_PASSWORD', server: 'Exness-MT5Real8', environment: 'real', token: 'mock-token', sessionConsent: BROKER_SCOPE.sessionConsent }).catch(e => e);
      assert.equal(error.code, 'IDENTITY_BOUND');
      const logins = sent.filter(m => m.type === 'login');
      assert.equal(logins.length, 1); assert.match(logins[0].request_id, /^connect-[0-9a-f]{16}$/);
      assert.equal(error.requestId, logins[0].request_id);
      const evidence = b.lastConnectEvidence();
      assert.equal(evidence.outcome, 'IDENTITY_BOUND'); assert.equal(evidence.requestId, logins[0].request_id);
      assert.equal(evidence.process.pid, 4242); assert.equal(evidence.identityCheck.requested_account_matches, false);
      assert.doesNotMatch(JSON.stringify(evidence), /MOCK_PASSWORD|mock-token|2109876543217789/);
      const inspected = await b.inspectBridgeIdentity('ws://127.0.0.1:8788', 'mock-token');
      assert.equal(inspected.diagnostics.process.pid, 4242); assert.equal(inspected.diagnostics.last_identity_rejection.site, 'pre_login');
      assert.equal(compareBridgeProcess(evidence.process, inspected.diagnostics.process), 'SAME');
      assert.equal(sent.filter(m => m.type === 'login').length, 1);
    });
});

function inspector(diagnostics, evidence, pageBuildId = 'b-abc123') {
  const dom = new JSDOM('<section id="root"><button type="button" data-identity="inspect"></button><pre data-identity="result"></pre></section>');
  const root = dom.window.document.getElementById('root');
  const controller = mountMt5IdentityInspector({ root, getUrl: () => 'ws://127.0.0.1:8788', getToken: () => 'mock-token', isHosted: async () => false,
    inspect: async () => ({ type: 'diagnostics', diagnostics }), getConnectEvidence: () => evidence, pageBuildId, timeoutMs: 50 });
  return { run: () => controller.run(), text: () => root.querySelector('[data-identity="result"]').textContent, close() { controller.dispose(); dom.window.close(); } };
}

test('inspector says whether the last Connect reached THIS bridge process', async () => {
  const binding = { bound: true, account_masked: '••••7788', server: 'Exness-MT5Real8' };
  const same = inspector({ binding, process: PROCESS, last_identity_rejection: CHECK }, { outcome: 'IDENTITY_BOUND', requestId: CHECK.request_id, process: PROCESS });
  try { await same.run(); assert.match(same.text(), /same bridge process: SAME/); assert.match(same.text(), /was refused by THIS bridge process/); assert.match(same.text(), /Stale bridge: NO/); } finally { same.close(); }
  const other = inspector({ binding, process: OTHER, last_identity_rejection: null }, { outcome: 'IDENTITY_BOUND', requestId: CHECK.request_id, process: PROCESS });
  try { await other.run(); assert.match(other.text(), /same bridge process: DIFFERENT/); assert.match(other.text(), /NOT this bridge process's last refusal/);
    assert.match(other.text(), /Stale bridge: YES/); assert.match(other.text(), /none since it started/); } finally { other.close(); }
  const legacy = inspector({ binding }, null);
  try { await legacy.run(); assert.match(legacy.text(), /NOT RETURNED/); assert.match(legacy.text(), /••••7788/); } finally { legacy.close(); }
});

test('INSPECT_BRIDGES is read-only and prints masked labels only', async () => {
  const { readFileSync } = await import('node:fs');
  const ps = readFileSync(new URL('../../bridge/INSPECT_BRIDGES.ps1', import.meta.url), 'utf8');
  const bat = readFileSync(new URL('../../bridge/INSPECT_BRIDGES.bat', import.meta.url), 'utf8');
  const code = ps.split('\n').filter(line => !line.trim().startsWith('#')).join('\n');
  for (const forbidden of [/Stop-Process/i, /Start-Process/i, /taskkill/i, /Remove-Item/i, /Set-Content/i, /Out-File/i, /Add-Content/i, /New-Item/i,
    /-Method\s+Post/i, /bridge_token/i, /\bpassword\b/i, /mt5\.login|"login"/i, /Restart-/i, /\.FullName\s*\)/])
    assert.doesNotMatch(code, forbidden, String(forbidden));
  assert.match(code, /'aurum-path\|'/); assert.match(code, /Get-NetTCPConnection -LocalPort \$port -State Listen/);
  assert.match(code, /8788, 8787, 4100/); assert.match(code, /terminal64\.exe/);
  /* Correlates the port owner with the exact bridge process: build.json instanceId (master audit §8). */
  assert.match(code, /\$b\.instanceId/);
  assert.match(bat, /INSPECT_BRIDGES\.ps1/); assert.doesNotMatch(bat, /taskkill|start "|del /i);
});
