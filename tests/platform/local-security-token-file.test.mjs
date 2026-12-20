/* Owner request (20 Dec 2026): the local API uses the installation's bridge_token.txt when the launcher did not
   export a token, so the PC page and the API agree without anything being typed. Temp files only. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { localSecurityConfig, readBridgeTokenFile, BRIDGE_TOKEN_FILE } from '../../server/lib/localsecurity.js';

const dir = mkdtempSync(join(tmpdir(), 'aurum-token-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const file = (name, text) => { const p = join(dir, name); writeFileSync(p, text, 'utf8'); return p; };

test('default location is the bridge folder file that SETUP_AND_RUN.bat and the bridge use', () => {
  assert.match(BRIDGE_TOKEN_FILE.replace(/\\/g, '/'), /\/bridge\/bridge_token\.txt$/);
});

test('the token file is used when no token is exported', () => {
  const p = file('ok.txt', '\uFEFFFile-Token-For-This-Test-123\r\nsecond line ignored\n');
  assert.equal(readBridgeTokenFile(p), 'File-Token-For-This-Test-123');
  assert.equal(localSecurityConfig({ AURUM_BRIDGE_TOKEN_FILE: p }).localApiToken, 'File-Token-For-This-Test-123');
});

test('an exported token wins over the file', () => {
  const p = file('ok2.txt', 'File-Token-For-This-Test-123\n');
  assert.equal(localSecurityConfig({ AURUM_BRIDGE_TOKEN: 'Exported-Token-456789', AURUM_BRIDGE_TOKEN_FILE: p }).localApiToken, 'Exported-Token-456789');
  assert.equal(localSecurityConfig({ AURUM_LOCAL_API_TOKEN: 'Api-Token-0000000001', AURUM_BRIDGE_TOKEN_FILE: p }).localApiToken, 'Api-Token-0000000001');
});

test('a missing or unusable file falls back to a random per-process token, never an empty one', () => {
  for (const p of [join(dir, 'absent.txt'), file('short.txt', 'short\n'), file('space.txt', 'has spaces in the token value\n'), file('empty.txt', '')]) {
    assert.equal(readBridgeTokenFile(p), '');
    const t = localSecurityConfig({ AURUM_BRIDGE_TOKEN_FILE: p }).localApiToken;
    assert.match(t, /^[0-9a-f]{64}$/);
  }
});
