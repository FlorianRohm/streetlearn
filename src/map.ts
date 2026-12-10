import maplibregl from 'maplibre-gl';
import type { Feature, FeatureCollection } from 'geojson';
import { BASEMAP_ATTRIBUTION, streetsSource } from './attribution';
import { polylineDistance } from './geometry';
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
/**
 * A finger is not a cursor: 12 px is unreachable on a phone. Coarse pointers
 * get a radius that matches a fingertip, fine pointers keep precision.
 */
export function hitTolerance(coarsePointer: boolean): number {
  return coarsePointer ? 26 : HIT_TOLERANCE_PX;
}

/**
 * HUD on top, reveal panel at the bottom: a symmetric 64 px padding would hide
 * the street behind one of them, especially on a phone.
 */
export function revealPadding(container: { clientHeight: number; clientWidth: number }) {
  const height = Math.max(320, container.clientHeight);
  const width = Math.max(320, container.clientWidth);
  return {
    top: Math.round(Math.min(130, height * 0.2)),
    bottom: Math.round(Math.min(240, height * 0.32)),
    left: Math.round(Math.min(56, width * 0.1)),
    right: Math.round(Math.min(56, width * 0.1)),
  };
}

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

export class StreetMap implements StreetMapPort {
  readonly map: maplibregl.Map;
  readonly ready: Promise<void>;

  private readonly data: GameData;
  private readonly coarse: boolean;
  private readonly segCoords = new Map<number, Array<[number, number]>>();
  private readonly features: FeatureCollection;
  private moveHandler: ((result: PointerResult) => void) | null = null;
  private clickHandler: ((result: PointerResult) => void) | null = null;
  private leaveHandler: (() => void) | null = null;
  private moveFrame = 0;
  private pendingPoint: { x: number; y: number } | null = null;
  private wrongTimer = 0;
  private lastClickAt = 0;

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
      attributionControl: { compact: true, customAttribution: BASEMAP_ATTRIBUTION },
      dragRotate: false,
    });
    this.map.touchZoomRotate.disableRotation();
    // tapping is the game input: a double tap must not zoom and must not count twice
    this.map.doubleClickZoom.disable();
    this.coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
    // the +/- buttons would sit behind the reveal panel on a phone; pinch is enough
    if (!this.coarse) {
      this.map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
    }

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
    this.map.on('click', (event) => {
      const now = performance.now();
      if (now - this.lastClickAt < 250) return;
      this.lastClickAt = now;
      this.clickHandler?.(this.resultAt(event.point));
    });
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

    this.map.addSource(STREETS, streetsSource(this.features));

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
    const pad = hitTolerance(this.coarse);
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
    return polylineDistance(point, coords.map((lngLat) => this.map.project(lngLat)));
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
    if (!street) return;
    // deliberately the whole bounding box, including every branch: seeing that a
    // street has two separate arms is part of what the game teaches.
    const [w, s, e, n] = street.bbox;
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
      { padding: revealPadding(this.map.getContainer()), maxZoom: 16.5, duration },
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
