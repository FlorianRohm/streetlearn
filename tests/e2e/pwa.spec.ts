import { expect, test, type BrowserContext, type Page } from '@playwright/test';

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
  const APP = '/app/?style=bare';

  /** OpenFreeMap without the internet, for the worker too: a style with one tile source, empty tiles. */
  async function serveTiles(context: BrowserContext): Promise<void> {
    await context.route(`https://${TILE_HOST}/**`, async (route) => {
      const url = new URL(route.request().url());
      const cors = { 'access-control-allow-origin': '*' };
      if (url.pathname.startsWith('/styles/')) {
        await route.fulfill({
          headers: cors,
          json: {
            version: 8,
            sources: { omt: { type: 'vector', tiles: [`https://${TILE_HOST}/test/{z}/{x}/{y}.pbf`], maxzoom: 14 } },
            layers: [{ id: 'roads', type: 'line', source: 'omt', 'source-layer': 'transportation' }],
          },
        });
      } else {
        await route.fulfill({ headers: { ...cors, 'content-type': 'application/x-protobuf' }, body: '' });
      }
    });
  }

  const tileCount = (page: Page) =>
    page.evaluate(async () => (await (await caches.open('streetlearn-installed-tiles-v1')).keys()).length);

  test('the manifest installs the app into its own folder', async ({ page, request }) => {
    await page.goto('/?style=bare');
    const href = await page.locator('link[rel="manifest"]').getAttribute('href');
    expect(href, 'relative, or it breaks under /<repo>/ on GitHub Pages').toBe('./manifest.webmanifest');

    const manifest = await (await request.get('/manifest.webmanifest')).json();
    expect(manifest.start_url).toBe('./app/');
    expect(manifest.id).toBe('./app/');
    expect(manifest.scope).toBe('./');
    expect(manifest.display).toBe('standalone');
    const sizes = manifest.icons.map((icon: { sizes: string }) => icon.sizes);
    expect(sizes).toEqual(expect.arrayContaining(['192x192', '512x512']));
    expect(manifest.icons.some((icon: { purpose: string }) => icon.purpose === 'maskable')).toBe(true);
    for (const icon of manifest.icons as Array<{ src: string }>) {
      expect((await request.get(`/${icon.src}`)).ok(), icon.src).toBe(true);
    }
  });

  test('an installed app that opens the site root moves into its folder', async ({ page }) => {
    await asInstalledApp(page);
    await page.goto('/?style=bare&seed=3');
    await page.waitForURL('**/app/?style=bare&seed=3');
    await booted(page);
  });

  test('a browser tab that follows a link into the app folder is sent back', async ({ page }) => {
    await page.goto('/app/?style=bare');
    await page.waitForURL((url) => url.pathname === '/');
    await booted(page);
    expect((await deviceState(page)).workers).toBe(0);
  });

  test('starts without a network once it has been opened', async ({ page, context }) => {
    await asInstalledApp(page);
    await page.goto(APP);
    await booted(page);
    await controlledByWorker(page);

    await context.setOffline(true);
    await page.reload();
    await booted(page);
    await page.getByTestId('start-core').click();
    await expect(page.getByTestId('prompt')).not.toBeEmpty();

    await page.goto('/app/datenschutz.html');
    await expect(page.locator('h1')).toHaveText('Datenschutzhinweis');
    await context.setOffline(false);
  });

  test('caches exactly the files of this build', async ({ page, request }) => {
    await asInstalledApp(page);
    await page.goto(APP);
    await controlledByWorker(page);

    const source = await (await request.get('/app/sw.js')).text();
    expect(source).not.toContain('__SW_');

    const cached = await page.evaluate(async () => {
      const names = await caches.keys();
      const app = names.find((name) => name.startsWith('streetlearn-installed-app-'));
      if (!app) return [];
      const keys = await (await caches.open(app)).keys();
      return keys.map((key) => new URL(key.url).pathname);
    });
    const script = await page.locator('script[type="module"]').getAttribute('src');
    expect(script).toMatch(/^\.\.\/assets\//);
    expect(cached).toEqual(
      expect.arrayContaining([
        '/app/',
        '/app/index.html',
        '/app/datenschutz.html',
        '/data/streets.geojson',
        '/data/index.json',
        script!.slice(2),
      ]),
    );
  });

  test('a browser tab next to the installed app caches no tiles and leaves the app alone', async ({ context }) => {
    // the review's check: install, then use the site in a normal tab and look at new areas
    await serveTiles(context);
    const app = await context.newPage();
    await asInstalledApp(app);
    await app.goto('/app/');
    await booted(app);
    await controlledByWorker(app);
    await app.reload();
    await booted(app);
    await expect.poll(() => tileCount(app), { message: 'the app itself caches what it shows' }).toBeGreaterThan(0);
    const before = await tileCount(app);

    const tab = await context.newPage();
    // MapLibre fetches tiles from web workers: counted here, not in the page's performance entries
    let tabTiles = 0;
    tab.on('request', (request) => {
      if (request.url().includes('/test/')) tabTiles += 1;
    });
    // ?test=1 only for the camera hook; whether a worker controls the tab is the browser's call
    await tab.goto('/?test=1');
    await booted(tab);
    expect(await tab.evaluate(() => navigator.serviceWorker.controller), 'the app worker must not control a tab').toBeNull();
    // look somewhere the app never showed, at two zoom levels
    await tab.evaluate(async () => {
      const map = (window as unknown as { __streetlearn: { map: import('maplibre-gl').Map } }).__streetlearn.map;
      for (const [center, zoom] of [
        [[10.35, 47.69], 13],
        [[10.28, 47.75], 14],
      ] as const) {
        map.jumpTo({ center: [center[0], center[1]], zoom });
        await new Promise((resolve) => map.once('idle', resolve));
      }
    });
    expect(tabTiles, 'the tab must have loaded tiles of its own').toBeGreaterThan(0);

    expect(await tileCount(tab)).toBe(before);
    const scopes = await tab.evaluate(async () =>
      (await navigator.serviceWorker.getRegistrations()).map((registration) => new URL(registration.scope).pathname),
    );
    expect(scopes, 'the tab must not remove the app').toEqual(['/app/']);
  });

  test('a browser tab retires the worker of the first version, and only that one', async ({ page }) => {
    await page.goto('/?style=bare');
    await booted(page);
    // what a visitor of the first version still has: a root worker and its caches
    await page.evaluate(async () => {
      await (await caches.open('streetlearn-app-oldversion')).put('/x', new Response('x'));
      await (await caches.open('streetlearn-tiles-v1')).put('/y', new Response('y'));
      await (await caches.open('streetlearn-installed-tiles-v1')).put('/z', new Response('z'));
      await navigator.serviceWorker.register('./sw.js');
    });

    await page.reload();
    await booted(page);
    await expect
      .poll(async () => deviceState(page))
      .toEqual({ localStorage: [], caches: ['streetlearn-installed-tiles-v1'], workers: 0 });
  });
});
