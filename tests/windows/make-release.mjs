/* Makes a differently built copy of the release in <dir> for tests/windows/updater.e2e.ps1:
   node make-release.mjs <dir> <label> [broken|mixed]. The Build ID is calculated, never typed in. */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { contentId, injectBuildMeta, injectSwVersion, stripBuildMeta } from '../../scripts/build-revision.mjs';
const [dir, label, fault] = process.argv.slice(2);
const at = (p) => join(dir, ...p.split('/'));
const html = stripBuildMeta(readFileSync(at('bridge/app.html'), 'utf8')) + `\n<!-- updater test release ${label} -->\n`;
const manifest = { ...JSON.parse(readFileSync(at('bridge/pwa/build.json'), 'utf8')), id: contentId(Buffer.from(html, 'utf8')) };
const sw = injectSwVersion(readFileSync(at('bridge/pwa/sw.js'), 'utf8'), manifest.id);
for (const p of ['bridge/app.html', 'dist/index.html', 'dist/AURUM_Workspace.html']) if (existsSync(at(p))) writeFileSync(at(p), injectBuildMeta(html, manifest));
for (const p of ['bridge/pwa/sw.js', 'dist/sw.js']) if (existsSync(at(p))) writeFileSync(at(p), sw);
const json = JSON.stringify(fault === 'mixed' ? { ...manifest, id: 'b' + '0'.repeat(12) } : manifest, null, 2) + '\n';
for (const p of ['bridge/pwa/build.json', 'dist/build.json']) if (existsSync(at(p))) writeFileSync(at(p), json);
if (fault === 'broken') writeFileSync(at('server/server.js'), "throw new Error('updater test: this release cannot start');\n");
console.log(manifest.id);
