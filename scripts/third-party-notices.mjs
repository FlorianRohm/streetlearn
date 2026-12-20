// Collect the licence texts of everything that ends up in the bundle.
//
//   npm run notices     (also runs automatically as `prebuild`)
//
// Only `dependencies` are shipped; Vite, TypeScript, Vitest and Playwright are
// build tooling and stay out. The generated file is committed so it is visible
// in review and present on the published site.
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const pkg = JSON.parse(await readFile(path.join(ROOT, 'package.json'), 'utf8'));
const deps = Object.keys(pkg.dependencies ?? {});
const LICENCE_FILES = ['LICENSE.txt', 'LICENSE.md', 'LICENSE', 'COPYING', 'NOTICE'];

const parts = [
  'Third-party licences for the bundled JavaScript of "Straßen lernen: Kempten".',
  '',
  'The published bundle contains the packages below; each licence is reproduced',
  'verbatim. Dev-only tooling (Vite, TypeScript, Vitest, Playwright) is not part',
  'of the published bundle.',
  '',
];

for (const name of deps) {
  const dir = path.join(ROOT, 'node_modules', name);
  const meta = JSON.parse(await readFile(path.join(dir, 'package.json'), 'utf8'));

  let text = null;
  for (const file of LICENCE_FILES) {
    try {
      text = await readFile(path.join(dir, file), 'utf8');
      break;
    } catch {
      /* try the next file name */
    }
  }
  if (!text) {
    console.warn(`no licence file found for ${name} ${meta.version}`);
    continue;
  }

  parts.push(
    '='.repeat(76),
    `${name} ${meta.version} — ${meta.license ?? 'licence text below'}`,
    '='.repeat(76),
    '',
    text.trim(),
    '',
  );
}

const target = path.join(ROOT, 'public/THIRD-PARTY-NOTICES.txt');
await writeFile(target, `${parts.join('\n')}\n`);
console.log(`third-party notices: ${deps.length} package(s) → public/THIRD-PARTY-NOTICES.txt`);
