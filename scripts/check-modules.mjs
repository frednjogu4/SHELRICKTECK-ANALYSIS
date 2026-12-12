#!/usr/bin/env node
/**
 * Parse every application module with the JavaScript engine itself, and resolve
 * every relative import.
 *
 * Why this exists: src/demosniperui.js shipped with two `const c` declarations
 * in the same block scope. Nothing caught it —
 *   - `vite build` tree-shakes unused exports, so that module was never parsed;
 *   - the smoke suite only bundles src/main.js;
 *   - the three platform suites that DO import it reported
 *     "SyntaxError: Identifier 'c' has already been declared" as a *test result*.
 *
 * The six MISSING modules (brokerscope, exnessaccount, exnessdemoauto,
 * viewlease, platformworkspace, hybridmonitor) were the same story at a larger
 * scale: they surfaced as 174 "hook failed" test errors instead of one clear
 * "this file does not exist".
 *
 * This check makes both loud and immediate. It is engine-authoritative: it runs
 * `node --check`, so a file passes only if the runtime can parse it. No AST
 * library, no regex heuristics.
 *
 * Usage: node scripts/check-modules.mjs
 * Exit:  0 everything parses and resolves; 1 otherwise
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SCAN_DIRS = ['src', 'server', 'cloudflare', 'scripts'];
const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'coverage', '.wrangler', 'data']);
const EXT = /\.(mjs|cjs|js)$/;

function* walk(dir) {
  let entries;
  try { entries = readdirSync(dir); } catch { return; }
  for (const name of entries) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    let st;
    try { st = statSync(full); } catch { continue; }
    if (st.isDirectory()) yield* walk(full);
    else if (EXT.test(name)) yield full;
  }
}

const files = [];
for (const dir of SCAN_DIRS) files.push(...walk(join(ROOT, dir)));

const syntaxErrors = [];
const missingImports = [];

for (const file of files) {
  /* 1. The engine parses it. --check compiles without executing. */
  const check = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (check.status !== 0) {
    const lines = String(check.stderr || '').split('\n').map((l) => l.trim()).filter(Boolean);
    const detail = lines.find((l) => /^(SyntaxError|Error)/.test(l))
      || lines.find((l) => l.startsWith('^'))
      || lines.slice(-1)[0]
      || 'unknown parse failure';
    const located = lines.find((l) => /:\d+$/.test(l)) || '';
    syntaxErrors.push({ file, message: [detail, located].filter(Boolean).join('  @ ') });
  }

  /* 2. Every relative import resolves to a real file. */
  const source = readFileSync(file, 'utf8');
  for (const match of source.matchAll(/(?:import|export)[\s\S]{0,400}?from\s*['"](\.[^'"]+)['"]/g)) {
    const spec = match[1];
    const base = resolve(dirname(file), spec);
    const exists = [base, base + '.js', base + '.mjs', base + '.cjs', join(base, 'index.js')]
      .some((candidate) => { try { return statSync(candidate).isFile(); } catch { return false; } });
    if (!exists) missingImports.push({ file: relative(ROOT, file), spec });
  }
}

if (syntaxErrors.length) {
  console.error(`\nModules that do not parse (${syntaxErrors.length}):`);
  for (const e of syntaxErrors) console.error(`  ${relative(ROOT, e.file)}\n      ${e.message}`);
}
if (missingImports.length) {
  console.error(`\nRelative imports that do not resolve (${missingImports.length}):`);
  for (const e of missingImports) console.error(`  ${e.file} -> ${e.spec}`);
}
if (syntaxErrors.length || missingImports.length) {
  console.error(`\nFAILED: ${files.length} modules scanned, ${syntaxErrors.length} syntax error(s), ${missingImports.length} unresolved import(s).`);
  process.exit(1);
}
console.log(`OK: ${files.length} modules parse and all relative imports resolve.`);
