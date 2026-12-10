import './styles.css';
import { loadGameData } from './data';
import { Game } from './game';
import { createSequence } from './logic';
import { StreetMap } from './map';
import type { Mode } from './types';
import { Ui } from './ui';

const params = new URLSearchParams(window.location.search);
const bare = params.get('style') === 'bare';
const testMode = params.get('test') === '1';
const seedParam = Number(params.get('seed'));
const seed = Number.isFinite(seedParam) && seedParam > 0 ? seedParam : Math.floor(Math.random() * 1e9);

function fatal(message: string): void {
  const start = document.getElementById('start');
  const notes = document.createElement('p');
  notes.className = 'muted';
  notes.textContent = message;
  start?.append(notes);
  start?.removeAttribute('hidden');
}

async function boot(): Promise<void> {
  const container = document.getElementById('map');
  if (!container) throw new Error('#map missing');

  let game: Game | undefined;
  const ui = new Ui({
    onStart: (mode: Mode) => game?.start(mode),
    onNext: () => game?.next(),
    onAbort: () => game?.abort(),
    onReveal: () => game?.giveUp(),
  });

  const data = await loadGameData(import.meta.env.BASE_URL);
  const map = new StreetMap({ container, bare, center: data.index.center, data });
  await map.ready;

  game = new Game(data, map, ui, seed);
  map.resetView();

  ui.setCounts(data.namesFor('core').length, data.namesFor('full').length);
  ui.showStart();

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

boot().catch((error: unknown) => {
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
