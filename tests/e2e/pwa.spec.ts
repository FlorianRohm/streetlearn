import { expect, test, type Page } from '@playwright/test';

/**
 * The privacy notice's claims and the installed app, against the real build on
 * a real origin (see the `pwa` project in playwright.config.ts). Nothing here
 * needs the internet: OpenFreeMap's style is answered with an empty one and
 * every other tile request is recorded and dropped.
 */
const TILE_HOST = 'tiles.openfreemap.org';
const KEY = 'streetlearn:v1:bestStreak';

/** Record every host the page talks to, and keep the basemap offline. */
async function recordHosts(page: Page): Promise<Set<string>> {
  const hosts = new Set<string>();
  page.on('request', (request) => hosts.add(new URL(request.url()).host));
  await page.route(`https://${TILE_HOST}/**`, async (route) => {
    if (new URL(route.request().url()).pathname.startsWith('/styles/')) {
      await route.fulfill({ json: { version: 8, sources: {}, layers: [] } });
    } else {
      await route.abort('blockedbyclient');
    }
  });
  return hosts;
}

/** What this site left on the device: storage keys, caches, service workers. */
async function deviceState(page: Page) {
  return page.evaluate(async () => ({
    localStorage: Object.keys(localStorage),
    caches: await caches.keys(),
    workers: (await navigator.serviceWorker.getRegistrations()).length,
  }));
}

async function booted(page: Page): Promise<void> {
  await expect(page.locator('#start')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('count-core')).toHaveText(/^\d+$/);
}

/** The installed app reports `display-mode: standalone`; a test page has to be told. */
async function asInstalledApp(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const original = window.matchMedia.bind(window);
    window.matchMedia = (query: string) =>
      query.includes('display-mode: standalone')
        ? ({
            matches: true,
            media: query,
            onchange: null,
            addEventListener() {},
            removeEventListener() {},
            addListener() {},
            removeListener() {},
            dispatchEvent: () => false,
          } as MediaQueryList)
        : original(query);
  });
}

async function controlledByWorker(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
}

/** Play one round to the reveal, clicking the target street itself. */
async function playOneRound(page: Page): Promise<void> {
  await page.getByTestId('start-core').click();
  const spot = await page.evaluate(async () => {
    type Api = {
      map: import('maplibre-gl').Map;
      target(): string;
      streetPoint(name: string): [number, number] | null;
    };
    const api = (window as unknown as { __streetlearn: Api }).__streetlearn;
    const point = api.streetPoint(api.target())!;
    api.map.jumpTo({ center: point, zoom: 17 });
    await new Promise((resolve) => api.map.once('idle', resolve));
    const projected = api.map.project(point);
    const box = api.map.getCanvas().getBoundingClientRect();
    return { x: projected.x + box.left, y: projected.y + box.top };
  });
  await page.mouse.click(spot.x, spot.y);
  await expect(page.getByTestId('reveal-name')).toBeVisible();
}

test.describe('in a browser tab', () => {
  test('a visit stores nothing and talks only to this site and OpenFreeMap', async ({ page }) => {
    const hosts = await recordHosts(page);

    // without ?test=1: exactly what a visitor gets, service worker setup included
    await page.goto('/');
    await booted(page);
    await page.waitForTimeout(1500);
    expect(await deviceState(page)).toEqual({ localStorage: [], caches: [], workers: 0 });

    // a whole round (the test hooks need ?test=1; storage behaves the same)
    await page.goto('/?test=1');
    await booted(page);
    await playOneRound(page);
    expect((await deviceState(page)).localStorage).toEqual([]);

    expect([...hosts].sort()).toEqual([new URL(page.url()).host, TILE_HOST].sort());
  });

  test('the record is stored only once the player switches it on, and deleted when off', async ({ page }) => {
    await recordHosts(page);
    await page.goto('/?test=1');
    await booted(page);
    await expect(page.getByTestId('remember')).not.toBeChecked();

    await page.getByTestId('remember').check();
    expect(await page.evaluate((key) => localStorage.getItem(key), KEY)).toBe('0');

    await page.getByTestId('remember').uncheck();
    expect((await deviceState(page)).localStorage).toEqual([]);
  });

  test('Chrome still offers to install the app without a service worker', async ({ page }) => {
    await recordHosts(page);
    await page.goto('/');
    await booted(page);
    const cdp = await page.context().newCDPSession(page);
    const { installabilityErrors } = (await cdp.send('Page.getInstallabilityErrors')) as {
      installabilityErrors: Array<{ errorId: string }>;
    };
    // a Playwright context counts as incognito; that is the browser profile, not the app
    const errors = installabilityErrors.map((error) => error.errorId).filter((id) => id !== 'in-incognito');
    expect(errors).toEqual([]);
  });
});

test.describe('as an installed app', () => {
  test('the manifest makes the app installable from its own folder', async ({ page, request }) => {
    await page.goto('/?style=bare');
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

  test('starts without a network once it has been opened', async ({ page, context }) => {
    await asInstalledApp(page);
    await page.goto('/?style=bare');
    await booted(page);
    await controlledByWorker(page);

    await context.setOffline(true);
    await page.reload();
    await booted(page);
    await page.getByTestId('start-core').click();
    await expect(page.getByTestId('prompt')).not.toBeEmpty();

    await page.goto('/datenschutz.html');
    await expect(page.locator('h1')).toHaveText('Datenschutzhinweis');
    await context.setOffline(false);
  });

  test('caches exactly the files of this build', async ({ page, request }) => {
    await asInstalledApp(page);
    await page.goto('/?style=bare');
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

  test('a browser tab removes a worker and caches left over from before', async ({ page, context }) => {
    await asInstalledApp(page);
    await page.goto('/?style=bare');
    await controlledByWorker(page);
    expect((await deviceState(page)).workers).toBe(1);
    await page.close();

    // same browser profile, but a plain tab: what a visitor of the old version sees next
    const tab = await context.newPage();
    await tab.goto('/?style=bare');
    await booted(tab);
    await expect.poll(async () => deviceState(tab)).toEqual({ localStorage: [], caches: [], workers: 0 });
  });
});
