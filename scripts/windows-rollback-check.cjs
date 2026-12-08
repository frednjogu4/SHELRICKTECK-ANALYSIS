'use strict';
// Standalone, read-only owner-PC diagnostic. No dependencies or network calls.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const {execFileSync} = require('node:child_process');

function hashFile(file) {
  const hash = crypto.createHash('sha256');
  const buffer = Buffer.alloc(1024 * 1024);
  const fd = fs.openSync(file, 'r');
  try {let n; while ((n = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) hash.update(buffer.subarray(0, n));}
  finally {fs.closeSync(fd);}
  return hash.digest('hex');
}
function inventory(root, relative = '', result = new Map()) {
  for (const entry of fs.readdirSync(path.join(root, relative), {withFileTypes: true})) {
    const name = path.join(relative, entry.name);
    const absolute = path.join(root, name);
    const stat = fs.lstatSync(absolute);
    // Do not follow junctions/symlinks outside the intended installation.
    if (stat.isSymbolicLink()) throw new Error('LINK_FOUND');
    if (stat.isDirectory()) inventory(root, name, result);
    else if (stat.isFile()) result.set(name, hashFile(absolute));
    else throw new Error('SPECIAL_FILE_FOUND');
  }
  return result;
}
function sameInventory(a, b) {
  return a.size === b.size && [...a].every(([name, hash]) => b.get(name) === hash);
}
function compareFolders(source, backup) {
  if (path.resolve(source).toLowerCase() === path.resolve(backup).toLowerCase()) return {status: 'BLOCKED', reason: 'SAME_FOLDER'};
  if (!fs.existsSync(source) || !fs.existsSync(backup)) return {status: 'BLOCKED', reason: 'FOLDER_MISSING'};
  if (fs.lstatSync(source).isSymbolicLink() || fs.lstatSync(backup).isSymbolicLink()) return {status: 'BLOCKED', reason: 'LINK_FOUND'};
  const before = inventory(source);
  if (!before.size) return {status: 'BLOCKED', reason: 'EMPTY_SOURCE'};
  const copied = inventory(backup);
  const after = inventory(source);
  if (!sameInventory(before, after)) return {status: 'BLOCKED', reason: 'SOURCE_CHANGED_DURING_CHECK'};
  const missing = [...before].filter(([name]) => !copied.has(name)).length;
  const different = [...before].filter(([name, hash]) => copied.has(name) && copied.get(name) !== hash).length;
  const extra = [...copied.keys()].filter(name => !before.has(name)).length;
  return {status: missing || different || extra ? 'MISMATCH' : 'MATCH', checked: before.size, missing, different, extra};
}
function windowsState() {
  // CommandLine is inspected locally to identify script names, never emitted whole.
  // Get every listener first: a port-specific "not found" must not hide lookup errors.
  const command = String.raw`$ErrorActionPreference='Stop'; $all=@(Get-NetTCPConnection -State Listen -ErrorAction Stop); $ports=@($all | Where-Object { $_.LocalPort -in 4100,8787,8788 } | ForEach-Object { $p=Get-Process -Id $_.OwningProcess -ErrorAction Stop; [pscustomobject]@{port=$_.LocalPort;pid=$_.OwningProcess;name=$p.ProcessName} }); $runtimes=@(Get-CimInstance Win32_Process -ErrorAction Stop | Where-Object { $_.Name -match '^(python(w)?|node)\.exe$' } | ForEach-Object { $matches=@([regex]::Matches([string]$_.CommandLine, '(?i)"([^"]+\.(?:py|mjs|cjs|js))"|(\S+\.(?:py|mjs|cjs|js))(?=\s|$)')); $scripts=@($matches | ForEach-Object { if ($_.Groups[1].Success) { $_.Groups[1].Value } else { $_.Groups[2].Value } }); [pscustomobject]@{pid=$_.ProcessId;name=$_.Name;scripts=$scripts} }); [pscustomobject]@{ports=$ports;runtimes=$runtimes} | ConvertTo-Json -Depth 5 -Compress`;
  return JSON.parse(execFileSync('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', command], {encoding: 'utf8', windowsHide: true, timeout: 60000, maxBuffer: 1024 * 1024}).replace(/^\uFEFF/, ''));
}
function assessRuntime(state, selfPid) {
  if (!Array.isArray(state.ports) || !Array.isArray(state.runtimes)) return 'STATE_UNVERIFIED';
  if (state.ports.length) return 'PORTS_BUSY';
  // Any other Node/Python process conservatively blocks cold-copy verification,
  // including a scanner that is running but has not opened a listening port.
  if (state.runtimes.some(p => p.pid !== selfPid)) return 'OTHER_RUNTIME_RUNNING';
  return null;
}
function run() {
  console.log('AURUM rollback check - READ ONLY\nNo processes will be stopped. No app files or trading settings will be changed.');
  if (process.platform !== 'win32') {console.log('BLOCKED: this diagnostic must run on the owner Windows PC.'); return 2;}
  const root = path.join(os.homedir(), 'Desktop', 'Exness', 'FREDRICK_AURUM_LOCAL_UPDATE (19)');
  console.log('\nExpected parent folder: ' + root);
  for (const name of ['FREDRICK_AURUM_LOCAL_UPDATE', 'AURUM_BEFORE_NOV30_ROLLBACK', 'AURUM_STOPPED_BACKUP']) console.log(name + ': ' + (fs.existsSync(path.join(root, name)) ? 'PRESENT' : 'NOT FOUND'));
  let state;
  try {state = windowsState();} catch {console.log('\nBLOCKED: PROCESS_OR_PORT_LOOKUP_FAILED. Do not assume services are stopped.'); return 2;}
  console.log('\nCurrent listeners on AURUM ports:');
  if (!state.ports.length) console.log('None detected.');
  for (const p of state.ports) console.log('Port ' + Number(p.port) + ' / PID ' + Number(p.pid) + ' / ' + String(p.name).replace(/[^a-z0-9_.-]/gi, ''));
  console.log('\nNode/Python processes (only basenames, not arguments or credentials):');
  for (const p of state.runtimes) {
    const names = Array.isArray(p.scripts) ? p.scripts.map(s => path.win32.basename(s)).filter(s => /\.(py|mjs|cjs|js)$/i.test(s)).map(s => s.replace(/[^a-z0-9_. -]/gi, '?')) : [];
    console.log('PID ' + Number(p.pid) + ' / ' + String(p.name).replace(/[^a-z0-9_.-]/gi, '') + ' / ' + (names.join(', ') || 'script not identified'));
  }
  const blocked = assessRuntime(state, process.pid);
  if (blocked) {console.log('\nBACKUP COMPARISON BLOCKED: ' + blocked + '. Do not end an unidentified task or overwrite files.'); return 2;}
  console.log('\nHashing all files; this may take several minutes. File names and contents are not printed.');
  let result;
  try {result = compareFolders(path.join(root, 'AURUM_BEFORE_NOV30_ROLLBACK'), path.join(root, 'AURUM_STOPPED_BACKUP'));} catch {console.log('BLOCKED: FILE_READ_OR_LINK_ERROR. Comparison incomplete; no successful backup claim.'); return 2;}
  // Re-check runtime after hashing, so a service starting mid-check cannot yield PASS.
  try {if (assessRuntime(windowsState(), process.pid)) {console.log('BLOCKED: runtime state changed or is unverified after hashing.'); return 2;}} catch {console.log('BLOCKED: final runtime lookup failed.'); return 2;}
  console.log('Comparison: ' + JSON.stringify(result));
  console.log('\nThis does not validate databases, external private stores, browser data, or historical-code compatibility.');
  console.log('Rollback NOT applied. Trading NOT enabled. Do not run the historical archive yet.');
  return result.status === 'MATCH' ? 0 : 2;
}
if (require.main === module) {try {process.exitCode = run();} catch {console.log('BLOCKED: unexpected diagnostic error; no successful verification claim.'); process.exitCode = 2;}}
module.exports = {inventory, sameInventory, compareFolders, assessRuntime};
