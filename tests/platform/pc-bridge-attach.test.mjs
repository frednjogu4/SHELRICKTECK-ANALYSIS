/*
 * bridge/mt5_bridge.py — what the PC bridge says when it cannot attach to
 * MetaTrader 5, and the three facts about the app that its wording and its
 * waiting times rest on:
 *
 *   1. current clients preserve typed rejection details, including words older
 *      clients used to mask with generic bridge-down advice;
 *   2. authentication budgets cover the bounded attach plus broker login;
 *   3. a submitted login is never automatically replayed over HTTP.
 *
 * The page the PC serves (bridge/app.html) is a copy of the built page
 * (tests/platform/pc-page.test.mjs), so the same facts are checked in their
 * built, minified form as well.
 *
 * The bridge's behaviour itself is tested in Python
 * (tests/test_mt5_bridge_attach.py, against a stand-in for the Windows-only
 * MetaTrader5 package). Those tests are run from here when a Python
 * interpreter is installed. No terminal, broker or network is involved.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (...parts) => readFileSync(join(root, ...parts), 'utf8');

const bridge = read('bridge', 'mt5_bridge.py');
const mainJs = read('src', 'main.js');
const bridgeJs = read('src', 'bridge.js');
const pcPage = read('bridge', 'app.html');
const builtPage = read('dist', 'index.html');

function pythonNumber(name) {
  const found = bridge.match(new RegExp(`^${name} = ([0-9.]+)`, 'm'));
  assert.ok(found, `${name} is not set in bridge/mt5_bridge.py`);
  return Number(found[1]);
}

test('current sign-in preserves bridge diagnostics instead of guessing transport failure from message keywords', () => {
  assert.match(mainJs, /formatMt5ConnectionError/);
  assert.match(mainJs, /err.textContent=display.text/);
  assert.doesNotMatch(mainJs, /unreachable\|timeout\|refused\|closed\|blocked\/i\.test\(m\)/);
  // Python still rewords these for compatibility with old installed clients.
  assert.match(bridge, /_APP_REPLACES_WORDS/);
  assert.ok(pcPage.includes('MT5 login outcome is unverified'));
  assert.ok(builtPage.includes('MT5 login outcome is unverified'));
});

test('authentication budgets cover attach plus login without replaying credential submissions', () => {
  const attachWait=pythonNumber('_LOGIN_ATTACH_WAIT_MS');
  const loginWait=pythonNumber('_MT5_LOGIN_TIMEOUT_MS');
  const responseWait=Number(bridgeJs.match(/MT5_AUTH_RESPONSE_MS = (\d+)/)[1]);
  assert.ok(responseWait > attachWait+loginWait);
  // Auto DEMO diagnostic (25 Dec): the inline ternary moved into bridgeFrameTimeoutMs with the
  // same budgets (login = MT5_AUTH_RESPONSE_MS, sniper_ = 30s, default 8s) plus mutating
  // autotrade_* = 30s; both transports budget through the one helper.
  assert.match(bridgeJs, /function bridgeFrameTimeoutMs\(type\) \{\s*if \(type === 'login'\) return MT5_AUTH_RESPONSE_MS;\s*if \(typeof type === 'string' && \(type\.startsWith\('sniper_'\) \|\| MUTATING_AUTOTRADE_TYPES\.has\(type\)\)\) return 30000;\s*return 8000;/);
  assert.equal((bridgeJs.match(/bridgeFrameTimeoutMs\(msg\.type\)/g) ?? []).length, 2, 'WS timer and HTTP abort both budget through the helper');
  assert.match(bridgeJs, /!usedHttp && !loginSent && !error.bridgeResponse/);
  assert.match(bridgeJs, /loginSent = true;[\s\S]*?type:'login'/);
  assert.equal(pythonNumber('_START_ATTACH_WAIT_MS'),60000);
  assert.match(pcPage, /authentication time-out/);
});

test('a login gives its account to the attach, a bound bridge is asked first, and the bridge start has no account', () => {
  const login = bridge.slice(bridge.indexOf('def handle_login(msg):'), bridge.indexOf('def _app_safe(text):'));
  /* IDENTITY_BOUND diagnostic (25 Dec): the same locked check, now returning its own evidence */
  const bound = login.indexOf('check = _identity_check(login, server, "pre_attach", msg.get("request_id"))\n        if check["rejected"]:\n            return _identity_bound_reply(check)');
  const attach = login.indexOf('if not attach_terminal((login, password, server)):');
  const ownLogin = login.indexOf('ok = mt5.login(login, password=password, server=server, timeout=_MT5_LOGIN_TIMEOUT_MS)');
  assert.ok(bound > 0 && attach > bound, 'the bound account is checked before MetaTrader 5 can be given another one');
  /* what follows the attach is unchanged: MetaTrader's own login() with the same three, then the identity checks */
  assert.ok(ownLogin > attach);
  assert.ok(login.indexOf('actual_server.casefold() != server.casefold()') > ownLogin);
  assert.ok(login.indexOf('"exness" not in company.casefold()') > ownLogin);

  /* only the login calls the attach with an account */
  const calls = [...bridge.matchAll(/(?<!def )\battach_terminal\(([^)\n]*)\)?/g)].map((call) => call[1]);
  assert.deepEqual(calls.filter((argument) => argument !== ''), ['(login, password, server']);
  assert.ok(calls.includes(''), 'the attach at bridge start');

  /* the account goes to MetaTrader 5 under the names MetaQuotes documents for initialize() */
  assert.match(bridge, /named = \{"login": int\(login\), "password": str\(password\), "server": str\(server\)\}/);
  assert.match(bridge, /return mt5\.initialize\(\*where, timeout=int\(wait_ms\), \*\*named\), wait_ms \/ 1000\.0/);
  /* never without a waiting time: a connector that refuses 'timeout' is not given the account at all */
  assert.match(bridge, /except TypeError:\n {8}if account is not None:\n {12}raise\n {8}ok = mt5\.initialize\(\*where\)[^\n]*\n {8}_CONNECTOR_TAKES_TIMEOUT = False\n/);
  assert.match(bridge, /if account is None or not _CONNECTOR_TAKES_TIMEOUT or not _wants_account\(_ATTACH_FAILURE\):\n {16}return False/);
  /* and neither the password nor the account number is passed on from what MetaTrader 5 or its connector says */
  assert.equal((bridge.match(/_without_account\(/g) || []).length, 5);
});

