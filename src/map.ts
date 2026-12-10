import maplibregl from 'maplibre-gl';
import type { Feature, FeatureCollection } from 'geojson';
import { hideStreetLabels, type StyleHidingTarget } from './labels';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { GameData } from './data';
import type { Hit } from './types';

export const BASEMAP_STYLE = 'https://tiles.openfreemap.org/styles/liberty';

/** Minimal style for tests: no tiles, no symbols, but the real MapLibre renderer. */
export const BARE_STYLE: maplibregl.StyleSpecification = {
  version: 8,
  name: 'bare',
  sources: {},
  layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#e7e3da' } }],
};

const STREETS = 'streets';
const HOVER = 'streets-hover';
const REVEAL = 'streets-reveal';
const WRONG = 'streets-wrong';
export const HIT_TOLERANCE_PX = 12;

export interface PointerResult {
  hit: Hit | null;
  /** false while tiles/source are still loading — an empty hit then means nothing */
  settled: boolean;
}

export interface StreetMapPort {
  onPointerMove(cb: (result: PointerResult) => void): void;
  onPointerClick(cb: (result: PointerResult) => void): void;
  onPointerLeave(cb: () => void): void;
  setHover(segId: number | null): void;
  setReveal(name: string | null): void;
  flashWrong(segId: number): void;
  flyToStreet(name: string): void;
  resetView(): void;
}

function pointSegmentDistance(
  p: { x: number; y: number },
  a: { x: number; y: number },
  b: { x: number; y: number },
): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

export class StreetMap implements StreetMapPort {
  readonly map: maplibregl.Map;
  readonly ready: Promise<void>;

  private readonly data: GameData;
  private readonly segCoords = new Map<number, Array<[number, number]>>();
  private readonly features: FeatureCollection;
  private moveHandler: ((result: PointerResult) => void) | null = null;
  private clickHandler: ((result: PointerResult) => void) | null = null;
  private leaveHandler: (() => void) | null = null;
  private moveFrame = 0;
  private pendingPoint: { x: number; y: number } | null = null;
  private wrongTimer = 0;

