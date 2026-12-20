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
 * Offline storage only where it was asked for: installing the app is the
 * request for an app that works on its own. A visitor in a browser tab asked
 * for a web page, so a tab gets no worker and no cache (§ 25 TDDDG) — and one
 * left over from an earlier version of the site is removed.
 */
export function setupServiceWorker(enabled: boolean, standalone: boolean = isStandalone()): void {
  if (!enabled || !('serviceWorker' in navigator)) return;
  if (standalone) {
    // relative: resolves to /<repo>/sw.js on GitHub Pages, and that folder is its scope
    navigator.serviceWorker.register('./sw.js').catch((error: unknown) => {
      console.warn('service worker not registered', error);
    });
    return;
  }
  void removeServiceWorker();
}

/** Unregister this site's worker and delete its caches, if a tab still has them. */
export async function removeServiceWorker(): Promise<void> {
  try {
    const registrations = await navigator.serviceWorker.getRegistrations();
    await Promise.all(registrations.map((registration) => registration.unregister()));
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.filter((key) => key.startsWith('streetlearn-')).map((key) => caches.delete(key)));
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
