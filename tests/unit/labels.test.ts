import { describe, expect, it } from 'vitest';
import { hideStreetLabels, isStreetLabelLayer, streetLabelLayerIds, type LayerLike } from '../../src/labels';

// Shape of an OpenMapTiles-based Liberty style, condensed to the relevant bits.
const styleLayers: LayerLike[] = [
  { id: 'background', type: 'background' },
  { id: 'water', type: 'fill', 'source-layer': 'water' },
  { id: 'road_motorway', type: 'line', 'source-layer': 'transportation' },
  { id: 'road_shield', type: 'symbol', 'source-layer': 'transportation' },
  { id: 'highway_name_motorway', type: 'symbol', 'source-layer': 'transportation_name' },
  { id: 'highway_name_other', type: 'symbol', 'source-layer': 'transportation_name' },
  { id: 'place_city', type: 'symbol', 'source-layer': 'place' },
  { id: 'poi_shop', type: 'symbol', 'source-layer': 'poi' },
];

describe('isStreetLabelLayer', () => {
  it('matches only symbol layers from transportation_name', () => {
    expect(streetLabelLayerIds(styleLayers)).toEqual(['highway_name_motorway', 'highway_name_other']);
  });

  it('does not hide road geometry or place/poi labels', () => {
    const kept = styleLayers.filter((l) => !isStreetLabelLayer(l)).map((l) => l.id);
    expect(kept).toContain('road_motorway');
    expect(kept).toContain('place_city');
    expect(kept).toContain('poi_shop');
    expect(kept).not.toContain('highway_name_other');
  });

  it('survives a renamed but equivalent source layer', () => {
    expect(isStreetLabelLayer({ id: 'x', type: 'symbol', 'source-layer': 'transportation_name_de' })).toBe(true);
  });

  it('ignores layers without a source layer or with a non-string one', () => {
    expect(isStreetLabelLayer({ id: 'y', type: 'symbol' })).toBe(false);
    expect(isStreetLabelLayer({ id: 'z', type: 'symbol', 'source-layer': 42 })).toBe(false);
  });
});

describe('hideStreetLabels', () => {
  it('sets visibility to none on every street label layer and reports the count', () => {
    const calls: Array<[string, string, unknown]> = [];
    const fakeMap = {
      getStyle: () => ({ layers: styleLayers }),
      setLayoutProperty: (id: string, name: string, value: unknown) => calls.push([id, name, value]),
    };
    expect(hideStreetLabels(fakeMap)).toBe(2);
    expect(calls).toEqual([
      ['highway_name_motorway', 'visibility', 'none'],
      ['highway_name_other', 'visibility', 'none'],
    ]);
  });

  it('reports zero when a style has no street labels at all', () => {
    const fakeMap = { getStyle: () => ({ layers: [{ id: 'bg', type: 'background' }] }), setLayoutProperty: () => {} };
    expect(hideStreetLabels(fakeMap)).toBe(0);
  });
});

// Contract test against the real basemap style. Skipped unless LIVE=1 so the
// normal test run stays offline; CI runs it to notice upstream style changes.
const live = process.env.LIVE === '1';
describe.skipIf(!live)('live OpenFreeMap style', () => {
  it('still ships street name layers we can hide', async () => {
    const response = await fetch('https://tiles.openfreemap.org/styles/liberty');
    expect(response.ok).toBe(true);
    const style = (await response.json()) as { layers: LayerLike[] };
    expect(streetLabelLayerIds(style.layers).length).toBeGreaterThan(0);
  }, 20_000);
});
