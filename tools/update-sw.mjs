// node tools/update-sw.mjs – rewrite FILES + VERSION in sw.js from the files in the repo.
// Run after adding/changing any file the app uses (then commit).
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SKIP = /^(\.|tools\/|sw\.js$|README\.md$|CREDITS\.md$|.*\.txt$|vendor\/three\/LICENSE$)/;
const files = [];
const walk = d => {
  for (const n of readdirSync(d).sort()) {
    const p = join(d, n), r = relative(ROOT, p).split('\\').join('/');
    if (SKIP.test(r)) continue;
    if (statSync(p).isDirectory()) walk(p); else files.push(r);
  }
};
walk(ROOT);
const h = createHash('sha256');
for (const f of files) h.update(f).update(readFileSync(join(ROOT, f)));
const version = h.digest('hex').slice(0, 10);
const list = ['./', ...files].map(f => `  '${f}',`).join('\n');
const sw = readFileSync(join(ROOT, 'sw.js'), 'utf8')
  .replace(/const VERSION = '[^']*';/, `const VERSION = '${version}';`)
  .replace(/const FILES = \[[\s\S]*?\];/, `const FILES = [\n${list}\n];`);
writeFileSync(join(ROOT, 'sw.js'), sw);
console.log(`sw.js: ${files.length + 1} files, version ${version}`);