test('the reason for a failed attach is read before mt5.shutdown() and reported by the login', () => {
  const attach = bridge.slice(bridge.indexOf('def _attach_terminal_once(wait_ms, account=None, account_follows=False):'), bridge.indexOf('try:\n    from websockets.datastructures import Headers'));
  assert.ok(attach.length > 200);
  const read = attach.indexOf('code, text = _last_error()');
  const shutdown = attach.indexOf('mt5.shutdown()');
  assert.ok(read > 0 && shutdown > read, 'the error must be read before mt5.shutdown() sets it back to (1, "Success")');

  const login = bridge.slice(bridge.indexOf('def handle_login(msg):'), bridge.indexOf('def _app_safe(text):'));
  assert.match(login, /if not attach_terminal\(\(login, password, server\)\):\n {12}busy = _attach_busy_message\(\)\n {12}if busy or _ATTACH_FAILURE is not None:\n {16}return \{\*\*err\(busy or _attach_failure_message\(\)\)\}/);
  assert.doesNotMatch(login, /attach_terminal\([^\n]*\):\n\s+code, desc = _last_error\(\)/);
  assert.ok(!bridge.includes('Cannot attach to the configured MetaTrader 5 terminal (step terminal, code {code}: {desc})'));
});

function findPython() {
  for (const command of [['python3'], ['python'], ['py', '-3']]) {
    const probe = spawnSync(command[0], [...command.slice(1), '--version'], { encoding: 'utf8' });
    if (!probe.error && probe.status === 0 && /Python 3\./.test(`${probe.stdout}${probe.stderr}`)) return command;
  }
  return null;
}

test('the Python tests of the PC bridge pass', (t) => {
  const python = findPython();
  if (!python) { t.skip('no Python 3 interpreter on this machine'); return; }
  const run = spawnSync(python[0], [...python.slice(1), '-m', 'unittest', 'discover', '-s', 'tests', '-p', 'test_*.py', '-v'], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' },
    timeout: 120000
  });
  const output = `${run.stdout}\n${run.stderr}`;
  assert.equal(run.status, 0, output.slice(-3000));
  assert.match(output, /\nOK\b/);
  const ran = output.match(/Ran (\d+) tests? in/);
  assert.ok(ran && Number(ran[1]) >= 59, `Python tests run: ${ran ? ran[1] : 'none'}`);
  assert.match(output, /test_a_failed_attach_reports_the_reason_and_not_code_1_success .*ok/);
  assert.match(output, /test_a_terminal_that_is_not_logged_in_is_given_the_account_entered_in_the_app .*ok/);
  assert.match(output, /test_a_connector_that_takes_no_waiting_time_is_not_given_the_account .*ok/);
  assert.match(output, /test_the_pc_serves_the_built_page_and_its_files_byte_for_byte .*ok/);
});