  constructor(options: {
    container: HTMLElement;
    bare: boolean;
    center: [number, number];
    data: GameData;
  }) {
    this.data = options.data;
    this.map = new maplibregl.Map({
      container: options.container,
      style: options.bare ? BARE_STYLE : BASEMAP_STYLE,
      center: options.center,
      zoom: 12,
      attributionControl: { compact: true },
      dragRotate: false,
    });
    this.map.touchZoomRotate.disableRotation();
    this.map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');

    const collection: Feature[] = [];
    for (const street of options.data.byName.values()) {
      street.segments.forEach((coords, index) => {
        const segId = street.segIds[index];
        if (segId === undefined) return;
        this.segCoords.set(segId, coords);
        collection.push({
          type: 'Feature',
          id: segId,
          properties: { name: street.name, segId },
          geometry: { type: 'LineString', coordinates: coords },
        });
      });
    }
    this.features = { type: 'FeatureCollection', features: collection };

    this.map.on('style.load', () => this.installLayers());
    this.map.on('mousemove', (event) => this.scheduleMove(event.point));
    this.map.on('click', (event) => this.clickHandler?.(this.resultAt(event.point)));
    this.map.getCanvas().addEventListener('mouseleave', () => this.leaveHandler?.());

    // 'load' fires after the style is ready and the first frame is drawn;
    // the timeout keeps the app usable if the basemap never finishes.
    this.ready = new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        resolve();
      };
      this.map.once('load', finish);
      window.setTimeout(finish, 10_000);
    });
  }

  private installLayers(): void {
    hideStreetLabels(this.map as unknown as StyleHidingTarget);
    if (this.map.getSource(STREETS)) return;

    this.map.addSource(STREETS, {
      type: 'geojson',
      data: this.features,
      promoteId: 'segId',
    });

    // deliberately almost invisible: the basemap already draws the roads,
    // this layer exists to be queried and highlighted.
    this.map.addLayer({
      id: STREETS,
      type: 'line',
      source: STREETS,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': '#0f172a',
        'line-opacity': 0.05,
        'line-width': ['interpolate', ['linear'], ['zoom'], 10, 2, 16, 5],
      },
    });
    this.map.addLayer({
      id: HOVER,
      type: 'line',
      source: STREETS,
      filter: ['==', ['get', 'segId'], -1],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': '#1d4ed8',
        'line-opacity': 0.85,
        'line-width': ['interpolate', ['linear'], ['zoom'], 10, 4, 16, 9],
      },
    });
    this.map.addLayer({
      id: WRONG,
      type: 'line',
      source: STREETS,
      filter: ['==', ['get', 'segId'], -1],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': '#dc2626',
        'line-opacity': 0.9,
        'line-width': ['interpolate', ['linear'], ['zoom'], 10, 4, 16, 9],
      },
    });
    this.map.addLayer({
      id: REVEAL,
      type: 'line',
      source: STREETS,
      filter: ['==', ['get', 'name'], ''],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': '#15803d',
        'line-opacity': 0.95,
        'line-width': ['interpolate', ['linear'], ['zoom'], 10, 5, 16, 10],
      },
    });
  }

  private scheduleMove(point: { x: number; y: number }): void {
    this.pendingPoint = point;
    if (this.moveFrame) return;
    this.moveFrame = requestAnimationFrame(() => {
      this.moveFrame = 0;
      const p = this.pendingPoint;
      if (!p) return;
      this.moveHandler?.(this.resultAt(p));
    });
  }

  private resultAt(point: { x: number; y: number }): PointerResult {
    // only the street source matters for hit-testing; basemap tiles may lag or fail
    const settled = Boolean(this.map.getSource(STREETS)) && this.map.isSourceLoaded(STREETS);
    const pad = HIT_TOLERANCE_PX;
    let features: maplibregl.MapGeoJSONFeature[] = [];
    try {
      features = this.map.queryRenderedFeatures(
        [
          [point.x - pad, point.y - pad],
          [point.x + pad, point.y + pad],
        ],
        { layers: [STREETS] },
      );
    } catch {
      features = [];
    }

    const seen = new Set<number>();
    let best: Hit | null = null;
    for (const feature of features) {
      const segId = Number(feature.properties?.segId ?? feature.id);
      if (!Number.isFinite(segId) || seen.has(segId)) continue;
      seen.add(segId);
      const coords = this.segCoords.get(segId);
      if (!coords) continue;
      const distancePx = this.distancePx(point, coords);
      if (distancePx > pad) continue;
      const name = String(feature.properties?.name ?? '');
      if (!best || distancePx < best.distancePx) best = { segId, name, distancePx };
    }
    return { hit: best, settled };
  }

  private distancePx(point: { x: number; y: number }, coords: Array<[number, number]>): number {
    let best = Infinity;
    let previous = this.map.project(coords[0]!);
    if (coords.length === 1) return Math.hypot(point.x - previous.x, point.y - previous.y);
    for (let i = 1; i < coords.length; i++) {
      const current = this.map.project(coords[i]!);
      best = Math.min(best, pointSegmentDistance(point, previous, current));
      previous = current;
    }
    return best;
  }

  onPointerMove(cb: (result: PointerResult) => void): void {
    this.moveHandler = cb;
  }

  onPointerClick(cb: (result: PointerResult) => void): void {
    this.clickHandler = cb;
  }

  onPointerLeave(cb: () => void): void {
    this.leaveHandler = cb;
  }

  setHover(segId: number | null): void {
    if (!this.map.getLayer(HOVER)) return;
    this.map.setFilter(HOVER, ['==', ['get', 'segId'], segId ?? -1]);
  }

  setReveal(name: string | null): void {
    if (!this.map.getLayer(REVEAL)) return;
    this.map.setFilter(REVEAL, ['==', ['get', 'name'], name ?? '']);
  }

  flashWrong(segId: number): void {
    if (!this.map.getLayer(WRONG)) return;
    this.map.setFilter(WRONG, ['==', ['get', 'segId'], segId]);
    window.clearTimeout(this.wrongTimer);
    this.wrongTimer = window.setTimeout(() => {
      this.map.setFilter(WRONG, ['==', ['get', 'segId'], -1]);
    }, 1200);
  }

  flyToStreet(name: string): void {
    const street = this.data.byName.get(name);
    if (!street?.revealBounds) return;
    const [w, s, e, n] = street.revealBounds;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    const duration = reduced ? 0 : 900;
    const degenerate = e - w < 1e-7 && n - s < 1e-7;
    if (![w, s, e, n].every(Number.isFinite) || degenerate) {
      this.map.easeTo({ center: street.mainPoint, zoom: 16, duration });
      return;
    }
    this.map.fitBounds(
      [
        [w, s],
        [e, n],
      ],
      { padding: 64, maxZoom: 16.5, duration },
    );
  }

  resetView(): void {
    const bounds = this.data.cityBounds();
    this.map.fitBounds(
      [
        [bounds[0], bounds[1]],
        [bounds[2], bounds[3]],
      ],
      { padding: 24, maxZoom: 12.5, duration: 0 },
    );
  }
}
