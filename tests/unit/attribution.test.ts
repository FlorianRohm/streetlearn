import { describe, expect, it } from 'vitest';
import { streetsSource } from '../../src/attribution';

/**
 * MapLibre pulls the basemap credit out of the source's TileJSON at runtime
 * ("OpenFreeMap © OpenMapTiles Data from OpenStreetMap", OSM copyright link).
 * That single line covers the street extract too. A second credit on our own
 * source duplicated every name and blew the control up to ~730 px, which then
 * overlapped the bottom panel — so this is a regression guard, not a formality.
 */
describe('attribution', () => {
  it('leaves the credits to the basemap source instead of duplicating them', () => {
    const source = streetsSource({ type: 'FeatureCollection', features: [] });

    expect(source.type).toBe('geojson');
    expect(source.promoteId).toBe('segId');
    expect(source).not.toHaveProperty('attribution');
  });
});
