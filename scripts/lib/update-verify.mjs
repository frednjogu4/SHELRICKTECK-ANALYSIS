/*
 * Release package verification for the automatic local updater.
 *
 *  - Content identity: every packaged file is compared with GitHub's git tree
 *    for the exact pinned commit (git blob ids, fetched over the GitHub API — a
 *    channel independent of the downloaded archive). Missing, extra, symlinked
 *    or altered files reject the package.
 *  - SHA-256: the archive and every packaged file get a SHA-256 manifest. The
 *    manifest is re-checked immediately before installation and against the
 *    installed files afterwards. GitHub publishes no SHA-256 for commit
 *    archives, so SHA-256 protects the local chain download → stage → install.
 *  - Policy: changed update tooling may not start reading credentials or run
 *    remote code; no file may add destructive database / data-file operations;
 *    authentication, origin, release-policy and kill-switch markers must stay;
 *    the analysis-only release policy may not be switched to execution.
 *  - Compatibility: no lower version, no new dependency the installation does
 *    not already have, Node engine satisfied, no npm lifecycle hooks.
 *
 * Nothing in the candidate is executed by these checks.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { PACKAGE_TREES, collectCanonicalFiles, isPreservedRel } from '../local-updater.mjs';

export const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
export const gitBlobId = (buf) => createHash('sha1').update(Buffer.concat([Buffer.from(`blob ${buf.length}\0`), buf])).digest('hex');
export const fileSha256 = (path) => sha256(readFileSync(path));

/** -1 / 0 / 1 for dotted numeric versions (pre-release suffix sorts lower); null when unreadable. */
export function compareVersions(a, b) {
  const parse = (v) => {
    const m = /^(\d+)\.(\d+)\.(\d+)(?:-([\w.-]+))?$/.exec(String(v || '').trim());
    return m ? { n: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] || null } : null;
  };
  const x = parse(a), y = parse(b);
  if (!x || !y) return null;
  for (let i = 0; i < 3; i++) if (x.n[i] !== y.n[i]) return x.n[i] > y.n[i] ? 1 : -1;
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  return x.pre > y.pre ? 1 : -1;
}

/** Packaged files of a release tree, keyed by install path, with the file each is read from. */
export function packagedFiles(treeDir) {
  return collectCanonicalFiles(treeDir).map(({ rel, src }) => ({ rel, src, srcRel: relative(treeDir, src).split(sep).join('/') }));
}

export function sha256Manifest(treeDir) {
  const files = {};
  for (const e of packagedFiles(treeDir)) files[e.rel] = fileSha256(e.src);
  return files;
}

/** Re-check a staged tree (or an installation) against a SHA-256 manifest. */
/**
 * exact=true: `root` is a package tree; files resolve through the package
 * mapping (lean archives mirror bridge/app.html into dist/) and nothing
 * undeclared may exist. exact=false: `root` is an installation.
 */
export function checkSha256Manifest(root, manifest, { exact = true } = {}) {
  const problems = [];
  const packaged = exact ? new Map(packagedFiles(root).map((e) => [e.rel, e.src])) : null;
  for (const [rel, want] of Object.entries(manifest || {})) {
    const path = packaged?.get(rel) ?? join(root, ...rel.split('/'));
    if (!existsSync(path) || !statSync(path).isFile()) { problems.push(`missing ${rel}`); continue; }
    if (fileSha256(path) !== want) problems.push(`SHA-256 mismatch ${rel}`);
  }
  if (exact) {
    for (const rel of packaged.keys()) if (!Object.hasOwn(manifest, rel)) problems.push(`undeclared file ${rel}`);
  }
  return problems;
}

/**
 * Compare the extracted package with GitHub's tree for the pinned commit.
 * `tree` is the JSON of GET /repos/{repo}/git/trees/{sha}?recursive=1.
 */
export function verifyAgainstGitTree(treeDir, tree) {
  const problems = [];
  if (!tree || !Array.isArray(tree.tree)) return ['GitHub tree metadata unavailable'];
  if (tree.truncated) return ['GitHub tree listing truncated; cannot prove completeness'];
  const byPath = new Map(tree.tree.map((t) => [t.path, t]));
  const files = packagedFiles(treeDir);
  const seen = new Set();
  for (const f of files) {
    const t = byPath.get(f.srcRel);
    seen.add(f.srcRel);
    if (!t) { problems.push(`file not in the published commit: ${f.srcRel}`); continue; }
    if (t.type !== 'blob' || t.mode === '120000') { problems.push(`not a regular file in the commit: ${f.srcRel}`); continue; }
    if (gitBlobId(readFileSync(f.src)) !== t.sha) problems.push(`content differs from the published commit: ${f.srcRel}`);
  }
  for (const t of tree.tree) {
    if (t.type !== 'blob') continue;
    const top = t.path.split('/')[0];
    if (!PACKAGE_TREES.includes(top) || isPreservedRel(t.path)) continue;
    if (/(^|\/)__pycache__\/|\.pyc$|(^|\/)\.DS_Store$/.test(t.path)) continue;
    if (t.mode === '120000') { problems.push(`symbolic link in the commit: ${t.path}`); continue; }
    if (!seen.has(t.path)) problems.push(`missing from the package: ${t.path}`);
  }
  return problems.slice(0, 50);
}

