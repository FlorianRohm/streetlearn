import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildGameData } from '../../src/data';
import type { StreetIndexFile } from '../../src/types';

const index = JSON.parse(readFileSync('public/data/index.json', 'utf8')) as StreetIndexFile;
const features = JSON.parse(readFileSync('public/data/streets.geojson', 'utf8')).features;
const data = buildGameData(index, features);

const area = (b: [number, number, number, number]) => (b[2] - b[0]) * (b[3] - b[1]);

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

  it('reveals a local cluster, not the whole city, for a street with distant branches', () => {
    const street = data.byName.get('Kaufbeurer Straße')!;
    const full = street.bbox;
    const reveal = street.revealBounds!;
    expect(Number.isFinite(reveal[0])).toBe(true);
    expect(area(reveal)).toBeLessThan(area(full) * 0.5);
    // the camera target must stay inside the street's own extent
    expect(reveal[0]).toBeGreaterThanOrEqual(full[0] - 1e-6);
    expect(reveal[2]).toBeLessThanOrEqual(full[2] + 1e-6);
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
