/**
 * Installable app: service worker registration and the install hint on the
 * start panel. Kept apart from the game, which works the same either way.
 */

/** Chrome's install event; not in the DOM typings. */
interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/**
 * Where this page lives. The build writes the same page twice: the site root
 * for browser tabs, and `app/` for the installed app (marked with
 * `data-root="../"`, which is also how it finds the site's files).
 *
 * Offline storage only where it was asked for: installing the app is the
 * request for an app that works on its own, a browser tab asked for a web page
 * (§ 25 TDDDG). The worker is registered with the `app/` folder as its scope,
 * so the browser itself keeps it away from tabs, even where app and tabs share
 * one storage (Chrome on Android and desktop).
 */
export function siteRoot(): string {
  return document.documentElement.dataset.root ?? './';
}

export function inAppFolder(): boolean {
  return siteRoot() !== './';
}

/**
 * Send each kind of visit to its own copy: the installed app to `app/` (an
 * older install, or Safari ignoring start_url, may open the root), a browser
 * tab that followed a link into `app/` back to the root. Returns the target, if any.
 */
export function redirectTarget(standalone: boolean, appFolder: boolean, search: string): string | null {
  if (standalone && !appFolder) return `./app/${search}`;
  if (!standalone && appFolder) return `../${search}`;
  return null;
}

export function setupServiceWorker(enabled: boolean, appFolder: boolean = inAppFolder()): void {
  if (!enabled || !('serviceWorker' in navigator)) return;
  if (appFolder) {
    // resolves to /<repo>/app/sw.js; its default scope is that folder and nothing above it
    navigator.serviceWorker.register('./sw.js').catch((error: unknown) => {
      console.warn('service worker not registered', error);
    });
    return;
  }
  void removeLegacyServiceWorker();
}

/** Caches of the first PWA version, which cached for every visitor. The app's own are named differently. */
export function isLegacyCache(name: string): boolean {
  return name.startsWith('streetlearn-app-') || name === 'streetlearn-tiles-v1';
}

/**
 * The first PWA version registered its worker for the whole site, in every
 * tab. Remove that one and its caches — never the installed app's worker, which
 * lives in `app/` and may share this storage.
 */
export async function removeLegacyServiceWorker(): Promise<void> {
  try {
    const rootScope = new URL('./', window.location.href).href;
    const registrations = await navigator.serviceWorker.getRegistrations();
    await Promise.all(
      registrations.filter((registration) => registration.scope === rootScope).map((r) => r.unregister()),
    );
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.filter(isLegacyCache).map((key) => caches.delete(key)));
    }
  } catch (error) {
    console.warn('service worker cleanup failed', error);
  }
}

export function isStandalone(): boolean {
  const iosStandalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return iosStandalone || (window.matchMedia?.('(display-mode: standalone)').matches ?? false);
}

/** iPhone and iPad, including iPadOS, which reports itself as a Mac. */
export function isIos(userAgent: string, maxTouchPoints: number): boolean {
  return /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);
}

/**
 * Android/desktop Chrome hand over an install prompt we can trigger from a
 * button. Safari never does, so iPhone users get the two taps spelled out.
 */
export function setupInstallHint(): void {
  const box = document.getElementById('install');
  const button = document.getElementById('install-button');
  const ios = document.getElementById('install-ios');
  if (!box || !button || !ios || isStandalone()) return;

  if (isIos(navigator.userAgent, navigator.maxTouchPoints)) {
    ios.hidden = false;
    box.hidden = false;
    return;
  }

  let deferred: InstallPromptEvent | null = null;
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferred = event as InstallPromptEvent;
    button.hidden = false;
    box.hidden = false;
  });
  button.addEventListener('click', async () => {
    if (!deferred) return;
    const prompt = deferred;
    deferred = null;
    await prompt.prompt();
    await prompt.userChoice;
    box.hidden = true;
  });
  window.addEventListener('appinstalled', () => {
    box.hidden = true;
  });
}
