import type { Mode, StreetGeometry, StreetIndexFile } from './types';

export interface GameData {
  index: StreetIndexFile;
  byName: Map<string, StreetGeometry>;
  /** every street name that can be played in this mode */
  namesFor(mode: Mode): string[];
  tierOf(name: string): number;
  cityBounds(): [number, number, number, number];
}

const METERS_PER_DEG_LAT = 111_320;
const metersPerDegLon = (lat: number) => 111_320 * Math.cos((lat * Math.PI) / 180);

function segmentLength(a: [number, number], b: [number, number]): number {
  const dx = (b[0] - a[0]) * metersPerDegLon(a[1]);
  const dy = (b[1] - a[1]) * METERS_PER_DEG_LAT;
  return Math.hypot(dx, dy);
}

function polylineLength(coords: Array<[number, number]>): number {
  let total = 0;
  for (let i = 1; i < coords.length; i++) total += segmentLength(coords[i - 1]!, coords[i]!);
  return total;
}

function bboxOf(coords: Array<[number, number]>): [number, number, number, number] {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const [lon, lat] of coords) {
    if (lon < w) w = lon;
    if (lon > e) e = lon;
    if (lat < s) s = lat;
    if (lat > n) n = lat;
  }
  return [w, s, e, n];
}

function union(a: [number, number, number, number] | null, b: [number, number, number, number]) {
  if (!a) return b;
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])] as [
    number, number, number, number,
  ];
}

function midpointOf(coords: Array<[number, number]>): [number, number] {
  const target = polylineLength(coords) / 2;
  let carried = 0;
  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1]!, b = coords[i]!;
    const len = segmentLength(a, b);
    if (carried + len >= target) {
      const t = len === 0 ? 0 : (target - carried) / len;
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    }
    carried += len;
  }
  return coords[coords.length - 1] ?? coords[0]!;
}

/**
 * A multi-part street should not be revealed by zooming out to the whole city.
 * Take the longest segment and everything within 300 m of it as the reveal frame.
 */
function revealBoundsOf(
  segments: Array<Array<[number, number]>>,
  longest: Array<[number, number]>,
): [number, number, number, number] {
  const around = bboxOf(longest);
  const dLat = 300 / METERS_PER_DEG_LAT;
  const dLon = 300 / metersPerDegLon(around[1]);
  const padded: [number, number, number, number] = [
    around[0] - dLon, around[1] - dLat, around[2] + dLon, around[3] + dLat,
  ];
  let result: [number, number, number, number] | null = null;
  for (const seg of segments) {
    const b = bboxOf(seg);
    const intersects =
      b[0] <= padded[2] && b[2] >= padded[0] && b[1] <= padded[3] && b[3] >= padded[1];
    if (intersects) result = union(result, b);
  }
  return result ?? around;
}

interface RawFeature {
  type: string;
  id?: number;
  properties?: Record<string, unknown>;
  geometry?: { type: string; coordinates?: unknown };
}

const isCoord = (c: unknown): c is [number, number] =>
  Array.isArray(c) && c.length >= 2 && Number.isFinite(c[0]) && Number.isFinite(c[1]);

/**
 * Loads the two data artifacts and builds the lookup the game needs.
 * Validates shape at the boundary so a broken build fails loudly, not silently.
 */
export async function loadGameData(baseUrl: string, signal?: AbortSignal): Promise<GameData> {
  const [indexRes, geoRes] = await Promise.all([
    fetch(`${baseUrl}data/index.json`, { signal }),
    fetch(`${baseUrl}data/streets.geojson`, { signal }),
  ]);
  if (!indexRes.ok) throw new Error(`index.json: HTTP ${indexRes.status}`);
  if (!geoRes.ok) throw new Error(`streets.geojson: HTTP ${geoRes.status}`);
  return buildGameData(
    (await indexRes.json()) as StreetIndexFile,
    ((await geoRes.json()) as { features: RawFeature[] }).features,
  );
}

export function buildGameData(index: StreetIndexFile, features: RawFeature[]): GameData {
  if (!index?.streets || typeof index.streets !== 'object') throw new Error('index.json: missing streets');
  if (!Array.isArray(features) || features.length === 0) throw new Error('streets.geojson: no features');

  const segmentsByName = new Map<string, Array<Array<[number, number]>>>();
  const segIdsByName = new Map<string, number[]>();

  for (const feature of features) {
    const name = feature.properties?.name;
    if (typeof name !== 'string' || name.length === 0) throw new Error('feature without name');
    const segId = Number(feature.properties?.segId ?? feature.id);
    if (!Number.isFinite(segId)) throw new Error(`feature without segId: ${name}`);
    const coords = feature.geometry?.coordinates;
    if (!Array.isArray(coords)) throw new Error(`feature without coordinates: ${name}`);
    const pts = coords.filter(isCoord).map((c) => [c[0], c[1]] as [number, number]);
    if (pts.length < 2) throw new Error(`degenerate geometry: ${name}`);

    const list = segmentsByName.get(name);
    if (list) list.push(pts);
    else segmentsByName.set(name, [pts]);
    const ids = segIdsByName.get(name);
    if (ids) ids.push(segId);
    else segIdsByName.set(name, [segId]);
  }

  const byName = new Map<string, StreetGeometry>();
  for (const [name, segments] of segmentsByName) {
    const longest = segments.reduce((a, b) => (polylineLength(b) > polylineLength(a) ? b : a));
    let box: [number, number, number, number] | null = null;
    for (const seg of segments) box = union(box, bboxOf(seg));
    byName.set(name, {
      name,
      segIds: segIdsByName.get(name) ?? [],
      segments,
      bbox: box ?? bboxOf(longest),
      mainPoint: midpointOf(longest),
      revealBounds: revealBoundsOf(segments, longest),
    });
  }

  const allNames = [...byName.keys()].sort();
  const coreNames = allNames.filter((n) => index.streets[n]?.curated);
  if (coreNames.length === 0) throw new Error('index.json: no curated streets');

  let cityBounds: [number, number, number, number] | null = null;
  for (const street of byName.values()) cityBounds = union(cityBounds, street.bbox);

  return {
    index,
    byName,
    namesFor: (mode: Mode) => (mode === 'core' ? coreNames : allNames),
    tierOf: (name: string) => index.streets[name]?.tier ?? 3,
    cityBounds: () => cityBounds ?? [0, 0, 0, 0],
  };
}
