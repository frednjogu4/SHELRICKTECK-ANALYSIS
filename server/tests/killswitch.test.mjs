import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

process.env.AURUM_DIAG_KEY = 'diag-test-key';
const { createKillSwitch } = await import('../lib/killswitch.js');
// Isolated engine test: production persistence is tested with temporary files separately.
const { isTradingKilled, setTradingKilled, requireTrading } = createKillSwitch({env:process.env});

const mockRes = () => ({ code: 0, body: null, status(c) { this.code = c; return this; }, json(o) { this.body = o; return this; } });

test('kill switch: disable always allowed; requireTrading returns 503 while on; closes are not routed through it', () => {
  assert.equal(isTradingKilled(), false);
  const off = setTradingKilled(true);
  assert.equal(off.ok, true);
  assert.equal(isTradingKilled(), true);
  const res = mockRes();
  let nexted = false;
  requireTrading({}, res, () => { nexted = true; });
  assert.equal(nexted, false);
  assert.equal(res.code, 503);
  assert.equal(res.body.error, 'kill_switch');
});

test('kill switch: RE-ENABLING requires the diagnostics key when configured', () => {
  const bad = setTradingKilled(false, 'wrong-key');
  assert.equal(bad.ok, false);
  assert.equal(isTradingKilled(), true);
  const good = setTradingKilled(false, 'diag-test-key');
  assert.equal(good.ok, true);
  assert.equal(isTradingKilled(), false);
  const res = mockRes();
  let nexted = false;
  requireTrading({}, res, () => { nexted = true; });
  assert.equal(nexted, true);
});

test('Node and Python STOP files cross-process, survive reopening and fail closed on malformed evidence', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kill-cross-')), node = join(dir, 'node.json'), bridge = join(dir, 'bridge.json');
  const py = (file) => spawnSync('python3', ['-c', 'import sys; from stopstate import read_stop; print(str(read_stop(sys.argv[1])).lower())', file], { cwd: 'bridge', encoding: 'utf8' });
  try {
    const current = createKillSwitch({ storage: node, mirror: bridge, env: {} });
    assert.equal(current.isTradingKilled(), false);
    assert.equal(current.setTradingKilled(true).ok, true);
    assert.equal(JSON.parse(readFileSync(node, 'utf8')).enabled, true);
    assert.equal(py(node).stdout.trim(), 'true');
    const reopened = createKillSwitch({ storage: node, mirror: bridge, env: {} });
    assert.equal(reopened.isTradingKilled(), true);
    writeFileSync(node, JSON.stringify({ schema: 'aurum-stop-v1', enabled: false }));
    assert.equal(py(node).stdout.trim(), 'false');
    assert.equal(current.isTradingKilled(), true, 'in-memory STOP still requires explicit recovery');
    const afterRelease = createKillSwitch({ storage: node, mirror: bridge, env: {} });
    assert.equal(afterRelease.isTradingKilled(), false);
    writeFileSync(bridge, JSON.stringify({ schema: 'aurum-stop-v1', latched: true }));
    assert.equal(afterRelease.isTradingKilled(), true);
    assert.equal(py(bridge).stdout.trim(), 'true');
    assert.equal(afterRelease.setTradingKilled(false).code, 'FRESH_STOP_RELEASE_CONFIRMATION_REQUIRED');
    const review = afterRelease.reviewStopRecovery('owner', 1000);
    assert.equal(afterRelease.releaseStopRecovery({ operator: 'owner', reviewId: review.reviewId, confirmed: true, now: 1001 }).code, 'BRIDGE_STOP_ACTIVE');
    assert.equal(afterRelease.isTradingKilled(), true);
    assert.equal(spawnSync('python3', ['-c', 'import sys; from stopstate import release_stop; assert release_stop(sys.argv[1])', bridge], { cwd: 'bridge', encoding: 'utf8' }).status, 0);
    assert.equal(afterRelease.isTradingKilled(), false);
    writeFileSync(bridge, '{}');
    assert.equal(afterRelease.isTradingKilled(), true);
    assert.equal(py(bridge).stdout.trim(), 'true');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
