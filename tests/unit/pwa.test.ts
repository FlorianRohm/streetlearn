import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isIos, isLegacyCache, redirectTarget } from '../../src/pwa';
import { appPage } from '../../vite.config';

describe('isIos', () => {
  it('recognises iPhone Safari', () => {
    const ua =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
    expect(isIos(ua, 5)).toBe(true);
  });

  it('recognises an iPad that reports itself as a Mac', () => {
    const ua = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
    expect(isIos(ua, 5)).toBe(true);
  });

  it('leaves a real Mac and Android alone', () => {
    const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36';
    const android = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36';
    expect(isIos(mac, 0)).toBe(false);
    expect(isIos(android, 5)).toBe(false);
  });
});

describe('redirectTarget', () => {
  it('sends the installed app to its own folder, keeping the query', () => {
    expect(redirectTarget(true, false, '?seed=3')).toBe('./app/?seed=3');
  });

  it('sends a browser tab that landed in the app folder back to the site', () => {
    expect(redirectTarget(false, true, '')).toBe('../');
  });

  it('leaves each where it belongs', () => {
    expect(redirectTarget(true, true, '')).toBeNull();
    expect(redirectTarget(false, false, '')).toBeNull();
  });
});

describe('isLegacyCache', () => {
  it('matches only the caches of the first version, never the installed app\'s', () => {
    expect(isLegacyCache('streetlearn-app-1b48bb31a408')).toBe(true);
    expect(isLegacyCache('streetlearn-tiles-v1')).toBe(true);
    expect(isLegacyCache('streetlearn-installed-app-1b48bb31a408')).toBe(false);
    expect(isLegacyCache('streetlearn-installed-tiles-v1')).toBe(false);
  });
});

describe('appPage', () => {
  // the shape Vite writes: every path relative to the page
  const html = [
    '<html lang="de"><head>',
    '<link rel="manifest" href="./manifest.webmanifest" />',
    '<script type="module" crossorigin src="./assets/index-abc.js"></script>',
    '</head><body><a href="./datenschutz.html">Datenschutz</a></body></html>',
  ].join('\n');
  const app = appPage(html);

  it('marks the copy and points every relative path one folder up', () => {
    expect(app).toContain('<html lang="de" data-root="../">');
    expect(app).not.toMatch(/="\.\/(?!datenschutz)/);
    expect(app).toContain('href="../manifest.webmanifest"');
  });

  it('keeps the privacy link inside the app, where it also works offline', () => {
    expect(app).toContain('href="./datenschutz.html"');
    expect(app).toContain('src="../assets/index-abc.js"');
  });

  it('refuses a page it does not recognise instead of shipping a broken copy', () => {
    expect(() => appPage('<html><body></body></html>')).toThrow();
  });
});

describe('the app worker', () => {
  const worker = readFileSync('src/sw/sw.js', 'utf8');

  it('uses cache names a browser tab never deletes', () => {
    for (const [, name] of worker.matchAll(/const (?:APP|TILE)_CACHE = [`']([^`']+)[`']/g)) {
      expect(isLegacyCache(name!.replace('${VERSION}', 'x')), name).toBe(false);
    }
  });
});
