/* Served as /sw.js at the site root, where the first PWA version registered
 * its worker for every visitor. Browsers re-check a registered worker's script
 * on the next visit; this one takes over, deletes that version's caches and
 * unregisters itself. The installed app's worker (app/sw.js) and its caches
 * are a different registration and different cache names, and stay.
 */
self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith('streetlearn-app-') || key === 'streetlearn-tiles-v1')
          .map((key) => caches.delete(key)),
      );
      await self.registration.unregister();
    })(),
  );
});
