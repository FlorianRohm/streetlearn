import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin, type ResolvedConfig } from 'vite';

/** Files of the build that the installed app does not need offline. */
const NOT_PRECACHED = new Set(['sw.js', '.nojekyll']);

function filesIn(dir: string, base = dir): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? filesIn(full, base) : [path.relative(base, full).split(path.sep).join('/')];
  });
}

/**
 * Writes dist/sw.js from src/sw/sw.js once the build is complete: the worker
 * needs the hashed file names, and its version must change whenever any
 * shipped byte does, or installed apps would never update.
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
      const files = filesIn(outDir)
        .filter((file) => !NOT_PRECACHED.has(file))
        .sort();
      const hash = createHash('sha256');
      for (const file of files) hash.update(file).update(readFileSync(path.join(outDir, file)));
      const version = hash.digest('hex').slice(0, 12);
      // './' too: the start URL is the folder, and the cache matches URLs, not files
      const precache = ['./', ...files];

      const template = readFileSync(path.resolve(config.root, 'src/sw/sw.js'), 'utf8');
      const source = template
        .replace("'__SW_VERSION__'", JSON.stringify(version))
        .replace('__SW_PRECACHE__', JSON.stringify(precache));
      writeFileSync(path.join(outDir, 'sw.js'), source);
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
