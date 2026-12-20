import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test as base, expect, type Page } from '@playwright/test';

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

/**
 * The start panel is in the HTML from the first paint, but the game is only
 * wired up after the map and data are ready — a tap before that does nothing.
 */
export async function waitForBoot(page: Page): Promise<void> {
  await page.waitForFunction(() => Boolean((window as unknown as { __streetlearn?: unknown }).__streetlearn));
}

/**
 * Wait until MapLibre has finished re-tiling after a camera move and drawn a
 * frame with the street source. Anything clicked earlier is dropped by the app
 * ("Karte lädt noch …"), and queryRenderedFeatures would read a stale frame.
 */
export async function settle(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const api = (window as unknown as {
          __streetlearn: { map: { loaded(): boolean; isSourceLoaded(id: string): boolean } };
        }).__streetlearn;
        let readyFrames = 0;
        const tick = () => {
          readyFrames = api.map.loaded() && api.map.isSourceLoaded('streets') ? readyFrames + 1 : 0;
          if (readyFrames >= 2) resolve();
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
  );
}
