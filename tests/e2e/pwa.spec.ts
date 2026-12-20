import { expect, test, type Page } from '@playwright/test';

/**
 * The installed app, against the real build on a real origin (see the `pwa`
 * project in playwright.config.ts). `?style=bare` keeps the basemap out, so
 * nothing here depends on OpenFreeMap or the internet.
 */
const APP = '/?style=bare';

async function bootedWithData(page: Page): Promise<void> {
  await expect(page.locator('#start')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('count-core')).toHaveText(/^\d+$/);
}

async function controlledByWorker(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
}

test('the manifest makes the app installable from its own folder', async ({ page, request }) => {
  await page.goto(APP);
  const href = await page.locator('link[rel="manifest"]').getAttribute('href');
  expect(href, 'relative, or it breaks under /<repo>/ on GitHub Pages').toBe('./manifest.webmanifest');

  const manifest = await (await request.get('/manifest.webmanifest')).json();
  expect(manifest.start_url).toBe('./');
  expect(manifest.scope).toBe('./');
  expect(manifest.display).toBe('standalone');
  const sizes = manifest.icons.map((icon: { sizes: string }) => icon.sizes);
  expect(sizes).toEqual(expect.arrayContaining(['192x192', '512x512']));
  expect(manifest.icons.some((icon: { purpose: string }) => icon.purpose === 'maskable')).toBe(true);
  for (const icon of manifest.icons as Array<{ src: string }>) {
    expect((await request.get(`/${icon.src}`)).ok(), icon.src).toBe(true);
  }
});

test('the game starts without a network once it has been opened', async ({ page, context }) => {
  await page.goto(APP);
  await bootedWithData(page);
  await controlledByWorker(page);

  await context.setOffline(true);
  await page.reload();
  await bootedWithData(page);

  // a round can be started: the street data came from the cache, not an error path
  await page.getByTestId('start-core').click();
  await expect(page.getByTestId('prompt')).not.toBeEmpty();

  await page.goto('/datenschutz.html');
  await expect(page.locator('h1')).toHaveText('Datenschutzhinweis');
  await context.setOffline(false);
});

test('the worker caches exactly the files of this build', async ({ page, request }) => {
  await page.goto(APP);
  await controlledByWorker(page);

  const source = await (await request.get('/sw.js')).text();
  expect(source).not.toContain('__SW_');

  const cached = await page.evaluate(async () => {
    const names = await caches.keys();
    const app = names.find((name) => name.startsWith('streetlearn-app-'));
    if (!app) return [];
    const keys = await (await caches.open(app)).keys();
    return keys.map((key) => new URL(key.url).pathname);
  });
  const script = await page.locator('script[type="module"]').getAttribute('src');
  expect(cached).toEqual(
    expect.arrayContaining(['/', '/index.html', '/data/streets.geojson', '/data/index.json', script!.slice(1)]),
  );
});
