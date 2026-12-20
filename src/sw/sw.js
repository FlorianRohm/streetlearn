/* Service worker for the installed app (PWA).
 *
 * Built by the `service-worker` plugin in vite.config.ts: it replaces the two
 * placeholders below with the build's file list and a hash of their contents,
 * and writes the result to dist/sw.js. This file is never bundled.
 *
 * - The game itself (HTML, JS, CSS, street data, icons) is cached at install,
 *   so the app opens without a network.
 * - Map tiles, sprites and fonts from OpenFreeMap are cached as they are
 *   viewed, capped at TILE_LIMIT entries. Areas never looked at stay blank
 *   offline: pre-fetching the whole city from a free tile server would be rude.
 * - A new build activates at once. The open page keeps running on what it has
 *   already loaded (one bundle, data fetched at boot); the next start is new.
 */
const VERSION = '__SW_VERSION__';
const PRECACHE = /** @type {string[]} */ (__SW_PRECACHE__);

const APP_CACHE = `streetlearn-app-${VERSION}`;
const TILE_CACHE = 'streetlearn-tiles-v1';
const TILE_HOST = 'tiles.openfreemap.org';
const TILE_LIMIT = 1200;

const scoped = (path) => new URL(path, self.registration.scope).href;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(APP_CACHE)
      .then((cache) => cache.addAll(PRECACHE.map(scoped)))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('streetlearn-app-') && key !== APP_CACHE)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  if (url.origin === self.location.origin) {
    event.respondWith(fromApp(request));
  } else if (url.hostname === TILE_HOST) {
    // style and TileJSON name the current tile set: fresh when online
    const isIndex = url.pathname.endsWith('.json') || !url.pathname.includes('.');
    event.respondWith(isIndex ? networkFirst(request) : cacheFirst(request));
  }
});

/**
 * The game's own files: cache first, ignoring ?seed= and other query parameters.
 * Also ignoring Vary: the page loads its bundle with `crossorigin`, so the
 * request carries an Origin header that the install-time fetch did not, and a
 * server answering `Vary: Origin` would otherwise make every offline match miss.
 * The cache holds one copy per file, so there is nothing to tell apart.
 */
const APP_MATCH = { ignoreSearch: true, ignoreVary: true };

async function fromApp(request) {
  const cache = await caches.open(APP_CACHE);
  const hit = await cache.match(request, APP_MATCH);
  if (hit) return hit;
  try {
    return await fetch(request);
  } catch (error) {
    if (request.mode === 'navigate') {
      const shell = await cache.match(scoped('./index.html'), APP_MATCH);
      if (shell) return shell;
    }
    throw error;
  }
}

async function networkFirst(request) {
  const cache = await caches.open(TILE_CACHE);
  try {
    const response = await fetch(request);
    if (response.ok) await cache.put(request, response.clone());
    return response;
  } catch (error) {
    const hit = await cache.match(request);
    if (hit) return hit;
    throw error;
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(TILE_CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok) {
    await cache.put(request, response.clone());
    trim(cache);
  }
  return response;
}

/** Drop the oldest entries once the cache is over its limit (keys come in insertion order). */
async function trim(cache) {
  const keys = await cache.keys();
  const excess = keys.length - TILE_LIMIT;
  for (let i = 0; i < excess; i++) await cache.delete(keys[i]);
}
