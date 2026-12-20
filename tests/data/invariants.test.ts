import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * These run against the committed artifacts, not fixtures: if the data build
 * regresses, the app is broken and this test should say so.
 */
const root = process.cwd();
const index = JSON.parse(readFileSync(path.join(root, 'public/data/index.json'), 'utf8'));
const geo = JSON.parse(readFileSync(path.join(root, 'public/data/streets.geojson'), 'utf8'));
const curation = JSON.parse(readFileSync(path.join(root, 'data/kempten/curation.json'), 'utf8'));

const KEMPTEN = { minLon: 10.15, maxLon: 10.45, minLat: 47.63, maxLat: 47.85 };

interface Feature {
  id?: number;
  properties?: { name?: unknown; segId?: unknown };
  geometry?: { type?: string; coordinates?: unknown };
}

const features = geo.features as Feature[];
const names = new Set(features.map((f) => String(f.properties?.name ?? '')));
const curatedNames = new Set((curation.streets as Array<{ name: string }>).map((s) => s.name));

describe('streets.geojson', () => {
  it('has one feature per OSM segment and nothing malformed', () => {
    expect(Array.isArray(features)).toBe(true);
    expect(features.length).toBe(2130);
    for (const feature of features) {
      expect(feature.geometry?.type).toBe('LineString');
      const coords = feature.geometry?.coordinates;
      expect(Array.isArray(coords)).toBe(true);
      expect((coords as unknown[]).length).toBeGreaterThanOrEqual(2);
      expect(typeof feature.properties?.name).toBe('string');
      expect(String(feature.properties?.name).length).toBeGreaterThan(0);
      expect(Number.isFinite(Number(feature.properties?.segId))).toBe(true);
      expect(Number.isFinite(Number(feature.id))).toBe(true);
    }
  });

  it('keeps every coordinate inside the city area', () => {
    for (const feature of features) {
      for (const [lon, lat] of feature.geometry!.coordinates as Array<[number, number]>) {
        expect(lon).toBeGreaterThan(KEMPTEN.minLon);
        expect(lon).toBeLessThan(KEMPTEN.maxLon);
        expect(lat).toBeGreaterThan(KEMPTEN.minLat);
        expect(lat).toBeLessThan(KEMPTEN.maxLat);
      }
    }
  });

  it('uses unique segment ids', () => {
    const ids = features.map((f) => Number(f.properties?.segId));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('has no street that already lost its segments', () => {
    const counts = new Map<string, number>();
    for (const feature of features) {
      const name = String(feature.properties?.name);
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    for (const [name, count] of counts) expect(count, name).toBeGreaterThan(0);
    expect(counts.size).toBe(503);
  });
});

describe('index.json', () => {
  it('describes exactly the streets that exist in the geometry', () => {
    expect(new Set(Object.keys(index.streets))).toEqual(names);
  });

  it('has consistent per-street metadata', () => {
    for (const [name, meta] of Object.entries(index.streets as Record<string, Record<string, unknown>>)) {
      expect(typeof meta.tier, name).toBe('number');
      expect(meta.tier as number).toBeGreaterThanOrEqual(1);
      expect(meta.tier as number).toBeLessThanOrEqual(4);
      expect(typeof meta.curated, name).toBe('boolean');
      expect(typeof meta.district, name).toBe('string');
      expect((meta.district as string).length, name).toBeGreaterThan(0);
      expect(meta.segments as number, name).toBeGreaterThanOrEqual(1);
      expect(meta.len as number, name).toBeGreaterThanOrEqual(120);
      expect(Array.isArray(meta.landmarks), name).toBe(true);
    }
  });

  it('counts segments per street exactly as the geometry does', () => {
    const counts = new Map<string, number>();
    for (const feature of features) {
      const name = String(feature.properties?.name);
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    for (const [name, count] of counts) {
      expect(index.streets[name].segments, name).toBe(count);
    }
  });

  it('knows the curated streets as curated', () => {
    expect(curatedNames.size).toBe(173);
    for (const name of curatedNames) {
      expect(index.streets[name], name).toBeDefined();
      expect(index.streets[name].curated, name).toBe(true);
    }
    const marked = Object.entries(index.streets as Record<string, { curated: boolean }>)
      .filter(([, meta]) => meta.curated)
      .map(([name]) => name);
    expect(new Set(marked)).toEqual(curatedNames);
  });

  it('keeps multi-part streets multi-part', () => {
    // streets whose branches are not connected to each other must stay split,
    // otherwise the reveal would show only one branch
    for (const name of ['Kaufbeurer Straße', 'Haubensteigweg', 'Wettmannsberger Weg']) {
      expect(index.streets[name].segments, name).toBeGreaterThanOrEqual(2);
      expect(index.streets[name].parts, name).toBeGreaterThanOrEqual(2);
    }
  });

  it('counts connected pieces of road, not OSM ways', () => {
    // two ways meeting end to end: one street on the ground, one part for the player
    expect(index.streets['Spickelstraße'].segments).toBe(2);
    expect(index.streets['Spickelstraße'].parts).toBe(1);
    for (const [name, meta] of Object.entries(index.streets as Record<string, { segments: number; parts: number }>)) {
      expect(meta.parts, name).toBeGreaterThanOrEqual(1);
      expect(meta.parts, name).toBeLessThanOrEqual(meta.segments);
    }
    // most streets are one piece; a jump back to "every way is a section" would show here
    const split = Object.values(index.streets as Record<string, { parts: number }>).filter((m) => m.parts > 1);
    expect(split.length).toBeLessThan(60);
  });

  it('carries landmarks only for streets that have them, with sane weights', () => {
    const withLandmarks = Object.values(index.streets as Record<string, { landmarks: Array<{ w: number; label: string }> }>)
      .filter((meta) => meta.landmarks.length > 0);
    expect(withLandmarks.length).toBe(84);
    for (const meta of withLandmarks) {
      for (const landmark of meta.landmarks) {
        expect(typeof landmark.label).toBe('string');
        expect(landmark.label.length).toBeGreaterThan(0);
        expect(landmark.w).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('puts the map centre inside the rendered streets', () => {
    const [lon, lat] = index.center as [number, number];
    expect(lon).toBeGreaterThan(KEMPTEN.minLon);
    expect(lon).toBeLessThan(KEMPTEN.maxLon);
    expect(lat).toBeGreaterThan(KEMPTEN.minLat);
    expect(lat).toBeLessThan(KEMPTEN.maxLat);
  });
});
