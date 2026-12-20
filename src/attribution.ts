import type { FeatureCollection } from 'geojson';

/**
 * The credits are **not** ours to add.
 *
 * MapLibre assembles the attribution control from two places: `customAttribution`
 * and the `attribution` of every source. For the OpenFreeMap basemap the second
 * one arrives at runtime — it lives in the source's TileJSON, not in the style
 * JSON — and it already reads "OpenFreeMap © OpenMapTiles Data from OpenStreetMap"
 * with the OSM copyright link, i.e. exactly what OpenFreeMap asks for and what
 * OpenStreetMap needs for the network's data. Adding our own copies on top made
 * the control ~730 px wide (three credits) and it collided with the bottom panel.
 *
 * The street layer therefore carries no attribution of its own: the same OSM line
 * covers it. If the basemap style ever stops shipping its credit, add one here
 * (and re-check `tests/unit/attribution.test.ts`).
 */
export function streetsSource(features: FeatureCollection) {
  return {
    type: 'geojson' as const,
    data: features,
    promoteId: 'segId',
  };
}
