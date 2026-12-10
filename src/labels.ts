/**
 * A learning map must not answer its own questions.
 *
 *  1. street labels (`transportation_name`) — the literal answer
 *  2. transit stop labels — bus stops are named after the street they serve;
 *     in the Kempten tile 65 of them carry a street name ("Kolpingstr./Taxisweg")
 *
 * (2) is the subtle one: the stops are drawn twice, once by the dedicated
 * `poi_transit` layer and again by the generic `poi_r1`/`poi_r7`/`poi_r20`
 * layers, because every POI has a `rank` and stops rank 1–6. Blanking text on
 * `poi_transit` alone would leave the labels in place, so the transit classes
 * are filtered out of the generic layers as well.
 *
 * Everything is matched by predicate over the layer list, not by hardcoded ids,
 * so a reshuffled provider style keeps working.
 */
export interface LayerLike {
  id: string;
  type: string;
  'source-layer'?: unknown;
  filter?: unknown;
}

const TRANSIT_CLASSES = ['bus', 'rail', 'railway', 'tram', 'subway', 'ferry', 'airport'];

export function isStreetLabelLayer(layer: LayerLike): boolean {
  const sourceLayer = layer['source-layer'];
  return (
    layer.type === 'symbol' &&
    typeof sourceLayer === 'string' &&
    sourceLayer.includes('transportation_name')
  );
}

/** `["match", ["get","class"], ["airport","bus","rail"], true, false]` and friends. */
function filterSelectsClass(filter: unknown, classes: readonly string[]): boolean {
  if (!Array.isArray(filter)) return false;
  if (filter[0] === 'match') {
    const input = filter[1];
    const values = filter[2];
    const matchesClass = Array.isArray(input) && input[0] === 'get' && input[1] === 'class';
    if (matchesClass && Array.isArray(values)) {
      return values.some((value) => typeof value === 'string' && classes.includes(value));
    }
  }
  return filter.some((part) => filterSelectsClass(part, classes));
}

/** Symbol layer that draws stops/stations: keep the icon, drop the name. */
export function isTransitLabelLayer(layer: LayerLike): boolean {
  if (layer.type !== 'symbol') return false;
  return filterSelectsClass(layer.filter, ['bus', 'rail', 'tram', 'subway', 'ferry']);
}

/** Generic POI layer that happens to include transit stops via `rank`. */
function isGenericPoiLayer(layer: LayerLike): boolean {
  return layer.type === 'symbol' && layer['source-layer'] === 'poi' && !isTransitLabelLayer(layer);
}

export function streetLabelLayerIds(layers: readonly LayerLike[]): string[] {
  return layers.filter(isStreetLabelLayer).map((layer) => layer.id);
}

export function transitLabelLayerIds(layers: readonly LayerLike[]): string[] {
  return layers.filter(isTransitLabelLayer).map((layer) => layer.id);
}

export interface StyleLabelTarget {
  getStyle(): { layers?: LayerLike[] };
  setLayoutProperty(layerId: string, name: string, value: unknown): unknown;
  setFilter(layerId: string, filter: unknown): unknown;
}

export interface HiddenLabels {
  /** street name layers switched off completely */
  streetNames: number;
  /** transit layers that keep their icon but lose the text */
  transit: number;
  /** generic POI layers with transit features filtered out */
  poiLayers: number;
}

/** Excludes stop features from a layer without discarding the provider's own filter. */
export function withoutTransitFeatures(existing: unknown): unknown {
  const exclude = ['match', ['get', 'class'], TRANSIT_CLASSES, false, true];
  return Array.isArray(existing) ? ['all', existing, exclude] : exclude;
}

export function hideNameLabels(map: StyleLabelTarget): HiddenLabels {
  const layers = map.getStyle().layers ?? [];
  const result: HiddenLabels = { streetNames: 0, transit: 0, poiLayers: 0 };

  for (const layer of layers) {
    if (isStreetLabelLayer(layer)) {
      map.setLayoutProperty(layer.id, 'visibility', 'none');
      result.streetNames++;
      continue;
    }
    if (isTransitLabelLayer(layer)) {
      // keep the bus icon for orientation, drop the name that is the answer
      map.setLayoutProperty(layer.id, 'text-field', '');
      result.transit++;
      continue;
    }
    if (isGenericPoiLayer(layer)) {
      map.setFilter(layer.id, withoutTransitFeatures(layer.filter));
      result.poiLayers++;
    }
  }

  return result;
}