const TEXT = /\.(?:m?js|cjs|ts|tsx|py|bat|cmd|ps1|psm1|json|jsonc|html|sh|toml|ya?ml)$/i;
const TOOLING = (rel) => /^scripts\//.test(rel) || /\.(?:bat|cmd|ps1|psm1|sh)$/i.test(rel) || rel === 'package.json';

/*
 * Rule sources are assembled from parts on separate lines so this file's own
 * text never matches its rules (the scan applies to the updater itself too).
 */
const rx = (parts, flags) => new RegExp(parts.join(''), flags);
const DELETE_VERBS = String.raw`(?:unlinkSync|rmSync|unlink|Remove-Item|os\.remove|shutil\.rmtree|rmdir|\bdel\b)`;
const DATA_TARGETS = [String.raw`(?:\.sq`, String.raw`lite|\.db\b|server[\\/]+data|sniper_execution_`, String.raw`journal|supervisor_`, String.raw`audit|emergency_`, 'stop', String.raw`|server['"\x60]\s*,\s*['"\x60]data)`].join('');
const CREDENTIAL_FILES = [
  String.raw`bridge_token\.txt`,
  String.raw`|(?:^|[\s'"\x60/\\=(])\.env(?:\.[\w-]+)?(?=['"\x60\s)]|$)`,
  String.raw`|\.git-`, 'credentials',
  String.raw`|\.ne`, 'trc',
  String.raw`|\bid_rsa\b|credentials?\.json`
];
export const DESTRUCTIVE_RULES = Object.freeze([
  ['DESTRUCTIVE_SQL_DROP', /\bDROP\s+(?:TABLE|DATABASE|SCHEMA)\b/gi],
  ['DESTRUCTIVE_SQL_TRUNCATE', /\bTRUNCATE\s+(?:TABLE\s+)?["`[]?\w+/gi],
  ['DESTRUCTIVE_SQL_DELETE_ALL', /\bDELETE\s+FROM\s+["`[]?\w+["`\]]?\s*(?:;|["'`)]|$)/gim],
  ['DATA_FILE_DELETION', rx([DELETE_VERBS, String.raw`[^\n]{0,120}?`, DATA_TARGETS], 'gi')]
]);
export const TOOLING_RULES = Object.freeze([
  ['CREDENTIAL_FILE_ACCESS', rx(CREDENTIAL_FILES, 'gim')],
  ['SECRET_ENVIRONMENT_READ', /process\.env\.[A-Z_]*(?:TOKEN|SECRET|KEY|PASS)[A-Z_]*|\$env:[A-Z_]*(?:TOKEN|SECRET|KEY|PASS)/g],
  ['REMOTE_CODE_EXECUTION', /\bInvoke-Expression\b|\biex\b|DownloadString\(|curl[^\n|]*\|\s*(?:ba)?sh\b/gi]
]);
/** Security controls that must stay wherever the installed release has them. */
export const SECURITY_MARKERS = Object.freeze({
  'server/lib/localsecurity.js': ['requestAuthorized', 'local_auth_required', 'untrusted_origin', 'timingSafeEqual', 'local_session_forbidden'],
  'server/app.js': ['localSecurity(config)', 'releasePolicy.executionAvailable !== true'],
  'server/lib/releasepolicy.js': ['release_policy.json'],
  'server/lib/killswitch.js': ['isTradingKilled'],
  'bridge/mt5_bridge.py': ['api_proxy_authorized', '_origin_allowed'],
  'scripts/local-updater.mjs': ['isPreservedRel', 'createTimestampedBackup', 'restoreFromBackup', 'assertPreservedState'],
  'scripts/auto-local-update.mjs': ['releaseDecision', 'verifiedInstall']
});
const POLICY_FLAGS = ['executionAvailable', 'automaticEntries', 'automaticClosures', 'realExecution'];

const count = (text, re) => (text.match(new RegExp(re.source, re.flags)) || []).length;
const readText = (path) => { try { return readFileSync(path, 'utf8'); } catch { return null; } };

/** Static policy scan of the candidate against the installation. Returns rejection findings. */
export function policyScan(installedRoot, treeDir) {
  const findings = [];
  for (const f of packagedFiles(treeDir)) {
    if (!TEXT.test(f.rel)) continue;
    const cand = readText(f.src);
    if (cand === null) continue;
    const inst = readText(join(installedRoot, ...f.rel.split('/'))) ?? '';
    if (cand === inst) continue;
    const rules = TOOLING(f.rel) ? [...DESTRUCTIVE_RULES, ...TOOLING_RULES] : DESTRUCTIVE_RULES;
    for (const [rule, re] of rules) {
      const added = count(cand, re) - count(inst, re);
      if (added > 0) findings.push({ rule, file: f.rel, detail: `${added} new occurrence(s)` });
    }
  }
  for (const [rel, markers] of Object.entries(SECURITY_MARKERS)) {
    const inst = readText(join(installedRoot, ...rel.split('/')));
    if (inst === null) continue;
    const cand = readText(join(treeDir, ...rel.split('/')));
    if (cand === null) { findings.push({ rule: 'SECURITY_CONTROL_REMOVED', file: rel, detail: 'file removed' }); continue; }
    for (const m of markers) if (inst.includes(m) && !cand.includes(m)) findings.push({ rule: 'SECURITY_CONTROL_REMOVED', file: rel, detail: `missing ${m}` });
  }
  const instPolicy = readJsonSafe(join(installedRoot, 'server/lib/release_policy.json'));
  const candPolicy = readJsonSafe(join(treeDir, 'server/lib/release_policy.json'));
  if (instPolicy) {
    if (!candPolicy) findings.push({ rule: 'EXECUTION_POLICY_CHANGED', file: 'server/lib/release_policy.json', detail: 'policy missing or unreadable' });
    else for (const k of POLICY_FLAGS) if (instPolicy[k] === false && candPolicy[k] !== false) findings.push({ rule: 'EXECUTION_POLICY_CHANGED', file: 'server/lib/release_policy.json', detail: `${k} would no longer be false` });
  }
  const instPkg = readJsonSafe(join(installedRoot, 'package.json')) || {};
  const candPkg = readJsonSafe(join(treeDir, 'package.json')) || {};
  for (const hook of ['preinstall', 'install', 'postinstall', 'prepare', 'preuninstall', 'postuninstall']) {
    const c = candPkg.scripts?.[hook], i = instPkg.scripts?.[hook];
    if (c && c !== i) findings.push({ rule: 'NPM_LIFECYCLE_HOOK', file: 'package.json', detail: `${hook} script added or changed` });
  }
  return findings;
}

function readJsonSafe(path) { try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; } }

