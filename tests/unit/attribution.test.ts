import { describe, expect, it } from 'vitest';
import { BASEMAP_ATTRIBUTION, OSM_ATTRIBUTION, streetsSource } from '../../src/attribution';

// The OpenFreeMap style ships no attribution of its own, so these credits are
// the only thing that keeps the deployment licence-compliant.
describe('attribution', () => {
  it('credits OpenStreetMap with a copyright link and the licence', () => {
    expect(OSM_ATTRIBUTION).toContain('OpenStreetMap contributors');
    expect(OSM_ATTRIBUTION).toContain('https://www.openstreetmap.org/copyright');
    expect(OSM_ATTRIBUTION).toContain('ODbL');
  });

  it('credits the tile provider separately', () => {
    expect(BASEMAP_ATTRIBUTION).toContain('OpenFreeMap');
    expect(BASEMAP_ATTRIBUTION).toContain('https://openfreemap.org');
  });

  it('attaches the OSM credit to the street source so MapLibre shows it', () => {
    const source = streetsSource({ type: 'FeatureCollection', features: [] });
    expect(source.type).toBe('geojson');
    expect(source.promoteId).toBe('segId');
    expect(source.attribution).toBe(OSM_ATTRIBUTION);
  });
});
