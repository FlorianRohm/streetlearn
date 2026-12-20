import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin, type ResolvedConfig } from 'vite';

/** Files of the build that the installed app does not need offline. */
const NOT_PRECACHED = new Set(['sw.js', 'app/sw.js', '.nojekyll']);

function filesIn(dir: string, base = dir): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? filesIn(full, base) : [path.relative(base, full).split(path.sep).join('/')];
  });
}

/**
 * The installed app's copy of the page: the same document one folder down,
 * so the app's service worker can be scoped to app/ and never reach a browser
 * tab (see src/pwa.ts). `data-root` tells the script where the site's files are.
 */
export function appPage(html: string): string {
  if (!html.includes('<html lang="de">')) throw new Error('index.html: <html lang="de"> not found');
  return (
    html
      .replace('<html lang="de">', '<html lang="de" data-root="../">')
      .replaceAll('="./', '="../')
      // the app keeps its own copy of the notice, so it opens offline too
      .replace('href="../datenschutz.html"', 'href="./datenschutz.html"')
  );
}

/**
 * Once the build is complete: writes dist/app/index.html, the app worker
 * dist/app/sw.js from src/sw/sw.js, and dist/sw.js from src/sw/retire.js. The
 * worker needs the hashed file names, and its version must change whenever
 * any shipped byte does, or installed apps would never update.
 */
export function serviceWorker(): Plugin {
  let config: ResolvedConfig;
  return {
    name: 'service-worker',
    apply: 'build',
    configResolved(resolved) {
      config = resolved;
    },
    closeBundle() {
      const outDir = path.resolve(config.root, config.build.outDir);
      mkdirSync(path.join(outDir, 'app'), { recursive: true });
      writeFileSync(path.join(outDir, 'app/index.html'), appPage(readFileSync(path.join(outDir, 'index.html'), 'utf8')));
      // self-contained, and its "back" link (./) leads to app/ from there
      writeFileSync(path.join(outDir, 'app/datenschutz.html'), readFileSync(path.join(outDir, 'datenschutz.html')));

      const files = filesIn(outDir)
        .filter((file) => !NOT_PRECACHED.has(file))
        .sort();
      const hash = createHash('sha256');
      for (const file of files) hash.update(file).update(readFileSync(path.join(outDir, file)));
      const version = hash.digest('hex').slice(0, 12);
      // 'app/' too: the start URL is the folder, and the cache matches URLs, not files
      const precache = ['app/', ...files];

      const template = readFileSync(path.resolve(config.root, 'src/sw/sw.js'), 'utf8');
      const source = template
        .replace("'__SW_VERSION__'", JSON.stringify(version))
        .replace('__SW_PRECACHE__', JSON.stringify(precache));
      writeFileSync(path.join(outDir, 'app/sw.js'), source);
      writeFileSync(path.join(outDir, 'sw.js'), readFileSync(path.resolve(config.root, 'src/sw/retire.js')));
    },
  };
}

export default defineConfig({
  // relative base: works under https://user.github.io/<repo>/ without config
  base: './',
  build: {
    target: 'es2022',
    // no .map in the Pages artifact: it tripled the payload (2.3 MB) and
    // shipped the full source. Playwright traces are readable enough without it.
    sourcemap: false,
  },
  plugins: [serviceWorker()],
  server: { port: 5173, strictPort: true },
});