/** Problems that make the candidate unsafe to install automatically on this PC. */
export function compatibilityProblems(installedRoot, treeDir, { nodeVersion = process.versions.node } = {}) {
  const problems = [];
  const inst = readJsonSafe(join(installedRoot, 'bridge/pwa/build.json')) || {};
  const cand = readJsonSafe(join(treeDir, 'bridge/pwa/build.json')) || {};
  const cmp = compareVersions(cand.version, inst.version);
  if (cmp === null && inst.version) problems.push(`unreadable release version (${String(cand.version || 'none').slice(0, 20)})`);
  else if (cmp !== null && cmp < 0) problems.push(`OLDER_RELEASE: version ${cand.version} is lower than installed ${inst.version}`);
  const ib = Date.parse(inst.builtAt || ''), cb = Date.parse(cand.builtAt || '');
  if (Number.isFinite(ib) && Number.isFinite(cb) && cb < ib - 60_000) problems.push(`OLDER_RELEASE: built ${cand.builtAt}, installed build ${inst.builtAt}`);
  const pkg = readJsonSafe(join(treeDir, 'package.json')) || {};
  const missing = Object.keys(pkg.dependencies || {}).filter((name) => !/^[@\w./-]+$/.test(name) || !existsSync(join(installedRoot, 'node_modules', ...name.split('/'), 'package.json')));
  if (missing.length) problems.push(`DEPENDENCY_INSTALL_REQUIRED: ${missing.slice(0, 8).join(', ')} (run "npm ci" with the app closed, then the update installs automatically)`);
  const engine = String(pkg.engines?.node || '');
  const m = /(\d+)(?:\.(\d+))?/.exec(engine);
  if (m && />=?/.test(engine)) {
    const [maj, min] = nodeVersion.split('.').map(Number);
    const needMaj = Number(m[1]), needMin = Number(m[2] || 0);
    if (maj < needMaj || (maj === needMaj && min < needMin)) problems.push(`NODE_TOO_OLD: release needs Node ${engine}, this PC has ${nodeVersion}`);
  }
  return problems;
}
