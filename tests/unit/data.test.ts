import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildGameData } from '../../src/data';
import type { StreetIndexFile } from '../../src/types';

const index = JSON.parse(readFileSync('public/data/index.json', 'utf8')) as StreetIndexFile;
const features = JSON.parse(readFileSync('public/data/streets.geojson', 'utf8')).features;
const data = buildGameData(index, features);

describe('buildGameData', () => {
  it('builds both decks from the same geometry', () => {
    expect(data.namesFor('core')).toHaveLength(173);
    expect(data.namesFor('full')).toHaveLength(503);
    const core = new Set(data.namesFor('core'));
    expect(data.namesFor('full').every((name) => !core.has(name) || index.streets[name]!.curated)).toBe(true);
  });

  it('maps tiers from the index instead of inventing them', () => {
    for (const name of ['Bahnhofstraße', 'Rathausplatz', 'Kaufbeurer Straße']) {
      expect(data.tierOf(name)).toBe(index.streets[name]!.tier);
    }
    expect(data.tierOf('gibt es nicht')).toBe(3);
  });

  it('keeps every segment of a street that is split into branches', () => {
    const street = data.byName.get('Kaufbeurer Straße')!;
    expect(street.segments.length).toBeGreaterThanOrEqual(3);
    expect(street.segIds.length).toBe(street.segments.length);
    expect(new Set(street.segIds).size).toBe(street.segIds.length);
  });

  it('spans every branch in the bounding box the camera flies to', () => {
    const street = data.byName.get('Kaufbeurer Straße')!;
    const points = street.segments.flatMap((segment) => segment);
    const lons = points.map(([lon]) => lon);
    const lats = points.map(([, lat]) => lat);

    // the branches sit kilometres apart: the bbox has to cover both arms,
    // otherwise the reveal would only show the longest one
    const dLon = (Math.max(...lons) - Math.min(...lons)) * 75_000;
    const dLat = (Math.max(...lats) - Math.min(...lats)) * 111_320;
    expect(Math.hypot(dLon, dLat)).toBeGreaterThan(1_000);
    expect(street.bbox[0]).toBeCloseTo(Math.min(...lons), 9);
    expect(street.bbox[1]).toBeCloseTo(Math.min(...lats), 9);
    expect(street.bbox[2]).toBeCloseTo(Math.max(...lons), 9);
    expect(street.bbox[3]).toBeCloseTo(Math.max(...lats), 9);
  });

  it('contains each segment of the street inside that bounding box', () => {
    const street = data.byName.get('Kaufbeurer Straße')!;
    const [w, s, e, n] = street.bbox;
    for (const segment of street.segments) {
      for (const [lon, lat] of segment) {
        expect(lon).toBeGreaterThanOrEqual(w - 1e-9);
        expect(lon).toBeLessThanOrEqual(e + 1e-9);
        expect(lat).toBeGreaterThanOrEqual(s - 1e-9);
        expect(lat).toBeLessThanOrEqual(n + 1e-9);
      }
    }
  });

  it('anchors the camera point on the geometry, not on a bounding box centre', () => {
    for (const name of ['Schumacherring', 'Kaufbeurer Straße', 'Hanebergstraße']) {
      const street = data.byName.get(name)!;
      const [lon, lat] = street.mainPoint;
      const [w, s, e, n] = street.bbox;
      expect(lon).toBeGreaterThanOrEqual(w - 1e-6);
      expect(lon).toBeLessThanOrEqual(e + 1e-6);
      expect(lat).toBeGreaterThanOrEqual(s - 1e-6);
      expect(lat).toBeLessThanOrEqual(n + 1e-6);
    }
  });

  it('gives a city bounding box that contains every street', () => {
    const [w, s, e, n] = data.cityBounds();
    for (const street of data.byName.values()) {
      expect(street.bbox[0]).toBeGreaterThanOrEqual(w - 1e-9);
      expect(street.bbox[1]).toBeGreaterThanOrEqual(s - 1e-9);
      expect(street.bbox[2]).toBeLessThanOrEqual(e + 1e-9);
      expect(street.bbox[3]).toBeLessThanOrEqual(n + 1e-9);
    }
  });

  it('fails loudly on a broken artifact', () => {
    expect(() => buildGameData(index, [])).toThrow(/no features/);
    expect(() =>
      buildGameData(index, [
        { type: 'Feature', id: 1, properties: { name: '', segId: 1 }, geometry: { type: 'LineString', coordinates: [] } },
      ]),
    ).toThrow(/without name/);
    expect(() =>
      buildGameData(index, [
        {
          type: 'Feature',
          id: 2,
          properties: { name: 'Straße', segId: 2 },
          geometry: { type: 'LineString', coordinates: [[10.3, 47.7]] },
        },
      ]),
    ).toThrow(/degenerate/);
  });
});
