#!/usr/bin/env node
/*
 * Platform test sharding manifest guard + shard file lister.
 *
 * The platform suite (tests/platform/*.test.mjs, ~190 files) runs in CI as
 * parallel matrix shards defined in tests/platform-shards.json. This script
 * guarantees the manifest stays a partition of the real test files:
 *
 *   - every tests/platform/*.test.{mjs,js} file (same non-recursive rule as
 *     scripts/run-node-tests.mjs) appears in exactly one shard;
 *   - no shard entry points at a missing file;
 *   - no file appears twice.
 *
 * Usage:
 *   node scripts/check-platform-shards.mjs             validate; print summary
 *   node scripts/check-platform-shards.mjs --shard N   validate, then print the
 *                                                      space-separated file list
 *                                                      for shard N (CI uses this)
 *   node scripts/check-platform-shards.mjs --json-shards
 *                                                      validate, then print the
 *                                                      shard index array as JSON
 *                                                      (GitHub Actions matrix)
 *
 * The local command is unchanged: `npm run test:platform` still runs every
 * platform file in one process tree via scripts/run-node-tests.mjs.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const manifestPath = join(root, 'tests', 'platform-shards.json');
const platformDir = join(root, 'tests', 'platform');

function fail(message) {
  console.error(`platform-shards: ${message}`);
  process.exit(1);
}

if (!existsSync(manifestPath)) fail(`manifest missing: ${manifestPath}`);
let manifest;
try { manifest = JSON.parse(readFileSync(manifestPath, 'utf8')); }
catch (error) { fail(`manifest is not valid JSON: ${error.message}`); }

const shards = manifest.shards;
if (!Array.isArray(shards) || !shards.length || shards.some(s => !Array.isArray(s) || !s.length)) {
  fail('manifest.shards must be a non-empty array of non-empty file lists');
}

const onDisk = readdirSync(platformDir)
  .filter((name) => /\.test\.(mjs|js)$/.test(name))
  .sort()
  .map((name) => `tests/platform/${name}`);

const listed = shards.flat();
const listedSet = new Set(listed);
if (listedSet.size !== listed.length) {
  const seen = new Set(); const dupes = [];
  for (const file of listed) { if (seen.has(file) && !dupes.includes(file)) dupes.push(file); seen.add(file); }
  fail(`duplicate shard entries: ${dupes.join(', ')}`);
}
const missing = onDisk.filter((file) => !listedSet.has(file));
if (missing.length) {
  fail(`${missing.length} test file(s) in no shard: ${missing.join(', ')} (add them to tests/platform-shards.json)`);
}
const diskSet = new Set(onDisk);
const unknown = listed.filter((file) => !diskSet.has(file));
if (unknown.length) {
  fail(`${unknown.length} shard entries with no file on disk: ${unknown.join(', ')}`);
}

const args = process.argv.slice(2);
const shardFlag = args.indexOf('--shard');
if (args.includes('--json-shards')) {
  console.log(JSON.stringify(shards.map((_, i) => i)));
} else if (shardFlag !== -1) {
  const index = Number(args[shardFlag + 1]);
  if (!Number.isInteger(index) || index < 0 || index >= shards.length) {
    fail(`shard index out of range: ${args[shardFlag + 1]} (manifest has ${shards.length} shards)`);
  }
  console.log(shards[index].join(' '));
} else {
  console.log(`platform-shards OK: ${onDisk.length} files across ${shards.length} shards (${shards.map(s => s.length).join(', ')})`);
}
