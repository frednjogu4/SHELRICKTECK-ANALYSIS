/*
 * SNIPER MT5 gateway Windows scripts (bridge/*.ps1): thin, safe wrappers over
 * the proven launchers. These tests pin the safety properties that matter:
 * loopback only, stop targets this app's own processes only, no credential
 * handling, and delegation to AUTO_START.bat / SETUP_AND_RUN.bat instead of
 * re-implementing startup. PowerShell execution itself is Windows-only and is
 * exercised on the owner's PC (see docs/SNIPER_MT5_DEMO_AUDIT.md).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (name) => readFileSync(join(root, 'bridge', name), 'utf8');
const NAMES = ['install.ps1', 'start-gateway.ps1', 'stop-gateway.ps1', 'health-check.ps1'];

test('all four §14 gateway scripts exist', () => {
  for (const name of NAMES) assert.ok(existsSync(join(root, 'bridge', name)), name);
});

test('install.ps1 delegates to the proven setup and never handles credentials', () => {
  const ps = read('install.ps1');
  assert.match(ps, /SETUP_AND_RUN\.bat/, 'delegates to the existing setup (requirements, token, shortcuts)');
  assert.match(ps, /MetaTrader5/, 'names the official package in its checks');
  assert.doesNotMatch(ps, /Read-Host|ConvertTo-SecureString|Get-Credential/, 'never prompts for or builds credentials');
  assert.doesNotMatch(ps, /--password|api[_-]?key\s*=/i, 'no credential material in the script');
});

test('start-gateway.ps1 delegates to AUTO_START.bat', () => {
  const ps = read('start-gateway.ps1');
  assert.match(ps, /AUTO_START\.bat/);
  assert.match(ps, /127\.0\.0\.1:8788/, 'local app address is documented');
});

test('stop-gateway.ps1 stops only this app processes on 8788/8787/4100, never the terminal', () => {
  const ps = read('stop-gateway.ps1');
  assert.match(ps, /8788/, 'bridge port included');
  assert.match(ps, /4100/, 'local API port included');
  assert.match(ps, /mt5_bridge\\\.py/, 'only processes whose command line is this bridge');
  assert.match(ps, /server\[.*\]server\\\.js/, 'or this package local API server');
  for (const line of ps.split(/\r?\n/).filter((l) => l.includes('Stop-Process'))) {
    assert.doesNotMatch(line, /terminal/i, 'no Stop-Process line may target the MT5 terminal: ' + line);
  }
  assert.doesNotMatch(ps, /taskkill[^\\n]*terminal/i, 'never taskkills the terminal');
});

test('health-check.ps1 is read-only and loopback-only', () => {
  const ps = read('health-check.ps1');
  assert.match(ps, /127\.0\.0\.1:8788\/ready/);
  assert.match(ps, /127\.0\.0\.1:8788\/build\.json/);
  assert.match(ps, /127\.0\.0\.1:4100\/api\/health/);
  assert.doesNotMatch(ps, /Get-Content[^\\n]*bridge_token/, 'token contents are never read');
  assert.doesNotMatch(ps, /Stop-Process|order_send|place.*order/i, 'health check changes nothing');
});

test('no gateway script exposes a non-loopback bind or a public URL', () => {
  for (const name of NAMES) {
    const ps = read(name);
    assert.doesNotMatch(ps, /0\.0\.0\.0/, name + ' must not bind any interface');
    assert.doesNotMatch(ps, /https?:\/\/(?!127\.0\.0\.1)[a-z0-9.-]+/i, name + ' must not call non-loopback URLs');
  }
});
