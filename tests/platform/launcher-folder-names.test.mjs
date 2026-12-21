/* Owner report (20 Dec 2026): START_ALL_LOCAL.bat closed instantly after "Extract All" into a folder named
   "...(token built in)". cmd.exe parses a whole ( ... ) block at once; an unquoted path containing ")" ends the
   block early and the script aborts before any line runs. These checks substitute such a folder name for the
   launcher's own path and require every ( ... ) block to stay balanced outside quotes. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const LAUNCHERS = [
  ...readdirSync(REPO).filter((n) => /\.bat$/i.test(n)),
  ...readdirSync(join(REPO, 'bridge')).filter((n) => /\.bat$/i.test(n)).map((n) => 'bridge/' + n)
];
const FOLDER = 'C:\\Users\\Owner\\Downloads\\FREDRICK_AURUM_LOCAL_UPDATE_main-42dbfc6_2026-12-20 (token built in) & more\\FREDRICK_AURUM_LOCAL_UPDATE\\';

/* Expand the launcher's own path the way cmd.exe does before parsing a line. */
const expand = (line) => line.replace(/%~f0/gi, FOLDER + 'START_ALL_LOCAL.bat').replace(/%~dp0/gi, FOLDER);
/* Characters outside double quotes (cmd.exe toggles quoting on every "). */
const unquoted = (line) => { let out = '', q = false; for (const c of line) { if (c === '"') { q = !q; continue; } if (!q) out += c; } return out; };

test('every launcher is checked', () => {
  assert.ok(LAUNCHERS.includes('START_ALL_LOCAL.bat') && LAUNCHERS.includes('bridge/SETUP_AND_RUN.bat'));
});

for (const name of LAUNCHERS) {
  test(`${name}: a folder name with ( ) & does not break its ( ... ) blocks`, () => {
    const all = readFileSync(join(REPO, name), 'latin1').split(/\r?\n/);
    /* UPDATE_LOCAL_APP.bat carries a PowerShell payload after its cmd part; only cmd lines are parsed by cmd.exe. */
    const payload = all.findIndex((l) => l.startsWith('# === AURUM_PS_UPDATER_PAYLOAD ==='));
    const lines = payload >= 0 ? all.slice(0, payload) : all;
    let depth = 0;
    lines.forEach((raw, i) => {
      const t = raw.trim();
      if (/^(rem\b|::)/i.test(t)) return;
      const text = unquoted(expand(raw)).replace(/\^./g, '');
      if (/^echo[ .]/i.test(t) && depth === 0) return;
      const inBlock = depth > 0;
      for (const c of text) {
        if (c === '(') depth += 1;
        else if (c === ')') { depth -= 1; assert.ok(depth >= 0, `${name}:${i + 1} closes a block that is not open`); }
      }
      if (inBlock) assert.doesNotMatch(text, /&\s*more/, `${name}:${i + 1} leaves the folder path unquoted inside a block`);
    });
    assert.equal(depth, 0, `${name}: blocks stay balanced when the folder name contains brackets`);
  });
}

test('START_ALL_LOCAL.bat restarts itself with its own path quoted', () => {
  const text = readFileSync(join(REPO, 'START_ALL_LOCAL.bat'), 'latin1');
  assert.match(text, /start "Fredrick TRADING - Start all local services" "%ComSpec%" \/c call "%~f0"\r\n/);
  assert.doesNotMatch(text, /""%~f0""/);
  assert.ok(existsSync(join(REPO, 'bridge', 'SETUP_AND_RUN.bat')));
});
