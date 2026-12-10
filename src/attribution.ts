import type { FeatureCollection } from 'geojson';

/**
 * The OpenFreeMap style ships no attribution at all (checked: neither
 * `metadata` nor the sources carry one), so both credits have to come from us.
 */
export const OSM_ATTRIBUTION =
  '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a> (ODbL)';

export const BASEMAP_ATTRIBUTION =
  'Karte: <a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a>';

/** GeoJSON source for the street layer, carrying the OSM credit of the extract. */
export function streetsSource(features: FeatureCollection) {
  return {
    type: 'geojson' as const,
    data: features,
    promoteId: 'segId',
    attribution: OSM_ATTRIBUTION,
  };
}
