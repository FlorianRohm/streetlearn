import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test as base, expect } from '@playwright/test';

/**
 * Serve the real build output (dist/) to the browser without a web server.
 * Playwright intercepts the request before DNS/network, so the tests run the
 * exact production bundle and need no port, no nginx and no internet.
 */
const DIST = path.resolve('dist');
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.geojson': 'application/json',
  '.map': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

export const test = base.extend({
  page: async ({ page }, use) => {
    await page.route('http://streetlearn.local/**', async (route) => {
      const url = new URL(route.request().url());
      const relative = url.pathname === '/' ? 'index.html' : url.pathname;
      const filePath = path.join(DIST, relative);
      if (!filePath.startsWith(DIST)) {
        await route.fulfill({ status: 404, body: 'not found' });
        return;
      }
      try {
        const body = await readFile(filePath);
        await route.fulfill({
          status: 200,
          contentType: MIME[path.extname(filePath)] ?? 'application/octet-stream',
          body,
        });
      } catch {
        await route.fulfill({ status: 404, body: 'not found' });
      }
    });

    // tests run with ?style=bare; if the basemap is ever fetched, fail loudly
    await page.route(/^https?:\/\/(?!streetlearn\.local)/, async (route) => {
      await route.abort('blockedbyclient');
    });

    await use(page);
  },
});

export { expect };
