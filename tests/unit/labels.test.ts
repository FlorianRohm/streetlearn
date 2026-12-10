import { describe, expect, it } from 'vitest';
import {
  hideNameLabels,
  isStreetLabelLayer,
  isTransitLabelLayer,
  streetLabelLayerIds,
  transitLabelLayerIds,
  type LayerLike,
} from '../../src/labels';

// Condensed from the real OpenFreeMap "liberty" style: same ids, same filters.
const styleLayers: LayerLike[] = [
  { id: 'background', type: 'background' },
  { id: 'water', type: 'fill', 'source-layer': 'water' },
  { id: 'road_motorway', type: 'line', 'source-layer': 'transportation' },
  { id: 'road_shield', type: 'symbol', 'source-layer': 'transportation' },
  { id: 'highway_name_motorway', type: 'symbol', 'source-layer': 'transportation_name' },
  { id: 'highway_name_other', type: 'symbol', 'source-layer': 'transportation_name' },
  { id: 'place_city', type: 'symbol', 'source-layer': 'place' },
  { id: 'poi_r1', type: 'symbol', 'source-layer': 'poi', filter: ['all', ['match', ['geometry-type'], ['MultiPoint', 'Point'], true, false], ['>=', ['get', 'rank'], 1], ['<', ['get', 'rank'], 7]] },
  { id: 'poi_r20', type: 'symbol', 'source-layer': 'poi', filter: ['all', ['match', ['geometry-type'], ['MultiPoint', 'Point'], true, false], ['>=', ['get', 'rank'], 20]] },
  { id: 'poi_r7', type: 'symbol', 'source-layer': 'poi', filter: ['all', ['match', ['geometry-type'], ['MultiPoint', 'Point'], true, false], ['>=', ['get', 'rank'], 7], ['<', ['get', 'rank'], 20]] },
  {
    id: 'poi_transit',
    type: 'symbol',
    'source-layer': 'poi',
    filter: ['match', ['get', 'class'], ['airport', 'bus', 'rail'], true, false],
  },
];

describe('isStreetLabelLayer', () => {
  it('matches only symbol layers from transportation_name', () => {
    expect(streetLabelLayerIds(styleLayers)).toEqual(['highway_name_motorway', 'highway_name_other']);
  });

  it('does not hide road geometry or place/poi labels', () => {
    const kept = styleLayers.filter((layer) => !isStreetLabelLayer(layer)).map((layer) => layer.id);
    expect(kept).toContain('road_motorway');
    expect(kept).toContain('place_city');
    expect(kept).toContain('poi_r20');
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

describe('isTransitLabelLayer', () => {
  it('finds the bus/rail stop layer', () => {
    expect(transitLabelLayerIds(styleLayers)).toEqual(['poi_transit']);
  });

  it('does not touch ordinary POI layers', () => {
    for (const id of ['poi_r1' as string, 'poi_r7', 'poi_r20']) {
      const layer = styleLayers.find((candidate) => candidate.id === id);
      if (layer) expect(isTransitLabelLayer(layer), id).toBe(false);
    }
  });

  it('recognises the class match nested inside a combined filter', () => {
    expect(
      isTransitLabelLayer({
        id: 'nested',
        type: 'symbol',
        'source-layer': 'poi',
        filter: ['all', ['==', ['geometry-type'], 'Point'], ['match', ['get', 'class'], ['bus'], true, false]],
      }),
    ).toBe(true);
  });

  it('ignores a class filter for something else and non-symbol layers', () => {
    expect(
      isTransitLabelLayer({
        id: 'shops',
        type: 'symbol',
        filter: ['match', ['get', 'class'], ['shop', 'cafe'], true, false],
      }),
    ).toBe(false);
    expect(
      isTransitLabelLayer({
        id: 'transit_fill',
        type: 'fill',
        filter: ['match', ['get', 'class'], ['bus'], true, false],
      }),
    ).toBe(false);
  });
});

describe('hideNameLabels', () => {
  function fakeStyle() {
    const layout: Array<[string, string, unknown]> = [];
    const filters: Array<[string, unknown]> = [];
    const map = {
      getStyle: () => ({ layers: styleLayers }),
      setLayoutProperty: (id: string, name: string, value: unknown) => layout.push([id, name, value]),
      setFilter: (id: string, filter: unknown) => filters.push([id, filter]),
    };
    return { map, layout, filters };
  }

  it('switches street names off and blanks transit text, keeping the icons', () => {
    const { map, layout } = fakeStyle();

    expect(hideNameLabels(map)).toEqual({ streetNames: 2, transit: 1, poiLayers: 3 });
    expect(layout).toEqual([
      ['highway_name_motorway', 'visibility', 'none'],
      ['highway_name_other', 'visibility', 'none'],
      ['poi_transit', 'text-field', ''],
    ]);
  });

  it('filters transit stops out of the generic poi layers that also draw them', () => {
    const { map, filters } = fakeStyle();
    hideNameLabels(map);

    // poi_r1/r7/r20 are the layers that leak bus stop names through their rank
    expect(filters.map(([id]) => id)).toEqual(['poi_r1', 'poi_r20', 'poi_r7']);
    for (const [, filter] of filters) {
      const serialised = JSON.stringify(filter);
      expect(serialised).toContain('"all"');
      expect(serialised).toContain('bus');
    }
    // the provider's own filter must survive
    const [, firstFilter] = filters[0]!;
    expect(JSON.stringify(firstFilter)).toContain('rank');
  });

  it('reports zero when a style already has all the labels gone', () => {
    const map = {
      getStyle: () => ({ layers: [{ id: 'bg', type: 'background' }] }),
      setLayoutProperty: () => {},
      setFilter: () => {},
    };
    expect(hideNameLabels(map)).toEqual({ streetNames: 0, transit: 0, poiLayers: 0 });
  });
});

// Contract test against the real basemap style. Skipped unless LIVE=1 so the
// normal test run stays offline; CI runs it to notice upstream style changes.
const live = process.env.LIVE === '1';
describe.skipIf(!live)('live OpenFreeMap style', () => {
  it('still ships street name and transit label layers we can hide', async () => {
    const response = await fetch('https://tiles.openfreemap.org/styles/liberty');
    expect(response.ok).toBe(true);
    const style = (await response.json()) as { layers: LayerLike[] };
    expect(streetLabelLayerIds(style.layers).length).toBeGreaterThan(0);
    expect(transitLabelLayerIds(style.layers).length).toBeGreaterThan(0);
  }, 20_000);
});
