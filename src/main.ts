import './styles.css';
import { loadGameData } from './data';
import { Game } from './game';
import { createSequence } from './logic';
import { StreetMap } from './map';
import { inAppFolder, isStandalone, redirectTarget, setupInstallHint, setupServiceWorker, siteRoot } from './pwa';
import type { Mode } from './types';
import { Ui } from './ui';

const params = new URLSearchParams(window.location.search);
const bare = params.get('style') === 'bare';
const testMode = params.get('test') === '1';
const seedParam = Number(params.get('seed'));
const seed = Number.isFinite(seedParam) && seedParam > 0 ? seedParam : Math.floor(Math.random() * 1e9);

function fatal(message: string): void {
  const start = document.getElementById('start');
  const boot = document.getElementById('boot');
  if (boot) boot.hidden = true;
  const notes = document.createElement('p');
  notes.className = 'muted';
  notes.textContent = message;
  start?.append(notes);
  start?.removeAttribute('hidden');
}

/**
 * Keep the bottom panel clear of the map's credit.
 *
 * The credit is not a fixed width: MapLibre fills the control from the basemap
 * source's TileJSON at runtime, so it is wider with the real style than in the
 * bare test style and can wrap. Measuring it beats any breakpoint — the panel
 * only moves when the two would actually touch, and it stays put otherwise.
 */
function reserveAttributionSpace(): void {
  const control = document.querySelector<HTMLElement>('#map .maplibregl-ctrl-attrib');
  if (!control) return;

  const update = (): void => {
    const rect = control.getBoundingClientRect();
    if (!rect.width) return;
    const panelWidth = Math.min(460, window.innerWidth - 24);
    const panelRight = window.innerWidth / 2 + panelWidth / 2;
    const collides = rect.left - panelRight < 12;
    // 10 px control margin + 10 px breathing room
    const space = collides ? Math.ceil(rect.height) + 20 : 0;
    document.documentElement.style.setProperty('--attrib-space', `${space}px`);
  };

  new ResizeObserver(update).observe(control);
  window.addEventListener('resize', update);
  update();
}

// the installed app and browser tabs each run their own copy of this page, see pwa.ts
const redirect = import.meta.env.PROD
  ? redirectTarget(isStandalone(), inAppFolder(), window.location.search)
  : null;
if (redirect) window.location.replace(redirect);

// not in dev (Vite serves unbundled modules) and not under test (it would
// bypass Playwright's request routing)
setupServiceWorker(import.meta.env.PROD && !testMode && !redirect);
setupInstallHint();

async function boot(): Promise<void> {
  const container = document.getElementById('map');
  if (!container) throw new Error('#map missing');

  let game: Game | undefined;
  const ui = new Ui({
    onStart: (mode: Mode) => game?.start(mode),
    onNext: () => game?.next(),
    onAbort: () => game?.abort(),
    onReveal: () => game?.giveUp(),
    onHint: () => game?.hint(),
    onBack: () => game?.backToStart(),
    onReview: (name: string) => game?.review(name),
    onRemember: (on: boolean) => game?.setRememberRecord(on),
  });

  // site root, not the page's folder: the app copy in app/ reads the same data
  const data = await loadGameData(siteRoot());
  const map = new StreetMap({ container, bare, center: data.index.center, data });
  await map.ready;

  game = new Game(data, map, ui, seed);
  ui.setRemember(game.remembersRecord);
  ui.setCounts(data.namesFor('core').length, data.namesFor('full').length);
  ui.showStart();
  reserveAttributionSpace();
  // after the panel is laid out: the city has to fit above it, not behind it
  map.resetView(ui.insets());

  if (testMode) {
    window.__streetlearn = {
      map: map.map,
      streetPoint: (name: string) => data.byName.get(name)?.mainPoint ?? null,
      segmentCount: (name: string) => data.byName.get(name)?.segIds.length ?? 0,
      streetBounds: (name: string) => data.byName.get(name)?.bbox ?? null,
      target: () => document.getElementById('hud-prompt')?.textContent ?? '',
      isCurated: (name: string) => Boolean(data.index.streets[name]?.curated),
      preview: (mode: Mode, count: number) => {
        const sequence = createSequence(data.namesFor(mode), (n) => data.tierOf(n), seed);
        return Array.from({ length: count }, () => sequence.next());
      },
      revealNames: () => {
        const canvas = map.map.getCanvas();
        const features = map.map.queryRenderedFeatures(
          [
            [0, 0],
            [canvas.clientWidth, canvas.clientHeight],
          ],
          { layers: ['streets-reveal'] },
        );
        return [...new Set(features.map((f) => String(f.properties?.name)))];
      },
      revealSegments: () => {
        const canvas = map.map.getCanvas();
        const features = map.map.queryRenderedFeatures(
          [
            [0, 0],
            [canvas.clientWidth, canvas.clientHeight],
          ],
          { layers: ['streets-reveal'] },
        );
        return new Set(features.map((f) => Number(f.properties?.segId))).size;
      },
      otherStreetPoint: (target: string) => {
        const targetGeo = data.byName.get(target);
        if (!targetGeo) return null;
        const bounds = map.map.getBounds();
        const origin = map.map.project(targetGeo.mainPoint);
        let best: { name: string; point: [number, number]; distance: number } | null = null;
        for (const [name, street] of data.byName) {
          if (name === target) continue;
          if (!bounds.contains(street.mainPoint)) continue;
          const projected = map.map.project(street.mainPoint);
          const distance = Math.hypot(projected.x - origin.x, projected.y - origin.y);
          if (distance < 60) continue;
          if (!best || distance < best.distance) best = { name, point: street.mainPoint, distance };
        }
        return best ? { name: best.name, point: best.point } : null;
      },
    };
  }
}

if (!redirect) boot().catch((error: unknown) => {
  console.error(error);
  fatal(`Daten konnten nicht geladen werden: ${error instanceof Error ? error.message : String(error)}`);
});

declare global {
  interface Window {
    __streetlearn?: {
      map: import('maplibre-gl').Map;
      streetPoint(name: string): [number, number] | null;
      segmentCount(name: string): number;
      streetBounds(name: string): [number, number, number, number] | null;
      target(): string;
      isCurated(name: string): boolean;
      preview(mode: Mode, count: number): string[];
      revealNames(): string[];
      revealSegments(): number;
      otherStreetPoint(target: string): { name: string; point: [number, number] } | null;
    };
  }
}
